import { accessOf, operationAccess } from "./access.js";
import { refuseForAgent } from "./agent-env.js";
import { boolOption, positional, type CommandSpec, type Context, type Input } from "./command.js";
import { deleteToken, readToken, saveToken } from "./credentials.js";
import { CavelonError, ExitCode, usageError, validationError } from "./errors.js";
import { ApiClient } from "./http.js";
import { callOperation, type CallArguments } from "./invoke.js";
import { git } from "./git.js";
import { configDir, realPath, within } from "./paths.js";
import { readAll } from "./io.js";
import { canAsk, readHidden } from "./prompt.js";
import { readPrincipal } from "./principal.js";
import { findOperation, type Operation } from "./openapi.js";
import type { OpenApiDoc } from "./contracts.js";

// The general catalog carries the Framework tag but can omit the beta contract's
// x-scope. Pin each credential to that contract's verb and path even on a renamed alias.
interface Binding { route: string; scope: string; proof?: string }
const bindings = new Map<string, Binding>([
  ["framework_doc2md", { route: "POST /api/v1/framework/tools/doc2md", scope: "framework.tools.doc2md" }],
  ["framework_ocr", { route: "POST /api/v1/framework/tools/ocr", scope: "framework.tools.ocr" }],
  ["search_knowledge_base", { route: "POST /api/v1/knowledge-bases/{kb_id}/search", scope: "framework.search.read", proof: "X-End-User-Token" }],
  ["open_framework_passage", { route: "GET /api/v1/knowledge-bases/{kb_id}/documents/{doc_id}/passage", scope: "framework.search.read", proof: "X-End-User-Token" }],
  ["place_order", { route: "POST /api/v1/knowledge-bases/by-ref/{external_ref}/order", scope: "framework.orders.write" }],
  ["get_order_by_ref", { route: "GET /api/v1/knowledge-bases/by-ref/{external_ref}/order", scope: "framework.orders.write" }],
  ["submit_order_item", { route: "POST /api/v1/knowledge-bases/by-ref/{external_ref}/items", scope: "framework.orders.write" }],
  ["get_order_preparation", { route: "GET /api/v1/knowledge-bases/by-ref/{external_ref}/preparation", scope: "framework.orders.write" }],
  ["framework_read_run", { route: "GET /api/v1/framework/harnesses/{harness_id}/runs/{run_id}", scope: "framework.runs.read", proof: "X-Solution-User-Token" }],
  ["framework_read_artifact", { route: "GET /api/v1/framework/harnesses/{harness_id}/runs/{run_id}/artifacts/{artifact_id}/content", scope: "framework.runs.read", proof: "X-Solution-User-Token" }],
]);

const slots = [...new Set([...bindings.values()].flatMap(b => b.proof ? [b.scope, b.proof] : [b.scope]))];
const slotHelp = "Use one service scope or signed proof name from " + slots.join(", ") + ".";
const unavailableHint = "Check cavelon api list --tag Framework and cavelon status. Ask the operator to publish or upgrade the Framework API before calling it.";

export async function requirePersonal(ctx: Context) {
  if ((await ctx.session()).tokenKind !== "personal_access_token") {
    throw new CavelonError(ExitCode.unauthorized, { code: "framework_personal_login_required",
      message: "Framework metadata requires a personal login. Service keys can return 403 here.",
      hint: "Run cavelon login with a personal token. Use cavelon framework login only for application access." });
  }
}

