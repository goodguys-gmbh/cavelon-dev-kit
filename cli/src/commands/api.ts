import { exactOpenApiNode } from "../openapi-source.js";
import { JsonDepthError, parseJson, stringifyJson } from "../integer-json.js";
import { createHash } from "node:crypto";
import { replayChange } from "../change-output.js";
import { callFramework, frameworkBinding, frameworkOperation, prepareFramework, requirePersonal } from "../framework-access.js";
import { CERTIFICATE, CERTIFICATES, CERTIFICATE_ADMIN, certificateList, certificateMetadata } from "../client-certificates.js";
import { checkNewFile, writeNewFile } from "../fsutil.js";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { AGENT_VARIABLES, drivenByAgent, type DrivenBy } from "../agent-env.js";
import {
  boolOption,
  CURSOR_OPTION,
  intOption,
  listOption,
  pageOf,
  positional,
  stringOption,
  type CommandResult,
  type CommandSpec,
  type Context,
  type Input,
} from "../command.js";
import { CavelonError, ExitCode, usageError, validationError } from "../errors.js";
import { clip, moreHint, table } from "../format.js";
import { readAll } from "../io.js";
import { callOperation, previewRequest, type CallArguments, type CallResult } from "../invoke.js";
import { confinedPath } from "../paths.js";
import { deref, describeSchema, findOperation, jsonBodySchema, matchedLoosely, operations, schemaTypes, secretFields, secretPaths, type Operation } from "../openapi.js";
import type { OpenApiDoc } from "../contracts.js";
import { harnessNotFoundError, lookupHarness } from "../harness-ref.js";
import { CONFIRM_TOKEN, confirmInTerminal, confirmThroughClient, confirmToken, confirmTokenRequired, personApproves, personRoute } from "../confirm-token.js";
import { actingTarget, targetLine } from "../acting.js";
import { accessFor, operationAccess, type CredentialAccess, type OperationAccess } from "../access.js";
import { cavelonCommand, personCommand } from "../printed.js";
import { KB_ORDER_OPERATIONS, warnMissingEffectiveDescriptions } from "../kb-order-support.js";
import { apiApproval } from "../api-approval-policy.js";
import { yoloAllows } from "../automation-policy.js";

/** Said once when `--json` carried the body: the alias goes away in a later release. */
export const JSON_BODY_DEPRECATED =
  "`--json <body>` as the request body is deprecated and will be removed in a later release; pass the body with --body. " +
  "--json alone prints JSON, as on every command.";

/**
 * `--json` means "print JSON" on every command. On `api` it also carried the
 * request body before `--body` did (`api <operationId> --json body`): when a
 * value that looks like a body follows, it is still the body, with a warning.
 */
export function splitJsonBody(args: string[], warn?: (message: string) => void): string[] {
  const out: string[] = [];
  let aliased = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg.startsWith("--json=")) {
      out.push(`--body=${arg.slice("--json=".length)}`);
      aliased = true;
      continue;
    }
    const next = args[i + 1];
    if (arg === "--json" && next !== undefined && looksLikeBody(next)) {
      out.push("--body", next);
      aliased = true;
      i++;
      continue;
    }
    out.push(arg);
  }
  if (aliased) warn?.(JSON_BODY_DEPRECATED);
  return out;
}

/**
 * `--confirm` takes the preview's token, but a person may pass it alone, as
 * before it took one; the next argument is the token only when it looks like
 * one, so `--confirm name=value` keeps its parameter.
 */
export function splitConfirm(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg !== "--confirm") {
      out.push(arg);
      continue;
    }
    const next = args[i + 1];
    if (next !== undefined && CONFIRM_TOKEN.test(next)) {
      out.push(`--confirm=${next}`);
      i++;
    } else out.push("--confirm=");
  }
  return out;
}

