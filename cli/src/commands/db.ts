import { isJsonNumber, numericArgument, parseJson, stringifyJson } from "../integer-json.js";
import { boolOption, CURSOR_OPTION, intOption, LIMIT_OPTION, listOption, pageOf, positional, stringOption, type CommandSpec, type Context } from "../command.js";
import { CavelonError, describesSolutionRestriction, ExitCode, usageError, validationError } from "../errors.js";
import { connectorOffer, isProcedureCall, queryTools } from "../database-queries.js";
import { requireSolution, validatePackage } from "./solution.js";
import { requireFeature } from "../features.js";
import { clip, keyValues, moreHint, table } from "../format.js";
import { callStable } from "../invoke.js";
import { cavelonCommand, fill } from "../printed.js";
import { isUuid } from "../session.js";
import { accessFor, requirePersonForIdentityChoice } from "../access.js";
import { databaseLimitRows, databaseLimitsText, type DatabaseTenantLimits } from "../database-limits.js";

/**
 * `cavelon db`: what the instance offers for database connections (its
 * dialects and the addresses it connects from), the tenant's connections,
 * saved queries and their runs, as a token may read them, and the two checks
 * the tenant Owner may run with a token: a connection test and a test run of
 * a saved query. Connection management is in db-connections.ts; a pull
 * writes the queries into the package, and apply writes their definitions under
 * the manage permission and the person's approval. Nothing here prints a password: the
 * instance never returns one.
 */

export interface Connection {
  id: string;
  name: string;
  dialect: string;
  host: string;
  port: number;
  database_name: string;
  username: string;
  password_set: boolean;
  password_changed_at: string;
  tls_mode: string;
  ca_certificate_pem?: string | null;
  ca_certificate_sha256?: string[];
  /** Per certificate of the uploaded CA bundle; an older instance publishes only the fingerprints. */
  ca_certificates?: CaCertificate[];
  auth_method?: string;
  kerberos_realm?: string | null;
  kerberos_principal?: string | null;
  kerberos_keytab_set?: boolean;
  follows_redirects?: boolean;
  ssh_tunnel?: { host: string; port: number; username: string; private_key_set?: boolean; authorized_keys_entry?: string | null } | null;
  statement_timeout_ms: number;
  is_enabled: boolean;
  /** Only where published; a person enables writes in the dashboard, never in a package. */
  allows_writes?: boolean;
  config_version: number;
  last_test_at?: string | null;
  last_test_outcome?: string | null;
  last_test_detail?: Record<string, unknown> | null;
  /** A superadmin's decision that queries run although the last test found write privileges (SQL Server). */
  write_privileges_acknowledged?: boolean;
  /** Why the connection's queries may not be enabled now (`code`, `message`); an older instance does not say. */
  query_enable_refusal?: Refusal | null;
  /** Why a stored-procedure query (SQL Server) may not be saved or run on it now; an older instance does not say. */
  procedure_call_refusal?: Refusal | null;
  query_count?: number;
  [key: string]: unknown;
}

interface Refusal {
  code?: string;
  message?: string;
}

/** A stored-procedure query whose procedure no longer passes the instance's definition check, as a passing connection test lists it. */
interface ProcedureFinding {
  query_id?: string;
  slug?: string;
  code?: string;
  message?: string;
}

interface CaCertificate {
  subject: string;
  issuer?: string;
  not_before?: string;
  not_after: string;
  sha256?: string;
}

interface InstanceOffer {
  runnable_dialects: string[];
  network: { egress_ips: string[]; connections_per_process: number; private_targets?: Array<{ cidr: string; ports: number[]; source: string; usable: boolean }> | null };
  kerberos_dialects?: string[];
  ssh_tunnels?: boolean;
  write_queries?: boolean;
  max_affected_rows_limit?: number;
  limits?: DatabaseTenantLimits | null;
}

export interface QueryParameter {
  name: string;
  source?: string;
  type?: string;
  description?: string;
  required?: boolean;
  /** A list of one to max_items values; an older instance publishes neither field. */
  list?: boolean | null;
  max_items?: number | null;
  [key: string]: unknown;
}

export interface Query {
  id: string;
  connection_id: string;
  connection_name: string;
  tool_definition_id: string;
  slug: string;
  name: string;
  description?: string | null;
  sql_text: string;
  parameters: QueryParameter[];
  params_json_schema?: Record<string, unknown> | null;
  max_rows: number;
  max_result_chars: number;
  allows_anonymous: boolean;
  is_enabled: boolean;
  version: number;
  kind?: string;
  max_affected_rows?: number;
  requires_confirmation?: boolean;
  max_calls?: number;
  [key: string]: unknown;
}

interface Run {
  id: string;
  created_at: string;
  source: string;
  outcome: string;
  error_code?: string | null;
  duration_ms?: number | null;
  row_count?: number | null;
  truncated: boolean;
  query_version: number;
  [key: string]: unknown;
}

/** Never fill response fields from a schema default: a missing value is not evidence. */
function reported(value: unknown): string | number | undefined {
  if (value === undefined) return undefined;
  if (value === null) return "unknown";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "bigint") return String(value);
  return typeof value === "string" || typeof value === "number" ? value : undefined;
}

const WRITE_EVIDENCE = ["kind", "dry_run", "rolled_back", "affected_rows", "committed", "surface", "redirect_hops", "redirect_target_class"] as const;
const NO_WRITE_RETRY = "Do not retry an ambiguous write outcome. Check the database for the change before anyone repeats it.";

interface TestStep {
  name: string;
  status: string;
  code?: string | null;
  driver_message?: string | null;
  detail?: Record<string, unknown>;
}

const FEATURE = "database_connector_enabled";
const DOCS_PAGE = "administration/database-connectors";

/** The connector's routes answer 404 while it is off: say so instead, where the instance publishes the switch. */
export const connectorOn = (ctx: Context) => requireFeature(ctx, FEATURE, "database_connector_disabled", "the database connector");