async function account(ctx: Context, operation?: string) {
  await requirePersonal(ctx);
  const client = await ctx.client();
  const person = await readPrincipal(client);
  if (person?.kind !== "personal_access_token" || !person.user?.id || !person.tenant_id || person.mode !== "tenant") {
    throw new CavelonError(ExitCode.unauthorized, { code: "framework_principal_required",
      message: "Cannot bind Framework credentials to a verified person and tenant.",
      hint: "Check cavelon whoami and --tenant. Ask the operator to enable personal access to /api/v1/meta/principal." });
  }
  if (operation && operationAccess(accessOf(person), operation).allowed === false) {
    throw new CavelonError(ExitCode.unauthorized, { code: "framework_access_denied",
      message: "This operation is restricted for the current person and tenant. Nothing was sent.",
      hint: "Check cavelon whoami and ask the tenant administrator to review access." });
  }
  return { url: client.url, prefix: "framework:" + JSON.stringify([client.url, person.tenant_id, person.user.id]) + ":" };
}

async function manage(ctx: Context, input: Input, remove: boolean) {
  refuseForAgent(ctx, "Managing Framework credentials", remove ? "cavelon framework logout <scope>" : "cavelon framework login <scope>");
  const slot = positional(input, "scope")!;
  if (!slots.includes(slot)) throw usageError("Unknown Framework credential name.", slotHelp);
  const { prefix } = await account(ctx);
  if (remove) {
    const deleted = await deleteToken(ctx.io.env, prefix + slot);
    return { data: { scope: slot, deleted }, text: deleted ? `Removed ${slot} locally.` : `No local ${slot} removed. Check your credential store.` };
  }
  const project = (await ctx.session()).project?.root ?? (await git(["rev-parse", "--show-toplevel"], ctx.io.cwd))?.trim();
  if (project && within(await realPath(project), await realPath(configDir(ctx.io.env)), true)) {
    throw usageError("Move the private Cavelon config directory outside the repository before storing credentials.");
  }
  const pipe = boolOption(input, "token-stdin");
  if (pipe ? ctx.io.stdin.isTTY : !canAsk(ctx) || !ctx.io.stdin.setRawMode) {
    throw usageError("Use a hidden terminal prompt or pipe a single credential with --token-stdin.");
  }
  const value = (pipe ? await readAll(ctx.io.stdin) : await readHidden(ctx.io, "Framework credential (hidden): ")).trim();
  if (!/^[!-~]+$/.test(value) || value.startsWith("cvpat_")) throw usageError("Supply one service key or signed proof. Keep personal tokens in cavelon login.");
  for (const other of slots) {
    if (other !== slot && (await readToken(ctx.io.env, prefix + other))?.token === value) {
      throw usageError("This credential already belongs to another scope or proof. Use a separate credential.");
    }
  }
  try {
    const store = await saveToken(ctx.io.env, prefix + slot, value);
    return { data: { scope: slot, store: store.kind }, text: `Stored ${slot} locally (${store.kind}). Access is checked on use.` };
  } catch {
    throw usageError("Could not save this credential. Check the system credential store and private config directory.");
  }
}

const positionals = [{ name: "scope", description: slotHelp, required: true }];
export const frameworkLogin: CommandSpec = {
  name: "framework login", summary: "Store one scoped service key or signed proof for your user and tenant.",
  description: "A person runs this after cavelon login. Use a hidden prompt or pipe from a password manager. Never enter a credential as an argument.",
  readOnly: false, mcpTool: false, positionals,
  options: { "token-stdin": { type: "boolean", description: "Read a credential from a pipe instead of prompting." } },
  run: (ctx, input) => manage(ctx, input, false),
};
export const frameworkLogout: CommandSpec = {
  name: "framework logout", summary: "Remove one local Framework credential for your user and tenant.",
  readOnly: false, mcpTool: false, positionals, idempotent: true,
  run: (ctx, input) => manage(ctx, input, true),
};

export function frameworkBinding(op: Operation) {
  const b = bindings.get(op.alias);
  if (!b || !op.tags.includes("Framework") || b.route !== op.method + " " + op.path ||
      (op.scope !== undefined && op.scope !== b.scope) ||
      (b.proof && !op.parameters.some(p => p.in === "header" && p.name === b.proof))) return undefined;
  return b;
}