/** A body is JSON, @file or - (stdin); anything else after --json (name=value) is a parameter. */
function looksLikeBody(value: string): boolean {
  if (value === "-" || value.startsWith("@") || /^\s*[[{"]/.test(value)) return true;
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

export async function readBody(ctx: Context, raw: string, confine = ctx.mode === "mcp"): Promise<unknown> {
  let text = raw;
  if (raw === "-" && ctx.mode === "mcp") {
    throw usageError("A body from standard input is not available over MCP; pass the JSON itself.");
  }
  if (raw === "-") text = await readAll(ctx.io.stdin);
  else if (raw.startsWith("@")) text = await fs.readFile(await confinedPath(ctx, raw.slice(1), "The body file", confine), "utf8");
  try {
    return parseJson(text);
  } catch (error) {
    if (error instanceof JsonDepthError) throw usageError(error.message);
    // JSON.parse diagnostics can quote the submitted body, including a credential.
    throw usageError("The body is not JSON.", "Pass --body '{\"key\": \"value\"}', @file.json or - for stdin.");
  }
}

function parseParams(input: Input): Record<string, string[]> {
  const params: Record<string, string[]> = {};
  const pairs = [...listOption(input, "param"), ...((input.positionals.params as string[] | undefined) ?? [])];
  for (const pair of pairs) {
    const at = pair.indexOf("=");
    if (at <= 0) throw usageError("Expected a name=value parameter.", "Pass parameters as -p name=value.");
    const name = pair.slice(0, at);
    if (name.toLowerCase() === "x-end-user-token") {
      throw usageError("X-End-User-Token belongs to the host application's end-user sign-in. CLI and MCP parameters cannot carry it.");
    }
    if (["x-solution-user-token", "x-api-key", "x-trigger-secret", "authorization", "cookie"].includes(name.toLowerCase())) {
      throw usageError("Credentials cannot be parameters. Use cavelon framework login for a service scope or signed proof.");
    }
    (params[name] ??= []).push(pair.slice(at + 1));
  }
  return params;
}

/**
 * What an instance that does not mark its operations keeps for a person even
 * when an agent has `confirm`: setting or deleting a secret value, creating or
 * revoking a credential (tokens, API keys, sign-in), and deciding an approval.
 * A dedicated command for each is CLI-only or absent; this keeps `api` from
 * reaching the same operations over MCP. The words of the path decide, so an
 * instance's newer route of the same kind is kept too.
 */
const FOR_A_PERSON: Array<{ does: string; hint: string; match(word: string): boolean }> = [
  {
    does: "manages a client certificate",
    hint: `A person uploads, rotates or removes client certificates in ${CERTIFICATE_ADMIN}.`,
    match: (word) => word === "client-certificates",
  },
  {
    does: "changes a secret",
    hint:
      "A person sets a secret in the Admin under Settings › Secrets, or, on an instance that still takes a token there, in their own " +
      "terminal with `cavelon secrets set <name>` (or deletes it with `cavelon secrets delete <name>`).",
    match: (word) => word.includes("secret"),
  },
  {
    does: "creates or revokes a credential",
    hint: "A person creates and revokes tokens and API keys in Cavelon, and signs in with `cavelon login`.",
    match: (word) => /token|api-?keys?|credential|password|mfa/.test(word) || word === "auth",
  },
  {
    does: "decides an approval",
    hint: "A person decides an approval in Cavelon, as someone its approver rule names.",
    match: (word) => word.includes("approv") || word === "decide" || word.startsWith("decision"),
  },
];

function byPathWords(op: Operation): (typeof FOR_A_PERSON)[number] | undefined {
  const words = op.path.toLowerCase().split("/").filter((word) => word && !word.startsWith("{"));
  return FOR_A_PERSON.find((rule) => words.some((word) => rule.match(word)));
}

/** These releases require a dashboard session; the kit only holds tokens. */
function privacyRelease(op: Operation): boolean {
  return op.personOnly?.marked === true && op.method === "POST" &&
    (op.path === "/api/v1/knowledge-bases/{kb_id}/documents/{doc_id}/release" || op.path === "/api/v1/admin/uploads/{file_id}/release");
}

export interface KeptForPerson {
  /** "instance" when the instance marks the operation, "kit" when the path's words decided. */
  source: "instance" | "kit";
  reason?: string;
  hint: string;
}

/**
 * Whether `api` over MCP refuses an operation. An instance that publishes
 * `x-cavelon-person-only` on any operation decides alone: exactly the marked
 * operations are refused, read-only or not. Only for an instance that marks
 * none do the path's words decide.
 */
export function keptForPerson(op: Operation, all: Operation[]): KeptForPerson | undefined {
  if (all.some((o) => o.personOnly)) {
    if (!op.personOnly?.marked) return undefined;
    // The path's words only pick the most useful hint; the marker decided.
    const hint = privacyRelease(op)
      ? "A person with knowledge_bases.manage_documents reviews and releases the document in the Admin. API keys and personal access tokens cannot release it, including from a person's terminal."
      : byPathWords(op)?.hint ?? `A person runs it: in Cavelon, or in their own terminal with \`cavelon api ${op.alias}\`.`;
    return { source: "instance", ...(op.personOnly.reason ? { reason: op.personOnly.reason } : {}), hint };
  }
  if (op.readOnly) return undefined;
  const rule = byPathWords(op);
  return rule ? { source: "kit", reason: rule.does, hint: rule.hint } : undefined;
}

/**
 * Who does not send it, for a refusal: no MCP tool, or `cavelon api` in an
 * agent's shell. It never names what tells an agent from a person, which
 * would tell the agent how to get past the guard; the hint says who runs it.
 */
function notSentBy(driven: DrivenBy): string {
  return driven.by === "mcp" ? "no tool sends it, with or without confirm." : "cavelon api does not send it when a coding agent runs it, with or without --confirm.";
}

function refusal(op: Operation, kept: KeptForPerson, driven: DrivenBy): string {
  const named = `${op.alias} (${op.method} ${op.path})`;
  const after = notSentBy(driven);
  if (kept.source === "kit") return `${named} ${kept.reason}; that stays with a person, so ${after}`;
  return `${named} is for a person only, as the instance marks it${kept.reason ? ` (${kept.reason})` : ""}; ${after}`;
}

/**
 * The fields of the request the instance marks `x-cavelon-secret`, under any
 * of the operation's body types, including a file sent as such a field.
 */
function secretsIn(doc: Parameters<typeof secretFields>[0], op: Operation, args: CallArguments): string[] {
  const found = new Set<string>();
  const fileFields = args.files?.length ? Object.fromEntries(args.files.map((f) => [f.field, f.path])) : undefined;
  for (const media of Object.values(op.requestBody?.content ?? {})) {
    if (args.body !== undefined) for (const field of secretFields(doc, media.schema, args.body)) found.add(field);
    if (fileFields) for (const field of secretFields(doc, media.schema, fileFields)) found.add(field);
  }
  return [...found];
}

function secretRefusal(op: Operation, fields: string[]): CavelonError {
  const named = fields.map((f) => `"${f}"`).join(", ");
  return new CavelonError(ExitCode.needsAction, {
    code: "secret_field_for_a_person",
    message:
      `The request to ${op.alias} sets ${named}, which the instance marks as a secret value (x-cavelon-secret); ` +
      "cavelon api never sends secret fields, including from a person's terminal.",
    hint: "Enter database passwords, private keys and keytabs in the Admin under Settings › Security & access › Databases. For other secrets, use the Admin or the dedicated secrets command where the instance allows it. Leave the field out to send the rest.",
    details: { fields },
  });
}

const ORDER_ROUTE = "/api/v1/knowledge-bases/by-ref/{external_ref}/order";
const ORDER_CREDENTIAL_HINT = "Use the source integration for credentialed orders. Sending a retrieval descriptor without a token clears a previously bound retrieval credential.";

function truncate(data: unknown, limit: number): { data: unknown; total?: number } {
  if (limit <= 0) return { data };
  if (Array.isArray(data) && data.length > limit) return { data: data.slice(0, limit), total: data.length };
  if (data && typeof data === "object" && Array.isArray((data as { items?: unknown[] }).items)) {
    const items = (data as { items: unknown[] }).items;
    if (items.length > limit) return { data: { ...(data as object), items: items.slice(0, limit) }, total: items.length };
  }
  return { data };
}

/** An older open request schema may silently ignore the identity and discover without mTLS. */
function checkDiscoveryCertificate(doc: OpenApiDoc, op: Operation, args: CallArguments): void {
  if (op.method !== "POST" || !["/api/v1/tools/discover-mcp", "/api/v1/tools/fetch-webhook-schema"].includes(op.path)) return;
  const name = (args.body as { client_certificate?: unknown } | null)?.client_certificate;
  if (name == null && !args.files?.some(file => file.field === "client_certificate")) return;
  const schema = deref(doc, jsonBodySchema(op)) as { properties?: Record<string, unknown> } | undefined;
  if (!Object.hasOwn(schema?.properties ?? {}, "client_certificate")) throw new CavelonError(ExitCode.failure, {
    code: "operation_unavailable", message: `This instance does not publish client_certificate in the request schema for ${op.alias}.`,
    hint: "Use an instance that supports client certificates for this discovery operation.", details: { sent: false },
  });
  if (args.files?.length) throw validationError("Discovery with a client certificate requires a JSON body with the certificate name.");
}

/**
 * The persona routes: without `harness_id` they read and write the persona of
 * the tenant's default route, which in a solution folder is rarely the
 * solution being built, so a new persona looked as if it had not arrived.
 */
const PERSONA_ROUTE = "/api/v1/bot-persona";

/**
 * In a solution folder, a persona operation that is not given `harness_id`
 * gets the folder's solution (env file, then cavelon.yaml), and says so. The
 * caller's own `harness_id` always wins.
 */
async function solutionForPersona(ctx: Context, op: Operation, params: Record<string, string[]>): Promise<void> {
  if (op.path !== PERSONA_ROUTE && !op.path.startsWith(`${PERSONA_ROUTE}/`)) return;
  if (params.harness_id || !op.parameters.some((p) => p.name === "harness_id" && p.in === "query")) return;
  const session = await ctx.session();
  const ref = session.envFile?.harness ?? session.project?.harness;
  if (!ref) return;
  const source = session.envFile?.harness ? `env/${session.envFile.name}.yaml` : "cavelon.yaml";
  const { harness, candidates } = await lookupHarness(ctx, ref);
  if (!harness) throw await harnessNotFoundError(ctx, ref, candidates, source, (slug) => `harness_id=<id of ${slug}>`);
  params.harness_id = [harness.id];
  ctx.warn(
    `Sent harness_id=${harness.id}, the solution ${harness.slug} from ${source}: without it, ${op.alias} reaches the tenant's default route. ` +
      "Pass harness_id=<id> for another solution.",
  );
}

/** Follow top-level body schema variants because nested resource fields do not select the request's target. */
function hasHarnessIdField(doc: OpenApiDoc, schema: unknown, depth = 0): boolean {
  const shape = deref(doc, schema) as Record<string, unknown> | undefined;
  if (depth > 8 || !shape || typeof shape !== "object") return false;
  if (shape.properties && Object.hasOwn(shape.properties, "harness_id")) return true;
  return [shape.allOf, shape.anyOf, shape.oneOf].some(
    variants => Array.isArray(variants) && variants.some(variant => hasHarnessIdField(doc, variant, depth + 1)),
  );
}

function missingHarnessIdHint(error: unknown, doc: OpenApiDoc, op: Operation, args: CallArguments): unknown {
  if (!(error instanceof CavelonError) || error.status !== 404) return error;
  const bodyId = (args.body as { harness_id?: unknown } | null | undefined)?.harness_id;
  if (args.params?.harness_id?.some(value => value !== "") || Object.keys(args.headers ?? {}).some(key => key.toLowerCase() === "harness_id") ||
    (bodyId != null && bodyId !== "") || args.files?.some(file => file.field === "harness_id")) return error;
  const param = op.parameters.find(p => p.name === "harness_id");
  const content = op.requestBody?.content;
  const multipart = Boolean(args.files?.length || (content?.["multipart/form-data"] && !content["application/json"]));
  const schema = multipart ? content?.["multipart/form-data"]?.schema : jsonBodySchema(op);
  if (!param && !hasHarnessIdField(doc, schema)) return error;
  const where = param ? "Pass harness_id=<solution-id> as a parameter." : "Set harness_id in the request body to the solution ID.";
  const hint = `This operation accepts harness_id. ${where} \`${cavelonCommand("harness", "list")}\` shows the solutions visible to this credential.`;
  return new CavelonError(error.exitCode, {
    ...error, message: error.message,
    hint: [error.hint, hint].filter(Boolean).join(" "),
    ...(error.textHint ? { textHint: `${error.textHint} ${hint}` } : {}),
  });
}

export const api: CommandSpec = {
  name: "api",
  summary: "Call any operation the instance publishes in its OpenAPI.",
  description:
    "Framework API\n" +
    "Use --framework to send the scoped service key and any signed proof from your credential store.\n" +
    "Use cavelon login for the catalog and cavelon framework login for each required credential.\n" +
    "For doc2md and OCR, pass diagnostics=true to request optional page diagnostics when api describe lists the parameter.\n" +
    "On restored_work_review_required, pause submissions and contact the installation operator with the request ID. " +
    "Wait for confirmation that new work is admitted, then reconcile the order and receipts before uploading.\n" +
    "If an upload, work_hold or receipt_hold reports restored_work_held, leave open receipts as they are and pause uploads for the order. " +
    "Ask the installation operator how to proceed with the held work. Include the request ID, order reference and affected item IDs.\n" +
    "If an upload returns 409 with tenant_capacity_exhausted, pause uploads and ask the installation operator to resolve the tenant's storage quota. " +
    "Include the request ID. Once capacity is available, check the order with get_order_by_ref and the receipt with get_order_preparation before deciding whether to resend.\n" +
    "If place_order returns 409 with tenant_capacity_exhausted, do not resend until the installation operator has resolved the tenant's capacity. Include the request ID.\n" +
    "The operation is its operationId or the short name before FastAPI's path suffix (list_harnesses).\n" +
    "Parameters: -p name=value or name=value (not --name). Body: --body '<json>', --body @file.json or --body - (stdin);\n" +
    "--json <body> still works for now but is deprecated: --json alone prints JSON, as on every command.\n" +
    "The body is checked against the operation's schema before it is sent.\n" +
    "Use apply to check the package format level against the target before import, since cavelon api and the MCP api tool send package bodies without that check.\n" +
    "As an MCP tool, or run by a coding agent (" +
    AGENT_VARIABLES.filter((v) => v.variable !== "CAVELON_AGENT").map((v) => (v.value ? `${v.variable}=${v.value}` : v.variable)).join(", ") +
    "\nor CAVELON_AGENT=1 is set), an operation that changes something returns what it would send and a confirm token,\n" +
    "and sends it with that token. Known draft creation and cloning need no personal approval; explicit --yolo also\n" +
    "skips their token round trip within its bound scope. Known import previews and database catalog reads send at once.\n" +
    "Other changes still need the person's yes: the MCP client asks them, or they send it from their own terminal.\n" +
    "A changed request needs a new preview; confirm: true is refused. Instance confirmation requirements always win.\n" +
    "Run by an agent, one the instance marks for a person only (x-cavelon-person-only) is refused, as is a body that\n" +
    "sends a file outside the solution folder. Secret body fields (x-cavelon-secret) are refused in every mode, including\n" +
    "a person's terminal; enter passwords, keys and keytabs in the Admin. On an\n" +
    "instance that marks no operation, one that changes a secret, creates or revokes a credential or decides an\n" +
    "approval is refused. A person's own terminal sends ordinary requests directly unless a preview token is given. Releasing held documents needs\n" +
    "a dashboard person; no kit credential sends either release operation, including with YOLO.\n" +
    "In a solution folder, the persona operations (get_bot_persona, upsert_bot_persona, …) get the folder's solution as\n" +
    "harness_id when none is passed, since without it they reach the tenant's default route.\n" +
    "After a 404, the kit points out a missing harness_id where the instance's contract accepts one.",
  readOnly: false,
  destructive: true,
  mcpTool: "api",
  positionals: [
    { name: "operation", description: "operationId or its short name.", required: true },
    { name: "params", description: "Parameters as name=value.", variadic: true },
  ],
  options: {
    framework: { type: "boolean", description: "Use local Framework access for a published Framework operation. Never pass credentials as parameters." },
    param: { type: "string", short: "p", multiple: true, value: "<name=value>", description: "A path, query or header parameter." },
    body: { type: "string", value: "<json|@file|->", description: "The request body: JSON, @file.json or - for stdin (--json <body> is a deprecated alias)." },
    file: { type: "string", multiple: true, value: "<field=path>", description: "Attach a file to a multipart body." },
    "file-sha256": { type: "string", multiple: true, value: "<hex>", cliOnly: true, description: "Require the previewed SHA-256 before sending. Supply one digest per --file, in the same order." },
    output: { type: "string", value: "<file>", description: "Write the response to a new file in an existing writable directory. An unsuitable destination is refused before sending.", cliOnly: true },
    confirm: {
      type: "string",
      value: "<token>",
      mcpToken: true,
      description:
        "Send a previewed operation: run by a coding agent or as an MCP tool, the token its preview returned. " +
        "Known routine changes need no person; other changes require personal approval. A person's terminal sends directly unless a preview token is given.",
    },
    limit: { type: "string", value: "<n>", description: "Show at most n items of a list response (default 50, 0 for all)." },
  },
  examples: [
    "cavelon api list_harnesses",
    "cavelon api get_harness_by_slug slug=support",
    "cavelon api create_knowledge_base --body '{\"name\": \"FAQ\"}'",
  ],
  preprocess: (args, warn) => splitConfirm(splitJsonBody(args, warn)),
  async run(ctx, input) {
    const name = positional(input, "operation")!;
    const framework = boolOption(input, "framework");
    const driven = drivenByAgent(ctx);
    const confine = framework || driven !== undefined;
    const rawOutput = stringOption(input, "output");
    const output = rawOutput ? await confinedPath(ctx, rawOutput, "The output file", confine) : undefined;
    if (output) {
      try {
        const existing = await fs.lstat(output).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
          return undefined;
        });
        if (existing) throw new CavelonError(ExitCode.conflict, { code: "output_exists", message: "Output file already exists. Choose a new file. Nothing was sent." });
        const parent = path.dirname(output);
        if (!(await fs.stat(parent)).isDirectory()) throw new Error("Expected an output directory");
        await fs.access(parent, constants.W_OK | constants.X_OK);
      } catch (error) {
        if (error instanceof CavelonError) throw error;
        throw new CavelonError(ExitCode.failure, {
          code: "output_write_failed",
          message: "The output path needs an existing, writable directory. Nothing was sent.",
          hint: "Create the directory or choose a new output path.",
          details: { sent: false },
        });
      }
    }
    if (framework) await requirePersonal(ctx);
    const doc = await (await ctx.contracts()).openapi({ refresh: framework });
    const op = framework ? frameworkOperation(doc, name) : findOperation(doc, name);
    if (!framework && op.path.startsWith("/api/v1/framework/")) {
      throw usageError("Use cavelon api --framework for this route after cavelon framework login. The personal login is for metadata.");
    }
    if (matchedLoosely(op, name)) ctx.warn(`"${name}" is taken as ${op.alias} (${op.method} ${op.path}).`);
    // An MCP client, or a coding agent in its shell: the same guards hold for both.
    // Admin-session operations must stop before opening a body file or reading stdin.
    if (privacyRelease(op) || (op.path === CERTIFICATE && (op.method === "PUT" || op.method === "DELETE"))) {
      throw new CavelonError(ExitCode.needsAction, {
        code: "operation_for_a_person",
        message: `${op.alias} requires a dashboard person; cavelon holds a token and does not send this request.`,
        hint: op.path === CERTIFICATE ? `A person manages the certificate in ${CERTIFICATE_ADMIN}.` : keptForPerson(op, operations(doc))!.hint,
      });
    }
    const args: CallArguments = { params: parseParams(input) };
    await solutionForPersona(ctx, op, args.params!);
    const rawBody = stringOption(input, "body");
    if (rawBody !== undefined) args.body = await readBody(ctx, rawBody, confine);
    // This credential is independent of the manifest size and of older schema annotations.
    if (op.method === "POST" && op.path === ORDER_ROUTE && (args.body as { retrieval?: { token?: unknown } } | null)?.retrieval?.token != null) {
      throw new CavelonError(ExitCode.needsAction, {
        code: "secret_field_for_a_person",
        message: "The order sets retrieval.token. CLI and MCP requests cannot carry retrieval credentials.",
        hint: ORDER_CREDENTIAL_HINT,
        details: { fields: ["retrieval.token"] },
      });
    }
    for (const spec of listOption(input, "file")) {
      const at = spec.indexOf("=");
      if (at <= 0) throw usageError(`--file "${spec}" is not field=path.`);
      const file = await confinedPath(ctx, spec.slice(at + 1), "The file", confine);
      args.files = [...(args.files ?? []), { field: spec.slice(0, at), path: file }];
    }
    if (driven) {
      const kept = keptForPerson(op, operations(doc));
      if (kept) {
        // A policy, not a mistyped command: a person has to run it (exit 5, "needs a person").
        throw new CavelonError(ExitCode.needsAction, {
          code: "operation_for_a_person",
          message: refusal(op, kept, driven),
          hint: kept.hint,
          details: { source: kept.source, ...(kept.reason ? { reason: kept.reason } : {}) },
        });
      }
    }
    const secrets = secretsIn(doc, op, args);
    if (secrets.length) throw secretRefusal(op, secrets);
    checkDiscoveryCertificate(doc, op, args);
    if (framework) prepareFramework(op, args);
    const files = await captureUploads(ctx, args, listOption(input, "file-sha256"));
    if ((driven || (typeof input.options.confirm === "string" && input.options.confirm !== "")) && (!op.readOnly || op.method === "POST")) {
      const preview = await previewUnlessConfirmed(ctx, input, doc, op, args, driven, files);
      if (preview) return preview;
    }
    // A person's own terminal sends what they typed: the instance's confirmation is asked for if the instance asks for it.
    if (!driven && !op.readOnly) ctx.approved = { guarded: false };
    if (output && (!op.readOnly || op.method === "POST")) {
      args.beforeSend = async () => {
        try {
          await checkNewFile(output);
        } catch (error) {
          if (error instanceof CavelonError) throw error;
          const exists = (error as NodeJS.ErrnoException).code === "EEXIST";
          throw new CavelonError(exists ? ExitCode.conflict : ExitCode.failure, {
            code: exists ? "output_exists" : "output_write_failed",
            message: "Cannot create the output file. Nothing was sent.",
            hint: "Choose a new file in a writable directory.",
            details: { sent: false },
          });
        }
      };
    }
    // Re-encoding parsed JSON can round integer IDs in a saved response.
    args.preserveBytes = Boolean(output);
    if (framework) {
      const response = await callFramework(ctx, doc, op, args)
        .catch((error: unknown) => { throw missingHarnessIdHint(error, doc, op, args); });
      return render(response);
    }
    const client = await ctx.client();
    const result = await callOperation(ctx, client, doc, op, args)
      .catch((error: unknown) => { throw missingHarnessIdHint(error, doc, op, args); });
    const guide = KB_ORDER_OPERATIONS["guide.preview"];
    if (op.method === guide.method && op.path === guide.path) warnMissingEffectiveDescriptions(ctx, result.data);
    if (op.method === "GET" && (op.path === CERTIFICATES || op.path === CERTIFICATE)) {
      result.data = op.path === CERTIFICATES ? certificateList(result.data) : certificateMetadata(result.data);
      delete result.bytes;
    }
    return render(result);

    async function render(result: CallResult): Promise<CommandResult> {
      if (output) {
        const content = result.bytes ?? (typeof result.data === "string" ? result.data : stringifyJson(result.data, null, 2));
        try {
          await writeNewFile(output, content, 0o600, (error, complete) => {
            const exists = (error as NodeJS.ErrnoException).code === "EEXIST";
            const reason = error instanceof CavelonError ? error.message
              : exists ? "The output file already exists." : "Could not publish the output file.";
            return new CavelonError(exists ? ExitCode.conflict : ExitCode.failure, {
              code: exists ? "output_exists" : "output_write_failed",
              message: `The request was sent. ${reason} The complete response is in ${complete}.`,
              hint: "Use the saved response instead of sending the request again.",
              details: { sent: true, response_status: result.status, response_file: complete },
            });
          });
        } catch (error) {
          if (error instanceof CavelonError) throw error;
          throw new CavelonError(ExitCode.failure, {
            code: "output_write_failed",
            message: "The request completed, but the response could not be saved to the output file.",
            hint: op.readOnly ? "Check the output path or choose a new file." : "Check the instance's current state before repeating the request.",
            details: { sent: true, response_status: result.status },
          });
        }
        const size = typeof content === "string" ? Buffer.byteLength(content) : content.length;
        return { data: { status: result.status, written: rawOutput, bytes: size }, text: `Wrote ${size} bytes to ${rawOutput}.` };
      }
      if (result.bytes) {
        throw validationError(`${op.alias} answered ${result.contentType} (${result.bytes.length} bytes).`, undefined, "Save it with --output <file>.");
      }
      const limit = intOption(input, "limit", { min: 0, fallback: 50 })!;
      const { data, total } = truncate(result.data, limit);
      if (total !== undefined) ctx.warn(`Showing ${limit} of ${total} items; pass --limit 0 for all, or --output <file>.`);
      const text = typeof data === "string" ? data : data === null ? `${result.status} (no content)` : stringifyJson(data, null, 2);
      // The generic API's stdout is the response body, including with the legacy --json <body> syntax.
      if (ctx.mode === "cli" && !ctx.json && !op.readOnly) {
        const outcome = result.status === 202 ? "Request accepted" : "Change request succeeded";
        ctx.io.stderr.write(`${outcome} (HTTP ${result.status}).\n`);
      }
      return { data, text };
    }
  },
};

// Keep the bytes checked at preview or terminal handoff through approval and dispatch.
async function captureUploads(ctx: Context, args: CallArguments, expected: string[]) {
  const uploads = args.files ?? [];
  if (expected.length && (expected.length !== uploads.length || expected.some(hash => !/^[0-9a-f]{64}$/i.test(hash)))) {
    throw usageError("Supply one 64-digit hexadecimal --file-sha256 per --file, in the same order.");
  }
  const files = [];
  for (const [index, upload] of uploads.entries()) {
    const file = path.relative(ctx.io.cwd, upload.path) || upload.path;
    const bytes = await fs.readFile(upload.path).catch(() => {
      throw usageError(`Cannot read upload file "${file}".`, "Check the --file path and read permissions.");
    });
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (expected.length && sha256 !== expected[index]!.toLowerCase()) {
      throw new CavelonError(ExitCode.conflict, {
        code: "upload_file_changed", message: `"${file}" does not match the previewed SHA-256. Nothing was uploaded.`,
        hint: "Check the file and request a new preview before sending.",
      });
    }
    upload.content = new Blob([bytes]);
    files.push({ field: upload.field, file, sha256 });
  }
  return files;
}

/**
 * What a changing operation would send, when an agent has not confirmed it
 * yet; undefined when allowed. Known routine effects use a request token
 * without a personal dialog (or scoped YOLO for the first call). Unknown,
 * shared and instance-guarded effects still require a person's approval.
 * A supplied stale token is never ignored, including on read-only POSTs.
 */
async function previewUnlessConfirmed(
  ctx: Context,
  input: Input,
  doc: Parameters<typeof previewRequest>[0],
  op: Operation,
  args: CallArguments,
  driven: DrivenBy | undefined,
  files: Awaited<ReturnType<typeof captureUploads>>,
): Promise<CommandResult | undefined> {
  const given = input.options.confirm;
  if (given === true) throw confirmTokenRequired("api");
  const request = previewRequest(doc, op, args);
  const policy = apiApproval(op, args);
  const needsPerson = policy === "person";
  const harness = op.path === "/api/v1/harnesses/{harness_id}/clone" ? { id: args.params?.harness_id?.at(-1) ?? "" } : undefined;
  if ((given === undefined || given === false) &&
      (policy === "read" || policy === "routine" && await yoloAllows(ctx, harness))) return undefined;
  const target = await actingTarget(ctx);
  const token = confirmToken({ url: target.instance, tenant: target.tenant?.id ?? undefined }, "api", { request, files });
  const route = needsPerson && driven ? personRoute(ctx, driven) : undefined;
  const replayOptions = files.length ? { "file-sha256": files.map(file => file.sha256) } : undefined;
  const terminal = replayChange(ctx, { target, token, terminal: true, options: replayOptions });
  if (typeof given === "string" && given === token) {
    if (needsPerson && driven) await personApproves(ctx, driven, {
      tool: "api", what: `Send ${request.method} ${request.path} (${op.alias}).`,
      command: terminal.person_command, instruction: terminal.instruction,
    });
    return undefined;
  }
  const stale = typeof given === "string" && given !== "";
  const bare = given === "" && driven?.by === "agent";
  ctx.changePreview = route === "terminal" ? terminal : replayChange(ctx, { target, token, options: replayOptions });
  ctx.changePreview.status = "Preview — nothing was sent.";
  const { person_command, next_command, instruction } = ctx.changePreview;
  const display = instruction ?? (route === "client" ? confirmThroughClient("api", token)
    : person_command ? confirmInTerminal(person_command)
    : next_command);
  const body = stringOption(input, "body");
  const words = [
    "api", ...(boolOption(input, "framework") ? ["--framework"] : []),
    positional(input, "operation")!,
    ...((input.positionals.params as string[] | undefined) ?? []),
    ...listOption(input, "param").flatMap(param => ["-p", param]),
    ...(body === undefined ? [] : ["--body", body]),
    ...listOption(input, "file").flatMap(file => ["--file", file]),
    ...files.flatMap(file => ["--file-sha256", file.sha256]),
  ];
  const confirm = needsPerson
    ? route === "client" ? confirmThroughClient("api", token) : confirmInTerminal(personCommand(...words))
    : driven?.by === "mcp" ? `Call api again with the same arguments and confirm: "${token}". No personal approval is needed for this routine operation.`
      : personCommand(...words, "--confirm", token);
  const shown = { operation: op.alias, ...request, ...(files.length ? { files } : {}), target, sent: false };
  const lines = [`Would send ${request.method} ${request.path}. Nothing was sent.`, targetLine(target)];
  if (stale) lines.push("The confirm token is not this request's: the request changed since its preview, or the token is another one's.");
  if (bare) lines.push(needsPerson ? "A coding agent cannot send it: the person sends it from their own terminal." : "Pass this request's confirm token; a bare --confirm sends nothing.");
  if (op.confirmation) {
    lines.push(
      `The instance requires a confirmation bound to this request (x-cavelon-confirmation)${op.confirmationWhen ? `: ${op.confirmationWhen}` : ""}`,
      "cavelon asks the person; the instance does not verify their answer.",
    );
  }
  if (Object.keys(request.query).length) lines.push(`Query: ${stringifyJson(request.query)}`);
  if (Object.keys(request.headers).length) lines.push(`Headers: ${stringifyJson(request.headers)}`);
  if (request.body !== null) lines.push("Body:", stringifyJson(request.body, null, 2));
  for (const f of files) lines.push(`File: ${f.field} = ${f.file} (SHA-256 ${f.sha256})`);
  if (display) lines.push(display);
  return {
    data: {
      ...shown,
      ...(!needsPerson || route === "client" ? { confirm_token: token } : {}),
      confirm,
      ...(needsPerson ? { needs_person: route } : {}),
      ...(op.confirmation ? { instance_confirmation: op.confirmationWhen ?? true } : {}),
      ...(stale ? { token_mismatch: true } : {}),
      ...(bare ? { token_required: true } : {}),
    },
    text: lines.join("\n"),
    ...(stale ? { exitCode: ExitCode.conflict } : bare ? { exitCode: ExitCode.needsAction } : {}),
  };
}

export const apiList: CommandSpec = {
  name: "api list",
  summary: "List the operations the instance publishes.",
  description: "Shows conditional identity guidance from needs_a_person_when. --usable excludes operations with an unconditional restriction, including in --tags counts.",
  readOnly: true,
  idempotent: true,
  mcpTool: "api_list",
  options: {
    tag: { type: "string", value: "<tag>", description: "Only operations with this OpenAPI tag." },
    search: { type: "string", value: "<text>", description: "Only operations whose name, path or summary contains the text." },
    method: { type: "string", value: "<method>", description: "Only this HTTP method (GET, POST, …)." },
    tags: { type: "boolean", description: "List the tags with their operation counts instead." },
    limit: { type: "string", value: "<n>", description: "Return at most n operations (default 50, 0 for all)." },
    usable: { type: "boolean", description: "Leave out the operations the instance says this credential may not send." },
    cursor: CURSOR_OPTION,
  },
  async run(ctx, input) {
    const tag = stringOption(input, "tag");
    if (tag === "Framework") await requirePersonal(ctx);
    const doc = await (await ctx.contracts()).openapi({ refresh: tag === "Framework" });
    let ops = operations(doc);
    const access = await listAccess(ctx);
    const method = stringOption(input, "method")?.toUpperCase();
    const search = stringOption(input, "search")?.toLowerCase();
    const tagsOnly = boolOption(input, "tags");
    if (!tagsOnly) {
      if (tag) {
        ops = ops.filter(o => o.tags.includes(tag));
        if (tag === "Framework" && !ops.length) throw usageError("This instance publishes no Framework API tag.", "Check cavelon status and ask the operator to publish or upgrade the Framework API.");
        if (ops.length === 0) throw usageError(`No operations tagged "${tag}".`, `\`${cavelonCommand("api", "list", "--tags")}\` shows the tags.`);
      }
      if (method) ops = ops.filter(o => o.method === method);
      if (search) ops = ops.filter(o => [o.operationId, o.path, o.summary ?? ""].some(s => s.toLowerCase().includes(search)));
    }
    const usableOnly = boolOption(input, "usable");
    const marks = new Map(ops.map((o) => [o, operationAccess(access, `${o.method} ${o.path}`)]));
    if (usableOnly) ops = ops.filter((o) => marks.get(o)!.allowed !== false);
    if (tagsOnly) {
      const counts = new Map<string, number>();
      for (const op of ops) for (const tag of op.tags.length ? op.tags : ["(none)"]) counts.set(tag, (counts.get(tag) ?? 0) + 1);
      const items = [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([tag, count]) => ({ tag, operations: count }));
      return { data: { items }, text: table(items, ["tag", "operations"]) };
    }
    // 0 lists them all, as `api --limit 0` shows a whole response.
    const wanted = intOption(input, "limit", { min: 0, max: 1000, fallback: 50 })!;
    const limit = wanted === 0 ? Math.max(ops.length, 1) : wanted;
    const page = pageOf(
      ops.map((o) => ({
        operation: o.alias,
        operation_id: o.operationId,
        method: o.method,
        path: o.path,
        summary: o.summary ?? null,
        tags: o.tags,
        read_only: o.readOnly,
        ...accessFields(marks.get(o)!),
      })),
      limit,
      stringOption(input, "cursor"),
    );
    const flags = [tag ? ["--tag", tag] : [], method ? ["--method", method] : [], search ? ["--search", search] : [], usableOnly ? ["--usable"] : []].flat();
    const marked = page.items.some((i) => i.may_send === false);
    const conditional = page.items.filter(i => i.may_send !== false && i.needs_a_person_when !== null);
    return {
      data: { ...page, credential_published: Boolean(access) },
      text:
        table(
          page.items.map((i) => ({ ...i, access: i.reason ?? (i.needs_a_person ? "a person" : i.needs?.length ? `needs ${i.needs.join(" and ")}` : "") })),
          marked ? ["operation", "method", "path", "access", "summary"] : ["operation", "method", "path", "summary"],
        ) +
        (conditional.length ? `\nNeeds a person only when (ordinary requests remain usable):${conditional.map(i => `\n  ${i.method} ${i.path}: ${clip(i.needs_a_person_when!, 240)}`).join("")}` : "") +
        `\n${page.items.length} of ${page.total}` +
        (marked ? `\nOperations with an access entry are ones this credential may not send, as the instance says; --usable leaves them out.` : "") +
        moreHint(page.next_cursor, cavelonCommand("api", "list", ...flags)),
    };
  },
};

/** What the credential may do, for marking operations; undefined without a token or an answer. */
async function listAccess(ctx: Context): Promise<CredentialAccess | undefined> {
  try {
    const session = await ctx.session();
    return session.token ? await accessFor(await ctx.client()) : undefined;
  } catch {
    return undefined;
  }
}

/** An operation's entry as the credential may send it: may_send null where the instance does not say. */
function accessFields(mark: OperationAccess) {
  return {
    may_send: mark.allowed,
    ...(mark.withheld && { reason: mark.withheld }),
    needs_a_person: mark.person ?? null,
    needs_a_person_when: mark.personWhen ?? null,
    needs: mark.missing ?? null,
  };
}

export const apiDescribe: CommandSpec = {
  name: "api describe",
  summary: "Show one operation's parameters, body and responses.",
  description: "Shows published fields, including optional page diagnostics for doc2md and OCR on platforms that offer them. Shows the credential's published needs_a_person_when as advisory guidance. Its reason describes the condition. An unconditional restriction still takes precedence.",
  readOnly: true,
  idempotent: true,
  mcpTool: "api_describe",
  positionals: [{ name: "operation", description: "operationId or its short name.", required: true }],
  async run(ctx, input) {
    const contract = await (await ctx.contracts()).openapi();
    const doc = exactOpenApiNode(contract, contract);
    const name = positional(input, "operation")!;
    const op = findOperation(doc, name);
    if (matchedLoosely(op, name)) ctx.warn(`"${name}" is taken as ${op.alias}; that is the name \`cavelon api\` takes.`);
    const bodyTypes = Object.keys(op.requestBody?.content ?? {});
    const bodySchema = jsonBodySchema(op) ?? op.requestBody?.content?.[bodyTypes[0] ?? ""]?.schema;
    const responses = Object.fromEntries(
      Object.entries(op.responses)
        .filter(([code]) => code.startsWith("2"))
        .map(([code, r]) => [code, describeSchema(doc, r.content?.["application/json"]?.schema, "response")]),
    );
    // Who may send it: the instance's own marker, else the kit's rule for an instance that marks none.
    const kept = keptForPerson(op, operations(doc));
    const secrets = secretPaths(doc, bodySchema);
    const binding = frameworkBinding(op);
    const data = {
      operation: op.alias,
      operation_id: op.operationId,
      ...(binding ? { framework: binding } : {}),
      method: op.method,
      path: op.path,
      read_only: op.readOnly,
      ...accessFields(operationAccess(await listAccess(ctx), `${op.method} ${op.path}`)),
      person_only: kept ? { source: kept.source, reason: kept.reason ?? null, hint: kept.hint } : null,
      secret_fields: secrets,
      confirmation: op.confirmation ? { required: true, when: op.confirmationWhen ?? null } : null,
      tags: op.tags,
      summary: op.summary ?? null,
      description: op.description ? clip(op.description, 1500) : null,
      parameters: op.parameters.map((p) => ({
        name: p.name,
        in: p.in,
        required: Boolean(p.required),
        type: schemaTypes(p.schema).filter((t) => t !== "null").join("|") || "string",
        ...(p.schema?.default !== undefined ? { default: p.schema.default } : {}),
        description: p.in === "header" && p.name.toLowerCase() === "x-end-user-token"
          ? "Supplied by the host application's end-user sign-in. CLI and MCP parameters cannot carry it."
          : p.description ?? (p.schema?.description as string | undefined) ?? null,
      })),
      body: op.requestBody
        ? { required: Boolean(op.requestBody.required), content_types: bodyTypes, schema: describeSchema(doc, bodySchema, "body") }
        : null,
      responses,
    };
    const lines = [`${op.method} ${op.path}  (${op.readOnly ? "read-only" : "changing"})`, op.summary ?? ""];
    if (binding) lines.push(`Framework API: use --framework with ${binding.scope}${binding.proof ? " and " + binding.proof : ""} stored by cavelon framework login.`);
    if (data.reason) lines.push(`Not for this credential: ${data.reason}.`);
    if (data.may_send !== false && data.needs_a_person_when !== null) lines.push(`Needs a person only when: ${data.needs_a_person_when}. Ordinary requests remain usable; the instance decides every request.`);
    if (kept) {
      lines.push(
        kept.source === "instance"
          ? `For a person only (x-cavelon-person-only${kept.reason ? `: ${kept.reason}` : ""}): an agent does not send it. ${kept.hint}`
          : `For a person: it ${kept.reason}, and this instance marks no operation, so an agent does not send it. ${kept.hint}`,
      );
    }
    if (secrets.length) lines.push(`Secret values (x-cavelon-secret): ${secrets.join(", ")}. ${op.path === ORDER_ROUTE ? ORDER_CREDENTIAL_HINT : "Enter them in the Admin; cavelon api never sends them."}`);
    if (op.confirmation) {
      lines.push(
        `Bound confirmation required (x-cavelon-confirmation)${op.confirmationWhen ? `: ${op.confirmationWhen}` : "."} cavelon asks the instance for the ` +
          "confirmation once the person approved the call: in their own terminal, or in the MCP client's dialog. The instance binds the id to the token, tenant and exact request; it does not verify the person's answer.",
      );
    }
    if (data.description && data.description !== op.summary) lines.push("", data.description);
    if (data.parameters.length) {
      const columns = ["name", "in", "required", "type"];
      if (data.parameters.some(p => "default" in p)) columns.push("default");
      lines.push("", "Parameters:", table(data.parameters, [...columns, "description"]));
    }
    if (data.body) lines.push("", `Body (${bodyTypes.join(", ")}${data.body.required ? ", required" : ""}):`, stringifyJson(data.body.schema, null, 2));
    if (Object.keys(responses).length) lines.push("", "Responses:", stringifyJson(responses, null, 2));
    return { data, text: lines.join("\n") };
  },
};
