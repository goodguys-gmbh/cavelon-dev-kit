import {
  boolOption,
  CURSOR_OPTION,
  intOption,
  LIMIT_OPTION,
  pageOf,
  positional,
  stringOption,
  type CommandSpec,
  type Context,
} from "../command.js";
import { refuseForAgent } from "../agent-env.js";
import { confirmation, confirmGiven, PERSON_CONFIRMS_HELP } from "../confirm-token.js";
import { CavelonError, ExitCode, usageError, validationError } from "../errors.js";
import { clip, keyValues, moreHint, table } from "../format.js";
import { callOperation, callStable, callStableResult, workflowOperation } from "../invoke.js";
import { readAll } from "../io.js";
import { schemaErrors } from "../openapi.js";
import { readPrincipal } from "../principal.js";
import { accessOf, principalOf, withheldRefusal } from "../access.js";
import {
  permissionsNamed,
  SECRETS_IN_ADMIN,
  SECRETS_PERMISSIONS,
  secretsInAdminOnly,
  secretsPermissionMissing,
  variablesPermissionMissing,
} from "../secret-access.js";
import { readHidden } from "../prompt.js";
import { readPackage } from "../package-files.js";
import { requireToken, type Session } from "../session.js";
import { cavelonCommand, fill, printedCommand } from "../printed.js";

/**
 * Tenant variables (`{{var:…}}`) and secrets (`{{secret:…}}`), one name at a
 * time. A variable is plain text the agent may
 * read and set. A secret's value is written by a person and never read back:
 * `secrets set` reads it from the terminal or standard input, never from an
 * argument, and is no MCP tool; a tenant API key is refused before anything
 * is sent, as the instance would refuse it.
 */

export const ENV_OPTION = { type: "string" as const, value: "<name>", description: "Act in the tenant that env/<name>.yaml names." };
const CONFIRM_OPTION = {
  type: "boolean" as const,
  mcpToken: true,
  description: "Delete it; without this nothing is deleted.",
};
/** Key and token values start like this; they belong in a secret, never in a variable or an argument. */
const TOKEN_PREFIXES = ["cbp_", "cvpat_"];
/** A variable's value in a list is cut here; `variables get` returns it whole. */
const LIST_VALUE_CHARS = 200;
const VARIABLE_PATH = "/api/v1/variables/{name}";

interface Variable {
  name: string;
  value: string;
  source?: string | null;
}

interface SecretStatus {
  name: string;
  status: "set" | "not_set";
  changed_at?: string | null;
  declared?: boolean;
  description?: string | null;
}


/**
 * The command a person runs to set a secret; the value is typed or piped,
 * never part of it. `env` names the env a stored preview acted in (null: none)
 * rather than this command's.
 */
export function secretSetCommand(name: string, env?: string | null): string {
  return printedCommand(["secrets", "set", name], { env });
}

/**
 * How a person sets a secret, as a next step names it: the command they run
 * in their own terminal, or the Admin page where the instance lets no token
 * set it (`secretsInAdminOnly`, `secretsSetInAdmin`).
 */
export function secretStep(name: string, inAdmin: boolean, env?: string | null): string {
  return inAdmin ? `${SECRETS_IN_ADMIN} (${name})` : secretSetCommand(name, env);
}

/** Whether a person sets this tenant's secrets only in the Admin, as the credential's principal says; false where it cannot be asked. */
export async function secretsSetInAdmin(ctx: Context): Promise<boolean> {
  return secretsInAdminOnly(await ctx.client().then(principalOf, () => undefined)) === true;
}

export function variableSetCommand(name: string, env?: string | null): string {
  return printedCommand(["variables", "set", name, fill("value")], { env });
}

/** Check a name against the schema the instance publishes for the route's `name`, before anything is sent or asked. */
async function checkName(ctx: Context, method: string, template: string, what: string, name: string, options?: { refresh?: boolean }) {
  const contract = await workflowOperation(ctx, method, template, what, options);
  const { doc, op } = contract;
  const param = op.parameters.find((p) => p.name === "name");
  if (!doc || !param?.schema) return contract;
  const errors = schemaErrors(doc, param.schema, name);
  if (errors.length) {
    throw validationError(
      `"${name}" is not a name this instance accepts: ${errors.map((e) => e.replace("(body) ", "")).join("; ")}.`,
      { name, schema: param.schema },
      param.description,
    );
  }
  return contract;
}