export function frameworkOperation(doc: OpenApiDoc, name: string) {
  try {
    const op = findOperation(doc, name);
    if (frameworkBinding(op)) return op;
    if (!bindings.has(op.alias)) throw usageError("Unsupported Framework operation.", "Use cavelon api list --tag Framework. For other operations consult the instance guide.");
  } catch (error) {
    if (!(error instanceof CavelonError) || error.code !== "operation_not_found") throw error;
  }
  throw new CavelonError(ExitCode.failure, { code: "operation_unavailable", message: "This instance does not publish a compatible Framework operation.", hint: unavailableHint });
}

export function prepareFramework(op: Operation, args: CallArguments) {
  const { scope, proof } = frameworkBinding(op)!;
  if (op.confirmation) throw usageError("The instance requires a personal confirmation for this route. Use the approved personal workflow in the Admin.");
  for (const p of op.parameters) {
    if (p.in === "path" && args.params?.[p.name]?.some(v => !v || v === "." || v === ".." || /[\\/]/.test(v))) {
      throw usageError("Supply a single addressable path segment for each Framework identifier.");
    }
  }
  if (op.requestBody?.content?.["multipart/form-data"]) {
    const item = op.alias === "submit_order_item";
    const field = item ? "content" : "file";
    if (args.files?.length !== 1 || args.files[0]?.field !== field ||
        (item ? !(args.body as { metadata?: unknown })?.metadata : args.body !== undefined)) {
      throw validationError(`Use --file ${field}=<path>` + (item ? " and --body @item.json with a metadata field." : "."));
    }
  } else if (args.files?.length) throw usageError("This Framework operation does not accept a file. Check cavelon api describe.");
  // Only public references enter the preview and its confirmation token.
  args.headers = { "X-API-Key": scope, ...(proof ? { [proof]: "local proof" } : {}) };
}

export async function callFramework(ctx: Context, doc: OpenApiDoc, op: Operation, args: CallArguments) {
  const { scope, proof, route } = frameworkBinding(op)!;
  const { url, prefix } = await account(ctx, route);
  const headers: Record<string, string> = {};
  for (const slot of proof ? [scope, proof] : [scope]) {
    const stored = await readToken(ctx.io.env, prefix + slot);
    if (!stored) throw new CavelonError(ExitCode.needsAction, { code: "framework_credential_missing",
      message: `No local ${slot} for this instance, tenant and user.`, hint: `A person runs cavelon framework login ${slot} in their own terminal.` });
    headers[slot === scope ? "X-API-Key" : slot] = stored.token;
  }
  try {
    // A client with no default bearer, tenant, confirmer or metadata probes.
    const result = await callOperation(ctx, new ApiClient({ url }, ctx.io.env), doc, op, {
      ...args, headers, sendTenant: false, timeoutMs: 160000,
    });
    const text = JSON.stringify(result.data) ?? "";
    if (Object.values(headers).some(v => text.includes(v) || (result.bytes && Buffer.from(result.bytes).includes(v)))) {
      throw new Error("Credential reflected");
    }
    return result;
  } catch (error) {
    if (error instanceof CavelonError && (error.exitCode === ExitCode.validation || error.exitCode === ExitCode.usage) && !error.status) throw error;
    const status = error instanceof CavelonError ? error.status : undefined;
    const denied = status === 401 || status === 403;
    const missing = status === 404 || status === 405;
    throw new CavelonError(denied ? ExitCode.unauthorized : ExitCode.server, {
      code: denied ? "framework_access_denied" : missing ? "framework_not_found" : "framework_request_failed", status,
      message: `Framework request failed${status ? " (HTTP " + status + ")" : ""}. No automatic retry.`,
      hint: denied ? `Check the tenant grant and renew ${scope}${proof ? " and " + proof : ""} with cavelon framework login.`
        : missing ? "Check the resource ID and visibility. " + unavailableHint
        : "Check cavelon api describe and the instance logs with the operator. Reconcile any pending delivery before retrying.",
    });
  }
}
