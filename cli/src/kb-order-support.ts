import type { Context } from "./command.js";
import type { OpenApiDoc } from "./contracts.js";
import { CavelonError, describesSolutionRestriction, ExitCode } from "./errors.js";
import type { QueryValue } from "./http.js";
import { callStableResult, openapiOrWarn, type CallArguments, type CallResult } from "./invoke.js";
import { deref, jsonBodySchema, operationAt } from "./openapi.js";
import { kitErrorEntry } from "./kit-codes.js";
import { cavelonCommand, fill } from "./printed.js";

/**
 * What an instance offers for KB order profiles, orders and their settings,
 * decided in one place. Commands name an operation here, never a route.
 *
 * A recent instance publishes its offer in `/meta/capabilities`
 * (`kb_order_profiles.operations`): the profile schema, previews (`dry_run`)
 * of create, save and remove, the idempotent create, the preparation read and
 * the order settings with their preview. Where it publishes no offer, the
 * live OpenAPI decides as before: an operation is offered when its route is
 * published, a field when the request schema names it, a preview when the
 * operation takes `dry_run`. The order settings are the exception: without
 * the offer their version guard is not promised, so they count as missing
 * (see `settings.write`). An instance without an OpenAPI is left to answer
 * for itself, but is never sent a `dry_run` it did not promise: an instance
 * that does not know the parameter ignores it and makes the change.
 * Collection administration and findings have no capability flags. Only
 * published operations and explicit request fields establish support.
 */

/** Each operation, the route that carries it, what a person calls it, and the capability that offers it on a recent instance. */
export const KB_ORDER_OPERATIONS = {
  "profiles.list": { method: "GET", path: "/api/v1/knowledge-bases/order-profiles", what: "listing KB order profiles" },
  "profile.read": { method: "GET", path: "/api/v1/knowledge-bases/order-profiles/{slug}/document", what: "reading a KB order profile" },
  "profile.save": { method: "PUT", path: "/api/v1/knowledge-bases/order-profiles/{slug}/document", what: "saving a KB order profile" },
  "profile.create": { method: "POST", path: "/api/v1/knowledge-bases/order-profiles", what: "creating KB order profiles" },
  "profile.remove": { method: "DELETE", path: "/api/v1/knowledge-bases/order-profiles/{slug}", what: "removing KB order profiles" },
  "profile.schema": {
    method: "GET",
    path: "/api/v1/knowledge-bases/order-profiles/schema",
    what: "the KB order profile schema",
    capability: "document_schema",
  },
  "profile.propagate-schema": {
    method: "POST",
    path: "/api/v1/knowledge-bases/order-profiles/{slug}/propagate-schema",
    what: "copying a profile's metadata schema to unpinned collections",
  },
  "guide.preview": { method: "POST", path: "/api/v1/agents/{agent_id}/research-guide/preview", what: "previewing an agent's research guide", requiresOpenApi: true },
  "profile.collections": { method: "GET", path: "/api/v1/knowledge-bases/order-profiles/{slug}/collections", what: "listing collections of a KB order profile", requiresOpenApi: true },
  "preparations.list": { method: "GET", path: "/api/v1/knowledge-bases/order-profiles/{slug}/preparations", what: "listing collection preparations", requiresOpenApi: true },
  "preparations.start": { method: "POST", path: "/api/v1/knowledge-bases/order-profiles/{slug}/preparations", what: "previewing or starting collection preparation", requiresOpenApi: true },
  "preparations.affected": { method: "GET", path: "/api/v1/knowledge-bases/order-profiles/{slug}/preparations/{knowledge_base_id}/affected-documents", what: "listing documents blocking preparation", requiresOpenApi: true },
  "preparations.cancel": { method: "POST", path: "/api/v1/knowledge-bases/order-profiles/{slug}/preparations/{batch_id}/cancel", what: "cancelling queued preparations", requiresOpenApi: true },
  "findings.list": { method: "GET", path: "/api/v1/knowledge-bases/by-ref/{external_ref}/findings", what: "listing collection findings", requiresOpenApi: true },
  "findings.judge": { method: "POST", path: "/api/v1/knowledge-bases/by-ref/{external_ref}/findings/judge", what: "judging collection findings", requiresOpenApi: true },
  "orders.list": { method: "GET", path: "/api/v1/knowledge-bases/orders", what: "listing KB orders" },
  "order.read": { method: "GET", path: "/api/v1/knowledge-bases/orders/{order_id}", what: "reading a KB order" },
  "order.manifest": { method: "GET", path: "/api/v1/knowledge-bases/orders/{order_id}/manifest", what: "reading a KB order's manifest" },
  "order.by-ref": { method: "GET", path: "/api/v1/knowledge-bases/by-ref/{external_ref}/order", what: "reading the latest order of a collection" },
  "order.binding": { method: "GET", path: "/api/v1/knowledge-bases/{kb_id}/order-binding", what: "reading a knowledge base's order binding" },
  preparation: {
    method: "GET",
    path: "/api/v1/knowledge-bases/by-ref/{external_ref}/preparation",
    what: "reading how far an ordered collection is prepared",
    capability: "preparation_state",
  },
  "settings.read": { method: "GET", path: "/api/v1/knowledge-bases/order-settings", what: "reading the KB order settings", capability: "order_settings" },
  "settings.write": { method: "PATCH", path: "/api/v1/knowledge-bases/order-settings", what: "changing the KB order settings", capability: "order_settings" },
  // An older instance keeps the connection, defaults and sign-in gate in the tenant's settings.
  "tenant-settings.read": { method: "GET", path: "/api/v1/tenants/{tenant_id}", what: "reading the tenant's KB order settings" },
  "tenant-settings.write": { method: "PATCH", path: "/api/v1/tenants/{tenant_id}", what: "changing the tenant's KB order settings" },
} as const satisfies Record<string, { method: string; path: string; what: string; capability?: KbOrderCapability; requiresOpenApi?: true }>;

