import { stringifyJson } from "./integer-json.js";
import { accessOf, operationAccess } from "./access.js";
import { refuseForAgent } from "./agent-env.js";
import { boolOption, positional, type CommandSpec, type Context, type Input } from "./command.js";
import { credentialStores, removeEntry } from "./credentials.js";
import { CavelonError, ExitCode, usageError, validationError } from "./errors.js";
import { ApiClient, exitCodeForStatus } from "./http.js";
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
  return { url: client.url, prefix: "framework:" + stringifyJson([client.url, person.tenant_id, person.user.id]) + ":" };
}

function keyringUnavailable() {
  return new CavelonError(ExitCode.needsAction, {
    code: "framework_keyring_unavailable",
    message: "Framework credentials require the system keyring. File storage is disabled for these entries.",
    hint: "Unlock the system keyring and unset CAVELON_CREDENTIAL_STORE=file, then try again.",
  });
}

async function frameworkStore(ctx: Context) {
  const store = (await credentialStores(ctx.io.env)).find(s => s.kind === "keyring");
  if (!store) throw keyringUnavailable();
  return store;
}

async function manage(ctx: Context, input: Input, remove: boolean) {
  refuseForAgent(ctx, "Managing Framework credentials", remove ? "cavelon framework logout <scope>" : "cavelon framework login <scope>");
  const slot = positional(input, "scope")!;
  if (!slots.includes(slot)) throw usageError("Unknown Framework credential name.", slotHelp);
  const { prefix } = await account(ctx).catch((error: unknown) => {
    if (!remove || !(error instanceof CavelonError)) throw error;
    throw new CavelonError(error.exitCode, {
      code: "framework_logout_incomplete",
      status: error.status,
      message: `Could not verify the Framework identity for ${slot}. Any stored entry was left in place.`,
      hint: "Restore access to the instance, sign in as the same person in the same tenant, then retry Framework logout.",
      details: { scope: slot, reason: error.code },
    });
  });
  if (remove) {
    // A legacy file entry can coexist with a keyring entry. Verify both independently.
    const stores = await credentialStores(ctx.io.env);
    const keyring = await removeEntry(stores.find(s => s.kind === "keyring"), prefix + slot);
    const file = await removeEntry(stores.find(s => s.kind === "file"), prefix + slot);
    if ([keyring, file].some(result => result === "remaining" || result === "unavailable")) {
      throw new CavelonError(ExitCode.needsAction, {
        code: "framework_logout_incomplete",
        message: `Logout incomplete for ${slot} (keyring ${keyring}, legacy file ${file}).`,
        hint: "Unlock the keyring, unset CAVELON_CREDENTIAL_STORE=file, check private file permissions and retry logout.",
        details: { scope: slot, keyring, file },
      });
    }
    const deleted = keyring === "removed" || file === "removed";
    return { data: { scope: slot, deleted }, text: deleted ? `Removed ${slot} locally.` : `No local entry for ${slot}.` };
  }
  const project = (await ctx.session()).project?.root ?? (await git(["rev-parse", "--show-toplevel"], ctx.io.cwd))?.trim();
  if (project && within(await realPath(project), await realPath(configDir(ctx.io.env)), true)) {
    throw usageError("Move the private Cavelon config directory outside the repository before storing credentials.");
  }
  const store = await frameworkStore(ctx);
  const pipe = boolOption(input, "token-stdin");
  if (pipe ? ctx.io.stdin.isTTY : !canAsk(ctx) || !ctx.io.stdin.setRawMode) {
    throw usageError("Use a hidden terminal prompt or pipe a single credential with --token-stdin.");
  }
  const value = (pipe ? await readAll(ctx.io.stdin) : await readHidden(ctx.io, "Framework credential (hidden): ")).trim();
  if (!/^[!-~]+$/.test(value) || value.startsWith("cvpat_")) throw usageError("Supply one service key or signed proof. Keep personal tokens in cavelon login.");
  for (const other of slots) {
    if (other !== slot && await store.get(prefix + other).catch(() => { throw keyringUnavailable(); }) === value) {
      throw usageError("This credential already belongs to another scope or proof. Use a separate credential.");
    }
  }
  try {
    await store.set(prefix + slot, value);
    return { data: { scope: slot, store: store.kind }, text: `Stored ${slot} locally (${store.kind}). Access is checked on use.` };
  } catch {
    throw keyringUnavailable();
  }
}