function notFound(error: unknown): boolean {
  return error instanceof CavelonError && error.status === 404;
}

// ---------------------------------------------------------------------------
// variables
// ---------------------------------------------------------------------------

async function readVariable(ctx: Context, name: string): Promise<(Variable & { etag?: string }) | undefined> {
  try {
    const result = await callStableResult(ctx, "GET", VARIABLE_PATH, "tenant variables", { params: { name: [name] } });
    return { ...(result.data as Variable), etag: result.headers?.get("etag") ?? undefined };
  } catch (error) {
    if (notFound(error)) return undefined;
    throw error;
  }
}

function variableNotSet(name: string): CavelonError {
  return new CavelonError(ExitCode.failure, {
    code: "variable_not_set",
    status: 404,
    message: `This tenant has no variable "${name}".`,
    hint: `\`${cavelonCommand("variables", "list")}\` shows them; \`${variableSetCommand(name)}\` sets it.`,
  });
}

export const variablesList: CommandSpec = {
  name: "variables list",
  summary: "List the tenant's variables ({{var:…}}) with their values.",
  description:
    "Variables are plain text: anyone who may view the tenant's settings reads them. A credential belongs in a secret.\n" +
    `A value longer than ${LIST_VALUE_CHARS} characters is cut here; \`cavelon variables get <name>\` returns it whole.`,
  readOnly: true,
  idempotent: true,
  mcpTool: "variables_list",
  operations: ["GET /api/v1/variables"],
  options: { limit: LIMIT_OPTION, cursor: CURSOR_OPTION, env: ENV_OPTION },
  examples: ["cavelon variables list", "cavelon variables list --env prod --json"],
  async run(ctx, input) {
    const limit = intOption(input, "limit", { min: 1, max: 500, fallback: 50 })!;
    const all = (await callStable<{ items: Variable[] }>(ctx, "GET", "/api/v1/variables", "tenant variables")).items ?? [];
    const page = pageOf(all, limit, stringOption(input, "cursor"));
    const items = page.items.map((v) => ({
      name: v.name,
      value: v.value.length > LIST_VALUE_CHARS ? v.value.slice(0, LIST_VALUE_CHARS) : v.value,
      ...(v.value.length > LIST_VALUE_CHARS ? { value_truncated: true } : {}),
      source: v.source ?? null,
    }));
    const text = items.length
      ? table(items.map((v) => ({ ...v, source: v.source ?? "" })), ["name", "value", "source"], 60) + moreHint(page.next_cursor, cavelonCommand("variables", "list"))
      : `No variables in this tenant. Set one with: ${cavelonCommand("variables", "set", fill("name"), fill("value"))}`;
    return { data: { items, next_cursor: page.next_cursor, total: page.total }, text };
  },
};

export const variablesGet: CommandSpec = {
  name: "variables get",
  summary: "Show one tenant variable with its whole value.",
  readOnly: true,
  idempotent: true,
  mcpTool: "variables_get",
  operations: ["GET /api/v1/variables/{name}"],
  positionals: [{ name: "name", description: "The variable's name, as {{var:<name>}} uses it.", required: true }],
  options: { env: ENV_OPTION },
  async run(ctx, input) {
    const name = positional(input, "name")!;
    const variable = await readVariable(ctx, name);
    if (!variable) throw variableNotSet(name);
    const data = { name: variable.name, value: variable.value, source: variable.source ?? null };
    return {
      data,
      text: keyValues([
        ["name", data.name],
        ["value", data.value],
        ["source", data.source ? `the setting ${data.source} (change it there)` : undefined],
      ]),
    };
  },
};