export const PROFILE_SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/;

export type KbOrderOperation = keyof typeof KB_ORDER_OPERATIONS;

/** What `/meta/capabilities` lists in `kb_order_profiles.operations`. */
export const KB_ORDER_CAPABILITIES = [
  "document_schema",
  "preview_create",
  "preview_update",
  "preview_delete",
  "reason_codes",
  "idempotent_create",
  "preparation_state",
  "order_settings",
  "preview_order_settings",
] as const;

export type KbOrderCapability = (typeof KB_ORDER_CAPABILITIES)[number];

/** The capabilities that change how an offered operation is called, and the operation each belongs to. */
const CALLING = {
  preview_create: { operation: "profile.create", parameter: "dry_run" },
  preview_update: { operation: "profile.save", parameter: "dry_run" },
  preview_delete: { operation: "profile.remove", parameter: "dry_run" },
  idempotent_create: { operation: "profile.create", parameter: "Idempotency-Key" },
  preview_order_settings: { operation: "settings.write", parameter: "dry_run" },
} as const satisfies Partial<Record<KbOrderCapability, { operation: KbOrderOperation; parameter: string }>>;

/**
 * Request fields that arrived after their operation. An instance without one
 * refuses `renames` as an unknown field, but drops an unknown
 * `kb_orders_version` silently and then saves without the version check.
 */
export const KB_ORDER_FIELDS = {
  card_for: { operation: "profile.collections", what: "a collection overview card" },
  copy_of_version: { operation: "profile.create", what: "checking the source version of a profile copy" },
  renames: { operation: "profile.save", what: "explicit renames in a profile save" },
  kb_orders_version: { operation: "tenant-settings.write", what: "a version check on the tenant's KB order settings" },
} as const satisfies Record<string, { operation: KbOrderOperation; what: string }>;

export type KbOrderField = keyof typeof KB_ORDER_FIELDS;

/** `kb_order_profiles` of `/meta/capabilities`, where the instance publishes it. */
export interface KbOrderOffer {
  schema_version?: string;
  schema_path?: string;
  operations: string[];
  preparation_enabled_for_tenant?: boolean | null;
}

export interface KbOrderSupport {
  /**
   * `capabilities`: the instance publishes its offer (the OpenAPI still decides the routes older than it);
   * `openapi`: read from the OpenAPI alone; `unpublished`: neither, so the routes are assumed and the instance answers.
   */
  source: "capabilities" | "openapi" | "unpublished";
  operations: Record<KbOrderOperation, boolean>;
  fields: Record<KbOrderField, boolean>;
  guidePreviewReadOnly: boolean;
  profileListVersion: boolean;
  preparationIncludes: string[];
  preparationPins: boolean;
  searchPointers: boolean;
  singlePreparation: boolean;
  batchPreparation: boolean;
  preparationFindings: boolean;
  judgement?: { actions: string[]; min: number; max: number; noteLimit: number; prepareAgain: boolean };
  findingFilters?: { state: string[]; kind: string[] };
  /** Each capability: whether the instance offers it. */
  offers: Record<KbOrderCapability, boolean>;
  /** The profile schema's route and version, from the offer. */
  schema?: { path: string; version?: string };
  /** Whether KB orders run for the tenant, where the offer says. */
  ordersEnabled?: boolean | null;
}

