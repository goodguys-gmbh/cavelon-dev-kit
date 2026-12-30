import { isJsonNumber, parseJson, stringifyJson } from "./integer-json.js";
import type { PackageSchema } from "./contracts.js";
import { readJsonFile } from "./fsutil.js";
import { statePath, writeState } from "./local-state.js";
import { locate, type Finding, type PackageOnDisk } from "./package-files.js";
import { canonical, settledForm } from "./package-format.js";
import { CITUS_ADMIN_FUNCTIONS } from "./citus-functions.js";

/**
 * Database query tools in a package: a tool whose `tool_type` is
 * `database_query` carries its saved query (`database_query`: connection by
 * name and dialect, SQL, parameters, limits). The instance writes a query only
 * for a credential holding database_connectors.manage, after the person
 * approves the change. So the kit checks what it can before the preview
 * does, and remembers the queries as the last pull or
 * apply left them, to say which ones an apply would change.
 *
 * Everything here acts only where the instance's package schema describes the
 * field: an older instance's schema has no `database_query` on a tool, and
 * then the kit checks nothing of its own.
 */

/** The tool type, and the tool's field that holds the query, as the package schema publishes them. */
export const QUERY_TOOL_TYPE = "database_query";
const QUERY_FIELD = "database_query";
const TOOLS_SECTION = "tools";

/** A query tool's fields the instance derives from the query and ignores in a package. */
const DERIVED_FIELDS = ["params_json_schema", "default_config"] as const;
/** A query tool's fields that are part of the query: changing one needs the manage permission. */
const QUERY_FIELDS = ["name", "description", QUERY_FIELD] as const;

/** The kit's own codes for what validate finds about query tools. */
export const QUERY_CHANGED_CODE = "database_query_changed";
export const QUERY_FIELDS_IGNORED_CODE = "database_query_fields_ignored";

/** The instance keeps this code for a caller without the query manage permission. */
export const NEEDS_SUPERADMIN_CODE = "database_query_needs_superadmin";

const BASELINE_FILE = "database-queries.json";

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === "object" && !Array.isArray(v);

function resolveRef(schema: PackageSchema, node: unknown): Json | undefined {
  let current = isObject(node) ? node : undefined;
  for (let hops = 0; current && typeof current.$ref === "string" && hops < 10; hops++) {
    const ref = current.$ref;
    if (!ref.startsWith("#/$defs/")) return undefined;
    current = (schema.$defs as Record<string, Json> | undefined)?.[ref.slice("#/$defs/".length)];
  }
  return current;
}

/** The schema of a tool entry, or undefined when the schema has no tools section. */
function toolSchema(schema: PackageSchema | null): Json | undefined {
  if (!schema) return undefined;
  const tools = resolveRef(schema, schema.properties?.[TOOLS_SECTION]);
  return resolveRef(schema, tools?.items);
}

/** Whether this instance's package schema describes query tools. */
export function schemaKnowsQueries(schema: PackageSchema | null): boolean {
  const properties = toolSchema(schema)?.properties;
  return isObject(properties) && QUERY_FIELD in properties;
}

/** The query schema, followed from the tool's published `database_query` field. */
export function querySchema(schema: PackageSchema): Json | undefined {
  const field = (toolSchema(schema)?.properties as Json | undefined)?.[QUERY_FIELD];
  const branches = isObject(field) && Array.isArray(field.anyOf) ? field.anyOf : [field];
  for (const branch of branches) {
    const query = resolveRef(schema, branch);
    if (isObject(query?.properties)) return query;
  }
  return undefined;
}

export function parameterSchema(schema: PackageSchema): Json | undefined {
  const parameters = (querySchema(schema)?.properties as Json | undefined)?.parameters;
  return isObject(parameters) ? resolveRef(schema, parameters.items) : undefined;
}

/** Only where published: an older instance's parameter has no `list`, and then the kit checks no list of its own. */
export function schemaKnowsLists(schema: PackageSchema): boolean {
  const properties = parameterSchema(schema)?.properties;
  return isObject(properties) && "list" in properties;
}

/**
 * The list rules the instance states only in prose (the `list` and `max_items`
 * descriptions and the catalog's list codes): the item types a list may have,
 * its `max_items` when left out, and the most entries a confirmation card
 * shows. The bound of 100 is the schema's own `maximum`.
 */
export const LIST_ITEM_TYPES = ["string", "integer", "number", "date"];
export const LIST_MAX_ITEMS_DEFAULT = 20;
export const CONFIRMATION_LIST_LIMIT = 20;

/** Only where published; an older schema gives no write-query knowledge. */
export function schemaKnowsWrites(schema: PackageSchema): boolean {
  const kind = (querySchema(schema)?.properties as Record<string, Json> | undefined)?.kind;
  return Array.isArray(kind?.enum) && kind.enum.includes("write");
}

export interface QueryConnection {
  name: string;
  dialect: string;
  allows_writes?: boolean;
}

export interface QueryTool {
  index: number;
  slug: string;
  tool: Json;
}

/** The package's query tools, with their place in the tools section. */
export function queryTools(pkg: Json): QueryTool[] {
  const tools = pkg[TOOLS_SECTION];
  if (!Array.isArray(tools)) return [];
  return tools.flatMap((tool, index) =>
    isObject(tool) && tool.tool_type === QUERY_TOOL_TYPE && typeof tool.slug === "string" ? [{ index, slug: tool.slug, tool }] : [],
  );
}

// ---------------------------------------------------------------------------
// The query's own checks
// ---------------------------------------------------------------------------

/**
 * The `:name` placeholders the instance binds: the pattern SQLAlchemy's
 * `text()` reads, so a cast (`x::int`) and an escaped colon (`\:`) bind
 * nothing.
 */
const BIND = /(?<![:\p{L}\p{N}_\\]):([\p{L}\p{N}_]+)(?!:)/gu;

export function bindNames(sql: string): string[] {
  const names: string[] = [];
  for (const match of sql.matchAll(BIND)) if (!names.includes(match[1]!)) names.push(match[1]!);
  return names;
}