export const variablesSet: CommandSpec = {
  name: "variables set",
  summary: "Create a tenant variable, or preview and confirm a replacement.",
  description:
    "The value is plain text that anyone who may view the tenant's settings reads; never put a credential into a variable,\n" +
    "use `cavelon secrets set` (a person runs it). --stdin reads the value from standard input instead of the argument.\n" +
    "To set an empty value, pass an explicit quoted empty string as the value. Empty standard input is refused.\n" +
    "A new variable is created at once. To replace another value, review the old and new values in the preview and use its\n" +
    "confirmation command. A variable is tenant-wide: every solution that names it, active ones included, reads the new value.\n" +
    "Where the instance advertises conditional writes, use the preview's token. A concurrent change can cause a conflict\n" +
    "(exit 4). Run without --confirm to preview again. Older instances can still change between the read and the write.\n" +
    PERSON_CONFIRMS_HELP,
  readOnly: false,
  idempotent: true,
  mcpTool: "variables_set",
  operations: [`PUT ${VARIABLE_PATH}`],
  positionals: [
    { name: "name", description: "The variable's name, as {{var:<name>}} uses it.", required: true },
    { name: "value", description: "The value (plain text, not a credential)." },
  ],
  options: {
    stdin: { type: "boolean", description: "Read the value from standard input.", cliOnly: true },
    env: ENV_OPTION,
    confirm: {
      type: "boolean",
      mcpToken: true,
      requireConfirmToken: true,
      description: "Confirm the previewed replacement. On an instance without conditional writes, a person can also use a bare --confirm.",
      mcpDescription: "Confirm the previewed replacement.",
    },
  },
  examples: [
    "cavelon variables set crm_base_url https://crm.example.com",
    "cavelon variables set greeting --stdin < greeting.txt",
    "cavelon variables set crm_base_url https://crm2.example.com --confirm <token>",
  ],
  async run(ctx, input) {
    const name = positional(input, "name")!;
    const argument = positional(input, "value");
    const fromStdin = boolOption(input, "stdin");
    if (argument !== undefined && fromStdin) throw usageError("Pass the value as an argument or with --stdin, not both.");
    if (argument === undefined && !fromStdin) throw usageError("Missing <value>.", "Usage: cavelon variables set <name> <value>  (or --stdin)");
    const value = argument ?? withoutLineEnd(await readAll(ctx.io.stdin));
    if (fromStdin && value === "") throw usageError("Standard input did not contain a value.", "To set an empty value deliberately, pass an explicit empty string argument instead of --stdin.");
    if (TOKEN_PREFIXES.some((prefix) => value.startsWith(prefix))) {
      throw usageError(
        "That value looks like a key or token. A variable is plain text anyone with settings access reads; nothing was sent.",
        `Keep credentials in a secret, which a person sets: ${secretStep(name, await secretsSetInAdmin(ctx))}. If this was a real token, revoke it.`,
      );
    }
    // A cached contract can outlive a deployment that silently ignores these headers.
    const { doc, op } = await checkName(ctx, "PUT", VARIABLE_PATH, "setting tenant variables", name, { refresh: true });
    const previous = await readVariable(ctx, name);
    const hasHeader = (name: string) => op.parameters.some((p) => p.in === "header" && p.name.toLowerCase() === name);
    const conditionalReplace = hasHeader("if-match");
    const etag = previous?.etag;
    if ((!previous || previous.value === value) && confirmGiven(input) && (conditionalReplace || typeof input.options.confirm === "string")) {
      throw new CavelonError(ExitCode.conflict, {
        code: "token_mismatch",
        message: "The variable no longer needs the replacement shown in the preview. Nothing was sent.",
        hint: "Check its current value and decide whether to preview a new change.",
      });
    }
    // A missing or malformed tag cannot prove which revision the user saw.
    if (conditionalReplace && previous && (!etag || !/^"[\x21\x23-\x7e\x80-\xff]*"$/.test(etag))) {
      throw new CavelonError(ExitCode.failure, {
        code: "variable_etag_missing",
        message: "The instance advertises conditional replacement but did not return a strong ETag. Nothing was changed.",
        hint: "Read a new preview. If the ETag is still missing, ask the instance operator to check the response headers.",
      });
    }
    if (previous && previous.value !== value) {
      const words = ["variables", "set", name, ...(fromStdin ? ["--stdin"] : [value]), "--confirm"];
      const gate = await confirmation(ctx, input, "variables_set", { name, previous: previous.value, value, ...(conditionalReplace && { etag }) }, {
        person: {
          requireToken: conditionalReplace,
          what: `Replace the tenant variable ${name}, which every solution of the tenant reads: ${JSON.stringify(clip(previous.value, LIST_VALUE_CHARS))} → ${JSON.stringify(clip(value, LIST_VALUE_CHARS))}.`,
          words,
        },
      });
      if (!gate.confirmed) {
        const confirm = gate.confirm(cavelonCommand(...words));
        return {
          data: { name, changed: false, created: false, would: "replace", previous: previous.value, value, confirm, ...gate.fields },
          text: [
            `Variable ${name}: ${JSON.stringify(clip(previous.value, LIST_VALUE_CHARS))} → ${JSON.stringify(clip(value, LIST_VALUE_CHARS))}.`,
            "It is tenant-wide: every solution of the tenant that names {{var:" + name + "}}, active ones included, reads the new value.",
            gate.where, ...(gate.mismatch ? [gate.mismatch] : []),
            `Nothing was changed. Show this to a person; with their yes: ${confirm}`,
          ].join("\n"),
          ...(gate.exitCode ? { exitCode: gate.exitCode } : {}),
        };
      }
    }
    const headers: Record<string, string> = {};
    if (previous && conditionalReplace && etag) headers["If-Match"] = etag;
    if (!previous && hasHeader("if-none-match")) headers["If-None-Match"] = "*";
    const result = await callOperation(ctx, await ctx.client(), doc, op, {
      params: { name: [name] },
      body: { value },
      headers,
    }).catch((error: unknown) => {
      if (error instanceof CavelonError && error.status === 412) {
        throw new CavelonError(ExitCode.conflict, {
          code: "precondition_failed",
          status: 412,
          message: "The variable changed since it was read. Nothing was changed by this command.",
          hint: "Run the command again without confirmation to get a new preview of the current value.",
        });
      }
      throw variablesRefusedForRole(error, "set", name, fromStdin ? undefined : value);
    });
    const saved = result.data as Variable;
    const changed = previous?.value !== saved.value;
    let text = `Variable ${saved.name} already had this value.`;
    if (!previous) text = `Created variable ${saved.name}.`;
    else if (changed) text = `Replaced variable ${saved.name} (it was ${JSON.stringify(clip(previous.value, LIST_VALUE_CHARS))}).`;
    return { data: { name: saved.name, value: saved.value, created: !previous, changed, previous: previous ? previous.value : null }, text };
  },
};