/** The offer in a capabilities body; undefined where it has none or an unreadable one. */
export function kbOrderOfferOf(capabilities: unknown): KbOrderOffer | undefined {
  const offer = capabilities && typeof capabilities === "object" ? (capabilities as Record<string, unknown>).kb_order_profiles : undefined;
  if (!offer || typeof offer !== "object" || Array.isArray(offer)) return undefined;
  const operations = (offer as Record<string, unknown>).operations;
  if (!Array.isArray(operations)) return undefined;
  return { ...(offer as KbOrderOffer), operations: operations.filter((o): o is string => typeof o === "string") };
}

/** What `doc` and `offer` offer; without either, the routes (the instance refuses what it lacks) but no capability. */
export function kbOrderSupportFrom(doc: OpenApiDoc | undefined, offer?: KbOrderOffer): KbOrderSupport {
  const route = (name: KbOrderOperation) => (doc ? operationAt(doc, KB_ORDER_OPERATIONS[name].method, KB_ORDER_OPERATIONS[name].path) : undefined);
  const offers = Object.fromEntries(
    KB_ORDER_CAPABILITIES.map((capability) => {
      if (offer) return [capability, offer.operations.includes(capability)];
      // Without an offer the OpenAPI tells what it can; the order settings need the offer itself.
      if (!doc || capability === "order_settings" || capability === "preview_order_settings" || capability === "reason_codes") return [capability, false];
      const calling = (CALLING as Partial<Record<KbOrderCapability, { operation: KbOrderOperation; parameter: string }>>)[capability];
      if (calling) return [capability, Boolean(route(calling.operation)?.parameters.some((p) => p.name === calling.parameter))];
      const owner = (Object.keys(KB_ORDER_OPERATIONS) as KbOrderOperation[]).find((name) => capabilityOf(name) === capability);
      return [capability, Boolean(owner && route(owner))];
    }),
  ) as Record<KbOrderCapability, boolean>;
  const operations = Object.fromEntries(
    (Object.keys(KB_ORDER_OPERATIONS) as KbOrderOperation[]).map((name) => {
      if ("requiresOpenApi" in KB_ORDER_OPERATIONS[name]) return [name, Boolean(route(name))];
      const capability = capabilityOf(name);
      if (capability) return [name, offers[capability] && (doc ? route(name) !== undefined : true)];
      return [name, doc ? route(name) !== undefined : true];
    }),
  ) as Record<KbOrderOperation, boolean>;
  const fields = Object.fromEntries(
    (Object.keys(KB_ORDER_FIELDS) as KbOrderField[]).map((field) => [field, doc ? publishesField(doc, field) : field !== "copy_of_version" && field !== "card_for"]),
  ) as Record<KbOrderField, boolean>;
  // Omitting the collection selects a batch. Only offer the single-target workflow with its full contract.
  const start = route("preparations.start");
  const body = doc && start ? deref(doc, jsonBodySchema(start)) as { properties?: Record<string, unknown>; required?: string[] } : undefined;
  const singlePreparation = Boolean(operations["profile.read"] && operations["preparations.list"] &&
    body?.properties?.knowledge_base_id && body.properties.confirmation &&
    start?.parameters.some(p => p.in === "header" && p.name.toLowerCase() === "idempotency-key"));
  // The same POST can select all stale collections only when omission is legal and batch status is published.
  const list = route("preparations.list")?.responses["200"]?.content?.["application/json"]?.schema;
  const rows = doc && list ? deref(doc, list) as { items?: unknown } : undefined;
  const row = doc && rows?.items ? deref(doc, rows.items) as { properties?: Record<string, unknown> } : undefined;
  const batchPreparation = Boolean(singlePreparation && !body?.required?.includes("knowledge_base_id") && row?.properties?.batch);
  const save = route("profile.save");
  const preparationIncludes = doc ? publishedPreparationIncludes(doc) : [];
  return {
    source: offer ? "capabilities" : doc ? "openapi" : "unpublished",
    operations,
    fields,
    guidePreviewReadOnly: route("guide.preview")?.readOnly ?? false,
    profileListVersion: route("profiles.list")?.parameters.some((p) => p.in === "query" && p.name === "include") ?? false,
    preparationIncludes,
    singlePreparation,
    batchPreparation,
    searchPointers: !!doc && !!save && publishesSearchPointers(doc, jsonBodySchema(save)),
    preparationPins: !!doc && publishesPreparationPins(doc),
    preparationFindings: preparationIncludes.includes("findings"),
    judgement: doc && operations["findings.judge"] && operations["findings.list"]
      ? publishedJudgement(doc, operations.preparation && operations["preparations.list"]) : undefined,
    findingFilters: doc && operations["findings.list"] ? publishedFindingFilters(doc) : undefined,
    offers,
    ...(offer && offers.document_schema
      ? { schema: { path: offer.schema_path?.startsWith("/") ? offer.schema_path : KB_ORDER_OPERATIONS["profile.schema"].path, version: offer.schema_version } }
      : offers.document_schema
        ? { schema: { path: KB_ORDER_OPERATIONS["profile.schema"].path } }
        : {}),
    ...(offer && "preparation_enabled_for_tenant" in offer ? { ordersEnabled: offer.preparation_enabled_for_tenant ?? null } : {}),
  };
}