/** An answer of 403 with the permission it needs and who holds it, instead of the generic hint. */
export function withPermissionHint(error: unknown, hint: string): unknown {
  if (!(error instanceof CavelonError) || error.status !== 403 || describesSolutionRestriction(error.message)) return error;
  return new CavelonError(error.exitCode, {
    code: error.code,
    status: error.status,
    message: error.message,
    hint: `${hint} \`${cavelonCommand("whoami")}\` shows the token's role.`,
    docs: error.docs,
    details: error.details,
  });
}

/** The Owner (or a superadmin in the Admin) runs the checks, not every role that reads. */
const ownerOnly = (error: unknown, what: string) =>
  withPermissionHint(
    error,
    `${what} needs the tenant Owner's permission (database_connectors.test), or a superadmin in the Admin; the roles that read the connections do not hold it.`,
  );

/** Every read needs database_connectors.view, which the tenant roles that see tools hold. */
export const viewerOnly = (error: unknown) =>
  withPermissionHint(error, "Reading the database connector needs database_connectors.view, which the tenant roles that see tools hold, and a superadmin in Tenant mode.");

export async function read<T>(ctx: Context, path: string, what: string, query?: Record<string, string | string[] | undefined>): Promise<T> {
  await connectorOn(ctx);
  try {
    return await callStable<T>(ctx, "GET", path, what, { query });
  } catch (error) {
    throw viewerOnly(error);
  }
}

const listConnections = (ctx: Context) => read<Connection[]>(ctx, "/api/v1/database-connectors/connections", "database connections");

const listQueries = (ctx: Context, connectionId?: string) =>
  read<Query[]>(ctx, "/api/v1/database-connectors/queries", "database queries", { connection_id: connectionId });

/** A connection by its name or id. */
export async function resolveConnection(ctx: Context, ref: string): Promise<Connection> {
  const all = await listConnections(ctx);
  const hit = all.find((c) => c.id === ref.toLowerCase()) ?? all.find((c) => c.name === ref) ?? all.find((c) => c.name.toLowerCase() === ref.toLowerCase());
  if (hit) return hit;
  throw new CavelonError(ExitCode.failure, {
    code: "database_connection_not_found",
    message: `No database connection "${ref}" in this tenant.`,
    hint: `\`${cavelonCommand("db", "connections")}\` lists them${all.length ? ` (${all.map((c) => c.name).slice(0, 10).join(", ")})` : "; the tenant Owner creates one with db connections create or in the Admin"}.`,
  });
}

/** A saved query by its tool's slug or the query's id. */
export async function resolveQuery(ctx: Context, ref: string): Promise<Query> {
  await connectorOn(ctx);
  if (isUuid(ref)) {
    try {
      return await callStable<Query>(ctx, "GET", "/api/v1/database-connectors/queries/{query_id}", "database queries", { params: { query_id: [ref] } });
    } catch (error) {
      if (!(error instanceof CavelonError && error.status === 404)) throw viewerOnly(error);
    }
  }
  const all = await listQueries(ctx);
  const hit = all.find((q) => q.id === ref.toLowerCase()) ?? all.find((q) => q.slug === ref) ?? all.find((q) => q.slug.toLowerCase() === ref.toLowerCase());
  if (hit) return hit;
  throw new CavelonError(ExitCode.failure, {
    code: "database_query_not_found",
    message: `No database query "${ref}" in this tenant.`,
    hint: `\`${cavelonCommand("db", "queries")}\` lists them by the slug of their tool${all.length ? ` (${all.map((q) => q.slug).slice(0, 10).join(", ")})` : ""}.`,
  });
}

/** A connection without its CA certificate's text (its fingerprints and details stay), so a list stays short. */
export function connectionView(c: Connection): Record<string, unknown> {
  const { ca_certificate_pem: pem, password: _password, ...rest } = c;
  return { ...rest, ca_certificate_set: Boolean(pem) };
}

const DAY_MS = 86_400_000;
/** How long before a CA certificate expires the listing warns. */
const EXPIRY_WARNING_DAYS = 30;

const day = (iso: string) => iso.slice(0, 10);

/**
 * A warning per CA certificate that has expired or expires within 30 days:
 * from that day the connection's TLS check fails where it verifies the
 * server's certificate, and with it every query on the connection.
 */
function expiryWarnings(connections: Connection[], now: Date): string[] {
  const warnings: string[] = [];
  for (const c of connections) {
    for (const cert of c.ca_certificates ?? []) {
      const until = Date.parse(cert.not_after);
      if (Number.isNaN(until)) continue;
      const days = Math.floor((until - now.getTime()) / DAY_MS);
      if (days >= EXPIRY_WARNING_DAYS) continue;
      const when =
        until <= now.getTime()
          ? `expired on ${day(cert.not_after)}`
          : `expires on ${day(cert.not_after)} (in ${days === 0 ? "less than a day" : `${days} day${days === 1 ? "" : "s"}`})`;
      warnings.push(
        `The CA certificate "${cert.subject}" of the database connection "${c.name}" ${when}: from then its TLS check fails, and with it the connection's queries. ` +
          `A person replaces the CA certificate in the Admin under Settings › Security & access › Databases, then tests the connection again: ${cavelonCommand("db", "test", c.name)}`,
      );
    }
  }
  return warnings;
}

/** The CA lines of a listing: subject and expiry per certificate, or that only fingerprints are published. */
function caLines(connections: Connection[]): string[] {
  const lines: string[] = [];
  for (const c of connections) {
    if (c.ca_certificates?.length) {
      for (const cert of c.ca_certificates) lines.push(`${c.name}: ${cert.subject}, valid until ${day(cert.not_after)}`);
    } else if (!c.ca_certificates && c.ca_certificate_sha256?.length) {
      const n = c.ca_certificate_sha256.length;
      lines.push(`${c.name}: a CA is set (${n} certificate${n === 1 ? "" : "s"}); this instance does not publish their subject or expiry`);
    }
  }
  return lines.length ? ["", "", "CA certificates:", ...lines] : [];
}