/** The constraints each parameter type takes, as the schema's field descriptions say ("Strings only", "Integer or number only"). */
const CONSTRAINTS_BY_TYPE: Record<string, string[]> = {
  string: ["max_length", "pattern", "enum"],
  integer: ["minimum", "maximum", "enum"],
  number: ["minimum", "maximum", "enum"],
};
const CONSTRAINTS = ["max_length", "pattern", "enum", "minimum", "maximum"];

interface Problem {
  /** The instance's code for it, which its error catalog explains. */
  code: string;
  message: string;
  /** Below the query, as `parameters/0/minimum`. */
  at?: string;
}

const problem = (code: string, message: string, at?: string): Problem => ({ code, message, ...(at ? { at } : {}) });

const isInteger = (v: unknown) => typeof v === "bigint" || Number.isInteger(v);

/** One parameter's problems, as the instance refuses them when the query is saved. */
function parameterProblems(p: Json, index: number, defaults: { source: unknown; type: unknown; required: unknown }, lists: boolean): Problem[] {
  const name = typeof p.name === "string" ? p.name : `#${index + 1}`;
  const source = p.source ?? defaults.source;
  const type = typeof (p.type ?? defaults.type) === "string" ? String(p.type ?? defaults.type) : "string";
  const required = p.required ?? defaults.required;
  const at = `parameters/${index}`;
  const said = (what: string) => `parameter '${name}': ${what}`;
  const set = CONSTRAINTS.filter((key) => p[key] !== undefined && p[key] !== null);
  const maxItems = p.max_items !== undefined && p.max_items !== null;
  // A parameter the platform fills from the signed-in visitor: one required string without constraints.
  if (typeof source === "string" && source !== defaults.source) {
    if (lists && (p.list === true || maxItems)) return [problem("parameter_context_list", said(`a context parameter (${source}) binds one value, never a list`), `${at}/${p.list === true ? "list" : "max_items"}`)];
    if (type !== "string") return [problem("parameter_context_not_string", said(`a context parameter (${source}) has type string`), `${at}/type`)];
    if (required === false) return [problem("parameter_context_optional", said(`a context parameter (${source}) is always required`), `${at}/required`)];
    if (set.length) return [problem("parameter_context_constrained", said(`the platform fills a context parameter, so ${set.join(", ")} does not apply`), `${at}/${set[0]}`)];
    return [];
  }
  const problems: Problem[] = [];
  if (typeof p.description !== "string" || !p.description.trim()) {
    problems.push(problem("parameter_description_missing", said("the model needs a description of what to fill in"), at));
  }
  if (lists && p.list !== true && maxItems) {
    problems.push(problem("parameter_constraint_not_applicable", said("max_items applies to a list only"), `${at}/max_items`));
    return problems;
  }
  if (lists && p.list === true) {
    if (!LIST_ITEM_TYPES.includes(type)) {
      problems.push(problem("parameter_list_type", said(`a list's items are a string, integer, number or date, not ${type}`), `${at}/type`));
      return problems;
    }
    if (required === false) {
      problems.push(problem("parameter_list_optional", said("a list parameter is always required"), `${at}/required`));
      return problems;
    }
  }
  const misplaced = set.filter((key) => !(CONSTRAINTS_BY_TYPE[type] ?? []).includes(key));
  if (misplaced.length) {
    problems.push(problem("parameter_constraint_not_applicable", said(`${misplaced.join(", ")} does not apply to type ${type}`), `${at}/${misplaced[0]}`));
    return problems;
  }
  if (isJsonNumber(p.minimum) && isJsonNumber(p.maximum) && p.minimum > p.maximum) {
    problems.push(problem("parameter_bounds_inverted", said("minimum is greater than maximum"), `${at}/minimum`));
  }
  if (type === "integer" && [p.minimum, p.maximum].some((b) => isJsonNumber(b) && !isInteger(b))) {
    problems.push(problem("parameter_bounds_not_integer", said("an integer's bounds must be integers"), at));
  }
  if (Array.isArray(p.enum)) {
    const fits = (v: unknown) =>
      type === "string"
        ? typeof v === "string" && (!isJsonNumber(p.max_length) || v.length <= p.max_length)
        : type === "integer"
          ? isInteger(v)
          : isJsonNumber(v);
    if (!p.enum.every(fits)) problems.push(problem("parameter_enum_invalid", said(`every enum value must be a ${type} within its limits`), `${at}/enum`));
    else if (new Set(p.enum.map((v) => stringifyJson(v))).size !== p.enum.length) problems.push(problem("parameter_enum_repeats", said("enum values repeat"), `${at}/enum`));
  }
  return problems;
}

