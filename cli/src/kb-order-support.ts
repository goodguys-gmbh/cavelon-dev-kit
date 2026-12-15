import type { Context } from "./command.js";
import type { OpenApiDoc } from "./contracts.js";
import { CavelonError, ExitCode } from "./errors.js";
import type { QueryValue } from "./http.js";
import { callStable, openapiOrWarn, type CallArguments } from "./invoke.js";
import { deref, jsonBodySchema, operationAt } from "./openapi.js";
import { cavelonCommand } from "./printed.js";

/**
 * What an instance offers for KB order profiles, orders and their tenant
 * settings, decided in one place. Commands name an operation here, never a
 * route, so the answer can later come from the instance's published
 * capabilities instead of its OpenAPI without changing a caller.
 *
 * Today the live OpenAPI decides: an operation is offered when its route is
 * published, and a field when the operation's request schema names it. An
 * instance without an OpenAPI is left to answer for itself.
 */

/** Each operation, the route that carries it, and what a person calls it. */
export const KB_ORDER_OPERATIONS = {
  "profiles.list": { method: "GET", path: "/api/v1/knowledge-bases/order-profiles", what: "listing KB order profiles" },
  "profile.read": { method: "GET", path: "/api/v1/knowledge-bases/order-profiles/{slug}/document", what: "reading a KB order profile" },
  "profile.save": { method: "PUT", path: "/api/v1/knowledge-bases/order-profiles/{slug}/document", what: "saving a KB order profile" },
  "profile.create": { method: "POST", path: "/api/v1/knowledge-bases/order-profiles", what: "creating KB order profiles" },
  "profile.remove": { method: "DELETE", path: "/api/v1/knowledge-bases/order-profiles/{slug}", what: "removing KB order profiles" },
  "profile.propagate-schema": {
    method: "POST",
    path: "/api/v1/knowledge-bases/order-profiles/{slug}/propagate-schema",
    what: "copying a profile's metadata schema onto its collections",
  },
  "orders.list": { method: "GET", path: "/api/v1/knowledge-bases/orders", what: "listing KB orders" },
  "order.read": { method: "GET", path: "/api/v1/knowledge-bases/orders/{order_id}", what: "reading a KB order" },
  "order.manifest": { method: "GET", path: "/api/v1/knowledge-bases/orders/{order_id}/manifest", what: "reading a KB order's manifest" },
  "order.by-ref": { method: "GET", path: "/api/v1/knowledge-bases/by-ref/{external_ref}/order", what: "reading the latest order of a collection" },
  "order.binding": { method: "GET", path: "/api/v1/knowledge-bases/{kb_id}/order-binding", what: "reading a knowledge base's order binding" },
  // The connection, defaults and sign-in gate live in the tenant's settings until the instance gives them a route of their own.
  "settings.read": { method: "GET", path: "/api/v1/tenants/{tenant_id}", what: "reading the tenant's KB order settings" },
  "settings.write": { method: "PATCH", path: "/api/v1/tenants/{tenant_id}", what: "changing the tenant's KB order settings" },
} as const satisfies Record<string, { method: string; path: string; what: string }>;

export type KbOrderOperation = keyof typeof KB_ORDER_OPERATIONS;

/**
 * Request fields that arrived after their operation. An instance without one
 * refuses `renames` as an unknown field, but drops an unknown
 * `kb_orders_version` silently and then saves without the version check.
 */
export const KB_ORDER_FIELDS = {
  renames: { operation: "profile.save", what: "explicit renames in a profile save" },
  kb_orders_version: { operation: "settings.write", what: "a version check on the tenant's KB order settings" },
} as const satisfies Record<string, { operation: KbOrderOperation; what: string }>;

export type KbOrderField = keyof typeof KB_ORDER_FIELDS;

export interface KbOrderSupport {
  /** `openapi`: read from the instance's OpenAPI; `unpublished`: it serves none, so everything is assumed and the instance answers. */
  source: "openapi" | "unpublished";
  operations: Record<KbOrderOperation, boolean>;
  fields: Record<KbOrderField, boolean>;
}

/** What `doc` offers; without a document, everything (the instance refuses what it lacks). */
export function kbOrderSupportFrom(doc: OpenApiDoc | undefined): KbOrderSupport {
  const names = Object.keys(KB_ORDER_OPERATIONS) as KbOrderOperation[];
  const operations = Object.fromEntries(
    names.map((name) => [name, doc ? operationAt(doc, KB_ORDER_OPERATIONS[name].method, KB_ORDER_OPERATIONS[name].path) !== undefined : true]),
  ) as Record<KbOrderOperation, boolean>;
  const fields = Object.fromEntries(
    (Object.keys(KB_ORDER_FIELDS) as KbOrderField[]).map((field) => [field, doc ? publishesField(doc, field) : true]),
  ) as Record<KbOrderField, boolean>;
  return { source: doc ? "openapi" : "unpublished", operations, fields };
}