function lastTest(c: Connection): string {
  if (!c.last_test_at) return "never";
  return `${c.last_test_outcome ?? "?"} (${c.last_test_at})`;
}

/** Who fills a parameter, as the editor says it. */
const filledBy = (p: QueryParameter) => (!p.source || p.source === "model" ? "model" : p.source);

/** A parameter's type as the editor says it: "list of string" for a list. */
const typeOf = (p: QueryParameter) => (p.list === true ? `list of ${p.type ?? "string"}` : (p.type ?? "string"));

function parameterRows(parameters: QueryParameter[]): Array<Record<string, unknown>> {
  return parameters.map((p) => ({
    name: p.name,
    filled_by: filledBy(p),
    type: typeOf(p),
    required: p.required === false ? "no" : "yes",
    constraints:
      ["max_items", "max_length", "pattern", "enum", "minimum", "maximum"]
        .filter((k) => p[k] !== undefined && p[k] !== null)
        .map((k) => `${k} ${stringifyJson(p[k])}`)
        .join(", ") || null,
    description: p.description || null,
  }));
}

/** The lines that send a reader to `explain` for each code a listing shows. */
function explainLine(codes: Array<string | null | undefined>): string {
  const distinct = [...new Set(codes.filter((c): c is string => Boolean(c)))];
  if (!distinct.length) return "";
  return `\n\nWhat a code means: ${cavelonCommand("explain", fill("code"))} (${distinct.slice(0, 8).join(", ")})`;
}

/** A connection and why the instance refuses something on it, as `name (code: message)`. */
const refusalOf = (name: string, refusal: Refusal) => `${name} (${refusal.code}${refusal.message ? `: ${clip(refusal.message, 200)}` : ""})`;

/** What a customer's firewall must let through, in a sentence; the text and the JSON say the same. */
function firewallSentence(offer: InstanceOffer): string {
  const { egress_ips: ips, connections_per_process: perProcess } = offer.network;
  const pool = `Each process of the instance that runs agents opens at most ${perProcess} connection${perProcess === 1 ? "" : "s"} per database connection.`;
  if (!ips.length) {
    return (
      "The instance's operator has named no addresses it connects from, so it does not say what to allowlist: " +
      `ask the operator before opening the database's firewall. ${pool}`
    );
  }
  const these = ips.length === 1 ? "this address" : "these addresses";
  return `Allow ${ips.join(", ")} through the database's firewall, on the database's port: the instance connects to a customer's database only from ${these}. ${pool}`;
}

export const dbInstance: CommandSpec = {
  name: "db instance",
  summary: "Database dialects, firewall addresses, write-query support and the tenant's caps and counts where published.",
  description:
    "Read it before a database connection is set up: a connection of a dialect the instance does not run can be saved, but\n" +
    "its test and queries answer unavailable, and the customer's database must let the instance's egress addresses in. An\n" +
    "instance older than this route says only its dialects, in its capabilities.\n" +
    "Published limits show current connection/query counts, effective caps, their source and the platform default; missing counts stay missing.",
  readOnly: true,
  idempotent: true,
  mcpTool: "db_instance",
  operations: ["GET /api/v1/database-connectors/instance"],
  examples: ["cavelon db instance", "cavelon db instance --json"],
  async run(ctx) {
    let offer: InstanceOffer;
    try {
      offer = await read<InstanceOffer>(ctx, "/api/v1/database-connectors/instance", "the database connector's dialects and network");
    } catch (error) {
      const unpublished = error instanceof CavelonError && (error.code === "operation_unavailable" || error.status === 404);
      if (!unpublished) throw error;
      // An instance older than the route still names its dialects in its capabilities.
      const dialects = connectorOffer(await (await ctx.contracts()).capabilities()).dialects;
      return {
        data: { published: false, runnable_dialects: dialects ?? null, network: null },
        text:
          "This instance does not publish which addresses it connects to databases from (it is older than that); its operator knows them." +
          (dialects ? `\nDialects it runs: ${dialects.join(", ") || "none"}` : ""),
      };
    }
    const firewall = firewallSentence(offer);
    const counts = databaseLimitRows(offer.limits);
    return {
      data: { published: true, ...offer, firewall },
      text: [
        keyValues([
          ["dialects", offer.runnable_dialects.join(", ") || "none"],
          ["egress_ips", offer.network.egress_ips.join(", ") || "none named"],
          ["connections_per_process", offer.network.connections_per_process],
          ["write_queries", reported(offer.write_queries)],
          ["max_affected_rows_limit", reported(offer.max_affected_rows_limit)],
          ["kerberos_dialects", offer.kerberos_dialects?.join(", ")],
          ["ssh_tunnels", reported(offer.ssh_tunnels)],
        ]),
        "",
        firewall,
        ...(counts.length ? ["", databaseLimitsText(counts)] : []),
        ...(offer.network.private_targets ? ["", "Private targets (managed by a platform operator in the Admin):", table(offer.network.private_targets, ["cidr", "ports", "source", "usable"]) || "none"] : []),
        ...(offer.runnable_dialects.length ? [] : ["", "This instance runs no database dialect: a connection can be saved, but its test and queries answer unavailable."]),
      ].join("\n"),
    };
  },
};