/** What the instance would refuse in one query: its SQL's placeholders against its parameters, and each parameter. */
export function queryProblems(query: Json, schema: PackageSchema): Problem[] {
  const props = (parameterSchema(schema)?.properties ?? {}) as Record<string, Json | undefined>;
  const defaults = { source: props.source?.default ?? "model", type: props.type?.default ?? "string", required: props.required?.default ?? true };
  const parameters = Array.isArray(query.parameters) ? query.parameters.filter(isObject) : [];
  const problems: Problem[] = [];
  const names = parameters.map((p) => p.name).filter((n): n is string => typeof n === "string");
  const repeated = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))].sort((a, b) => a.localeCompare(b, "en"));
  if (repeated.length) problems.push(problem("parameter_names_repeat", `parameter names repeat: ${repeated.join(", ")}`, "parameters"));
  const lists = schemaKnowsLists(schema);
  parameters.forEach((p, index) => problems.push(...parameterProblems(p, index, defaults, lists)));
  if (typeof query.sql_text === "string" && query.sql_text.trim()) {
    const found = bindNames(query.sql_text);
    const missing = found.filter((n) => !names.includes(n)).sort((a, b) => a.localeCompare(b, "en"));
    const unused = [...new Set(names)].filter((n) => !found.includes(n)).sort((a, b) => a.localeCompare(b, "en"));
    if (missing.length || unused.length) {
      const parts = [
        ...(missing.length ? [`placeholders without a declared parameter: ${missing.map((n) => `:${n}`).join(", ")}`] : []),
        ...(unused.length ? [`declared parameters the SQL never uses: ${unused.join(", ")}`] : []),
      ];
      problems.push(problem("bind_mismatch", `The SQL and its parameters disagree; ${parts.join("; ")}.`, "sql_text"));
    }
    // A context parameter declared a list is refused as such (parameter_context_list), never placed.
    const listed = lists ? parameters.filter((p) => p.list === true && (p.source ?? defaults.source) === defaults.source && typeof p.name === "string").map((p) => p.name as string) : [];
    const dialect = isObject(query.connection) && typeof query.connection.dialect === "string" ? query.connection.dialect : undefined;
    const outside = dialect ? listOutsideIn(query.sql_text, dialect, listed) : undefined;
    if (outside) problems.push(problem("list_parameter_outside_in", `The list parameter :${outside} may stand only as IN (:${outside}) or NOT IN (:${outside}).`, "sql_text"));
  }
  const confirmation = (querySchema(schema)?.properties as Record<string, Json | undefined> | undefined)?.requires_confirmation;
  if (lists && schemaKnowsWrites(schema) && query.kind === "write" && confirmation && (query.requires_confirmation ?? confirmation.default) === true) {
    parameters.forEach((p, index) => {
      if (p.list !== true || (isJsonNumber(p.max_items) ? p.max_items : LIST_MAX_ITEMS_DEFAULT) <= CONFIRMATION_LIST_LIMIT) return;
      problems.push(
        problem(
          "list_too_long_to_confirm",
          `The confirmation card shows at most ${CONFIRMATION_LIST_LIMIT} values of a list, so a write that asks the person first takes max_items of at most ${CONFIRMATION_LIST_LIMIT}: ${String(p.name)}.`,
          `parameters/${index}/max_items`,
        ),
      );
    });
  }
  const context = parameters.some((p) => typeof p.source === "string" && p.source !== defaults.source);
  if (query.allows_anonymous === true && context) {
    problems.push(
      problem(
        "anonymous_with_context_parameter",
        "allows_anonymous is true, but a parameter is filled from the signed-in visitor's identity, so the query needs a visitor anyway.",
        "allows_anonymous",
      ),
    );
  }
  return problems;
}

// ---------------------------------------------------------------------------
// A stored-procedure call
// ---------------------------------------------------------------------------

/** The one call a SQL Server query may be, as the instance's refusals spell it. */
export const PROCEDURE_CALL_FORM = "EXEC [schema].[procedure] @p1 = :p1, @p2 = :p2";

/** The dialect whose queries may call a stored procedure. */
const PROCEDURE_DIALECT = "mssql";

interface Token {
  kind: "word" | "string" | "identifier" | "comment" | "semicolon" | "symbol";
  text: string;
  start: number;
}

const WORD_START = /[A-Za-z_]/;
const WORD_PART = /[A-Za-z0-9_$]/;

/** Where a quote opened at `start` closes (after the closing quote); a doubled quote is part of the text. Undefined when it never closes. */
function closing(sql: string, start: number, quote: string, backslash: boolean): number | undefined {
  for (let i = start + 1; i < sql.length; i++) {
    if (backslash && sql[i] === "\\") {
      i++;
      continue;
    }
    if (sql[i] !== quote) continue;
    if (sql[i + 1] === quote) {
      i++;
      continue;
    }
    return i + 1;
  }
  return undefined;
}

/** Where a block comment opened at `start` ends; PostgreSQL nests them. Undefined when it never closes. */
function blockCommentEnd(sql: string, start: number, nested: boolean): number | undefined {
  let depth = 0;
  for (let i = start; i < sql.length - 1; ) {
    const pair = sql.slice(i, i + 2);
    if (pair === "/*") {
      if (nested || depth === 0) depth++;
      i += 2;
    } else if (pair === "*/") {
      depth--;
      i += 2;
      if (depth === 0) return i;
    } else i++;
  }
  return undefined;
}

/** MySQL needs whitespace (or the end) after "--", where "a--1" is arithmetic, and also reads "#" as a comment. */
function startsLineComment(sql: string, i: number, dialect: string): boolean {
  if (sql.startsWith("--", i)) return dialect !== "mysql" || i + 2 >= sql.length || /\s/.test(sql[i + 2]!);
  return dialect === "mysql" && sql[i] === "#";
}

/** The dialect whose queries the instance also checks for PL/SQL, supplied packages and database links. */
const ORACLE_DIALECT = "oracle";

/** The closing partner of an Oracle `q'…'` delimiter; any other character closes itself. */
const ORACLE_Q_CLOSERS: Record<string, string> = { "[": "]", "{": "}", "(": ")", "<": ">" };

/**
 * The length of an Oracle `q'` or `nq'` prefix at `i`, where it opens a
 * literal: not when it ends a longer name (`colq'…'`). Zero otherwise.
 */