/** Older M5 describes the actions in prose and enforces the other bounds in the service. */
function publishedJudgement(doc: OpenApiDoc, canFollow: boolean) {
  const { method, path } = KB_ORDER_OPERATIONS["findings.judge"];
  const op = operationAt(doc, method, path)!;
  const schema = (value: unknown) => deref(doc, value) as {
    properties?: Record<string, unknown>; enum?: unknown[]; description?: string; anyOf?: unknown[];
    minItems?: number; maxItems?: number; maxProperties?: number; maxLength?: number; "x-max-trimmed-length"?: number;
  } | undefined;
  const fields = schema(jsonBodySchema(op))?.properties;
  const action = schema(fields?.action);
  const ids = schema(fields?.finding_ids);
  const versions = schema(fields?.expected_updated_at);
  if (!action || !ids || !versions) return undefined;
  const choices = Array.isArray(action.enum) ? action.enum : undefined;
  const actions = ["acknowledged", "harmless", "unjudged"].filter(value => !choices || choices.includes(value));
  // 71f504ea2 explicitly offers this action, but its 202 lacks operation_id.
  const offered = choices ? choices.includes("prepare_again") :
    action.description === "Judgement action: acknowledged, harmless, unjudged, or prepare_again.";
  const note = schema(fields?.note);
  const alternatives = (field: typeof note) => [field, ...(Array.isArray(field?.anyOf) ? field.anyOf.map(schema) : [])];
  return {
    actions,
    min: Math.max(1, ids.minItems ?? 1),
    max: Math.min(500, ids.maxItems ?? 500, ...alternatives(versions).map(s => s?.maxProperties ?? 500)),
    noteLimit: note ? Math.min(1000, ...alternatives(note).flatMap(s => [s?.["x-max-trimmed-length"] ?? 1000, s?.maxLength ?? 1000])) : 0,
    prepareAgain: Boolean(canFollow && offered && op.responses["202"]),
  };
}

export function judgementHint(support: KbOrderSupport, ref: string): string {
  const offer = support.judgement;
  return [
    offer?.actions.length ? `Review a judgement with ${cavelonCommand("kb-order", "judge", ref, fill("action"), "--finding-id", fill("uuid"))}.` : "Use Admin to judge findings.",
    offer?.prepareAgain && `Separately preview ${cavelonCommand("kb-order", "reprepare-findings", ref, "--finding-id", fill("uuid"))}. The server sets the scope at acceptance.`,
  ].filter(Boolean).join(" ");
}

/** M5 publishes the enums on the result. Prefer narrower query enums if provided. */
function publishedFindingFilters(doc: OpenApiDoc) {
  const { method, path } = KB_ORDER_OPERATIONS["findings.list"];
  const op = operationAt(doc, method, path)!;
  const properties = (value: unknown) => (deref(doc, value) as { properties?: Record<string, unknown> } | undefined)?.properties;
  const page = properties(op.responses["200"]?.content?.["application/json"]?.schema);
  const rows = deref(doc, page?.findings) as { items?: unknown } | undefined;
  const finding = properties(rows?.items);
  const values = (value: unknown) => {
    const schema = deref(doc, value) as { anyOf?: unknown[] } | undefined;
    return (Array.isArray(schema?.anyOf) ? schema.anyOf : [schema]).flatMap((option) => {
      const choices = (deref(doc, option) as { enum?: unknown[] } | undefined)?.enum;
      return Array.isArray(choices) ? choices.filter((v): v is string => typeof v === "string") : [];
    });
  };
  const filter = (name: string, fallback: string[]) => {
    const param = op.parameters.find((p) => p.in === "query" && p.name === name);
    if (!param) return [];
    const choices = values(param.schema);
    return choices.length ? choices : fallback;
  };
  const states = values(finding?.state);
  const lifecycle = values(finding?.lifecycle);
  const state = filter("state", states.length && lifecycle.length ? [...new Set([...lifecycle, ...states, "open", "all"])] : []);
  const kind = filter("kind", values(finding?.kind));
  return state.length && kind.length ? { state, kind } : undefined;
}