const positionals = [{ name: "scope", description: slotHelp, required: true }];
export const frameworkLogin: CommandSpec = {
  name: "framework login", summary: "Store one scoped service key or signed proof for your user and tenant.",
  description: "Requires an unlocked system keyring. A person runs this after cavelon login. Use a hidden prompt or pipe from a password manager. Never enter a credential as an argument.",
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

// Service responses can include document content. Keep only the server-generated
// request ID, a numeric delay and known refusal codes for their specific routes.
class FrameworkRefusal extends CavelonError {}

const workReview = "restored_work_review_required";
const workHeld = "restored_work_held";
const tenantCapacity = "tenant_capacity_exhausted";

const reviewTarget = "Read the accepted target with get_order_by_ref. Review the changes and set expected_fingerprint to the current fingerprint.";
const deliveryCorrections = [
  { route: "submit_order_item", status: 409, order_code: "item_not_in_manifest",
    hint: "Read the accepted target with get_order_by_ref. Compare the document ID, version, checksum and media type with the accepted manifest." },
  { route: "submit_order_item", status: 422, order_code: "checksum_mismatch",
    hint: "Recompute the checksum of the file bytes and compare it with the accepted manifest." },
  { route: "submit_order_item", status: 415, order_code: "unsupported_media_type",
    hint: "Check the collection's allowed formats and the media type in the accepted manifest." },
  { route: "submit_order_item", status: 413, order_code: "payload_too_large",
    hint: "Check the file size against the tenant and collection limits." },
  { route: "place_order", status: 413, order_code: "payload_too_large",
    hint: "Check the order size against the published request limit." },
  { route: "submit_order_item", status: 422, order_code: "invalid_delivery",
    hint: "Check the item metadata against api describe submit_order_item. Omit unsupported fields." },
  { route: "place_order", status: 422, order_code: "invalid_delivery",
    hint: "Use the assigned profile and direct item uploads. Check the manifest against api describe place_order." },
  { route: "place_order", status: 409, order_code: "external_ref_mismatch",
    hint: "Use the same external_ref in the path and the manifest." },
  { route: "place_order", status: 409, order_code: "unexpected_predecessor",
    hint: "Check the external reference. For a first order, omit expected_fingerprint and removed." },
  { route: "place_order", status: 409, order_code: "missing_manifest",
    hint: "Stop and ask the operator to recover the accepted manifest." },
  { route: "place_order", status: 403, order_code: "removal_forbidden",
    hint: "Keep the documents or request removal permission for this source." },
  { route: "place_order", status: 409, order_code: "base_fingerprint_mismatch",
    hint: "Read the accepted target with get_order_by_ref. Rebuild the increment against its current fingerprint." },
  { route: "place_order", status: 409, order_code: "expected_fingerprint_required", hint: reviewTarget },
  { route: "place_order", status: 409, order_code: "expected_fingerprint_mismatch", hint: reviewTarget },
  { route: "place_order", status: 409, order_code: "order_superseded", hint: reviewTarget },
  { route: "place_order", status: 409, order_code: "removal_confirmation_mismatch",
    hint: "Compare the accepted manifest with the new one. Confirm exactly the document IDs you intend to remove in removed." },
];

function frameworkRefusal(binding: Binding, credentials: string[], status: number, headers: Headers, body: unknown) {
  const { scope, proof } = binding;
  const delivery = scope === "framework.orders.write";
  const refusal = body as { detail?: unknown; error?: { code?: unknown; reason_code?: unknown } } | null;
  const error = refusal?.error;
  const reason = error?.reason_code;
  const missingDelivery = delivery && status === 404;
  const unknownOrder = missingDelivery && error?.code === "unknown_knowledge_base";
  const upload = binding === bindings.get("submit_order_item");
  const placeOrder = binding === bindings.get("place_order");
  const correction = deliveryCorrections.find(entry =>
    binding === bindings.get(entry.route) && entry.status === status && entry.order_code === error?.code);
  const storagePending = upload && status === 503 && error?.code === "storage_unavailable";
  const capacityExhausted = (upload || placeOrder) && status === 409 && error?.code === tenantCapacity;
  const uploadHold = status === 409 && upload && (error?.code === workReview || error?.code === workHeld) ? error.code : undefined;
  const toolReview = status === 409 && refusal?.detail === workReview &&
    (binding === bindings.get("framework_doc2md") || binding === bindings.get("framework_ocr"));
  const hold = uploadHold ?? (toolReview ? workReview : undefined);
  const disabled = missingDelivery && reason === "order_resource_disabled";
  const preparation = binding.route.endsWith("/preparation");
  const missingProfile = missingDelivery && preparation && reason === "not_found";
  const neutral = missingDelivery && !preparation && !error && refusal?.detail === "Collection not found";
  const id = headers.get("x-request-id") ?? "";
  const delay = headers.get("retry-after") ?? "";
  const safe = (value: string) => !credentials.some(c => value.toLowerCase().includes(c.toLowerCase()));
  const request = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) && safe(id);
  const wait = /^\d{1,9}$/.test(delay) && safe(delay) && (status === 429 || (storagePending && Number(delay) > 0));
  const details = {
    ...(request && { request_id: id }),
    ...(wait && { retry_after_seconds: Number(delay) }),
    ...(unknownOrder && { order_code: "unknown_knowledge_base" }),
    ...(storagePending && { order_code: "storage_unavailable" }),
    ...(capacityExhausted && { order_code: tenantCapacity }),
    ...(uploadHold && { order_code: uploadHold }),
    ...(correction && { order_code: correction.order_code }),
    ...(toolReview && { reason_code: workReview }),
    ...(missingProfile && { reason_code: "not_found" }),
    ...(disabled && { reason_code: "order_resource_disabled" }),
  };
  const denied = status === 401 || status === 403;
  const missing = status === 404 || status === 405;
  let hint: string;
  if (correction) {
    hint = correction.hint;
  } else if (status === 401) {
    hint = `Check expiry and revocation of ${scope}${proof ? " and " + proof : ""}. Renew the affected entry with cavelon framework login.`;
  } else if (status === 403) {
    hint = `Check the tenant grant, ${scope} and the resource binding${proof ? " and user permissions" : ""} with the operator.`;
  } else if (disabled) {
    hint = "Check the external reference first, then check the tenant's Knowledge base orders setting (kb_order_profiles.preparation_enabled_for_tenant) with cavelon api read_capabilities --json.";
  } else if (unknownOrder) {
    hint = "Check the external reference, key binding and whether the first order was accepted.";
  } else if (missingProfile) {
    hint = "Check preparation visibility, the assigned profile and the exact reference with the tenant administrator.";
  } else if (neutral) {
    hint = "Check the exact external reference and the delivery key binding. This response does not establish whether the collection exists.";
  } else if (missing) {
    hint = "Check resource visibility, the ID and the published route. This response does not establish whether the resource exists.";
  } else if (hold === workReview) {
    hint = "Pause submissions and contact the installation operator with the request ID. Wait for confirmation that new work is admitted.";
    if (upload) hint += " Then reconcile the order with get_order_by_ref and the receipt with get_order_preparation before uploading.";
  } else if (hold === workHeld) {
    hint = "Leave the receipt open and do not resend. Ask the installation operator how to proceed with this held work. Include the request ID, order reference and item ID.";
  } else if (capacityExhausted && upload) {
    hint = "Pause uploads and ask the installation operator to resolve the tenant's storage quota. Include the request ID. " +
      "Once capacity is available, reconcile the order with get_order_by_ref and the receipt with get_order_preparation before deciding whether to resend.";
  } else if (capacityExhausted) {
    hint = "Do not resend until the installation operator has resolved the tenant's capacity. Include the request ID.";
  } else if (status === 409) {
    hint = delivery ? "Read the accepted order with get_order_by_ref before resubmitting." : "Read the current state again before retrying.";
  } else if (wait) {
    hint = `Wait at least ${Number(delay)} seconds before retrying.`;
  } else if (storagePending) {
    hint = "Storage is unconfirmed. Check service availability with the operator.";
  } else if (status === 429) {
    hint = "Wait for capacity before retrying.";
  } else if ([400, 413, 415, 422].includes(status)) {
    hint = "Check parameters, file type and size against cavelon api describe and the instance limits.";
  } else {
    hint = "Check service availability with the operator.";
  }
  if (delivery && binding.route.startsWith("POST ") && (status >= 500 || status === 408 || status === 429)) {
    hint += upload
      ? " Check the target with get_order_by_ref and the receipt with get_order_preparation before sending again."
      : " Check the existing order with get_order_by_ref before sending again.";
  }
  const message = hold === workReview ? `New Framework work is paused after a restore (HTTP 409, ${hold}).`
    : hold === workHeld ? `The upload receipt is held after a restore (HTTP 409, ${hold}).`
    : capacityExhausted && upload ? `The upload would exceed the tenant's storage limit (HTTP 409, ${tenantCapacity}).`
    : capacityExhausted ? `The order request would exceed the tenant's capacity (HTTP 409, ${tenantCapacity}).`
    : correction ? `Delivery refused (HTTP ${status}, ${correction.order_code}).`
    : `Framework request failed (HTTP ${status}). No automatic retry.`;
  return new FrameworkRefusal(exitCodeForStatus(status), {
    code: denied ? "framework_access_denied" : missing ? "framework_not_found" : "framework_request_failed",
    status, hint, details: Object.keys(details).length ? details : undefined,
    message: message + (request ? " Request ID " + id + "." : ""),
  });
}