export const variablesDelete: CommandSpec = {
  name: "variables delete",
  summary: "Delete a tenant variable (needs --confirm).",
  description: "Without --confirm, shows the variable and deletes nothing. A prompt or tool that names it gets no value afterwards.",
  readOnly: false,
  destructive: true,
  idempotent: true,
  mcpTool: false,
  positionals: [{ name: "name", description: "The variable's name.", required: true }],
  options: { confirm: CONFIRM_OPTION, env: ENV_OPTION },
  examples: ["cavelon variables delete old_url", "cavelon variables delete old_url --confirm"],
  async run(ctx, input) {
    const name = positional(input, "name")!;
    const current = await readVariable(ctx, name);
    if (!current) return { data: { name, deleted: false, existed: false }, text: `This tenant has no variable "${name}"; nothing to delete.` };
    const words = ["variables", "delete", name, "--confirm"];
    const gate = await confirmation(ctx, input, "variables_delete", { name, value: current.value }, {
      person: { what: `Delete the tenant variable ${name}; a prompt or tool that names it gets no value afterwards.`, words },
    });
    if (!gate.confirmed) {
      const confirm = gate.confirm(cavelonCommand(...words));
      return {
        data: { name, deleted: false, existed: true, value: current.value, confirm, ...gate.fields },
        text: `Variable ${name} = ${JSON.stringify(clip(current.value, LIST_VALUE_CHARS))}.\n${gate.where}\n${gate.mismatch ? `${gate.mismatch}\n` : ""}Nothing was deleted. Delete it with: ${confirm}`,
        ...(gate.exitCode ? { exitCode: gate.exitCode } : {}),
      };
    }
    try {
      await callStable(ctx, "DELETE", "/api/v1/variables/{name}", "deleting tenant variables", { params: { name: [name] } });
    } catch (error) {
      if (!notFound(error)) throw variablesRefusedForRole(error, "delete", name);
      return { data: { name, deleted: false, existed: false }, text: `This tenant has no variable "${name}"; nothing to delete.` };
    }
    return { data: { name, deleted: true, existed: true, value: current.value }, text: `Deleted variable ${name}.` };
  },
};