/** M4 already publishes include for documents and indexes. */
function publishedPreparationIncludes(doc: OpenApiDoc): string[] {
  const { method, path } = KB_ORDER_OPERATIONS.preparation;
  const include = operationAt(doc, method, path)?.parameters.find((p) => p.in === "query" && p.name === "include");
  const schema = deref(doc, include?.schema) as { anyOf?: unknown[] } | undefined;
  return (Array.isArray(schema?.anyOf) ? schema.anyOf : [schema]).flatMap((option) => {
    const array = deref(doc, option) as { items?: unknown } | undefined;
    const items = deref(doc, array?.items) as { enum?: unknown[] } | undefined;
    return Array.isArray(items?.enum) ? items.enum.filter((item): item is string => typeof item === "string") : [];
  });
}

/** The profile schema advertises the version check independently of the create body. */
export function offersCopySourceVersion(schema: unknown): boolean {
  const reasons = (schema as { "x-reason-codes"?: Record<string, { code?: string }> } | null)?.["x-reason-codes"];
  return reasons?.profile_copy_source_version_conflict?.code === "profile_conflict";
}

/** Only a contract that publishes the optional pin field gives its omission meaning. */
function publishesPreparationPins(doc: OpenApiDoc): boolean {
  const { method, path } = KB_ORDER_OPERATIONS.preparation;
  const schema = operationAt(doc, method, path)?.responses["200"]?.content?.["application/json"]?.schema;
  const properties = (value: unknown) => (deref(doc, value) as { properties?: Record<string, unknown> } | undefined)?.properties;
  // A shared endpoint may publish a narrower delivery response alongside the personal one.
  const page = deref(doc, schema) as { anyOf?: unknown[] } | undefined;
  return (Array.isArray(page?.anyOf) ? page.anyOf : [page]).some((option) =>
    Object.hasOwn(properties(properties(option)?.collection) ?? {}, "changed_steps"),
  );
}

/** The OpenAPI inline field and the profile schema's referenced Reading definition share this path. */
export function publishesSearchPointers(root: object, body: unknown = root): boolean {
  const field = (node: unknown, key: string) =>
    (deref(root, node) as { properties?: Record<string, unknown> } | undefined)?.properties?.[key];
  return Boolean(field(field(field(body, "profile"), "reading"), "search_pointers"));
}

function capabilityOf(name: KbOrderOperation): KbOrderCapability | undefined {
  const spec = KB_ORDER_OPERATIONS[name] as { capability?: KbOrderCapability };
  return spec.capability;
}

function publishesField(doc: OpenApiDoc, field: KbOrderField): boolean {
  const { method, path } = KB_ORDER_OPERATIONS[KB_ORDER_FIELDS[field].operation];
  const op = operationAt(doc, method, path);
  if (field === "card_for") return !!op?.parameters.some(p => p.in === "query" && p.name === field);
  const body = op ? jsonBodySchema(op) : undefined;
  const schema = body ? (deref(doc, body) as { properties?: Record<string, unknown> } | undefined) : undefined;
  return Object.hasOwn(schema?.properties ?? {}, field);
}

export async function kbOrderSupport(ctx: Context): Promise<KbOrderSupport> {
  const caps = await (await ctx.contracts()).capabilities().catch(() => null);
  return kbOrderSupportFrom(await openapiOrWarn(ctx), kbOrderOfferOf(caps));
}

const PROFILE_COLLECTION_READS = new Set<KbOrderOperation>(["profile.collections", "preparations.list", "preparations.affected"]);

export const NO_PREPARATION = "This instance does not publish preparation information by external reference through its API.";