export const dbConnections: CommandSpec = {
  name: "db connections",
  summary: "The tenant's database connections: dialect, target, TLS mode, CA certificates, last test and query count; never a password.",
  description:
    "A token holding database_connectors.manage creates and changes connections; a person sets the password in the Admin.\n" +
    "allows_writes, when published, is read-only here: enabling writes remains a dashboard action. A package names a connection by\n" +
    "name and dialect, so the same name serves in every tenant and environment. A query tool is ready for agents only while\n" +
    "its connection is enabled and its last test passed; the tenant Owner runs the test with `cavelon db test <connection>`.\n" +
    `It warns of a CA certificate that has expired or expires within ${EXPIRY_WARNING_DAYS} days.`,
  readOnly: true,
  idempotent: true,
  mcpTool: "db_connections",
  operations: ["GET /api/v1/database-connectors/connections"],
  options: { limit: { ...LIMIT_OPTION, description: "Return at most n connections (default 50)." }, cursor: CURSOR_OPTION },
  examples: ["cavelon db connections", "cavelon db connections --json"],
  async run(ctx, input) {
    const limit = intOption(input, "limit", { min: 1, max: 500, fallback: 50 })!;
    const all = await listConnections(ctx);
    for (const warning of expiryWarnings(all, ctx.io.now())) ctx.warn(warning);
    const page = pageOf(all.map(connectionView), limit, stringOption(input, "cursor"));
    const rows = page.items.map((c) => {
      const conn = c as unknown as Connection;
      return {
        name: conn.name,
        dialect: conn.dialect,
        target: `${conn.host}:${conn.port}/${conn.database_name}`,
        tls: conn.tls_mode,
        enabled: conn.is_enabled ? "yes" : "no",
        ...(typeof conn.allows_writes === "boolean" ? { allows_writes: conn.allows_writes ? "yes" : "no" } : {}),
        last_test: lastTest(conn),
        queries: conn.query_count ?? null,
        id: conn.id,
      };
    });
    const untested = page.items.filter((c) => (c as unknown as Connection).last_test_outcome !== "ok").map((c) => String(c.name));
    const connections = page.items as unknown as Connection[];
    const refused = connections.filter((c) => c.query_enable_refusal?.code);
    const procedureRefused = connections.filter((c) => c.procedure_call_refusal?.code);
    return {
      data: page,
      text:
        (table(rows, ["name", "dialect", "target", "tls", "enabled", ...(rows.some(c => "allows_writes" in c) ? ["allows_writes"] : []), "last_test", "queries", "id"]) ||
          `No database connections. The tenant Owner creates one with db connections create or in the Admin (\`${cavelonCommand("docs", "get", DOCS_PAGE)}\` says who does what).`) +
        connections.filter(c => c.ssh_tunnel).map(c => `\n\n${c.name}: SSH bastion ${c.ssh_tunnel!.username}@${c.ssh_tunnel!.host}:${c.ssh_tunnel!.port}${c.ssh_tunnel!.authorized_keys_entry ? `\nInstall this exact authorized_keys entry on the bastion:\n${c.ssh_tunnel!.authorized_keys_entry}` : "\nA person sets its SSH key in the Admin."}`).join("") +
        caLines(connections).join("\n") +
        moreHint(page.next_cursor, cavelonCommand("db", "connections")) +
        (untested.length ? `\n\nNot tested successfully: ${untested.join(", ")}; its queries are not ready for agents. The Owner tests one with: ${cavelonCommand("db", "test", fill("connection"))}` : "") +
        (refused.length ? `\n\nQueries cannot be enabled on: ${refused.map((c) => refusalOf(c.name, c.query_enable_refusal!)).join("; ")}` : "") +
        (procedureRefused.length
          ? `\n\nStored-procedure queries (EXEC) cannot be saved or run on: ${procedureRefused.map((c) => refusalOf(c.name, c.procedure_call_refusal!)).join("; ")}`
          : "") +
        explainLine([...refused.map((c) => c.query_enable_refusal!.code), ...procedureRefused.map((c) => c.procedure_call_refusal!.code)]),
    };
  },
};

export const dbQueries: CommandSpec = {
  name: "db queries",
  summary: "The tenant's saved database queries by tool slug; with a query, its SQL, parameters and limits.",
  description:
    "Each saved query is one agent tool (tool_type database_query). The tenant Owner or a superadmin in Tenant mode writes\n" +
    "it with database_connectors.manage: in the Admin or through apply with a personal access token and the person's approval.\n" +
    "`cavelon pull` writes its definition into the package's tools. A parameter filled by end_user.* comes from the signed-in visitor, never from\n" +
    "the model. Where published, kind is read or write; write settings are max_affected_rows, requires_confirmation and max_calls.\n" +
    "Without a query: one line per query. With one (its tool's slug or the query's id): the whole query.",
  readOnly: true,
  idempotent: true,
  mcpTool: "db_queries",
  operationModes: {
    "the query list": ["GET /api/v1/database-connectors/queries"],
    "the list for a connection or a query by slug": ["GET /api/v1/database-connectors/queries", "GET /api/v1/database-connectors/connections"],
    "a query by id": ["GET /api/v1/database-connectors/queries/{query_id}", "GET /api/v1/database-connectors/connections"],
  },
  positionals: [{ name: "query", description: "A query's tool slug or id: show it in full." }],
  options: {
    connection: { type: "string", value: "<connection>", description: "Only the queries of this connection (name or id)." },
    limit: { ...LIMIT_OPTION, description: "Return at most n queries (default 50)." },
    cursor: CURSOR_OPTION,
  },
  examples: ["cavelon db queries", "cavelon db queries --connection shop-db", "cavelon db queries order_status --json"],
  async run(ctx, input) {
    const ref = positional(input, "query");
    if (ref) {
      const q = await resolveQuery(ctx, ref);
      const connection = (await listConnections(ctx)).find((c) => c.id === q.connection_id);
      const procedure = q.kind !== "write" && isProcedureCall(q.sql_text, connection?.dialect);
      const refusal = procedure ? connection?.procedure_call_refusal : undefined;
      const text = [
        keyValues([
          ["query", `${q.slug} (${q.name})`],
          ["connection", q.connection_name],
          ["description", q.description ? clip(q.description, 300) : undefined],
          ["kind", reported(q.kind)],
          ["limits", `max_rows ${q.max_rows}, max_result_chars ${q.max_result_chars}${typeof q.max_affected_rows === "number" ? `, max_affected_rows ${q.max_affected_rows}` : ""}`],
          ["requires_confirmation", reported(q.requires_confirmation)],
          ["max_calls", reported(q.max_calls)],
          ["anonymous", q.allows_anonymous ? "visitors may call it without signing in" : "a signed-in visitor only"],
          ["enabled", q.is_enabled ? "yes" : "no"],
          ["version", q.version],
          ["id", q.id],
        ]),
        "",
        "SQL:",
        q.sql_text,
        "",
        ...(procedure
          ? [
              "It calls a stored procedure: the model gets its first result set. It runs only while the connection's last test found no write privileges,",
              "and the instance reads the procedure's definition at every save, enable and test run and refuses one that writes.",
              ...(refusal?.code ? [`Not now on ${connection!.name}: ${refusal.code}${refusal.message ? ` (${clip(refusal.message, 200)})` : ""}`] : []),
              "",
            ]
          : []),
        q.parameters.length ? table(parameterRows(q.parameters), ["name", "filled_by", "type", "required", "constraints", "description"]) : "No parameters.",
        "",
        `Its runs (no values, no rows): ${cavelonCommand("db", "runs", q.slug)}`,
      ].join("\n");
      return { data: q, text: text + explainLine([refusal?.code]) };
    }
    const connectionRef = stringOption(input, "connection");
    const connection = connectionRef ? await resolveConnection(ctx, connectionRef) : undefined;
    const limit = intOption(input, "limit", { min: 1, max: 500, fallback: 50 })!;
    // The SQL is the whole query; a listing names each one, and the query itself shows its SQL.
    const all = (await listQueries(ctx, connection?.id)).map(({ sql_text: sql, params_json_schema: _schema, ...q }) => ({ ...q, sql_chars: sql.length }));
    const page = pageOf(all, limit, stringOption(input, "cursor"));
    const rows = page.items.map((q) => ({
      slug: q.slug,
      name: q.name,
      connection: q.connection_name,
      kind: q.kind ?? null,
      parameters: q.parameters.map((p) => (filledBy(p) === "model" ? p.name : `${p.name} (${filledBy(p)})`)).join(", ") || null,
      max_rows: q.max_rows,
      anonymous: q.allows_anonymous ? "yes" : "no",
      enabled: q.is_enabled ? "yes" : "no",
      version: q.version,
    }));
    return {
      data: page,
      text:
        (table(rows, ["slug", "name", "connection", ...(page.items.some(q => q.kind !== undefined) ? ["kind"] : []), "parameters", "max_rows", "anonymous", "enabled", "version"], 60) || "No database queries.") +
        moreHint(page.next_cursor, cavelonCommand("db", "queries")) +
        (rows.length ? `\n\nOne query in full: ${cavelonCommand("db", "queries", fill("slug"))}` : ""),
    };
  },
};