// ---------------------------------------------------------------------------
// secrets
// ---------------------------------------------------------------------------

/**
 * Where the instance lets only a person signed in to the Admin set or delete
 * a secret (it lists the operation in this credential's `needs_a_person`), no
 * token or key does: refused here, before a value is asked for or anything is
 * sent, for a person and an agent alike, naming the Admin page. An older
 * instance does not say, and a personal access token sets secrets there.
 */
async function refuseWhereAdminOnly(ctx: Context, verb: "set" | "delete", name: string): Promise<{ inAdmin: boolean }> {
  const principal = await ctx.client().then(principalOf, () => undefined);
  // An instance that publishes needs_a_person lets only a person in the Admin set a secret: who else may, does it there.
  const inAdmin = Array.isArray(principal?.needs_a_person);
  const method = verb === "set" ? "PUT" : "DELETE";
  const withheld = withheldRefusal(accessOf(principal), `${method} /api/v1/secrets/{name}`);
  if (withheld) throw withheld;
  if (secretsInAdminOnly(principal, method) !== true) return { inAdmin };
  const credential = principal!.kind === "api_key" ? "A tenant API key" : "A personal access token";
  throw new CavelonError(ExitCode.needsAction, {
    code: "secret_needs_a_person",
    message: `${credential} cannot ${verb} a secret on this instance, so nothing was sent: only a person signed in to the Admin ${verb === "set" ? "sets" : "deletes"} a secret's value.`,
    hint: `A person ${verb === "set" ? "sets" : "deletes"} ${name} ${SECRETS_IN_ADMIN}.`,
    details: { sent: false, credential: principal!.kind },
  });
}

/**
 * Setting or deleting a secret needs a person (a session or a personal access
 * token); the instance answers a tenant API key 403 `secret_needs_a_person`.
 * Refused here first, before a value is asked for or anything is sent.
 */
async function requirePerson(ctx: Context, verb: "set" | "delete", name: string): Promise<void> {
  const session = await ctx.session();
  requireToken(session);
  let apiKey = session.tokenKind === "api_key";
  if (!apiKey && session.tokenKind !== "personal_access_token") apiKey = (await readPrincipal(await ctx.client()))?.kind === "api_key";
  if (!apiKey) return;
  const fromEnv = session.tokenSource === "CAVELON_TOKEN" ? "CAVELON_TOKEN holds a tenant API key. " : "";
  throw new CavelonError(ExitCode.unauthorized, {
    code: "secret_needs_a_person",
    message: `A tenant API key cannot ${verb} a secret, so nothing was sent: ${verb === "set" ? "setting" : "deleting"} a secret needs a person (a dashboard session or a personal access token).`,
    hint: `${fromEnv}A person logs in with a personal access token (\`${cavelonCommand("login")}\`) and runs \`${cavelonCommand("secrets", verb, name)}\`, or does it in the Admin.`,
    details: { sent: false, credential: "api_key" },
  });
}

/**
 * The instance's 403 for a role without the permission, as who may set the
 * secret instead; any other error as it is. The instance decides: the kit
 * never refuses a person's token up front, as the permission names are not
 * published and a renamed one would turn away someone who may.
 */
function refusedForRole(error: unknown, verb: "set" | "delete", name: string, inAdmin: boolean): unknown {
  if (!(error instanceof CavelonError) || error.status !== 403 || error.code === "secret_needs_a_person") return error;
  const named = permissionsNamed(error.message);
  if (!named.length && error.code !== "forbidden") return error;
  return secretsPermissionMissing(verb, name, named.length ? named : SECRETS_PERMISSIONS, inAdmin);
}

/**
 * The instance's 403 for a role that may not manage the tenant's settings
 * (a Builder's), as who sets the variable instead, the way a secret's
 * refusal says it; any other error as it is.
 */