export function reprepareHint(support: KbOrderSupport, slug?: string, id?: string): string {
  return support.singlePreparation
    ? `Preview a start or resume with \`${cavelonCommand("kb-order", "reprepare", slug ?? fill("slug"), id ?? fill("knowledge-base-id"))}\`.`
    : "Use Admin to review re-preparation or resume a stopped run.";
}

export function preparationHint(support: KbOrderSupport, ref?: string): string {
  if (!support.operations.preparation) return NO_PREPARATION;
  return `Read the available evidence with \`${cavelonCommand("kb-order", "preparation", ref ?? fill("external-ref"))}\`.`;
}

/** The refusal for an operation or field the instance does not offer; nothing was sent. */
export function kbOrderUnavailable(support: KbOrderSupport, operation: KbOrderOperation, field?: KbOrderField): CavelonError {
  const { method, path, what } = KB_ORDER_OPERATIONS[operation];
  const capability = capabilityOf(operation);
  const message = field
    ? `This instance does not offer ${KB_ORDER_FIELDS[field].what} (${method} ${path} does not take ${field}).`
    : capability
      ? `This instance does not offer ${what} (its /api/v1/meta/capabilities lists no kb_order_profiles ${capability}).`
      : `This instance does not offer ${what} (${method} ${path} is not in its OpenAPI).`;
  return new CavelonError(ExitCode.failure, {
    code: "operation_unavailable",
    message,
    hint: PROFILE_COLLECTION_READS.has(operation) || operation === "preparations.start" || operation === "findings.list"
      ? preparationHint(support)
      : `The instance is older than this feature; \`${cavelonCommand("status")}\` shows its version.`,
    details: { operation, ...(field ? { field } : {}), ...(capability && !field ? { capability } : {}), sent: false },
  });
}

/** Refuse, before anything is sent, an operation or a field the instance does not offer. */
export async function requireKbOrder(ctx: Context, operation: KbOrderOperation, fields: KbOrderField[] = []): Promise<KbOrderSupport> {
  const support = await kbOrderSupport(ctx);
  if (!support.operations[operation]) throw kbOrderUnavailable(support, operation);
  if (operation === "guide.preview" && !support.guidePreviewReadOnly) {
    throw new CavelonError(ExitCode.needsAction, {
      code: "operation_for_a_person",
      message: "This instance does not mark the guide preview read-only. No draft was sent.",
      hint: "Use the api operation previewPreparedCollectionResearchGuide with personal approval. Without effective_descriptions, the standard text excludes binding additions and replacements.",
      details: { operation, sent: false },
    });
  }
  const missing = fields.find((field) => !support.fields[field]);
  if (missing) throw kbOrderUnavailable(support, operation, missing);
  return support;
}

export function warnMissingEffectiveDescriptions(ctx: Context, data: unknown): void {
  if (data && typeof data === "object" && !("effective_descriptions" in data)) {
    ctx.warn("This preview only shows standard descriptions. Binding additions and replacements are not included.");
  }
}

type KbOrderCall = CallArguments & { query?: Record<string, QueryValue>; fields?: KbOrderField[] };

/** Call one operation by name, after the same check. */
export async function callKbOrder<T>(ctx: Context, operation: KbOrderOperation, args: KbOrderCall = {}): Promise<T> {
  return (await callKbOrderResult(ctx, operation, args)).data as T;
}

/** callKbOrder with the response's status and headers. */
export async function callKbOrderResult(ctx: Context, operation: KbOrderOperation, args: KbOrderCall = {}): Promise<CallResult> {
  const { fields, ...call } = args;
  await requireKbOrder(ctx, operation, fields);
  const { method, path, what } = KB_ORDER_OPERATIONS[operation];
  try {
    return await callStableResult(ctx, method, path, what, call);
  } catch (error) {
    throw kbOrderRefusal(operation, error, call.params);
  }
}

/** The reason an instance gives (`error.reason_code`) for an unknown order profile, as opposed to a suite's run profile. */
export const KB_ORDER_PROFILE_UNKNOWN_REASON = "kb_order_profile_unknown";
const KB_ORDER_PROFILE_NOT_FOUND = "kb_order_profile_not_found";

/** The operations whose `profile_unknown` can only mean an order profile, where the instance gives no reason_code. */
const PROFILE_OPERATIONS = new Set<KbOrderOperation>(["profile.read", "profile.save", "profile.create", "profile.remove", "profile.propagate-schema", ...PROFILE_COLLECTION_READS]);