export const dbRuns: CommandSpec = {
  name: "db runs",
  summary: "A saved query's runs: outcome, counts and published write evidence (kind, affected_rows, committed, dry_run); never values or rows.",
  description:
    "Every run leaves this evidence, an agent's call and a test run alike; the instance keeps no parameter value, row or SQL.\n" +
    "`cavelon explain <code>` says what an error code means and how to fix it.",
  readOnly: true,
  idempotent: true,
  mcpTool: "db_runs",
  operations: ["GET /api/v1/database-connectors/queries/{query_id}/runs"],
  positionals: [{ name: "query", description: "The query's tool slug or id.", required: true }],
  options: {
    limit: { ...LIMIT_OPTION, description: "Return at most n runs (default 20, at most 200)." },
    cursor: CURSOR_OPTION,
  },
  examples: ["cavelon db runs order_status", "cavelon db runs order_status --limit 50 --json"],
  async run(ctx, input) {
    const q = await resolveQuery(ctx, positional(input, "query")!);
    const limit = intOption(input, "limit", { min: 1, max: 200, fallback: 20 })!;
    const cursor = stringOption(input, "cursor");
    const offset = cursor === undefined ? 0 : numericArgument(cursor);
    if ((typeof offset !== "bigint" && !Number.isInteger(offset)) || offset < 0) throw usageError(`--cursor "${cursor}" is not a cursor from a previous page.`);
    const page = await callStable<{ items: Run[]; next_offset?: number | bigint | null }>(ctx, "GET", "/api/v1/database-connectors/queries/{query_id}/runs", "database query runs", {
      params: { query_id: [q.id] },
      query: { limit, offset },
    }).catch((error: unknown) => {
      throw viewerOnly(error);
    });
    const items = page.items ?? [];
    const next = isJsonNumber(page.next_offset) ? String(page.next_offset) : null;
    const rows = items.map((r) => ({
      at: r.created_at,
      source: r.source,
      outcome: r.outcome,
      error_code: r.error_code ?? null,
      duration_ms: r.duration_ms ?? null,
      rows: r.row_count ?? null,
      truncated: r.truncated ? "yes" : null,
      version: r.query_version,
      ...Object.fromEntries(WRITE_EVIDENCE.filter(k => k !== "rolled_back").map(k => [k, reported(r[k]) ?? null])),
    }));
    return {
      data: { query: { id: q.id, slug: q.slug, version: q.version }, items, next_cursor: next },
      text:
        (table(rows, ["at", "source", "outcome", "error_code", "duration_ms", "rows", ...WRITE_EVIDENCE.filter(k => k !== "rolled_back" && items.some(r => r[k] !== undefined)), "truncated", "version"]) || `No runs of ${q.slug} yet.`) +
        moreHint(next, cavelonCommand("db", "runs", q.slug)) +
        explainLine(items.map((r) => r.error_code)) +
        (items.some(r => r.error_code === "write_outcome_unknown") ? `\n\n${NO_WRITE_RETRY}` : ""),
    };
  },
};