function variablesRefusedForRole(error: unknown, verb: "set" | "delete", name: string, value?: string): unknown {
  if (!(error instanceof CavelonError) || error.status !== 403) return error;
  const named = permissionsNamed(error.message);
  if (!named.length && error.code !== "forbidden") return error;
  return variablesPermissionMissing(verb, name, named.length ? named : SECRETS_PERMISSIONS, value);
}

function withoutLineEnd(text: string): string {
  if (text.endsWith("\r\n")) return text.slice(0, -2);
  if (text.endsWith("\n")) return text.slice(0, -1);
  return text;
}

/** Options of `secrets set` that take a value; whatever else is not an option is a positional argument. */
const OPTIONS_WITH_VALUE = new Set(["--instance", "--tenant", "--env"]);

/**
 * Refuse a value given as an argument before the parser would repeat it in
 * its "Unexpected argument" error: it stays out of the output, though it is
 * in the shell history already.
 */
function refuseValueArgument(args: string[]): string[] {
  let positionals = 0;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--") {
      positionals += args.length - i - 1;
      break;
    }
    if (OPTIONS_WITH_VALUE.has(arg)) i++;
    else if (!arg.startsWith("-")) positionals++;
  }
  if (positionals > 1) {
    throw usageError(
      "cavelon secrets set never takes the value as an argument: it would stay in the shell history. Nothing was sent.",
      "Run `cavelon secrets set <name>` and type the value when asked, or pipe it in. If that was a real secret, rotate it.",
    );
  }
  return args;
}

/** The value from the terminal without echo, or from standard input when it is piped; never from an argument. */
async function readSecretValue(ctx: Context, name: string): Promise<string> {
  const { io } = ctx;
  const usage = `A person runs \`${secretSetCommand(name)}\` in a terminal and types it, or pipes it in: \`op read … | ${secretSetCommand(name)}\`.`;
  let value: string;
  if (io.stdin.isTTY) {
    if (!io.stderr.isTTY) throw usageError(`No terminal to ask for the value of ${name} on; nothing was sent.`, usage);
    value = await readHidden(io, `Value of secret ${name} (input hidden): `, `Nothing was set; secret ${name} is unchanged.`);
  } else {
    value = withoutLineEnd(await readAll(io.stdin));
  }
  if (!value) throw usageError(`No value for secret ${name} on standard input; nothing was sent.`, usage);
  return value;
}

/** The error with every occurrence of the value replaced, should an answer ever repeat it. */
function withoutValue(error: unknown, value: string): unknown {
  const scrub = (item: unknown): unknown => {
    if (typeof item === "string") return item.replaceAll(value, "[secret value]");
    if (Array.isArray(item)) return item.map(scrub);
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).map(([k, v]) => [k, scrub(v)]));
    return item;
  };
  if (error instanceof CavelonError) {
    return new CavelonError(error.exitCode, {
      code: error.code,
      message: scrub(error.message) as string,
      hint: error.hint === undefined ? undefined : (scrub(error.hint) as string),
      docs: error.docs,
      status: error.status,
      details: scrub(error.details),
    });
  }
  return new Error(scrub(error instanceof Error ? error.message : String(error)) as string);
}

/** " (changed <when>)", or nothing when the instance does not know. */
function changedNote(changedAt: string | null): string {
  return changedAt ? " (changed " + changedAt + ")" : "";
}

function secretView(status: SecretStatus) {
  return {
    name: status.name,
    status: status.status,
    changed_at: status.changed_at ?? null,
    declared: Boolean(status.declared),
    description: status.description ?? null,
  };
}

/** The section a package declares the secrets it needs in. */
const REQUIRED_SECRETS_SECTION = "required_secrets";

/**
 * The secrets this folder's package declares, with the file that does: before
 * the first apply the tenant does not know them yet, so its list alone would
 * say nobody declared one. Empty outside a solution folder or when the files
 * cannot be read.
 */
async function locallyDeclaredSecrets(session: Session): Promise<Array<{ name: string; file: string | null }>> {
  const project = session.project;
  if (!project) return [];
  const disk = await readPackage(project.root, project.layout).catch(() => undefined);
  const declared = disk?.package[REQUIRED_SECRETS_SECTION];
  if (!Array.isArray(declared)) return [];
  const source = disk!.sources[REQUIRED_SECRETS_SECTION];
  const file = (Array.isArray(source) ? source[0]?.file : source?.file) ?? null;
  const names = declared.map((d) => (d && typeof d === "object" ? (d as Record<string, unknown>).name : d)).filter((n): n is string => typeof n === "string" && n !== "");
  return [...new Set(names)].map((name) => ({ name, file }));
}