/**
 * An instance's refusal of a KB order operation, said in its own terms. A
 * recent instance names why in `error.reason_code` beside the code older
 * clients branch on; the kit explains the reasons a person acts on
 * (kit-codes.ts), and otherwise the primary code. The catalog and the kit use
 * `profile_unknown` for a test suite's run profile; the order routes answer
 * the same code for an order profile. The `reason_code` decides where the
 * instance sends one; otherwise the route does.
 */
export function kbOrderRefusal(operation: KbOrderOperation, error: unknown, params?: Record<string, string[]>): unknown {
  if (!(error instanceof CavelonError)) return error;
  if (error.status === 403 && describesSolutionRestriction(error.message)) return error;
  const details = (error.details && typeof error.details === "object" && !Array.isArray(error.details) ? error.details : {}) as Record<string, unknown>;
  const reason = typeof details.reason_code === "string" ? details.reason_code : undefined;
  const slug = params?.slug?.[0];
  const preparationWrite = operation === "preparations.start" || operation === "preparations.cancel";
  const write = preparationWrite || operation === "findings.judge";
  const byReference = operation === "preparation" || operation === "findings.list";
  const guide = operation === "guide.preview";
  // The delivery-only preparation report can return a generic 503 on the same route.
  if (error.status === 503 && error.code === "service_unavailable" &&
      (byReference || operation === "findings.judge" || operation === "profiles.list" || operation === "profile.collections") &&
      error.message.replace(/^(?:GET|POST) \/\S+: /, "") === "Findings could not be checked. Completeness is uncertain.") {
    const effect = operation === "findings.judge" ? "No judgement was applied and no preparation was accepted. " : "";
    return new CavelonError(error.exitCode, {
      code: error.code, message: error.message, status: error.status, details: error.details, docs: error.docs,
      hint: effect + "Completeness is unknown. Keep previous results, wait briefly and retry the same request.",
    });
  }
  if (guide && error.status === 404) {
    return new CavelonError(error.exitCode, {
      code: error.code, message: error.message, status: error.status, details: error.details, docs: error.docs,
      hint: "Check the agent UUID and tenant. Omit profile to see available profiles. Selecting one requires settings.manage and a profile that uses this solution.",
    });
  }
  if (error.status === 403 && (PROFILE_COLLECTION_READS.has(operation) || write || operation === "profile.read" || byReference || guide)) {
    const access = guide ? "agents.view (API key scope admin)" : byReference ? "knowledge_bases.view (API key scope knowledge_bases.order)" : "settings.manage (API key scope admin)";
    return new CavelonError(error.exitCode, {
      code: error.code, message: error.message, status: error.status, details: error.details, docs: error.docs,
      hint: `This ${write ? "operation" : "read"} requires ${access}. Check the credential in the selected tenant.`,
    });
  }
  if (preparationWrite && error.status && [400, 404, 409, 422].includes(error.status)) {
    const hint = preparationWriteHint(operation, error.status, reason ?? error.code);
    return new CavelonError(error.exitCode, {
      code: error.code, message: error.message, status: error.status, details: error.details, docs: error.docs, hint,
    });
  }
  if (reason === KB_ORDER_PROFILE_NOT_FOUND || (error.code === KB_ORDER_PROFILE_CODES.unknown &&
    (reason !== undefined ? reason === KB_ORDER_PROFILE_UNKNOWN_REASON : PROFILE_OPERATIONS.has(operation)))) {
    return new CavelonError(error.exitCode, {
      code: error.code,
      message: error.message,
      hint:
        `${slug ? `No KB order profile "${slug}" in this tenant` : "No KB order profile of that slug in this tenant"}: ` +
        `\`${cavelonCommand("kb-order", "profiles")}\` lists the tenant's order profiles.`,
      docs: error.docs,
      status: error.status,
      details: { ...details, reason_code: reason ?? KB_ORDER_PROFILE_UNKNOWN_REASON, ...(slug ? { slug } : {}) },
    });
  }
  // An older instance has only the primary code. Use its hint when the code is unambiguous here.
  const explained = (reason && kitErrorEntry(reason)) || (REASONED_CODES.has(error.code) ? kitErrorEntry(error.code) : undefined);
  if (!explained?.hint) return error;
  return new CavelonError(error.exitCode, {
    code: error.code,
    message: error.message,
    hint: error.hint && error.hint !== explained.hint ? `${explained.hint} ${error.hint}` : explained.hint,
    docs: error.docs,
    status: error.status,
    details: { ...details, ...(slug ? { slug } : {}) },
    blockers: error.blockers,
  });
}