export async function callFramework(ctx: Context, doc: OpenApiDoc, op: Operation, args: CallArguments) {
  const binding = frameworkBinding(op)!;
  const { scope, proof, route } = binding;
  const { url, prefix } = await account(ctx, route);
  const store = await frameworkStore(ctx);
  const headers: Record<string, string> = {};
  for (const slot of proof ? [scope, proof] : [scope]) {
    const stored = await store.get(prefix + slot).catch(() => { throw keyringUnavailable(); });
    if (!stored) throw new CavelonError(ExitCode.needsAction, { code: "framework_credential_missing",
      message: `No local ${slot} for this instance, tenant and user.`, hint: `A person runs cavelon framework login ${slot} in their own terminal.` });
    headers[slot === scope ? "X-API-Key" : slot] = stored;
  }
  try {
    // A client with no default bearer, tenant, confirmer or metadata probes.
    const result = await callOperation(ctx, new ApiClient({ url }, ctx.io.env), doc, op, {
      ...args, headers, sendTenant: false, timeoutMs: 160000,
      refusal: (status, received, body) => frameworkRefusal(binding, Object.values(headers), status, received, body),
    });
    // Older catalogs advertised 200 without a response schema. A staged upload
    // on the beta contract must identify the accepted document before use.
    if (op.alias === "submit_order_item" && result.status !== 200 &&
        (result.status !== 202 || typeof (result.data as { document_id?: unknown } | null)?.document_id !== "string")) {
      throw new Error("Missing upload acceptance");
    }
    const text = stringifyJson(result.data) ?? "";
    if (Object.values(headers).some(v => text.includes(v) || (result.bytes && Buffer.from(result.bytes).includes(v)))) {
      throw new Error("Credential reflected");
    }
    return result;
  } catch (error) {
    if (error instanceof CavelonError && (error.code === "invalid_json_response" ||
        (!error.status && (error.code === "output_exists" || error.code === "output_write_failed")) ||
        (error.exitCode === ExitCode.validation || error.exitCode === ExitCode.usage) && !error.status)) throw error;
    if (error instanceof FrameworkRefusal) throw error;
    throw new CavelonError(ExitCode.server, {
      code: "framework_request_failed",
      message: "No usable Framework response. No automatic retry.",
      hint: "Check service availability. Reconcile any pending delivery with get_order_by_ref before retrying.",
    });
  }
}