export const secretsList: CommandSpec = {
  name: "secrets list",
  summary: "List the tenant's secret names ({{secret:…}}) with whether each is set; never a value.",
  description:
    "Lists every secret that has a value or that an imported package declared, and in a solution folder the ones its\n" +
    "package declares that the tenant does not know yet. A person sets a missing one with `cavelon secrets set <name>`, or\n" +
    "in the Admin under Settings › Secrets where the instance lets no token set one; an agent never sets or reads a secret value.",
  readOnly: true,
  idempotent: true,
  mcpTool: "secrets_list",
  operations: ["GET /api/v1/secrets"],
  options: {
    missing: { type: "boolean", description: "Only the secrets that are not set." },
    limit: LIMIT_OPTION,
    cursor: CURSOR_OPTION,
    env: ENV_OPTION,
  },
  examples: ["cavelon secrets list", "cavelon secrets list --missing --json"],
  async run(ctx, input) {
    const limit = intOption(input, "limit", { min: 1, max: 500, fallback: 50 })!;
    const session = await ctx.session();
    const all = ((await callStable<{ items: SecretStatus[] }>(ctx, "GET", "/api/v1/secrets", "tenant secrets")).items ?? []).map(secretView);
    const local = (await locallyDeclaredSecrets(session)).filter((d) => !all.some((s) => s.name === d.name));
    const wanted = boolOption(input, "missing") ? all.filter((s) => s.status !== "set") : all;
    const page = pageOf(wanted, limit, stringOption(input, "cursor"));
    const inAdmin = await secretsSetInAdmin(ctx);
    const items = page.items.map((s) => (s.status === "set" ? s : { ...s, set_by_person: secretStep(s.name, inAdmin) }));
    const missing = all.filter((s) => s.status !== "set").length;
    const onlyMissing = boolOption(input, "missing");
    let text = onlyMissing ? "Every secret this tenant knows is set." : "This tenant has no secrets, and no package applied to it declared one.";
    if (items.length) {
      const rows = items.map((s) => ({ ...s, declared: s.declared ? "yes" : "", changed_at: s.changed_at ?? "", description: s.description ?? "" }));
      const next = moreHint(page.next_cursor, cavelonCommand("secrets", "list", ...(onlyMissing ? ["--missing"] : [])));
      const howTo = !missing
        ? ""
        : inAdmin
          ? `\n\n${missing} not set. A person sets each, signed in to the Admin under Settings › Secrets.`
          : `\n\n${missing} not set. A person sets each with: ${cavelonCommand("secrets", "set", fill("name"))}`;
      text = table(rows, ["name", "status", "declared", "changed_at", "description"], 50) + next + howTo;
    }
    if (local.length) {
      const where = local[0]!.file ?? "this folder's package";
      text +=
        `\n\n${where} declares ${local.map((d) => d.name).join(", ")}, which the tenant does not know yet: it lists ` +
        `${local.length === 1 ? "it" : "them"} once the package is applied (\`${cavelonCommand("apply")}\`). A person may set ${local.length === 1 ? "it" : "each"} before that: ` +
        local.map((d) => secretStep(d.name, inAdmin)).join("; ");
    }
    return {
      data: { items, next_cursor: page.next_cursor, total: page.total, not_set: missing, ...(local.length ? { declared_locally: local } : {}) },
      text,
    };
  },
};