function oracleQuoteAt(sql: string, i: number): number {
  const prefix = /[nN]?[qQ]'/y;
  prefix.lastIndex = i;
  const match = prefix.exec(sql);
  if (!match || (i > 0 && /[\p{L}\p{N}_$#]/u.test(sql[i - 1]!))) return 0;
  return match[0].length;
}

/** Where an Oracle `q'<delimiter>…<closer>'` literal ends, its delimiter at `start`. Undefined when it never closes. */
function oracleQuoteEnd(sql: string, start: number): number | undefined {
  if (start >= sql.length || /\s/.test(sql[start]!)) return undefined;
  const closer = `${ORACLE_Q_CLOSERS[sql[start]!] ?? sql[start]!}'`;
  const end = sql.indexOf(closer, start + 1);
  return end === -1 ? undefined : end + closer.length;
}

/** The tag of a PostgreSQL dollar-quoted string opening at `i` (`$$` or `$tag$`). */
function dollarTagAt(sql: string, i: number): string | undefined {
  const tag = /\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/y;
  tag.lastIndex = i;
  return tag.exec(sql)?.[0];
}

/**
 * The SQL as the instance's check reads it, token for token: strings, quoted
 * identifiers and comments are one token each, so a keyword or placeholder
 * inside one is neither. Undefined for SQL with an unclosed quote or comment,
 * which the instance refuses with a code of its own.
 */
function sqlTokens(sql: string, dialect: string): Token[] | undefined {
  const tokens: Token[] = [];
  let i = 0;
  while (i < sql.length) {
    const char = sql[i]!;
    if (/\s/.test(char)) {
      i++;
      continue;
    }
    let end: number | undefined;
    let kind: Token["kind"];
    if (startsLineComment(sql, i, dialect)) {
      const newline = sql.indexOf("\n", i);
      end = newline === -1 ? sql.length : newline;
      kind = "comment";
    } else if (sql.startsWith("/*", i)) {
      end = blockCommentEnd(sql, i, dialect === "postgresql");
      kind = "comment";
    } else if (dialect === ORACLE_DIALECT && oracleQuoteAt(sql, i)) {
      end = oracleQuoteEnd(sql, i + oracleQuoteAt(sql, i));
      kind = "string";
    } else if (char === "'") {
      // PostgreSQL reads backslash escapes only in E'…'; MySQL in every literal.
      const escapePrefix = i > 0 && /[eE]/.test(sql[i - 1]!) && (i < 2 || !/[\p{L}\p{N}]/u.test(sql[i - 2]!));
      end = closing(sql, i, "'", dialect === "mysql" || (dialect === "postgresql" && escapePrefix));
      kind = "string";
    } else if (char === '"') {
      end = closing(sql, i, '"', dialect === "mysql");
      kind = dialect === "mysql" ? "string" : "identifier";
    } else if (char === "`" && dialect === "mysql") {
      end = closing(sql, i, "`", false);
      kind = "identifier";
    } else if (char === "[" && dialect === PROCEDURE_DIALECT) {
      end = closing(sql, i, "]", false);
      kind = "identifier";
    } else if (char === "$" && dialect === "postgresql" && dollarTagAt(sql, i)) {
      const tag = dollarTagAt(sql, i)!;
      const close = sql.indexOf(tag, i + tag.length);
      end = close === -1 ? undefined : close + tag.length;
      kind = "string";
    } else if (WORD_START.test(char)) {
      end = i + 1;
      while (end < sql.length && WORD_PART.test(sql[end]!)) end++;
      kind = "word";
    } else {
      end = i + 1;
      kind = char === ";" ? "semicolon" : "symbol";
    }
    if (end === undefined) return undefined;
    tokens.push({ kind, text: sql.slice(i, end), start: i });
    i = end;
  }
  return tokens;
}

const isWord = (token: Token | undefined, ...words: string[]) => token?.kind === "word" && words.includes(token.text.toUpperCase());
const isSymbol = (token: Token | undefined, text: string) => token?.kind === "symbol" && token.text === text;
const touching = (first: Token, second: Token) => second.start === first.start + first.text.length;

/** System procedures that run SQL text or code outside the database: the instance refuses a query that calls one. */
const DYNAMIC_SQL_PROCEDURES = ["sp_executesql", "sp_sqlexec", "sp_execute", "sp_execute_external_script", "sp_invoke_external_rest_endpoint"];
const DYNAMIC_SQL_PREFIXES = ["xp_", "sp_prep", "sp_cursor", "sp_oa", "sp_msforeach"];

/** One part of the procedure's name: a plain word or a `[bracketed]` identifier. */
function namePart(token: Token | undefined): string | undefined {
  if (token?.kind === "identifier" && token.text.startsWith("[") && token.text.length > 2) return token.text.slice(1, -1).replaceAll("]]", "]");
  return token?.kind === "word" ? token.text : undefined;
}

/** Why an EXEC is not the one call the instance takes, or undefined when it is. */
function procedureFormProblem(sql: string, code: Token[]): string | undefined {
  const tokens = code[code.length - 1]?.kind === "semicolon" ? code.slice(0, -1) : code;
  if (!isWord(tokens[0], "EXEC", "EXECUTE")) return "Nothing may stand before EXEC.";
  if (tokens.length < 2) return "EXEC names no procedure.";
  const parts: string[] = [];
  let position = 1;
  for (;;) {
    const part = namePart(tokens[position]);
    if (part === undefined) return `${tokens[position]?.text ?? "Nothing"} is not a procedure name.`;
    parts.push(part);
    position++;
    if (!isSymbol(tokens[position], ".")) break;
    if (parts.length === 2) return "The procedure is named by at most a schema and its name, not a database or server.";
    position++;
  }
  const procedure = parts[parts.length - 1]!;
  const lower = procedure.toLowerCase();
  if (DYNAMIC_SQL_PROCEDURES.includes(lower) || DYNAMIC_SQL_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return `${procedure} runs SQL text or code outside the database; a query may not call it.`;
  }
  const args = tokens.slice(position);
  for (let index = 0; index < args.length; ) {
    const [at, name, equals, colon, bind] = args.slice(index, index + 5);
    const argument =
      isSymbol(at, "@") && name?.kind === "word" && touching(at!, name) && isSymbol(equals, "=") && isSymbol(colon, ":") && bind?.kind === "word" && touching(colon!, bind) && !bind.text.includes("$");
    if (!argument) {
      const shown = args.slice(index, index + 5);
      const last = shown[shown.length - 1]!;
      return `The argument '${sql.slice(shown[0]!.start, last.start + last.text.length)}' is not written @name = :placeholder.`;
    }
    index += 5;
    if (index === args.length) break;
    if (!isSymbol(args[index], ",")) return `'${args[index]!.text}' follows an argument, where only a comma and the next argument may stand.`;
    if (index + 1 === args.length) return "The arguments end with a comma.";
    index++;
  }
  return undefined;
}

/**
 * What the instance would refuse in a query that calls a stored procedure: on
 * a dialect other than SQL Server any `EXEC` (`not_select`), on SQL Server an
 * `EXEC` that is not exactly the one call form (`procedure_call_form`).
 * Nothing for a query that does not start with `EXEC`, for one without a
 * dialect, or for SQL the instance refuses with another code first. Whether
 * the connection's login and the procedure's definition allow the call, only
 * the instance can check.
 */
export function procedureCallProblem(sql: string, dialect: string | undefined): Problem | undefined {
  if (!dialect) return undefined;
  const tokens = sqlTokens(sql, dialect);
  if (!tokens) return undefined;
  const code = tokens.filter((t) => t.kind !== "comment");
  const first = code.find((t) => !isSymbol(t, "("));
  if (!isWord(first, "EXEC", "EXECUTE")) return undefined;
  if (dialect !== PROCEDURE_DIALECT) {
    return problem(
      "not_select",
      `the SQL calls a stored procedure (${first!.text.toUpperCase()}), which only a query on a SQL Server (${PROCEDURE_DIALECT}) connection may do; ` +
        `on ${dialect} the instance refuses it (not_select). Write the query as a SELECT.`,
      "sql_text",
    );
  }
  // A second statement is the instance's multiple_statements, not this form's.
  if (code.some((t, i) => t.kind === "semicolon" && i !== code.length - 1)) return undefined;
  const why = procedureFormProblem(sql, code);
  if (!why) return undefined;
  return problem("procedure_call_form", `${why} A stored-procedure query is exactly ${PROCEDURE_CALL_FORM}, every argument a :placeholder (procedure_call_form).`, "sql_text");
}

/** Whether a query's SQL is a stored-procedure call on SQL Server, as the instance tells one apart: its first keyword is EXEC. */
export function isProcedureCall(sql: string, dialect: string | undefined): boolean {
  if (dialect !== PROCEDURE_DIALECT) return false;
  const code = sqlTokens(sql, dialect)?.filter((t) => t.kind !== "comment");
  return isWord(
    code?.find((t) => !isSymbol(t, "(")),
    "EXEC",
    "EXECUTE",
  );
}

// ---------------------------------------------------------------------------
// Oracle's own refusals
// ---------------------------------------------------------------------------

/** Words a read query holds on no dialect, which the instance refuses before Oracle's own check. */
const READ_FORBIDDEN_WORDS = [
  "INSERT", "UPDATE", "DELETE", "MERGE", "UPSERT", "INTO", "TRUNCATE", "DROP", "ALTER", "CREATE", "GRANT", "REVOKE", "COPY", "CALL", "EXEC", "EXECUTE",
  "UPDLOCK", "XLOCK", "HOLDLOCK", "TABLOCKX",
];
/** `FOR` followed by one of these locks rows (`FOR UPDATE`, `FOR SHARE`, `FOR KEY SHARE`, `FOR NO KEY UPDATE`). */
const LOCKING_AFTER_FOR = ["SHARE", "KEY", "NO", "UPDATE"];

/** PL/SQL blocks and declarations (`WITH FUNCTION`), transaction control, and the URI types that fetch a URL from the database server. */
const ORACLE_FORBIDDEN_WORDS = ["BEGIN", "DECLARE", "FUNCTION", "PROCEDURE", "PACKAGE", "PRAGMA", "COMMIT", "ROLLBACK", "SAVEPOINT", "HTTPURITYPE", "DBURITYPE", "XDBURITYPE"];
/** Oracle's supplied packages, which reach the network, files, dynamic SQL and sleeps. */
const ORACLE_FORBIDDEN_PREFIXES = ["DBMS_", "UTL_"];

/** Whether the instance refuses a read with forbidden_keyword or locking_clause on every dialect, before Oracle's check. */
function commonReadRefusal(code: Token[]): boolean {
  return code.some((token, i) => {
    if (token.kind !== "word") return false;
    const word = token.text.toUpperCase();
    const next = code[i + 1];
    return READ_FORBIDDEN_WORDS.includes(word) || (word === "FOR" && next?.kind === "word" && LOCKING_AFTER_FOR.includes(next.text.toUpperCase())) || (word === "LOCK" && isWord(next, "IN"));
  });
}

/**
 * What the instance refuses on an Oracle connection on top of every
 * dialect's rules, as its save-time check reads the SQL: a PL/SQL block or
 * declaration, a `DBMS_*` or `UTL_*` package, an URI type that fetches a URL,
 * a database link (`table@link`), and in a write `RETURNING`. A quoted
 * identifier counts by its name, and `q'[…]'` literals are text. A read is
 * refused with `forbidden_keyword`, a write with `write_statement_refused`.
 * Undefined on another dialect, and for SQL the instance refuses with another
 * code first: an unclosed quote or comment, an executable comment, a second
 * statement (a single trailing semicolon is accepted), the wrong first
 * keyword, or a read's keyword or locking clause that no dialect allows.
 */
export function oracleQueryProblem(sql: string, dialect: string | undefined, write: boolean): Problem | undefined {
  if (dialect !== ORACLE_DIALECT) return undefined;
  const tokens = sqlTokens(sql, dialect);
  if (!tokens || tokens.some((t) => t.kind === "comment" && /^\/\*M?!/.test(t.text))) return undefined;
  const code = tokens.filter((t) => t.kind !== "comment");
  if (code.some((t, i) => t.kind === "semicolon" && i !== code.length - 1)) return undefined;
  if (write ? !isWord(code[0], "INSERT", "UPDATE", "DELETE") : !isWord(code.find((t) => !isSymbol(t, "(")), "SELECT", "WITH") || commonReadRefusal(code)) return undefined;
  const refused = (message: string) => problem(write ? "write_statement_refused" : "forbidden_keyword", message, "sql_text");
  for (const token of code) {
    if (isSymbol(token, "@")) return refused("The SQL may not reach another database: a database link (table@link) is not allowed.");
    const name = token.kind === "word" ? token.text.toUpperCase() : token.kind === "identifier" ? token.text.slice(1, -1).replaceAll('""', '"').toUpperCase() : undefined;
    if (name === undefined) continue;
    if (ORACLE_FORBIDDEN_WORDS.includes(name)) return refused(write ? `A write query may not hold ${name}.` : `The SQL may only read: ${name} is not allowed on Oracle.`);
    if (ORACLE_FORBIDDEN_PREFIXES.some((prefix) => name.startsWith(prefix))) {
      return refused(
        write
          ? `A write query may not call ${token.text}: Oracle's supplied packages are refused.`
          : `The SQL may not call ${token.text}: Oracle's DBMS_* and UTL_* packages reach the network, files or dynamic SQL.`,
      );
    }
    if (write && (name === "RETURNING" || name === "RETURN")) {
      return refused("On Oracle a write query may not hold RETURNING: its INTO needs output binds, which a write query does not have. Read the changed rows with a separate read query.");
    }
  }
  return undefined;
}

/** Match real PostgreSQL calls, leaving literals, aliases, CTE columns and customer schemas alone. */
export function citusQueryProblem(sql: string, dialect: string | undefined, write: boolean): Problem | undefined {
  if (dialect !== "postgresql") return undefined;
  const tokens = sqlTokens(sql, dialect);
  if (!tokens) return undefined;
  const code = tokens.filter(t => t.kind !== "comment");
  if (code.some((t, i) => t.kind === "semicolon" && i !== code.length - 1)) return undefined;
  if (write ? !isWord(code[0], "INSERT", "UPDATE", "DELETE") : !isWord(code.find(t => !isSymbol(t, "(")), "SELECT", "WITH") || commonReadRefusal(code)) return undefined;
  const nameOf = (t: Token | undefined) => t?.kind === "word" ? t.text.toLowerCase() : t?.kind === "identifier" && t.text.startsWith('"') ? t.text.slice(1, -1).replaceAll('""', '"').toLowerCase() : undefined;
  for (let i = 0; i < code.length - 1; i++) {
    const name = nameOf(code[i]);
    if (!name || !isSymbol(code[i + 1], "(")) continue;
    let before = i - 1;
    let schema: string | undefined;
    if (isSymbol(code[before], ".")) { schema = nameOf(code[before - 1]); before -= 2; }
    if (schema !== undefined && schema !== "pg_catalog" && schema !== "citus_internal") continue;
    if (isWord(code[before], "INTO", "AS")) continue;
    let depth = 0;
    let after = i + 1;
    for (; after < code.length; after++) {
      if (isSymbol(code[after], "(")) depth++;
      if (isSymbol(code[after], ")") && --depth === 0) { after++; break; }
    }
    if (isWord(code[after], "AS") && (isSymbol(code[after + 1], "(") || isWord(code[after + 1], "MATERIALIZED", "NOT"))) continue;
    if (schema === "citus_internal" || name.startsWith("run_command_on_") || name.startsWith("citus_internal_") || CITUS_ADMIN_FUNCTIONS.has(name)) {
      return problem(write ? "write_statement_refused" : "forbidden_keyword", `The SQL may not call ${name}: Citus' administrative functions run commands on other nodes or change the cluster.`, "sql_text");
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Where a list parameter may stand
// ---------------------------------------------------------------------------

/**
 * The first list parameter whose placeholder stands anywhere but `IN (:name)`
 * or `NOT IN (:name)`, every use counted, comments between the tokens skipped:
 * the instance's own placement rule, read with its tokenizer. Undefined when
 * every use is placed, and for SQL the instance refuses with another code
 * first: an unclosed quote or comment, or a placeholder inside a literal or
 * comment (`bind_in_literal`).
 */
export function listOutsideIn(sql: string, dialect: string, listNames: string[]): string | undefined {
  if (!listNames.length) return undefined;
  const tokens = sqlTokens(sql, dialect);
  if (!tokens) return undefined;
  const code = tokens.filter((t) => t.kind !== "comment");
  const byStart = new Map(code.map((token, index) => [token.start, index]));
  for (const match of sql.matchAll(BIND)) {
    const name = match[1]!;
    if (!listNames.includes(name)) continue;
    const index = byStart.get(match.index);
    if (index === undefined) continue;
    const placed = index >= 2 && isWord(code[index - 2], "IN") && isSymbol(code[index - 1], "(") && code[index + 1]?.kind === "word" && code[index + 1]!.text === name && isSymbol(code[index + 2], ")");
    if (!placed) return name;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// What changed since the last pull or apply
// ---------------------------------------------------------------------------

/** A query tool as the last pull or apply left it: its fields in the settled form (defaults and nulls left out). */
type BaselineTool = Partial<Record<(typeof QUERY_FIELDS)[number] | (typeof DERIVED_FIELDS)[number], unknown>>;

export interface QueryBaseline {
  written_at: string;
  /** "pull" or "apply": what left the queries as they are here. */
  by: string;
  tools: Record<string, BaselineTool>;
}

function settledTool(schema: PackageSchema, tool: Json): Json {
  const settled = settledForm(schema, schema.properties?.[TOOLS_SECTION], [tool]);
  return Array.isArray(settled) && isObject(settled[0]) ? settled[0] : tool;
}

function baselineOf(schema: PackageSchema, tool: Json): BaselineTool {
  const settled = settledTool(schema, tool);
  const out: BaselineTool = {};
  for (const key of [...QUERY_FIELDS, ...DERIVED_FIELDS]) if (settled[key] !== undefined) out[key] = settled[key];
  return out;
}

export async function readQueryBaseline(root: string): Promise<QueryBaseline | undefined> {
  const stored = await readJsonFile<QueryBaseline>(await statePath(root, BASELINE_FILE), parseJson);
  return stored && isObject(stored.tools) ? stored : undefined;
}

/**
 * Remember the query tools of a package the instance now holds as it is (an
 * export just pulled, or an import just applied). An applied query tool
 * without its query kept the instance's query, name and description, so those
 * stay as remembered before. Nothing is written where the schema does not
 * describe query tools.
 */
export async function rememberQueries(root: string, pkg: Json, schema: PackageSchema | null, by: "pull" | "apply", now: Date): Promise<void> {
  if (!schema || !schemaKnowsQueries(schema)) return;
  const previous = by === "apply" ? (await readQueryBaseline(root))?.tools : undefined;
  const tools: Record<string, BaselineTool> = {};
  for (const { slug, tool } of queryTools(pkg)) {
    const kept = previous?.[slug];
    tools[slug] = !isObject(tool[QUERY_FIELD]) && kept ? { ...baselineOf(schema, tool), ...pick(kept, QUERY_FIELDS) } : baselineOf(schema, tool);
  }
  const baseline: QueryBaseline = { written_at: now.toISOString(), by, tools };
  await writeState(root, BASELINE_FILE, `${stringifyJson(baseline, null, 2)}\n`);
}

function pick(tool: BaselineTool, keys: readonly (keyof BaselineTool)[]): BaselineTool {
  const out: BaselineTool = {};
  for (const key of keys) if (tool[key] !== undefined) out[key] = tool[key];
  return out;
}

const same = (a: unknown, b: unknown) => canonical(a ?? null) === canonical(b ?? null);

/** One query tool the package changes against the last pull or apply. */
export interface QueryChange {
  slug: string;
  index: number;
  /** True for a query tool the tenant did not hold. */
  created: boolean;
  /** Which of name, description and database_query differ. */
  fields: string[];
}

/** The query tools whose query, name or description differ from the last pull or apply; a tool without its query refers to the instance's as it is. */
export function queryChanges(pkg: Json, schema: PackageSchema, baseline: QueryBaseline): QueryChange[] {
  const out: QueryChange[] = [];
  for (const { slug, index, tool } of queryTools(pkg)) {
    if (!isObject(tool[QUERY_FIELD])) continue;
    const before = baseline.tools[slug];
    const now = baselineOf(schema, tool);
    if (!before) {
      out.push({ slug, index, created: true, fields: [...QUERY_FIELDS] });
      continue;
    }
    const fields = QUERY_FIELDS.filter((key) => !same(before[key], now[key]));
    if (fields.length) out.push({ slug, index, created: false, fields });
  }
  return out;
}

/**
 * validate's findings for the package's query tools: what the instance would
 * refuse in a query (errors), the query tools an apply would change, which a
 * person approves (warnings), and fields the instance ignores on
 * a query tool (warnings).
 */
export function checkQueryTools(disk: PackageOnDisk, schema: PackageSchema, baseline: QueryBaseline | undefined, connections?: QueryConnection[]): Finding[] {
  if (!schemaKnowsQueries(schema)) return [];
  const findings: Finding[] = [];
  for (const { slug, index, tool } of queryTools(disk.package)) {
    const query = tool[QUERY_FIELD];
    if (!isObject(query)) continue;
    for (const problem of queryProblems(query, schema)) {
      findings.push({
        code: problem.code,
        severity: "error",
        ...locate(disk, `/${TOOLS_SECTION}/${index}/${QUERY_FIELD}${problem.at ? `/${problem.at}` : ""}`),
        message: `Query tool "${slug}": ${problem.message}`,
      });
    }
    // Only where the SQL is the instance's to judge in full: a warning, since the instance's own check decides.
    const dialect = isObject(query.connection) && typeof query.connection.dialect === "string" ? query.connection.dialect : undefined;
    const write = schemaKnowsWrites(schema) && query.kind === "write";
    // Read-procedure refusals do not describe a procedure intentionally authored to write.
    const call = !write && typeof query.sql_text === "string" ? procedureCallProblem(query.sql_text, dialect) : undefined;
    if (call) {
      findings.push({
        code: call.code,
        severity: "warning",
        ...locate(disk, `/${TOOLS_SECTION}/${index}/${QUERY_FIELD}/${call.at}`),
        message: `Query tool "${slug}": ${call.message}`,
      });
    }
    const oracle = typeof query.sql_text === "string" ? oracleQueryProblem(query.sql_text, dialect, write) ?? citusQueryProblem(query.sql_text, dialect, write) : undefined;
    if (oracle) {
      findings.push({
        code: oracle.code,
        severity: "warning",
        ...locate(disk, `/${TOOLS_SECTION}/${index}/${QUERY_FIELD}/${oracle.at}`),
        message: `Query tool "${slug}": ${oracle.message} The instance refuses it when the query is saved (${oracle.code}).`,
      });
    }
    const connection = isObject(query.connection) ? query.connection : undefined;
    if (write && connections?.some(c => c.name === connection?.name && c.dialect === dialect && c.allows_writes === false)) {
      findings.push({
        code: "writes_not_allowed", severity: "warning",
        ...locate(disk, `/${TOOLS_SECTION}/${index}/${QUERY_FIELD}/connection`),
        message: `Write query tool "${slug}" names a connection that explicitly disallows writes: its calls and dry-run tests answer writes_not_allowed. A tenant Owner or Admin enables writes on the connection in the Admin; this flag never travels in a package.`,
      });
    }
  }
  if (!baseline) return findings;
  for (const change of queryChanges(disk.package, schema, baseline)) {
    const what = change.created
      ? `is new since the last ${baseline.by}: creating a query`
      : `changes its ${change.fields.map((f) => (f === QUERY_FIELD ? "query (database_query)" : f)).join(", ")} since the last ${baseline.by}: ` +
        `${change.fields.some((f) => f !== QUERY_FIELD) ? "a query tool's own name and description belong to the query, and changing one" : "changing a query"}`;
    findings.push({
      code: QUERY_CHANGED_CODE,
      severity: "warning",
      ...locate(disk, `/${TOOLS_SECTION}/${change.index}`),
      message:
        `Query tool "${change.slug}" ${what} needs database_connectors.manage (the tenant Owner or a superadmin in Tenant mode) and the person's approval. ` +
        `The import preview blocks a credential without that permission (${NEEDS_SUPERADMIN_CODE}). An agent's or skill's override of the tool's name, description or max_calls is no query change.`,
    });
  }
  for (const { slug, index, tool } of queryTools(disk.package)) {
    const before = baseline.tools[slug];
    if (!before) continue;
    const now = baselineOf(schema, tool);
    const edited = DERIVED_FIELDS.filter((key) => !same(before[key], now[key]));
    if (!edited.length) continue;
    findings.push({
      code: QUERY_FIELDS_IGNORED_CODE,
      severity: "warning",
      ...locate(disk, `/${TOOLS_SECTION}/${index}/${edited[0]}`),
      message: `Query tool "${slug}" changes its ${edited.join(" and ")}; the instance derives ${edited.length === 1 ? "it" : "them"} from the query's parameters and ignores the package's.`,
    });
  }
  return findings;
}

// ---------------------------------------------------------------------------
// What the instance offers this credential
// ---------------------------------------------------------------------------

/** The connector as the instance's capabilities describe it; a field it does not publish stays undefined. */
export interface ConnectorOffer {
  enabled?: boolean;
  /** The dialects whose queries it runs. */
  dialects?: string[];
  /** Whether this credential may create or change a query, as its manage permission allows. */
  may_write_queries?: boolean;
  /** The setting that switches the connector on. */
  setting?: string;
  /** Who writes queries, and where, in the instance's words. */
  queries_written_by?: string;
}

export function connectorOffer(caps: Record<string, unknown> | null | undefined): ConnectorOffer {
  const features = isObject(caps?.features) ? caps.features : {};
  const section = isObject(caps?.database_connector) ? caps.database_connector : {};
  return {
    ...(typeof features.database_connector_enabled === "boolean" ? { enabled: features.database_connector_enabled } : {}),
    ...(Array.isArray(section.dialects) ? { dialects: section.dialects.filter((d): d is string => typeof d === "string") } : {}),
    ...(typeof section.may_write_queries === "boolean" ? { may_write_queries: section.may_write_queries } : {}),
    ...(typeof section.setting === "string" ? { setting: section.setting } : {}),
    ...(typeof section.queries_written_by === "string" ? { queries_written_by: section.queries_written_by } : {}),
  };
}

const named = (slugs: string[]) => slugs.map((s) => `"${s}"`).join(", ");

/**
 * What apply says before it sends a package with query tools: a connector
 * switched off, a dialect the instance does not run, and query changes this
 * credential may not make, which stop the whole import.
 */
export function applyQueryNotes(pkg: Json, changes: QueryChange[], offer: ConnectorOffer): { warnings: string[]; data?: Record<string, unknown> } {
  const tools = queryTools(pkg);
  if (!tools.length) return { warnings: [] };
  const warnings: string[] = [];
  const setting = offer.setting ?? "its setting";
  if (offer.enabled === false) {
    warnings.push(
      `The package holds database query tools (${named(tools.map((t) => t.slug))}), and this instance has the database connector switched off (${setting}): ` +
        "the import may carry them, but no agent gets a database tool until its operator switches the connector on.",
    );
  } else if (offer.enabled && offer.dialects) {
    const unrun = tools.filter((t) => {
      const dialect = isObject(t.tool[QUERY_FIELD]) && isObject(t.tool[QUERY_FIELD].connection) ? t.tool[QUERY_FIELD].connection.dialect : undefined;
      return typeof dialect === "string" && !offer.dialects!.includes(dialect);
    });
    if (unrun.length) {
      warnings.push(
        `This instance runs ${offer.dialects.length ? `only ${offer.dialects.join(", ")} queries` : "no database queries"}; ${named(unrun.map((t) => t.slug))} ` +
          `${unrun.length === 1 ? "names" : "name"} another dialect, so no agent can call ${unrun.length === 1 ? "it" : "them"} here.`,
      );
    }
  }
  const slugs = changes.map((c) => c.slug);
  // While the connector is off the capability is false even for a caller holding manage; the preview still decides permission.
  if (slugs.length && offer.enabled !== false && offer.may_write_queries === false) {
    warnings.push(
      `This apply would ${changes.every((c) => c.created) ? "create" : "create or change"} the database quer${slugs.length === 1 ? "y" : "ies"} ${named(slugs)}, ` +
        `which this credential may not do (may_write_queries is false): the preview blocks ${slugs.length === 1 ? "it" : "them"}, and one blocked query stops the whole import. ` +
        (offer.queries_written_by ? `${offer.queries_written_by} ` : "") +
        "To apply the rest first, leave each such query as the instance holds it (restore the tool's entry as the last pull wrote it, or remove its database_query block).",
    );
  }
  return {
    warnings,
    data: {
      tools: tools.map((t) => t.slug),
      changed: changes.map((c) => ({ slug: c.slug, created: c.created, fields: c.fields })),
      connector_enabled: offer.enabled ?? null,
      dialects: offer.dialects ?? null,
      may_write_queries: offer.may_write_queries ?? null,
    },
  };
}

/** The hint under a preview that a query blocks: the whole import stops, and how to apply the rest. */
export function queryBlockedHint(files: string[]): string {
  const where = files.length ? ` in ${files.join(", ")}` : "";
  return (
    "A database query the import would create or change stops the whole import: nothing is applied while one blocks. " +
    "The blocker's hint names who this instance permits and where they apply it (with the manage gate, the tenant Owner may use a personal access token holding database_connectors.manage); after that, apply passes while the queries match. " +
    `To apply the other changes first, leave each blocked query as the instance holds it${where}: restore the tool's entry as the last pull wrote it, ` +
    "or remove its database_query block (the tool then keeps the instance's query, name and description), and apply again."
  );
}

/** Only the instance knows whether this import writes a query; local changes since pull are advisory. Older previews may omit the report. */
export function importWritesQueries(preview: Record<string, unknown>): boolean {
  const report = preview.database_queries;
  return isObject(report) && Array.isArray(report.would_write) && report.would_write.length > 0;
}