export const dbTest: CommandSpec = {
  name: "db test",
  summary: "Test a database connection step by step (DNS, policy, TCP, TLS, login, SELECT 1, version, write privileges); exit 3 when a step fails.",
  description:
    "Needs the tenant Owner's permission (database_connectors.test). The result becomes the connection's last test: a query tool\n" +
    "is ready for agents only while it passed, and a package's query needs a tested connection of its name to import. A failed\n" +
    "step names its code; `cavelon explain <code>` says how to fix it. A finding under write_privileges means the database user\n" +
    "can write: ask the database administrator for a read-only user. On SQL Server, which has no read-only transaction, the\n" +
    "connection's queries then do not run (write_privileges_unacknowledged) until its login may only read or a superadmin\n" +
    "acknowledges the write privileges in the Admin; a stored-procedure query (EXEC) runs only on a login the test found\n" +
    "without write privileges, acknowledged or not. A passing test on SQL Server also reads again the procedure each\n" +
    "stored-procedure query calls, and lists those that no longer pass the instance's check (procedure_findings); they stay\n" +
    "as they are, and their next save or enable is refused until the procedure only reads again.",
  readOnly: false,
  idempotent: true,
  mcpEffect: "Runs the connection test on the instance and stores its outcome as the connection's last test; changes no setting.",
  mcpTool: "db_test",
  operations: ["POST /api/v1/database-connectors/connections/{connection_id}/test"],
  positionals: [{ name: "connection", description: "The connection's name or id.", required: true }],
  examples: ["cavelon db test shop-db", "cavelon db test shop-db --json"],
  async run(ctx, input) {
    const connection = await resolveConnection(ctx, positional(input, "connection")!);
    let result: {
      outcome: string;
      steps: TestStep[];
      server_version?: string | null;
      write_privileges?: Record<string, unknown> | null;
      duration_ms: number;
      tested_at: string;
      /** An older instance does not publish it. */
      procedure_findings?: ProcedureFinding[];
    };
    try {
      result = await callStable(ctx, "POST", "/api/v1/database-connectors/connections/{connection_id}/test", "testing database connections", {
        params: { connection_id: [connection.id] },
        timeoutMs: 90_000,
      });
    } catch (error) {
      throw ownerOnly(error, "A connection test");
    }
    const ok = result.outcome === "ok";
    const steps = (result.steps ?? []).map((s) => ({ step: s.name, status: s.status, code: s.code ?? null,
      engine: s.detail?.engine ?? null, private_target_id: s.detail?.private_target_id ?? null,
      redirects: s.detail?.redirects === undefined ? null : clip(stringifyJson(s.detail.redirects), 300),
      message: s.driver_message ? clip(s.driver_message, 160) : null }));
    const findings = (Array.isArray(result.procedure_findings) ? result.procedure_findings : []).map((f) => ({
      query: f.slug ?? f.query_id ?? "?",
      code: f.code ?? null,
      message: f.message ? clip(f.message, 200) : null,
    }));
    if (findings.length) {
      ctx.warn(
        `The test passed, but the procedure of ${findings.length === 1 ? "one stored-procedure query" : `${findings.length} stored-procedure queries`} ` +
          `(${findings.map((f) => f.query).join(", ")}) no longer passes the instance's check: ${findings.length === 1 ? "it stays" : "they stay"} as ${findings.length === 1 ? "it is" : "they are"}, ` +
          "and a save or enable is refused until the procedure only reads again.",
      );
    }
    const text = [
      `Connection "${connection.name}" (${connection.dialect}): ${ok ? "test passed" : `test failed (${result.outcome})`}, ${result.duration_ms} ms.`,
      table(steps, ["step", "status", "code", ...["engine", "private_target_id", "redirects"].filter(k => steps.some(s => s[k as keyof typeof s] !== null)), ...(steps.some((s) => s.message) ? ["message"] : [])], 80),
      ...(result.server_version ? [`server: ${result.server_version}`] : []),
      ...(result.write_privileges ? [`write privileges: ${clip(stringifyJson(result.write_privileges), 300)}`] : []),
      ...(findings.length
        ? ["", "Stored-procedure queries whose procedure no longer passes (they stay as they are; a save or enable is refused):", table(findings, ["query", "code", "message"], 80)]
        : []),
    ].join("\n");
    return {
      data: { connection: { id: connection.id, name: connection.name, dialect: connection.dialect }, ...result },
      text: text + explainLine([...steps.filter((s) => s.code && s.status !== "ok").map((s) => s.code), ...findings.map((f) => f.code)]),
      exitCode: ok ? ExitCode.ok : ExitCode.validation,
    };
  },
};

/** The instance's refusals of a run before it starts, with the step that lifts each. */
const RUN_REFUSAL_STEPS: Record<string, (query: Pick<Query, "connection_name">) => string> = {
  database_connection_untested: (q) => `The tenant Owner tests the connection first: ${cavelonCommand("db", "test", q.connection_name)}`,
  write_privileges_block_procedure: (q) =>
    `The connection's login needs to lose its write privileges (a database administrator's change), then the tenant Owner tests it again: ${cavelonCommand("db", "test", q.connection_name)}`,
  procedure_definition_unreadable: () => "The connection's login needs VIEW DEFINITION on the procedure, and the procedure must not be created WITH ENCRYPTION.",
  procedure_definition_writes: () => "The procedure must only read (temporary tables and table variables are fine), or a superadmin writes the query as a SELECT.",
};

/** A refused run (409) with the step that lifts the refusal and where its code is explained. */
function refusedRun(error: unknown, query: Pick<Query, "connection_name">): unknown {
  if (!(error instanceof CavelonError) || error.status !== 409) return error;
  const step = RUN_REFUSAL_STEPS[error.code];
  return new CavelonError(error.exitCode, {
    code: error.code,
    status: error.status,
    message: error.message,
    hint: [error.hint, step?.(query), `\`${cavelonCommand("explain", error.code)}\` says more.`].filter(Boolean).join(" "),
    docs: error.docs,
    details: error.details,
  });
}

/** A value given as text, as the parameter's type binds it. */
function typed(parameter: QueryParameter | undefined, raw: string): unknown {
  const type = parameter?.type ?? "string";
  if (type === "integer" || type === "number") {
    const value = numericArgument(raw);
    if (typeof value === "bigint") return value;
    if (raw.trim() === "" || !Number.isFinite(value) || (type === "integer" && !Number.isInteger(value))) {
      throw usageError(`--value ${parameter!.name}: "${raw}" is not ${type === "integer" ? "an integer" : "a number"}.`);
    }
    return value;
  }
  if (type === "boolean") {
    if (raw === "true" || raw === "false") return raw === "true";
    throw usageError(`--value ${parameter!.name}: "${raw}" is not true or false.`);
  }
  return raw;
}