function preparationWriteHint(operation: KbOrderOperation, status: number, code: string) {
  if (code === "document_processing_failed") return "No documents could be processed. Check the original files and document errors in Admin before trying again.";
  if (operation === "preparations.cancel") return "Check the tenant, profile slug and batch UUID. Review the current queue before trying again.";
  if (status === 409) return "Check current preparations and review a new preview before confirming.";
  if (status === 400) return "Check the Idempotency-Key. Use the UUID from the preview.";
  if (status === 404) return "Check the tenant, profile slug and collection UUID.";
  return "Check the request fields and preview the collection again before confirming.";
}

/** Primary codes whose own explanation fits every reason they carry. */
const REASONED_CODES = new Set([
  "order_resource_disabled",
  "profile_conflict", "profile_in_use", "profile_step_busy", "profile_exists", "knowledge_base_exists",
  "profile_invalid", "profile_required", "profile_answer_harness_unavailable", "profile_extractor_unavailable",
  "profile_vision_model_unavailable", "order_settings_invalid", "tenant_capacity_exhausted",
]);

/**
 * The codes the profile routes answer in their `{"error": {"code", "message"}}`
 * body. The error catalog does not list them yet, and `profile_unknown` there
 * names a test suite's run profile instead.
 */
export const KB_ORDER_PROFILE_CODES = {
  unknown: "profile_unknown",
  invalid: "profile_invalid",
  conflict: "profile_conflict",
  exists: "profile_exists",
  inUse: "profile_in_use",
  stepBusy: "profile_step_busy",
  knowledgeBaseExists: "knowledge_base_exists",
  capacity: "tenant_capacity_exhausted",
} as const;

/**
 * A profile as GET …/document returns it. The schema follows the instance's
 * version, so the document remains open here.
 */
export interface KbOrderProfileDocument {
  profile: Record<string, unknown>;
  version: string;
  limits: Record<string, unknown>;
}

export interface KbOrderKeptHarness {
  harness_id: string;
  slug: string;
  name: string;
  released_to_solutions?: boolean;
  reasons?: string[];
}

/** PUT …/document's answer: the saved profile and what the save touched. */
export interface KbOrderSavedProfile extends KbOrderProfileDocument {
  impact: {
    changed_steps: string[];
    collections: number;
    documents: number;
    collections_with_different_access: number;
    kept_managed_harnesses?: KbOrderKeptHarness[] | null;
  };
}

/** `renames` of a save: old name → new name, per list, column and a list's fields. */
export interface KbOrderRenames {
  columns?: Record<string, string>;
  lists?: Record<string, string>;
  fields?: Record<string, Record<string, string>>;
}

/** DELETE …/{slug}'s answer. */
export interface KbOrderProfileRemoval {
  removed: string;
  default_profile_cleared: boolean;
  template_knowledge_base_id: string | null;
  template_knowledge_base_deleted?: boolean;
  deleted_managed_harnesses: string[];
  kept_managed_harnesses?: KbOrderKeptHarness[];
  kb_orders_version: string;
}

/** A row of GET order-profiles. */
export interface KbOrderProfileListEntry {
  slug: string;
  name: string;
  usable: boolean;
  knowledge_base_id?: string | null;
  extractor_harness_name?: string | null;
  extraction_will_run?: boolean;
  extraction_skipped_reason?: string | null;
  answer_harness_name?: string | null;
  answer_harness_source?: string | null;
  blocked_code?: string | null;
  blocked_reason?: string | null;
  access_mode?: string | null;
  access_mode_chosen?: boolean | null;
  version?: string | null;
  collection_count?: number;
  earlier_profile_collections?: number;
  first_changed_steps?: Record<string, number>;
  open_findings?: number;
}

/**
 * The profile whose template knowledge base has this name. A recent instance
 * hides a profile's own template from the knowledge-base list; the profile
 * list still names it (its `name` is the template's). Undefined where the
 * instance or the credential does not say.
 */
export async function profileTemplateNamed(ctx: Context, name: string): Promise<{ slug: string; knowledge_base_id: string } | undefined> {
  try {
    if (!(await kbOrderSupport(ctx)).operations["profiles.list"]) return undefined;
    const wanted = name.toLowerCase();
    const hit = (await callKbOrder<KbOrderProfileListEntry[]>(ctx, "profiles.list")).find((p) => p.name.toLowerCase() === wanted && p.knowledge_base_id);
    return hit ? { slug: hit.slug, knowledge_base_id: hit.knowledge_base_id! } : undefined;
  } catch {
    return undefined;
  }
}