function publishesField(doc: OpenApiDoc, field: KbOrderField): boolean {
  const { method, path } = KB_ORDER_OPERATIONS[KB_ORDER_FIELDS[field].operation];
  const op = operationAt(doc, method, path);
  const body = op ? jsonBodySchema(op) : undefined;
  const schema = body ? (deref(doc, body) as { properties?: Record<string, unknown> } | undefined) : undefined;
  return Object.hasOwn(schema?.properties ?? {}, field);
}

export async function kbOrderSupport(ctx: Context): Promise<KbOrderSupport> {
  return kbOrderSupportFrom(await openapiOrWarn(ctx));
}

/** The refusal for an operation or field the instance does not offer; nothing was sent. */
export function kbOrderUnavailable(operation: KbOrderOperation, field?: KbOrderField): CavelonError {
  const { method, path, what } = KB_ORDER_OPERATIONS[operation];
  const message = field
    ? `This instance does not offer ${KB_ORDER_FIELDS[field].what} (${method} ${path} does not take ${field}).`
    : `This instance does not offer ${what} (${method} ${path} is not in its OpenAPI).`;
  return new CavelonError(ExitCode.failure, {
    code: "operation_unavailable",
    message,
    hint: `The instance is older than this feature; \`${cavelonCommand("status")}\` shows its version.`,
    details: { operation, ...(field ? { field } : {}), sent: false },
  });
}

/** Refuse, before anything is sent, an operation or a field the instance does not offer. */
export async function requireKbOrder(ctx: Context, operation: KbOrderOperation, fields: KbOrderField[] = []): Promise<void> {
  const support = await kbOrderSupport(ctx);
  if (!support.operations[operation]) throw kbOrderUnavailable(operation);
  const missing = fields.find((field) => !support.fields[field]);
  if (missing) throw kbOrderUnavailable(operation, missing);
}

/** Call one operation by name, after the same check. */
export async function callKbOrder<T>(
  ctx: Context,
  operation: KbOrderOperation,
  args: CallArguments & { query?: Record<string, QueryValue>; fields?: KbOrderField[] } = {},
): Promise<T> {
  const { fields, ...call } = args;
  await requireKbOrder(ctx, operation, fields);
  const { method, path, what } = KB_ORDER_OPERATIONS[operation];
  try {
    return await callStable<T>(ctx, method, path, what, call);
  } catch (error) {
    throw kbOrderRefusal(operation, error, call.params);
  }
}

/** The reason an instance gives (`error.reason_code`) for an unknown order profile, as opposed to a suite's run profile. */
export const KB_ORDER_PROFILE_UNKNOWN_REASON = "kb_order_profile_unknown";

/** The operations whose `profile_unknown` can only mean an order profile, where the instance gives no reason_code. */
const PROFILE_OPERATIONS = new Set<KbOrderOperation>(["profile.read", "profile.save", "profile.create", "profile.remove", "profile.propagate-schema"]);

/**
 * An instance's refusal of a KB order operation, said in its own terms. The
 * catalog and the kit use `profile_unknown` for a test suite's run profile;
 * the order routes answer the same code for an order profile. The instance's
 * `reason_code` decides where it sends one; otherwise the route does.
 */
export function kbOrderRefusal(operation: KbOrderOperation, error: unknown, params?: Record<string, string[]>): unknown {
  if (!(error instanceof CavelonError) || error.code !== KB_ORDER_PROFILE_CODES.unknown) return error;
  const details = (error.details && typeof error.details === "object" && !Array.isArray(error.details) ? error.details : {}) as Record<string, unknown>;
  const reason = typeof details.reason_code === "string" ? details.reason_code : undefined;
  if (reason !== undefined ? reason !== KB_ORDER_PROFILE_UNKNOWN_REASON : !PROFILE_OPERATIONS.has(operation)) return error;
  const slug = params?.slug?.[0];
  return new CavelonError(error.exitCode, {
    code: error.code,
    message: error.message,
    hint:
      `${slug ? `No KB order profile "${slug}" in this tenant` : "No KB order profile of that slug in this tenant"}: ` +
      `\`${cavelonCommand("kb-order", "profiles")}\` lists them. This is an order profile, not a test suite's run profile.`,
    docs: error.docs,
    status: error.status,
    details: { ...details, reason_code: KB_ORDER_PROFILE_UNKNOWN_REASON, ...(slug ? { slug } : {}) },
  });
}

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
 * A profile as GET …/document returns it. `profile` stays an open object:
 * the instance publishes no schema for it yet.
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