/**
 * A list parameter's value: a JSON array of one to max_items items of its type.
 * The kit checks the shape; the instance checks each item against the
 * parameter's constraints. A refusal names an item's position, never its value.
 */
function listValue(parameter: QueryParameter, raw: string): unknown[] {
  const type = parameter.type ?? "string";
  const at = `--value ${parameter.name}`;
  let items: unknown;
  try {
    items = parseJson(raw);
  } catch {
    items = undefined;
  }
  if (!Array.isArray(items)) {
    const example = type === "integer" || type === "number" ? "[4711,4712]" : type === "date" ? '["2026-10-01","2026-10-02"]' : '["A-10023","A-10024"]';
    throw usageError(`${at}: a list parameter takes a JSON array of ${type} values.`, `Give it as ${parameter.name}=${example}, quoted for your shell.`);
  }
  if (!items.length) throw usageError(`${at}: must hold at least 1 item.`);
  if (typeof parameter.max_items === "number" && items.length > parameter.max_items) throw usageError(`${at}: must hold at most ${parameter.max_items} items.`);
  items.forEach((item, index) => {
    const fits =
      type === "integer" ? typeof item === "bigint" || Number.isInteger(item) :
      type === "number" ? isJsonNumber(item) : typeof item === "string";
    if (!fits) throw usageError(`${at}: item ${index + 1} ${item === null ? "is empty" : `is not ${type === "integer" ? "an integer" : type === "number" ? "a number" : type === "date" ? "a date (YYYY-MM-DD) string" : "a string"}`}.`);
  });
  return items;
}

/** The test run's values: one `name=value` per parameter, context parameters included. */
function runValues(query: Pick<Query, "slug" | "parameters">, given: string[]): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const pair of given) {
    const at = pair.indexOf("=");
    if (at <= 0) throw usageError(`--value takes name=value, got "${pair}".`);
    const name = pair.slice(0, at);
    const parameter = query.parameters.find((p) => p.name === name);
    if (!parameter) {
      throw usageError(
        `${query.slug} has no parameter "${name}".`,
        `Its parameters: ${query.parameters.map((p) => `${p.name} (${filledBy(p)}, ${typeOf(p)})`).join(", ") || "none"}.`,
      );
    }
    values[name] = parameter.list === true ? listValue(parameter, pair.slice(at + 1)) : typed(parameter, pair.slice(at + 1));
  }
  return values;
}

const ROWS_SHOWN = 20;