export const secretsSet: CommandSpec = {
  name: "secrets set",
  summary: "Set a secret's value (a person runs this, never the agent).",
  description:
    "Asks for the value without echoing it, or reads it from standard input when that is piped (one trailing line break is\n" +
    "dropped). The value is never an argument, never printed and never read back. A tenant API key cannot set a secret,\n" +
    "nor can a role the instance does not allow to manage secrets (a Builder): its refusal then names who can, a tenant Owner.\n" +
    "An instance that lets only a person signed in to the Admin set a secret (its /meta/principal lists the operation in\n" +
    "needs_a_person) refuses every token; there it is refused before it reads a value, naming the Admin page.\n" +
    "Run by a coding agent in its shell, it is refused before it reads a value (operation_for_a_person).",
  readOnly: false,
  idempotent: true,
  mcpTool: false,
  positionals: [{ name: "name", description: "The secret's name, as {{secret:<name>}} uses it.", required: true }],
  options: { env: ENV_OPTION },
  examples: ["cavelon secrets set crm_api_token", "op read op://dev/crm/token | cavelon secrets set crm_api_token"],
  preprocess: refuseValueArgument,
  async run(ctx, input) {
    const name = positional(input, "name")!;
    const { inAdmin } = await refuseWhereAdminOnly(ctx, "set", name);
    refuseForAgent(ctx, "Setting a secret's value", secretSetCommand(name));
    await requirePerson(ctx, "set", name);
    await checkName(ctx, "PUT", "/api/v1/secrets/{name}", "setting secrets", name);
    const value = await readSecretValue(ctx, name);
    let status: SecretStatus;
    try {
      status = await callStable<SecretStatus>(ctx, "PUT", "/api/v1/secrets/{name}", "setting secrets", { params: { name: [name] }, body: { value } });
    } catch (error) {
      throw withoutValue(refusedForRole(error, "set", name, inAdmin), value);
    }
    const data = secretView(status);
    return { data, text: `Secret ${data.name} is set${changedNote(data.changed_at)}. Its value is never shown.` };
  },
};

export const secretsDelete: CommandSpec = {
  name: "secrets delete",
  summary: "Delete a secret's value (needs --confirm; a person runs this).",
  description:
    "Without --confirm, shows the secret's status and deletes nothing. A tool or prompt that names it fails until a person\n" +
    "sets it again. A tenant API key cannot delete a secret, nor can any token on an instance that lets only a person signed\n" +
    "in to the Admin do it (secret_needs_a_person). Run by a coding agent in its shell, it is refused, with or without\n" +
    "--confirm (operation_for_a_person).",
  readOnly: false,
  destructive: true,
  idempotent: true,
  mcpTool: false,
  positionals: [{ name: "name", description: "The secret's name.", required: true }],
  options: { confirm: CONFIRM_OPTION, env: ENV_OPTION },
  examples: ["cavelon secrets delete old_token", "cavelon secrets delete old_token --confirm", "cavelon secrets delete old_token --confirm <token>"],
  async run(ctx, input) {
    const name = positional(input, "name")!;
    const { inAdmin } = await refuseWhereAdminOnly(ctx, "delete", name);
    refuseForAgent(ctx, "Deleting a secret's value", cavelonCommand("secrets", "delete", name));
    await requirePerson(ctx, "delete", name);
    const current = secretView(
      await callStable<SecretStatus>(ctx, "GET", "/api/v1/secrets/{name}", "tenant secrets", { params: { name: [name] } }),
    );
    const nothing = { data: { ...current, deleted: false }, text: `Secret ${name} has no value; nothing to delete.` };
    if (current.status !== "set") return nothing;
    const gate = await confirmation(ctx, input, "secrets_delete", { name, changed_at: current.changed_at ?? null });
    if (!gate.confirmed) {
      const confirm = gate.confirm(cavelonCommand("secrets", "delete", name, "--confirm"));
      return {
        data: { ...current, deleted: false, confirm, ...gate.fields },
        text: `Secret ${name} is set${changedNote(current.changed_at)}.\n${gate.where}\n${gate.mismatch ? `${gate.mismatch}\n` : ""}Nothing was deleted. Delete it with: ${confirm}`,
        ...(gate.exitCode ? { exitCode: gate.exitCode } : {}),
      };
    }
    try {
      await callStable(ctx, "DELETE", "/api/v1/secrets/{name}", "deleting secrets", { params: { name: [name] } });
    } catch (error) {
      if (notFound(error)) return nothing;
      throw refusedForRole(error, "delete", name, inAdmin);
    }
    return {
      data: { ...current, status: "not_set", deleted: true },
      text: `Deleted the value of secret ${name}. A person sets it again with: ${secretSetCommand(name)}`,
    };
  },
};