export const dbTestRun: CommandSpec = {
  name: "db test-run",
  summary: "Test a saved query, or validate and test unsaved package SQL with --draft; show model output and rows.",
  description:
    "With --draft, reads the tool slug from package/, validates first and tests without saving or applying. Needs\n" +
    "database_connectors.manage with the Owner's personal access token or the Admin; an API key cannot run a draft.\n" +
    "Needs the tenant Owner's permission (database_connectors.test); it reads the customer's own data. Give each parameter\n" +
    "with --value name=value, those the platform fills from the signed-in visitor (end_user.*) too: that is how an\n" +
    "identity-scoped query is checked for one customer. A list parameter takes a JSON array (--value 'skus=[\"X-1\",\"X-2\"]'),\n" +
    "one to max_items items of its type; the instance checks each item and names a refused one by position, never its value.\n" +
    "The instance records the run (counts only; a list by its item count) and audits it with your\n" +
    "name. Where the instance publishes the matching needs_a_person_when restriction, the kit refuses an API key on an\n" +
    "end_user.* query before sending (exit 5): a person tests it in the Admin or with their personal access token. Ordinary queries\n" +
    "can use an API key that has access to the test operation. On an older instance that omits the restriction, the server decides.\n" +
    "The rows come back once and are never stored. A failed run names its code; `cavelon explain <code>` says more.\n" +
    "A write query's test is a dry run that rolls back; it still needs the connection to allow writes. The result reports\n" +
    "kind, dry_run, rolled_back, affected_rows and committed only where published; an omitted value stays unknown. Never\n" +
    "retry an ambiguous write outcome. A read stored-procedure query (SQL Server) shows the procedure's first result set; the instance refuses its run (exit 4)\n" +
    "while the connection's last test found write privileges or the procedure's definition writes or cannot be read, and\n" +
    "a run whose procedure ended the connector's transaction comes back with a notice saying so and whether the query was\n" +
    "switched off.",
  readOnly: false,
  idempotent: true,
  mcpEffect: "Tests a saved query or unsaved package definition once on the instance; writes are dry runs that roll back. The instance keeps audit evidence and changes no setting or saved query. Never retry an ambiguous write outcome.",
  mcpTool: "db_test_run",
  operationModes: {
    "a saved query": ["POST /api/v1/database-connectors/queries/{query_id}/test-run"],
    "a draft query": ["POST /api/v1/database-connectors/queries/test-run"],
  },
  positionals: [{ name: "query", description: "The query's tool slug or id.", required: true }],
  options: {
    draft: { type: "boolean", description: "Validate package/ and test its unsaved query definition before apply (database_connectors.manage)." },
    value: { type: "string", multiple: true, value: "<name=value>", description: "One parameter's value, typed as the parameter's type; a list parameter's is a JSON array." },
    rows: { type: "string", value: "<n>", description: `Show at most n rows in the text (default ${ROWS_SHOWN}); --json carries what the instance returned.` },
  },
  examples: [
    "cavelon db test-run order_status --draft --value order_no=A-10023 --value email=ada@example.com",
    "cavelon db test-run order_status --value order_no=A-10023 --value email=ada@example.com",
    "cavelon db test-run stock --value sku=4711 --json",
    `cavelon db test-run stock_of_skus --value 'skus=["X-1","X-2"]'`,
  ],
  async run(ctx, input) {
    const draft = boolOption(input, "draft");
    const ref = positional(input, "query")!;
    const local = draft ? await draftQuery(ctx, ref) : undefined;
    const query = local?.query ?? await resolveQuery(ctx, ref);
    if (!draft && query.parameters.some(p => p.source?.startsWith("end_user."))) {
      requirePersonForIdentityChoice(await accessFor(await ctx.client()), "POST /api/v1/database-connectors/queries/{query_id}/test-run", "test a query with end_user.* parameters");
    }
    const values = runValues(query, listOption(input, "value"));
    const shown = intOption(input, "rows", { min: 0, max: 500, fallback: ROWS_SHOWN })!;
    let result: {
      outcome: string;
      error_code?: string | null;
      sqlstate?: string | null;
      model_text: string;
      columns?: string[];
      rows?: unknown[][];
      row_count?: number;
      returned_rows?: number;
      truncated?: boolean;
      duration_ms: number;
      run_id?: string | null;
      /** What the code alone does not say (a procedure ended the transaction); an older instance does not publish it. */
      notice?: string | null;
      kind?: string;
      dry_run?: boolean;
      rolled_back?: boolean;
      affected_rows?: number | null;
      committed?: boolean | null;
      surface?: string | null;
      redirect_hops?: number | null;
      redirect_target_class?: string | null;
    };
    try {
      result = await callStable(ctx, "POST", draft ? "/api/v1/database-connectors/queries/test-run" : "/api/v1/database-connectors/queries/{query_id}/test-run", "test runs of database queries", {
        params: draft ? undefined : { query_id: [query.id!] },
        body: { ...local?.body, values },
        timeoutMs: 90_000,
      });
    } catch (error) {
      if (query.kind === "write" && error instanceof CavelonError && (error.code === "network_error" || error.code === "request_timeout")) {
        throw new CavelonError(error.exitCode, { code: error.code, status: error.status, message: error.message, hint: NO_WRITE_RETRY, docs: error.docs, details: error.details });
      }
      throw refusedRun(draft ? withPermissionHint(error, "A draft query test needs database_connectors.manage with the tenant Owner's personal access token or the Admin; an API key cannot run it.") : ownerOnly(error, "A test run"), query);
    }
    const ok = result.outcome === "ok" && !result.error_code;
    const columns = result.columns ?? [];
    const rows = (result.rows ?? []).slice(0, shown).map((row) => Object.fromEntries(columns.map((c, i) => [c, row[i] === null || typeof row[i] !== "object" ? row[i] : stringifyJson(row[i])])));
    const more = (result.rows?.length ?? 0) - rows.length;
    const text = [
      keyValues([
        ["query", `${query.slug} (${draft ? "unsaved draft" : `version ${query.version}`})`],
        ["outcome", result.error_code ? `${result.outcome} (${result.error_code}${result.sqlstate ? `, SQLSTATE ${result.sqlstate}` : ""})` : result.outcome],
        ["rows", ok ? `${result.returned_rows ?? rows.length} returned of ${result.row_count ?? "?"}${result.truncated ? ", truncated for the model" : ""}` : undefined],
        ["duration_ms", result.duration_ms],
        ["notice", result.notice || undefined],
        ...WRITE_EVIDENCE.map(k => [k, reported(result[k])] as [string, string | number | undefined]),
      ]),
      "",
      "What the model sees:",
      clip(result.model_text, 2000),
      ...(rows.length ? ["", table(rows, columns, 40)] : []),
      ...(more > 0 ? [`… ${more} more rows (--rows, or --json).`] : []),
    ].join("\n");
    return {
      data: { query: { ...(draft ? { draft: true } : { id: query.id, version: query.version }), slug: query.slug }, ...result },
      text: text + explainLine([result.error_code]) + (result.error_code === "write_outcome_unknown" ? `\n\n${NO_WRITE_RETRY}` : ""),
      exitCode: ok ? ExitCode.ok : ExitCode.validation,
    };
  },
};

async function draftQuery(ctx: Context, ref: string): Promise<{
  query: Pick<Query, "slug" | "parameters" | "kind" | "connection_name"> & Partial<Pick<Query, "id" | "version">>;
  body: Record<string, unknown>;
}> {
  await connectorOn(ctx);
  const access = await accessFor(await ctx.client());
  if (access?.kind === "api_key") throw new CavelonError(ExitCode.needsAction, {
    code: "key_needs_a_person", message: "An API key cannot test an unsaved database query. Nothing was sent.",
    hint: "Use the tenant Owner's personal access token with database_connectors.manage, or test the draft in the Admin.",
  });
  const project = requireSolution(await ctx.session());
  const { disk, findings } = await validatePackage(ctx, project, false);
  const errors = findings.filter(f => f.severity === "error");
  if (errors.length) throw validationError("The package has validation errors; the draft was not run.", { findings: errors }, "Run cavelon validate and fix the named fields first.");
  for (const finding of findings.filter(f => f.severity === "warning")) ctx.warn(`${finding.code}: ${finding.message}`);
  const tool = queryTools(disk.package).find(t => t.slug === ref);
  if (!tool) throw usageError(`No database query tool "${ref}" in package/.`, "--draft takes the package tool's slug, not a saved query id.");
  const definition = tool.tool.database_query as Record<string, unknown>;
  const target = definition.connection as { name: string; dialect: string };
  const connection = await resolveConnection(ctx, target.name);
  if (connection.dialect !== target.dialect) throw validationError(`Connection "${target.name}" uses ${connection.dialect}, but the draft names ${target.dialect}.`);
  const body: Record<string, unknown> = { connection_id: connection.id, slug: tool.slug };
  for (const field of ["sql_text", "parameters", "max_rows", "max_result_chars", "kind", "max_affected_rows"]) {
    if (definition[field] !== undefined) body[field] = definition[field];
  }
  return { query: { slug: tool.slug, connection_name: connection.name, parameters: (definition.parameters ?? []) as QueryParameter[], kind: definition.kind as string | undefined }, body };
}
