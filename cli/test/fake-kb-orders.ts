import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The fake instance's KB order profiles, orders and the tenant's `kb_orders`
 * settings, answered as the instance's knowledge_bases_orders.py,
 * kb_order_profile_lifecycle.py, kb_order_profile_write.py and the tenant
 * PATCH do: success bodies in the OpenAPI snapshot's shapes (checked in
 * kb-orders-fake.test.ts), refusals in the route's own body. The profile and
 * order routes refuse with `{"error": {"code", "message"}}`; the tenant PATCH
 * and the harness and knowledge-base routes with FastAPI's `{"detail"}`, and
 * a dev-kit operation adds its catalog code.
 *
 * `release` plays older instances: `m1` reads and saves profiles but has no
 * create, remove, `renames` or `kb_orders_version` (and ignores the last, as
 * its tenant PATCH ignores unknown fields); `m0` lists profiles and orders
 * only. Hidden and locked managed objects arrived with `m2`.
 */

type J = Record<string, any>;
export type KbOrderRelease = "main" | "2026.12.10" | "8597" | "2026.12.8" | "bfa7c7ada" | "e4fd4f90c" | "d3172d898" | "238f049ae" | "m5" | "m4" | "m3" | "m2" | "m1" | "m0";
const RELEASES: KbOrderRelease[] = ["m0", "m1", "m2", "m3", "m4", "m5", "238f049ae", "d3172d898", "e4fd4f90c", "bfa7c7ada", "2026.12.8", "8597", "2026.12.10", "main"];
/** Whether the fake plays `release` or a later one. */
export const since = (state: { release: KbOrderRelease }, release: KbOrderRelease) => RELEASES.indexOf(state.release) >= RELEASES.indexOf(release);
export type ProfileStep = "metadata" | "reading" | "condensing" | "merging";
const STEPS: ProfileStep[] = ["metadata", "reading", "condensing", "merging"];
const STEP_TITLES: Record<ProfileStep, string> = { metadata: "Metadata", reading: "Read", condensing: "Condense", merging: "Merge" };

export interface FakeProfile {
  tenantId: string;
  slug: string;
  templateKbId: string;
  /** The editable parts of the document as last saved; steps, chat and access are rebuilt from the bindings. */
  body: J;
  /** The extractor of the template's metadata schema; the other steps are bound in the settings entry's `reading`. */
  extractorHarnessId: string | null;
}

type SummaryGap = { level: "group" | "collection"; group_key: string };

export interface FakeCollection {
  tenantId: string;
  knowledgeBaseId: string;
  externalRef: string;
  caseReference: string;
  profileSlug: string;
  documents: number;
  groups: string[];
  status: "active" | "emptied";
  /** The `type.column` names its metadata schema declares. */
  columns: string[];
  /** How the preparation read compares the evidence with the current profile (m3); current by default. */
  profileComparison?: "older" | "unknown" | "current" | "preparing" | "stopped";
  /** Absent on legacy collections. An empty array is a current pin. */
  changedSteps?: string[];
  indexLists?: J[];
  pin?: Record<string, string>;
  pages?: number;
  notReadCompletely?: string[];
  preparationHold?: { code: string; affected_documents: number };
  findings?: J[];
  /** Seed the gaps that still match the stored reading or summary at acceptance. */
  repairableReadingIds?: string[];
  cutOffSummaries?: SummaryGap[];
  budgetStoppedSummaries?: SummaryGap[];
  budgetStoppedDocumentIds?: string[];
  uncheckedSince?: string | null;
  progress?: J;
  batch?: J;
  blocker?: { code: string; documents: Array<{ id: string; name: string }> };
  extractorHarnessId?: string;
}

export interface FakeOrderItem {
  document_id: string;
  ordnungsnummer: string;
  version: string;
  checksum: string;
  media_type: string;
  path: string;
  title?: string;
  outcome: string;
  detail?: string | null;
}

export interface FakeOrder {
  id: string;
  tenantId: string;
  externalRef: string;
  kind: "full" | "increment" | "status";
  state: "accepted" | "in_progress" | "completed" | "incomplete" | "failed" | "superseded";
  manifestVersion: number;
  fingerprint: string;
  createdAt: string;
  items: FakeOrderItem[];
  /** The body the order arrived with; absent for an order placed before bodies were kept (a reconstructed manifest). */
  requestBody?: J;
  callbackTarget?: string | null;
}

export interface KbOrderState {
  release: KbOrderRelease;
  /** Opt in to the advisory and its optional findings check beyond the pinned schema. */
  outputLimits?: "checked" | "unchecked";
  /** Each tenant's `settings`, `kb_orders` among them, as the tenant PATCH merges them. */
  settings: Map<string, J>;
  /** Callback signing secrets set per tenant (`kb_order_callback:<target>`), by name, with when they changed. */
  callbackSecrets: Map<string, Map<string, string>>;
  profiles: Map<string, FakeProfile>;
  /** A step harness's single agent, as the profile shows it. */
  agents: Map<string, { model: string | null; instruction: string | null; max_output_tokens?: number | null }>;
  /** Step harnesses a profile built and keeps: hidden from the lists and locked (m2). */
  managed: Map<string, { tenantId: string; slug: string; step: ProfileStep }>;
  graphAgentHarness: Map<string, string>;
  collections: FakeCollection[];
  orders: FakeOrder[];
  /** Unfinished work on a step harness, by harness id: "a run (<id>)" and the like. */
  busy: Map<string, string>;
  /** Live uses outside the profile that keep a removed step's harness, by harness id. */
  retained: Map<string, string[]>;
  /** Results scoped to the tenant, operation and Idempotency-Key. */
  idempotency: Map<string, { digest: string; status: number; body: J }>;
}

export function kbOrderState(): KbOrderState {
  return {
    release: "main",
    settings: new Map(),
    callbackSecrets: new Map(),
    profiles: new Map(),
    agents: new Map(),
    managed: new Map(),
    graphAgentHarness: new Map(),
    collections: [],
    orders: [],
    busy: new Map(),
    retained: new Map(),
    idempotency: new Map(),
  };
}

type FakeHarness = J & { id: string; tenant_id: string; slug: string; name: string };
type FakeKb = { id: string; tenant_id: string; name: string };

export interface KbOrderRoute {
  method: string;
  path: string;
  url: URL;
  json: unknown;
  /** The request's headers, names in lower case. */
  headers: Record<string, string | string[] | undefined>;
  tenantId: string;
  permissions: string[];
  /** An API key's scopes; undefined for a personal access token. */
  keyScopes?: string[];
  allowedHarnessIds?: string[];
  visibleFindingDocuments?: string[];
  harnesses: FakeHarness[];
  kbs: FakeKb[];
  /** How many documents a knowledge base holds, uploaded or ordered. */
  documentCount: (kbId: string) => number;
  sandboxes: Array<{ tenant_id: string; name: string; allowed_harness_ids: string[] }>;
  /** The tenant's KNOWLEDGE_BASE_ORDERS flag. */
  ordersEnabled: boolean;
  newHarness: (slug: string, name: string) => FakeHarness;
  /** The tenant as GET /tenants/{id} answers it, before these fields. */
  tenantDetail: () => J | undefined;
  renameTenant: (name: string) => void;
  send: (status: number, body: unknown, headers?: Record<string, string>) => void;
}

// --- shapes ---------------------------------------------------------------

const CATALOG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../contracts/cavelon/meta-error-catalog.json");
const catalog = (JSON.parse(readFileSync(CATALOG, "utf8")).api_error_codes as J[]);
const preBudgetCurrentProfile = JSON.parse(readFileSync(
  new URL("../../contracts/cavelon-2026.12.8/collection-profile-current.json", import.meta.url), "utf8",
)) as { code: string; message: string; hint: string; docs: string };
const previousCodes = JSON.parse(readFileSync(
  new URL("../../contracts/cavelon-2026.12.10/meta-error-catalog-changes.json", import.meta.url), "utf8",
)) as Record<string, J | null>;

export function releaseCode(entry: J, release: KbOrderRelease) {
  if (!since({ release }, "2026.12.10") && entry.code === preBudgetCurrentProfile.code) return preBudgetCurrentProfile;
  return release !== "main" && Object.hasOwn(previousCodes, entry.code) ? previousCodes[entry.code] : entry;
}

export function codedBody(code: string, detail?: unknown): J {
  const entry = catalog.find((e) => e.code === code);
  const message = typeof detail === "string" ? detail : entry?.message ?? "The request failed.";
  return { detail: detail ?? message, code, message, hint: entry?.hint ?? null, docs: entry?.docs ?? "/docs/reference/api-endpoints#errors-and-retries" };
}

/** The order routes' refusal body; `reason` is the `reason_code` an m3 instance adds (handleKbOrders fills in the default). */
const orderError = (code: string, message: string, field?: string, reason?: string) => ({
  error: { code, message, ...(field ? { field } : {}), ...(reason ? { reason_code: reason } : {}) },
});

/** Python's `json.dumps(value, sort_keys=True)`, the input of the instance's opaque versions. */
function pyJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(pyJson).join(", ")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value as J).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}: ${pyJson((value as J)[k])}`).join(", ")}}`;
  }
  return JSON.stringify(value);
}
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const same = (a: unknown, b: unknown) => pyJson(a) === pyJson(b);
const clone = <T>(value: T): T => structuredClone(value);

/** The opaque version of `settings.kb_orders` and its callback secrets (kb_orders_section_version). */
export function kbOrdersVersion(state: KbOrderState, tenantId: string): string {
  const section = state.settings.get(tenantId)?.kb_orders ?? null;
  const secrets = state.callbackSecrets.get(tenantId);
  const payload = secrets?.size ? { kb_orders: section, callback_secret_revs: Object.fromEntries([...secrets].sort()) } : section;
  return sha256(pyJson(payload));
}

function section(state: KbOrderState, tenantId: string): J {
  return (state.settings.get(tenantId)?.kb_orders as J | undefined) ?? {};
}
function entries(state: KbOrderState, tenantId: string): Record<string, J> {
  const profiles = section(state, tenantId).profiles;
  if (!profiles || typeof profiles !== "object") return {};
  return Object.fromEntries(Object.entries(profiles as J).map(([slug, raw]) => [slug, typeof raw === "object" && raw ? (raw as J) : { template: raw }]));
}
function writeSection(state: KbOrderState, tenantId: string, next: J | null): void {
  const settings = { ...(state.settings.get(tenantId) ?? {}) };
  if (next === null) delete settings.kb_orders;
  else settings.kb_orders = next;
  state.settings.set(tenantId, settings);
}
const key = (tenantId: string, slug: string) => `${tenantId}/${slug}`;
const claimOf = (state: KbOrderState, tenantId: string) => section(state, tenantId).chat_external_ref_claim ?? null;

/** What a new profile's template holds: every setting unset, as an empty knowledge base reads. */
function emptyBody(): J {
  return {
    fetch: { max_file_mb: null, allowed_types: null, other: {} },
    convert: {
      language: null, engine: null, ocr: null, ocr_engine: null, ocr_languages: null,
      force_full_page_ocr: null, code_enrichment: null, formula_enrichment: null, other: {},
    },
    tables: { mode: null, optimizer: null, export_xlsx: null },
    images: {
      extract: null, scale: null, describe: null, vision_model: null, skip_kinds: null, description_language: null,
      concurrency: null, instruction: null, two_part: null, other: {},
    },
    privacy: { mode: "off", document: null, outputs: null, word_file: null, names_model: null, unclean: null, other: {} },
    search: { chunk_tokens: null, chunk_overlap_tokens: null, remove_near_duplicates: null, other: {} },
    metadata: { document_type: null, columns: [], column_order: [], other: { agent: {}, document_type: {}, schema: {} } },
    reading: { parallelism: null, max_tokens: null, lists: [], lists_read: null },
    indexes: [],
    merging: { max_calls: null },
    retrieval: {
      citation: null, top_k: null, rerank_candidates: null, rerank_top_k: null, score_threshold: null, rerank_score_threshold: null,
      context_token_limit: null, past_dated: null, recency_date_column: null, recency_weight: null, valid_from_field: null,
      valid_until_field: null, other: {},
    },
    other: { description: null, scraping_config: null, sync_interval_hours: null, display_order: 0, metadata_schema_version: 1 },
  };
}

/** The entry list a new empty profile starts with on m3 (default_catch_all_list), marked catch_all. */
export function catchAllList(): J {
  return {
    name: "key_statements",
    label: "Key statements",
    type: "json",
    role: "hidden",
    reading_only: true,
    catch_all: true,
    max_entries_per_call: 10,
    passage_key: ["speaker"],
    filter_description:
      "Factual claims or positions made in a section that no other list of this profile takes, one entry per statement with a verbatim quote. Not a summary and nothing another list already records.",
    items: {
      type: "object",
      additionalProperties: false,
      required: ["topic", "speaker", "statement"],
      properties: {
        topic: { type: "string", description: "Short keyword or subject of the statement" },
        speaker: { type: ["string", "null"], description: "Who makes the statement, written as the document names them; null when the document itself states it" },
        statement: { type: "string", description: "One neutral sentence, at most 200 characters, stating the claim or position without evaluation; the entry quote carries the document's exact words" },
      },
    },
  };
}

/** The catch-all marker's rules on save: a boolean, on lists only, on at most one list. */
function checkCatchAll(next: J): void {
  const lists: J[] = Array.isArray(next.reading?.lists) ? next.reading.lists : [];
  for (const list of lists) {
    if ("catch_all" in list && typeof list.catch_all !== "boolean") throw invalid("reading.lists: catch_all must be a boolean", "profile_catch_all_type_invalid");
  }
  if (lists.filter((l) => l.catch_all === true).length > 1) throw invalid("reading.lists: at most one entry list may be marked catch_all", "profile_catch_all_multiple");
  const columns: J[] = Array.isArray(next.metadata?.columns) ? next.metadata.columns : [];
  if (columns.some((c) => "catch_all" in c)) throw invalid("metadata.columns: catch_all marks an entry list, not a metadata column", "profile_catch_all_requires_list");
}

// --- the document ---------------------------------------------------------

function bindings(state: KbOrderState, profile: FakeProfile): Record<ProfileStep, string | null> {
  const reading = (entries(state, profile.tenantId)[profile.slug]?.reading ?? {}) as J;
  return {
    metadata: profile.extractorHarnessId,
    reading: reading.read_harness ?? null,
    condensing: reading.read_harness ? (reading.condense_harness ?? null) : null,
    merging: reading.read_harness ? (reading.match_harness ?? null) : null,
  };
}

function stepView(state: KbOrderState, harnessId: string | null, harnesses: FakeHarness[]): J {
  const agent = harnessId ? state.agents.get(harnessId) : undefined;
  const custom = harnessId && !harnesses.some((h) => h.id === harnessId) ? { harness_id: harnessId, reasons: ["harness_missing"] } : null;
  const other = agent?.max_output_tokens === undefined ? {} : { max_output_tokens: agent.max_output_tokens };
  return { harness_id: harnessId, model: agent?.model ?? null, instruction: agent?.instruction ?? null, custom, other };
}

function chatView(rc: KbOrderRoute, state: KbOrderState, entry: J): J {
  const own = typeof entry.answer_harness === "string" ? rc.harnesses.find((h) => h.id === entry.answer_harness) : undefined;
  if (own) return { harness_id: own.id, name: own.name, source: "profile" };
  const fallback = section(state, rc.tenantId).default_answer_harness;
  const named = typeof fallback === "string" ? rc.harnesses.find((h) => h.id === fallback) : undefined;
  if (named) return { harness_id: null, name: named.name, source: "tenant_default" };
  const tenantDefault = rc.harnesses.find((h) => h.tenant_id === rc.tenantId && h.is_default);
  return { harness_id: null, name: tenantDefault?.name ?? null, source: "tenant_harness" };
}

/** The profile's slugs whose template is `kbId`. */
function templateFor(state: KbOrderState, tenantId: string, kbId: string): string[] {
  return Object.entries(entries(state, tenantId)).filter(([, e]) => e.template === kbId).map(([slug]) => slug).sort();
}

const UNREAD_INDEX_LIST = "profile_index_list_not_read";
const RESERVED_INDEX = "profile_index_name_reserved";
const RESERVED_LIST_FIELD = "profile_list_field_reserved";

/** The fake's single document type uses compatible list shapes. */
function readListNames(reading: J): string[] {
  const selected: string[] | null = reading.lists_read;
  const defined = (reading.lists as Array<{ name: string }>).map(list => list.name);
  return selected === null ? defined : defined.filter(name => selected.includes(name));
}

function unreadIndexSources(indexes: J[], lists: string[]) {
  return indexes.flatMap((index, i) => ((index.sources ?? []) as Array<{ list: string }>).flatMap(({ list }, j) =>
    lists.includes(list) ? [] : [{ path: `indexes[${i}].sources[${j}].list`, list }]));
}

function listLimits(state: KbOrderState, reading: J, indexes: J[]): J {
  const sources: J = {};
  const warnings = [];
  const messages = kbOrderProfileSchema(state.release)["x-warning-codes"] ?? {};
  for (const { name, reading_only, items } of reading.lists) {
    if (messages[RESERVED_LIST_FIELD] && Object.hasOwn(items?.properties ?? {}, "quote_source")) {
      sources[name] = { source: "record", reason: "reserved_reading_field" };
      warnings.push({ reason_code: RESERVED_LIST_FIELD, columns: [name], message: `${messages[RESERVED_LIST_FIELD]} Reserved here: quote_source.` });
      continue;
    }
    const reason = !reading.enabled ? "reading_disabled" : reading.lists_read && !reading.lists_read.includes(name) ? "list_not_selected" : undefined;
    sources[name] = reason ? { source: reading_only ? "none" : "record", reason } : { source: "reading" };
    if (reason && reading_only) {
      warnings.push({ reason_code: "profile_list_without_producer", columns: [name], message: "This list has no step that fills it." });
    }
  }
  if (messages[RESERVED_INDEX] && reading.enabled) {
    const reserved = [...new Set(indexes.map(({ name }) => name).filter(name => name === "index" || name === "contradictions"))].sort();
    if (reserved.length) warnings.push({ reason_code: RESERVED_INDEX, columns: reserved, message: messages[RESERVED_INDEX] });
    const unread = unreadIndexSources(indexes, readListNames(reading));
    if (unread.length) {
      warnings.push({ reason_code: UNREAD_INDEX_LIST, columns: [...new Set(unread.map(source => source.list))].sort(), message: messages[UNREAD_INDEX_LIST] });
    }
  }
  return { list_sources: sources, ...(warnings.length && { warnings }) };
}

// Fixtures use explicit limits. The fake has no model registry, automatic defaults,
// tracking across model changes or exception for a low automatic model maximum.
const OUTPUT_ADVICE = "Reasoning and visible text share the output limit. Choosing another model updates an automatic value. " +
  "Editing the model entry leaves the step value unchanged. Check the step limit or choose a model with more room before preparing affected collections again.";

function outputWarning(rc: KbOrderRoute, state: KbOrderState, doc: J) {
  const kinds = new Set(collectionsOf(rc, state, doc.slug).flatMap(c => visibleFindings(rc, c))
    .filter(f => openFinding(f) && (f.detail?.reason_code === "output_cut_off" || f.detail?.reason === "output_cut_off" ||
      (Array.isArray(f.detail?.reasons) && f.detail.reasons.includes("output_cut_off"))))
    .map(f => f.kind));
  const notices = [];
  for (const [step, causes] of [
    ["metadata", ["metadata_incomplete"]], ["reading", ["reading_incomplete", "reading_list_cut"]],
    ["condensing", ["summary_incomplete"]], ["merging", []],
  ] as const) {
    if (!doc[step].enabled) continue;
    const path = step === "metadata" ? "metadata.other.agent" : `${step}.other`;
    const value = (step === "metadata" ? doc.metadata.other.agent : doc[step].other).max_output_tokens;
    const observed = state.outputLimits === "checked" && causes.some(kind => kinds.has(kind));
    if (!observed && !(typeof value === "number" && value <= 4096)) continue;
    const reason = observed ? "A preparation reached its output limit" : `The output limit of ${value.toLocaleString("en-US")} tokens may cut answers short`;
    const location = doc[step].custom ? `the custom ${step} harness` : `${path}.max_output_tokens in the JSON tab`;
    notices.push(`${reason}. Review ${location}.`);
  }
  if (notices.length) notices.push(OUTPUT_ADVICE);
  if (state.outputLimits === "unchecked") notices.push("Findings could not be checked. Completeness is uncertain.");
  if (notices.length) return { reason_code: "profile_output_limit", columns: [], message: notices.join(" ") };
}

function comparableLimits(state: KbOrderState, limits: J) {
  if (!state.outputLimits || !Array.isArray(limits.warnings)) return limits;
  const { warnings, ...rest } = limits;
  const stable = warnings.filter((warning: J) => warning?.reason_code !== "profile_output_limit");
  if (stable.length === warnings.length) return limits;
  return stable.length ? { ...rest, warnings: stable } : rest;
}

function document(rc: KbOrderRoute, state: KbOrderState, profile: FakeProfile): { profile: J; version: string; limits: J } {
  const entry = entries(state, rc.tenantId)[profile.slug]!;
  const body = profile.body;
  const bound = bindings(state, profile);
  const claim = claimOf(state, rc.tenantId);
  const access = (entry.access ?? {}) as J;
  const groups: string[] = access.groups ?? [];
  const columns: J[] = body.metadata.columns;
  const metadataSkipped = !bound.metadata ? "no_extractor_harness" : !columns.length ? "no_facet_columns" : null;
  const merging: J = { enabled: Boolean(bound.merging), ...stepView(state, bound.merging, rc.harnesses), max_calls: body.merging.max_calls };
  const matchInstruction = merging.instruction;
  delete merging.instruction;
  if (bound.merging) merging.other.instruction = matchInstruction;
  const kb = rc.kbs.find((k) => k.id === profile.templateKbId);
  const doc: J = {
    slug: profile.slug,
    name: kb?.name ?? profile.slug,
    fetch: since(state, "2026.12.10") ? { ...body.fetch, prefix_plain_numbers: entry.prefix_plain_numbers !== false } : body.fetch,
    convert: body.convert,
    tables: body.tables,
    images: body.images,
    privacy: body.privacy,
    search: body.search,
    metadata: {
      enabled: metadataSkipped === null,
      skipped_reason: metadataSkipped,
      document_type: body.metadata.document_type,
      columns,
      column_order: columns.map((c) => c.name),
      ...stepView(state, bound.metadata, rc.harnesses),
      other: body.metadata.other,
    },
    reading: {
      enabled: Boolean(bound.reading),
      ...(since(state, "d3172d898") && bound.reading && entry.reading?.search_pointers && { search_pointers: true }),
      ...stepView(state, bound.reading, rc.harnesses),
      parallelism: body.reading.parallelism,
      max_tokens: body.reading.max_tokens,
      lists: body.reading.lists,
      lists_read: body.reading.lists_read,
    },
    condensing: {
      enabled: Boolean(bound.condensing),
      ...stepView(state, bound.condensing, rc.harnesses),
      ...(typeof body.condensing?.levels === "boolean" ? { levels: body.condensing.levels } : {}),
    },
    indexes: body.indexes,
    merging,
    use: {
      chat: chatView(rc, state, entry),
      also: [],
      access: {
        mode: access.mode ?? (claim !== null ? "source_system" : "tenant"),
        mode_chosen: "mode" in access,
        groups,
        visible_to: groups,
        new_documents_readable_by: groups,
        sign_in_claim: claim,
        sign_in_claim_scope: "tenant",
        other: {
          acl_groups: [],
          default_acl_groups: [],
          ...("mode" in access ? {} : { reason: "not_applied_to_ordered_collections" }),
          filing_access: "kb_readers",
          accepts_email_attachments: false,
        },
      },
      retrieval: body.retrieval,
    },
    other: body.other,
  };
  const owned = Object.fromEntries(STEPS.map((step) => [step, Boolean(bound[step] && state.managed.get(bound[step]!)?.slug === profile.slug)]));
  const owners = templateFor(state, rc.tenantId, profile.templateKbId);
  const dedicated = owners.length > 0 && rc.documentCount(profile.templateKbId) === 0 && !state.collections.some((c) => c.knowledgeBaseId === profile.templateKbId);
  const limits: J = {
    pages_per_document: 2000,
    largest_file_mb: 200,
    tenant_max_file_mb: 50,
    allowed_types: ["docx", "pdf", "txt"],
    knowledge_bases: { used: rc.kbs.filter((k) => k.tenant_id === rc.tenantId).length, limit: 10 },
    metadata_bytes_per_document: 65536,
    queue_ceiling_items: 5000,
    no_progress_hours: 24,
    fetch_record_retention_days: 30,
    incomplete_on_missing_pages: false,
    template_storage: dedicated ? "managed" : "shared",
    template_shared_with: owners.filter((s) => s !== profile.slug),
    step_ownership: owned,
    ...(since(state, "238f049ae") && listLimits(state, doc.reading, doc.indexes)),
  };
  const advisory = state.outputLimits && outputWarning(rc, state, doc);
  if (advisory) limits.warnings = [...(limits.warnings ?? []), advisory];
  const agents = STEPS.map((step) => (bound[step] ? [bound[step], state.agents.get(bound[step]!) ?? null] : null));
  return { profile: doc, version: sha256(pyJson([doc, entry, agents])), limits };
}

// --- profile lifecycle ----------------------------------------------------

class Refusal {
  constructor(
    readonly status: number,
    readonly body: J,
    /** Why, as an m3 instance names it in `error.reason_code`. */
    readonly reason?: string,
  ) {}
}
const profileError = (code: string, message: string, status = 422, reason?: string) => new Refusal(status, orderError(code, message, undefined, reason), reason);
const invalid = (message: string, reason?: string) => profileError("profile_invalid", message, 422, reason);
const unknownProfile = (slug: string, state?: KbOrderState) =>
  state && since(state, "m4")
    ? new Refusal(404, orderError("profile_unknown", `No profile '${slug}' is configured for this tenant.`, undefined, "kb_order_profile_not_found"))
    : profileError("profile_unknown", `No profile '${slug}' is configured for this tenant.`);

/** validate_profile_access: the choice, and against the tenant's sign-in gate. */
function checkAccess(access: unknown, where: string, claim: unknown): void {
  if (!access || typeof access !== "object" || Array.isArray(access) || Object.keys(access).some((k) => k !== "mode" && k !== "groups")) {
    throw invalid(`${where} must be an object with mode and optional groups`);
  }
  const { mode, groups = [] } = access as J;
  if (!["groups", "tenant", "source_system"].includes(mode)) throw invalid(`${where}.mode must be groups, tenant or source_system`, "profile_access_mode_invalid");
  if (claim !== null && mode !== "source_system") {
    throw invalid(`${where}.mode: this tenant uses the source system's sign-in for all ordered collections`, "profile_source_sign_in_required");
  }
  if (claim === null && mode === "source_system") throw invalid(`${where}.mode requires kb_orders.chat_external_ref_claim`, "profile_sign_in_claim_required");
  const ok =
    Array.isArray(groups) &&
    groups.length <= 100 &&
    groups.every((g) => typeof g === "string" && g !== "" && g === g.trim() && g.length <= 255) &&
    new Set(groups).size === groups.length;
  if (!ok) throw invalid(`${where}.groups must be a list of up to 100 unique group names of 1–255 characters`, "profile_group_names_invalid");
  if (mode === "groups" && !groups.length) throw invalid(`${where}.groups must name at least one reader group`, "profile_groups_required");
  if (mode !== "groups" && groups.length) throw invalid(`${where}.groups must be empty unless mode is groups`, "profile_groups_disallowed");
}

/** Pydantic's refusal of a body field the model forbids. */
function extraFields(body: J, allowed: string[]): Refusal | undefined {
  const extra = Object.keys(body).filter((k) => !allowed.includes(k));
  if (!extra.length) return undefined;
  return new Refusal(422, { detail: extra.map((k) => ({ type: "extra_forbidden", loc: ["body", k], msg: "Extra inputs are not permitted", input: body[k] })) });
}
function missingFields(body: J, required: string[]): Refusal | undefined {
  const missing = required.filter((k) => !(k in body));
  if (!missing.length) return undefined;
  return new Refusal(422, { detail: missing.map((k) => ({ type: "missing", loc: ["body", k], msg: "Field required", input: body })) });
}

function stepHarness(rc: KbOrderRoute, state: KbOrderState, slug: string, name: string, step: ProfileStep, agent: { model: string | null; instruction: string | null }): string {
  const harness = rc.newHarness(`${slug}-${step}`.slice(0, 100), `${name} – ${STEP_TITLES[step]}`);
  harness.status = "active";
  state.agents.set(harness.id, agent);
  state.managed.set(harness.id, { tenantId: rc.tenantId, slug, step });
  return harness.id;
}

/** Unbound step harnesses of `slug`: kept and released where something else still uses them, deleted otherwise. */
function retire(rc: KbOrderRoute, state: KbOrderState, slug: string, unbound: Map<string, ProfileStep[]>): { deleted: string[]; kept: J[] } {
  for (const [harnessId, steps] of unbound) {
    const work = state.busy.get(harnessId);
    if (work) {
      const subject = steps.length === 1 ? `Step '${steps[0]}'` : `Steps ${steps.map((s) => `'${s}'`).join(", ")}`;
      throw profileError("profile_step_busy", `${subject} still has ${work} in progress. Try again when it has finished.`, 409);
    }
  }
  const deleted: string[] = [];
  const kept: J[] = [];
  for (const harnessId of unbound.keys()) {
    const harness = rc.harnesses.find((h) => h.id === harnessId);
    if (!harness) continue;
    const reasons = [...(harness.is_default ? ["the tenant's default solution route"] : []), ...(state.retained.get(harnessId) ?? [])];
    for (const [other, entry] of Object.entries(entries(state, rc.tenantId))) {
      const reading = (entry.reading ?? {}) as J;
      if (other !== slug && [entry.answer_harness, reading.read_harness, reading.condense_harness, reading.match_harness].includes(harnessId)) {
        reasons.push(`order profile '${other}'`);
      }
    }
    state.managed.delete(harnessId);
    if (reasons.length) {
      kept.push({ harness_id: harnessId, slug: harness.slug, name: harness.name, released_to_solutions: true, reasons });
    } else {
      rc.harnesses.splice(rc.harnesses.indexOf(harness), 1);
      state.agents.delete(harnessId);
      deleted.push(harnessId);
    }
  }
  return { deleted, kept };
}

function createProfile(rc: KbOrderRoute, state: KbOrderState): J {
  const body = (rc.json ?? {}) as J;
  const refused = missingFields(body, ["slug", "name", "access"]) ?? extraFields(body, ["slug", "name", "access", "copy_of", ...(since(state, "m5") ? ["copy_of_version"] : [])]);
  if (refused) throw refused;
  const { slug, name, access, copy_of: copyOf, copy_of_version: version } = body;
  if (version != null && typeof version !== "string") throw validationRefusal("copy_of_version", "Input should be a valid string");
  if (version != null && copyOf == null) throw invalid("copy_of_version requires copy_of");
  if (typeof slug !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(slug)) {
    throw invalid("slug must be 1 to 120 letters, digits, hyphens or underscores, starting with a letter or digit");
  }
  if (slug in entries(state, rc.tenantId)) throw profileError("profile_exists", `Profile '${slug}' already exists in this tenant. Choose another slug.`, 409);
  const cleanName = typeof name === "string" ? name.trim() : "";
  if (cleanName.length < 1 || cleanName.length > 255) throw invalid("name must be 1 to 255 characters");
  if (rc.kbs.some((k) => k.tenant_id === rc.tenantId && k.name === cleanName)) {
    throw profileError("knowledge_base_exists", `A knowledge base named '${cleanName}' already exists in this tenant. Choose another name.`, 409);
  }
  checkAccess(access, "access", claimOf(state, rc.tenantId));
  const groups: string[] = access.groups ?? [];
  const stored = groups.length ? { mode: access.mode, groups } : { mode: access.mode };
  const template = { id: randomUUID(), tenant_id: rc.tenantId, name: cleanName };
  let entry: J = { template: template.id, access: stored };
  if (since(state, "2026.12.10")) entry.prefix_plain_numbers = false;
  const profile: FakeProfile = { tenantId: rc.tenantId, slug, templateKbId: template.id, body: emptyBody(), extractorHarnessId: null };
  // From m3 an empty profile starts with the catch-all list preset; reading stays off.
  if (since(state, "m3")) profile.body.reading.lists = [catchAllList()];
  if (copyOf !== undefined && copyOf !== null) {
    const source = typeof copyOf === "string" ? copyOf.trim() : "";
    if (!source) throw invalid("copy_of must name an existing profile slug");
    const from = state.profiles.get(key(rc.tenantId, source));
    if (!from || !(source in entries(state, rc.tenantId))) throw unknownProfile(source);
    if (version != null && version !== document(rc, state, from).version) {
      throw profileError("profile_conflict", "The source profile has changed. Reload it before copying.", 409, "profile_copy_source_version_conflict");
    }
    profile.body = clone(from.body);
    entry = { ...clone(entries(state, rc.tenantId)[source]!), template: template.id, access: stored };
    if (since(state, "2026.12.10")) entry.prefix_plain_numbers = entry.prefix_plain_numbers !== false;
    // Only the steps the source owns are cloned; a shared or custom step keeps pointing at the same harness.
    const bound = bindings(state, from);
    const cloned: Partial<Record<ProfileStep, string>> = {};
    for (const step of STEPS) {
      const id = bound[step];
      if (id && state.managed.get(id)?.slug === source) cloned[step] = stepHarness(rc, state, slug, cleanName, step, { ...state.agents.get(id)! });
    }
    profile.extractorHarnessId = cloned.metadata ?? from.extractorHarnessId;
    if (entry.reading) {
      const keys: Array<[ProfileStep, string]> = [["reading", "read_harness"], ["condensing", "condense_harness"], ["merging", "match_harness"]];
      for (const [step, field] of keys) if (cloned[step]) entry.reading[field] = cloned[step];
    }
  }
  rc.kbs.push(template);
  state.profiles.set(key(rc.tenantId, slug), profile);
  const current = section(state, rc.tenantId);
  writeSection(state, rc.tenantId, { ...current, profiles: { ...(current.profiles ?? {}), [slug]: entry } });
  return document(rc, state, profile);
}

function removeProfile(rc: KbOrderRoute, state: KbOrderState, slug: string): J {
  const query = rc.url.searchParams;
  const settingsVersion = query.get("kb_orders_version");
  const profileVersion = query.get("profile_version");
  if (settingsVersion !== null && settingsVersion !== kbOrdersVersion(state, rc.tenantId)) {
    throw profileError(
      "profile_conflict",
      "The tenant's KB Order settings were changed by another administrator. Reload and review before removing this profile.",
      409,
      "order_settings_version_conflict",
    );
  }
  const profile = state.profiles.get(key(rc.tenantId, slug));
  if (!profile || !(slug in entries(state, rc.tenantId))) throw unknownProfile(slug, state);
  if (profileVersion !== null && profileVersion !== document(rc, state, profile).version) {
    throw profileError(
      "profile_conflict",
      `Profile '${slug}' was changed by another administrator while you were reviewing its removal. Reload and review the current profile before removing it.`,
      409,
    );
  }
  assertNotInUse(state, rc.tenantId, slug, (message) => profileError("profile_in_use", message, 409));
  const bound = bindings(state, profile);
  const unbound = new Map<string, ProfileStep[]>();
  for (const step of STEPS) {
    const id = bound[step];
    if (id && state.managed.get(id)?.slug === slug) unbound.set(id, [...(unbound.get(id) ?? []), step]);
  }
  const owners = templateFor(state, rc.tenantId, profile.templateKbId);
  const dedicated = owners.length === 1 && rc.documentCount(profile.templateKbId) === 0;
  const current = section(state, rc.tenantId);
  const profiles = { ...(current.profiles ?? {}) };
  delete profiles[slug];
  const defaultCleared = current.default_profile === slug;
  const next = { ...current, profiles, ...(defaultCleared ? { default_profile: null } : {}) };
  // Retired after the entry is gone, so the profile's own binding is no reason to keep a harness.
  const before = state.settings.get(rc.tenantId);
  writeSection(state, rc.tenantId, next);
  let retired: { deleted: string[]; kept: J[] };
  try {
    retired = retire(rc, state, slug, unbound);
  } catch (error) {
    if (before) state.settings.set(rc.tenantId, before);
    throw error;
  }
  if (dedicated) rc.kbs.splice(rc.kbs.findIndex((k) => k.id === profile.templateKbId), 1);
  state.profiles.delete(key(rc.tenantId, slug));
  return {
    removed: slug,
    default_profile_cleared: defaultCleared,
    template_knowledge_base_id: profile.templateKbId,
    template_knowledge_base_deleted: dedicated,
    deleted_managed_harnesses: retired.deleted,
    kept_managed_harnesses: retired.kept,
    kb_orders_version: kbOrdersVersion(state, rc.tenantId),
  };
}

function assertNotInUse(state: KbOrderState, tenantId: string, slug: string, refusal: (message: string) => Refusal): void {
  const collections = state.collections.filter((c) => c.tenantId === tenantId && c.profileSlug === slug).length;
  const unfinished = state.orders.filter(
    (o) => o.tenantId === tenantId && ["accepted", "in_progress"].includes(o.state) && collectionOf(state, o)?.profileSlug === slug,
  ).length;
  if (collections || unfinished) {
    throw refusal(
      `Profile '${slug}' cannot be removed while ${collections} ordered ${collections === 1 ? "collection" : "collections"} ` +
        `and ${unfinished} unfinished ${unfinished === 1 ? "order" : "orders"} depend on it.`,
    );
  }
}

/** The save's renames, checked as keep_stored_with_renames checks them. */
function checkRenames(old: J, next: J, renames: J): void {
  const pair = (where: string, stored: string[], submitted: string[], mapping: unknown) => {
    if (!mapping || typeof mapping !== "object") throw invalid(`${where} must be an object`);
    for (const [from, to] of Object.entries(mapping as J)) {
      if (!from || typeof to !== "string" || !to) throw invalid(`${where} must map non-empty stored names to submitted names`);
      if (!stored.includes(from)) throw invalid(`${where}: '${from}' is not stored on this profile`, "profile_rename_source_missing");
      if (submitted.filter((n) => n === to).length !== 1) throw invalid(`${where}: '${to}' is not a unique submitted name`, "profile_rename_target_missing");
    }
    const targets = Object.values(mapping as J);
    const twice = targets.find((t, i) => targets.indexOf(t) !== i);
    if (twice) throw invalid(`${where}: '${twice}' is named more than once`, "profile_rename_target_repeated");
  };
  const unknown = Object.keys(renames).filter((k) => !["columns", "lists", "fields"].includes(k)).sort();
  if (unknown.length) throw invalid(`renames.${unknown[0]} is not a setting here`);
  const names = (items: unknown) => (Array.isArray(items) ? items.map((i) => (i as J)?.name).filter((n): n is string => typeof n === "string") : []);
  pair("renames.columns", names(old.metadata.columns), names(next.metadata.columns), renames.columns ?? {});
  const submittedLists = names(next.reading.lists);
  pair("renames.lists", names(old.reading.lists), submittedLists, renames.lists ?? {});
  for (const [list, fields] of Object.entries((renames.fields ?? {}) as J)) {
    if (submittedLists.filter((n) => n === list).length !== 1) throw invalid(`renames.fields: '${list}' is not a unique submitted reading list`);
    const storedName = Object.entries((renames.lists ?? {}) as J).find(([, to]) => to === list)?.[0] ?? list;
    const prior = (old.reading.lists as J[]).find((l) => l.name === storedName);
    if (!prior) throw invalid(`renames.fields.${list}: list is not paired with a stored list`);
    const props = (l: J | undefined) => Object.keys(l?.items?.properties ?? {});
    pair(`renames.fields.${list}`, props(prior), props((next.reading.lists as J[]).find((l) => l.name === list)), fields);
  }
}

/** What the reading, metadata and index fingerprints depend on, per step (kb_order_profile_write._fingerprints). */
function fingerprints(state: KbOrderState, doc: J): Record<string, string> {
  const agentOf = (step: string) => [doc[step].harness_id, doc[step].harness_id ? (state.agents.get(doc[step].harness_id) ?? null) : null];
  return {
    metadata: pyJson([doc.metadata.columns, doc.metadata.document_type, agentOf("metadata")]),
    reading: pyJson(doc.reading.enabled ? [doc.reading.lists, doc.reading.lists_read, doc.reading.max_tokens, doc.reading.parallelism, agentOf("reading")] : null),
    indexes: pyJson([doc.indexes, doc.reading.search_pointers === true]),
    condensing: pyJson(agentOf("condensing")),
    merging: pyJson(agentOf("merging")),
  };
}

function saveProfile(rc: KbOrderRoute, state: KbOrderState, slug: string): J {
  const body = (rc.json ?? {}) as J;
  const allowed = ["version", "profile", "limits", ...(since(state, "m2") ? ["renames"] : [])];
  const refused = missingFields(body, ["version", "profile"]) ?? extraFields(body, allowed);
  if (refused) throw refused;
  const profile = state.profiles.get(key(rc.tenantId, slug));
  if (!profile || !(slug in entries(state, rc.tenantId))) throw unknownProfile(slug, state);
  const original = document(rc, state, profile);
  const priorSteps = since(state, "m5") ? targetSteps(state, profile) : undefined;
  if (body.version !== original.version) throw profileError("profile_conflict", "The stored profile has changed. Reload it.", 409);
  if ("limits" in body && body.limits === null) throw invalid("limits is read-only", "profile_readonly_field");
  if (body.limits !== undefined && !same(comparableLimits(state, body.limits), comparableLimits(state, original.limits))) {
    throw invalid("limits is read-only", "profile_readonly_field");
  }
  const old = original.profile;
  const next = body.profile as J;
  for (const field of Object.keys(next)) if (!(field in old)) throw invalid(`profile.${field} is not a setting here`, "profile_unknown_field");
  for (const field of Object.keys(old)) if (!(field in next)) throw invalid(`profile.${field} is required`, "profile_required_field");
  if (next.slug !== old.slug) throw invalid("slug is read-only", "profile_readonly_field");
  if (!same(next.use?.also, old.use.also)) throw invalid("use.also is read-only", "profile_readonly_field");
  for (const field of ["name", "source"]) if (!same(next.use?.chat?.[field], old.use.chat[field])) throw invalid(`use.chat.${field} is read-only`, "profile_readonly_field");
  if (since(state, "m3")) checkCatchAll(next);
  if (body.renames) checkRenames(old, next, body.renames);
  if (since(state, "8597") && next.reading.enabled) {
    const lists = readListNames(next.reading);
    const [unread] = unreadIndexSources(next.indexes, lists);
    if (unread) {
      throw invalid(`${unread.path} names '${unread.list}', which is not a list this profile reads. Lists it reads: ${lists.join(", ") || "none"}.`,
        "profile_index_invalid");
    }
  }

  const entry = clone(entries(state, rc.tenantId)[slug]!);
  const { prefix_plain_numbers: prefix, ...fetch } = next.fetch;
  if (Object.hasOwn(next.fetch, "prefix_plain_numbers")) {
    if (!since(state, "2026.12.10")) throw invalid("fetch.prefix_plain_numbers is not a setting here", "profile_unknown_field");
    if (typeof prefix !== "boolean") throw validationRefusal("profile.fetch.prefix_plain_numbers", "Input should be a valid boolean");
    if (prefix !== old.fetch.prefix_plain_numbers) entry.prefix_plain_numbers = prefix;
  }
  const bound = bindings(state, profile);
  const steps: Partial<Record<ProfileStep, string | null>> = {};
  const name = (rc.kbs.find((k) => k.id === profile.templateKbId)?.name ?? slug) as string;
  const sandboxOf = (harnessId: string) => rc.sandboxes.find((s) => s.tenant_id === rc.tenantId && s.allowed_harness_ids.includes(harnessId));
  for (const step of STEPS) {
    const wanted = next[step] as J;
    if (!wanted?.enabled) {
      steps[step] = null;
      continue;
    }
    const other = step === "metadata" ? wanted.other?.agent : wanted.other;
    const agent = {
      model: wanted.model ?? null, instruction: (step === "merging" ? wanted.other?.instruction : wanted.instruction) ?? null,
      ...(other?.max_output_tokens !== undefined && { max_output_tokens: other.max_output_tokens }),
    };
    const id = typeof wanted.harness_id === "string" ? wanted.harness_id : null;
    if (id && id === bound[step]) {
      // A managed step takes the instruction and model; a custom harness keeps its own configuration.
      if (state.managed.get(id)?.slug === slug) state.agents.set(id, agent);
      steps[step] = id;
    } else if (id) {
      const harness = rc.harnesses.find((h) => h.id === id && h.tenant_id === rc.tenantId);
      if (!harness) throw invalid(`${step}.harness_id must name a harness of this tenant`);
      // An unmarked harness is taken over as this profile's step, unless it answers or routes the tenant's chat.
      const answers = harness.is_default || Object.values(entries(state, rc.tenantId)).some((e) => e.answer_harness === id) || section(state, rc.tenantId).default_answer_harness === id;
      if (!state.managed.has(id) && !answers) {
        const sandbox = sandboxOf(id);
        if (sandbox) throw invalid(`${step} cannot take over harness '${harness.name}' as a managed preparation step while sandbox '${sandbox.name}' allows it.`);
        state.managed.set(id, { tenantId: rc.tenantId, slug, step });
        if (agent.instruction) state.agents.set(id, agent);
      }
      steps[step] = id;
    } else if (agent.instruction) {
      if (!agent.model) throw invalid(`${step}.model is required with a first instruction`);
      steps[step] = stepHarness(rc, state, slug, name, step, agent);
    } else {
      throw invalid(`${step}.instruction is required to enable ${step}`);
    }
  }
  if (!steps.reading) {
    for (const step of ["condensing", "merging"] as const) if (steps[step]) throw invalid(`${step}.enabled requires reading.enabled`);
  }
  if (steps.metadata && !(Array.isArray(next.metadata.columns) && next.metadata.columns.length)) {
    throw invalid("metadata.enabled cannot take effect with this configuration");
  }

  const chatId = next.use.chat.harness_id;
  if (chatId !== old.use.chat.harness_id) {
    if (chatId === null) delete entry.answer_harness;
    else {
      const chat = rc.harnesses.find((h) => h.id === chatId && h.tenant_id === rc.tenantId);
      if (typeof chatId !== "string" || !chat || chat.status !== "active" || state.managed.has(chat.id)) {
        throw invalid("use.chat.harness_id must name an active chat harness of this tenant", "profile_chat_binding_unavailable");
      }
      entry.answer_harness = chat.id;
    }
  }
  const access = next.use.access as J;
  const previous = old.use.access as J;
  if (typeof access.mode_chosen !== "boolean" || (previous.mode_chosen && !access.mode_chosen)) {
    throw invalid("use.access.mode_chosen must be true once the mode has been chosen", "profile_access_choice_required");
  }
  const changedChoice = !same(access.mode, previous.mode) || !same(access.groups, previous.groups);
  if (!access.mode_chosen && changedChoice) throw invalid("use.access.mode_chosen must be true to change mode or groups", "profile_access_choice_required");
  checkAccess({ mode: access.mode, groups: access.groups }, "use.access", previous.sign_in_claim);
  if (changedChoice || access.mode_chosen !== previous.mode_chosen) entry.access = access.groups.length ? { mode: access.mode, groups: access.groups } : { mode: access.mode };

  const reading: J = steps.reading
    ? {
        ...(entry.reading ?? {}),
        read_harness: steps.reading,
        ...(since(state, "d3172d898") && { search_pointers: next.reading.search_pointers ?? old.reading.search_pointers ?? false }),
        lists: next.reading.lists_read,
        max_tokens: next.reading.max_tokens,
        parallelism: next.reading.parallelism,
        registers: next.indexes,
        max_match_calls: next.merging.max_calls,
      }
    : {};
  for (const [step, field] of [["condensing", "condense_harness"], ["merging", "match_harness"]] as const) {
    if (steps[step]) reading[field] = steps[step];
    else delete reading[field];
  }
  if (steps.reading) entry.reading = reading;
  else delete entry.reading;

  const unbound = new Map<string, ProfileStep[]>();
  for (const step of STEPS) {
    const id = bound[step];
    if (id && steps[step] !== id && state.managed.get(id)?.slug === slug) unbound.set(id, [...(unbound.get(id) ?? []), step]);
  }
  const savedBody = clone(profile.body);
  const savedEntry = section(state, rc.tenantId);
  const before = fingerprints(state, old);
  profile.body = {
    ...profile.body,
    fetch, convert: next.convert, tables: next.tables, images: next.images, privacy: next.privacy, search: next.search,
    metadata: { document_type: next.metadata.document_type, columns: next.metadata.columns, column_order: next.metadata.columns.map((c: J) => c.name), other: next.metadata.other },
    reading: { parallelism: next.reading.parallelism, max_tokens: next.reading.max_tokens, lists: next.reading.lists, lists_read: next.reading.lists_read },
    indexes: next.indexes,
    merging: { max_calls: next.merging.max_calls },
    retrieval: next.use.retrieval,
    other: next.other,
  };
  profile.extractorHarnessId = steps.metadata ?? null;
  writeSection(state, rc.tenantId, { ...savedEntry, profiles: { ...savedEntry.profiles, [slug]: entry } });
  let retired: { deleted: string[]; kept: J[] };
  try {
    retired = retire(rc, state, slug, unbound);
  } catch (error) {
    profile.body = savedBody;
    profile.extractorHarnessId = bound.metadata;
    writeSection(state, rc.tenantId, savedEntry);
    throw error;
  }
  const saved = document(rc, state, profile);
  const after = fingerprints(state, saved.profile);
  const changed = Object.keys(before).filter((k) => before[k] !== after[k]);
  const live = state.collections.filter((c) => c.tenantId === rc.tenantId && c.profileSlug === slug);
  // An editable profile changes the comparison, never a run's accepted target.
  if (priorSteps) {
    const current = targetSteps(state, profile);
    for (const c of live) {
      if (!c.changedSteps) continue;
      c.pin ??= { ...priorSteps, ...Object.fromEntries(c.changedSteps.map((step) => [step, "earlier"])) };
      c.changedSteps = PREPARATION_STEPS.filter((step) => c.pin![step] !== current[step]);
    }
  }
  const active = live.filter((c) => c.status === "active");
  const impact: J = {
    changed_steps: changed,
    collections: changed.length ? active.length : 0,
    documents: changed.length ? active.reduce((n, c) => n + c.documents, 0) : 0,
    collections_with_different_access: active.filter((c) => !same([...c.groups].sort(), [...access.groups].sort())).length,
  };
  if (retired.kept.length) impact.kept_managed_harnesses = retired.kept;
  return { ...saved, impact };
}

function propagateSchema(rc: KbOrderRoute, state: KbOrderState, slug: string): J {
  const body = (rc.json ?? {}) as J;
  const refused = extraFields(body, ["dry_run"]);
  if (refused) throw refused;
  const dryRun = body.dry_run !== false;
  const profile = state.profiles.get(key(rc.tenantId, slug));
  if (!profile || !(slug in entries(state, rc.tenantId))) throw unknownProfile(slug, state);
  const declared = (profile.body.metadata.columns as J[]).map((c) => `${profile.body.metadata.document_type ?? "document"}.${c.name}`);
  const corpora = state.collections
    .filter((c) => c.tenantId === rc.tenantId && c.profileSlug === slug && c.changedSteps === undefined)
    .map((c) => {
      const added = declared.filter((name) => !c.columns.includes(name));
      if (!dryRun && added.length) c.columns = [...declared];
      return { knowledge_base_id: c.knowledgeBaseId, external_ref: c.externalRef, name: c.caseReference, documents: c.documents, new_columns: added, changed: added.length > 0 };
    });
  const applied = corpora.filter((c) => c.changed).length;
  return {
    slug,
    template_knowledge_base_id: profile.templateKbId,
    dry_run: dryRun,
    applied,
    skipped: corpora.length - applied,
    documents: corpora.filter((c) => c.changed).reduce((n, c) => n + c.documents, 0),
    corpora,
  };
}

function profileList(rc: KbOrderRoute, state: KbOrderState): J[] {
  return Object.entries(entries(state, rc.tenantId)).map(([slug, entry]) => {
    const profile = state.profiles.get(key(rc.tenantId, slug));
    const kb = rc.kbs.find((k) => k.id === entry.template);
    const doc = profile && kb ? document(rc, state, profile) : undefined;
    const access = since(state, "m4") ? {
      ...(since(state, "m5") ? profileCounts(collectionsOf(rc, state, slug)) : {}),
      access_mode: entry.access?.mode ?? doc?.profile.use.access.mode ?? null,
      access_mode_chosen: entry.access?.mode != null,
      version: rc.url.searchParams.get("include") === "version" ? doc?.version ?? null : null,
      collection_count: new Set(state.collections.filter((c) => c.tenantId === rc.tenantId && c.profileSlug === slug).map((c) => c.knowledgeBaseId)).size,
    } : {};
    if (!profile || !kb) {
      return { slug, name: slug, usable: false, knowledge_base_id: entry.template ?? null, blocked_code: "profile_invalid", blocked_reason: `Profile '${slug}' names a template that is not a knowledge base of this tenant.`, ...access };
    }
    const settings = doc!.profile;
    const extractor = profile.extractorHarnessId ? rc.harnesses.find((h) => h.id === profile.extractorHarnessId) : undefined;
    return {
      slug,
      name: kb.name,
      usable: true,
      knowledge_base_id: kb.id,
      extractor_harness_name: extractor?.name ?? null,
      extraction_will_run: settings.metadata.enabled,
      extraction_skipped_reason: settings.metadata.skipped_reason,
      answer_harness_name: settings.use.chat.name,
      answer_harness_source: settings.use.chat.source,
      blocked_code: null,
      blocked_reason: null,
      ...access,
    };
  });
}

// --- tenant settings ------------------------------------------------------

/** settings and kb_orders_version, as GET and PATCH /tenants/{tenant_id} add them to the tenant. */
export function kbOrderTenantFields(state: KbOrderState, tenantId: string): J {
  return { settings: clone(state.settings.get(tenantId) ?? {}), ...(since(state, "m2") ? { kb_orders_version: kbOrdersVersion(state, tenantId) } : {}) };
}

const detailRefusal = (status: number, detail: string, reason?: string) => new Refusal(status, { detail }, reason);

function patchTenant(rc: KbOrderRoute, state: KbOrderState, target: string): J {
  if (target !== rc.tenantId) throw detailRefusal(403, "Platform mode is required, or this tenant selected: the request acts in another tenant");
  const manage = rc.permissions.includes("settings.manage") || rc.permissions.includes("tenants.manage");
  if (!manage) throw detailRefusal(403, "Missing permissions: tenants.manage");
  const body = (rc.json ?? {}) as J;
  const stored = clone(state.settings.get(rc.tenantId) ?? {});
  // An instance before kb_orders_version ignores the field, as Pydantic ignores any unknown one there.
  if (since(state, "m2") && typeof body.kb_orders_version === "string" && body.kb_orders_version !== kbOrdersVersion(state, rc.tenantId)) {
    throw detailRefusal(409, "The tenant's KB Order settings were changed by another administrator. Reload and review the current settings before saving.");
  }
  if (since(state, "m5") && Array.isArray(body.remove_secret_keys)) {
    const overlap = Object.keys(body.secret_replacements ?? {}).filter((name) => body.remove_secret_keys.includes(name)).sort();
    if (overlap.length) {
      const message = "A secret key cannot be both replaced and removed in the same write: " + overlap.join(", ");
      throw new Refusal(422, { ...codedBody("order_settings_invalid", message), ...orderError("order_settings_invalid", message, undefined, "order_settings_secret_conflict") });
    }
  }
  if (typeof body.name === "string") rc.renameTenant(body.name);
  let switched = false;
  if (body.settings && typeof body.settings === "object") {
    const merged: J = { ...stored };
    for (const [field, value] of Object.entries(body.settings as J)) {
      if (field.startsWith("__")) continue;
      const written = field === "kb_orders" ? orderSettingsForWrite(rc, state, stored.kb_orders, value) : value;
      if (written === null || written === undefined) delete merged[field];
      else merged[field] = written;
    }
    switched = (stored.kb_orders?.chat_external_ref_claim ?? null) !== (merged.kb_orders?.chat_external_ref_claim ?? null);
    state.settings.set(rc.tenantId, merged);
  }
  for (const name of Object.keys((body.secret_replacements ?? {}) as J)) {
    if (!name.startsWith("kb_order_callback:")) continue;
    const secrets = state.callbackSecrets.get(rc.tenantId) ?? new Map<string, string>();
    secrets.set(name, new Date().toISOString());
    state.callbackSecrets.set(rc.tenantId, secrets);
  }
  const affected = switched ? new Set(state.collections.filter((c) => c.tenantId === rc.tenantId).map((c) => c.knowledgeBaseId)).size : null;
  return { ...rc.tenantDetail(), ...kbOrderTenantFields(state, rc.tenantId), ...(affected !== null ? { ordered_collections_affected_by_gate_switch: affected } : {}) };
}

/** order_settings_for_write and the checks of validate_tenant_settings_write_for_tenant. */
function orderSettingsForWrite(rc: KbOrderRoute, state: KbOrderState, stored: J | undefined, submitted: unknown): J | null {
  const live = (stored?.profiles ?? {}) as J;
  const dropped = Object.keys(live).filter((slug) => !(submitted && typeof submitted === "object" && slug in ((submitted as J).profiles ?? {})));
  for (const slug of dropped.sort()) {
    assertNotInUse(state, rc.tenantId, slug, (message) => detailRefusal(409, message));
    const profile = state.profiles.get(key(rc.tenantId, slug));
    if (profile && templateFor(state, rc.tenantId, profile.templateKbId).length === 1 && rc.documentCount(profile.templateKbId) === 0) {
      throw detailRefusal(409, `Remove profile '${slug}' in Settings → KB Order so its dedicated storage is removed with it.`);
    }
  }
  if (submitted === null) return null;
  if (typeof submitted !== "object" || Array.isArray(submitted)) throw detailRefusal(422, "settings.kb_orders must be an object");
  let next: J = { ...(submitted as J) };
  // A profile edit keeps the instance's sign-in policy; switching it is said explicitly.
  if (stored && "chat_external_ref_claim" in stored && !("chat_external_ref_claim" in next)) next.chat_external_ref_claim = stored.chat_external_ref_claim;
  const before = stored?.chat_external_ref_claim ?? null;
  const after = next.chat_external_ref_claim ?? null;
  const profiles = (next.profiles ?? {}) as J;
  if ((before === null) !== (after === null)) {
    const allowed = after !== null ? ["source_system"] : ["groups", "tenant"];
    const chosen = Object.entries(live).filter(([, e]) => typeof e === "object" && e?.access).map(([slug]) => slug).sort();
    const required = chosen.filter((slug) => !allowed.includes(profiles[slug]?.access?.mode));
    if (required.length) {
      throw detailRefusal(
        422,
        `Switching the sign-in gate for all ordered collections requires a compatible access.mode in this write for profiles: ${required.join(", ")}`,
        "order_settings_gate_access_required",
      );
    }
  }
  const kept: J = {};
  for (const [slug, raw] of Object.entries(profiles)) {
    const previous = (typeof live[slug] === "object" ? live[slug] : {}) as J;
    const supplied = { ...(typeof raw === "object" && raw ? (raw as J) : { template: raw }) };
    const preserved = since(state, "2026.12.10") ? ["reading", "access", "prefix_plain_numbers"] : ["reading", "access"];
    for (const field of preserved) if (!(field in supplied) && previous[field] != null) supplied[field] = previous[field];
    if (since(state, "2026.12.10") && !Object.hasOwn(live, slug) && !Object.hasOwn(supplied, "prefix_plain_numbers")) supplied.prefix_plain_numbers = false;
    if ("reading" in supplied && supplied.reading === null) delete supplied.reading;
    if ("access" in supplied) {
      try {
        checkAccess(supplied.access, `profiles.${slug}.access`, after);
      } catch (error) {
        throw error instanceof Refusal ? detailRefusal(422, error.body.error.message, error.reason && `order_settings_${error.reason.replace(/^profile_/, "")}`) : error;
      }
    }
    kept[slug] = since(state, "2026.12.10") && typeof raw === "string" && Object.keys(supplied).length === 1 ? raw : supplied;
    if (!state.profiles.has(key(rc.tenantId, slug))) {
      state.profiles.set(key(rc.tenantId, slug), { tenantId: rc.tenantId, slug, templateKbId: String(supplied.template), body: emptyBody(), extractorHarnessId: null });
    }
  }
  next = { ...next, profiles: kept };
  const answerers: Array<[string, unknown]> = [
    ["settings.kb_orders.default_answer_harness", next.default_answer_harness],
    ...Object.entries(kept).map(([slug, e]): [string, unknown] => [`settings.kb_orders.profiles.${slug}.answer_harness`, e.answer_harness]),
  ];
  for (const [field, id] of answerers) {
    const owner = typeof id === "string" ? state.managed.get(id) : undefined;
    if (owner) {
      throw detailRefusal(
        422,
        `${field} names a managed preparation step harness of order profile ${owner.slug}, which cannot be used as an answering chat harness.`,
        "order_settings_answer_is_managed",
      );
    }
  }
  for (const slug of dropped) state.profiles.delete(key(rc.tenantId, slug));
  return next;
}

// --- orders ---------------------------------------------------------------

function collectionOf(state: KbOrderState, order: FakeOrder): FakeCollection | undefined {
  return state.collections.find((c) => c.tenantId === order.tenantId && c.externalRef === order.externalRef);
}

function report(state: KbOrderState, order: FakeOrder): J {
  const collection = collectionOf(state, order)!;
  const failed = order.items.filter((i) => i.outcome === "failed" || i.outcome === "fetch_failed");
  const done = order.items.filter((i) => i.outcome === "ready").length;
  return {
    order_id: order.id,
    external_ref: order.externalRef,
    knowledge_base_id: collection.knowledgeBaseId,
    case_reference: collection.caseReference,
    fingerprint: order.fingerprint,
    state: order.state,
    chat_ready: order.state === "completed" || order.state === "incomplete",
    difference: { new: order.items.length, changed: 0, removed: 0, unchanged: 0 },
    progress: { done, total: order.items.length },
    estimated_completion: null,
    estimate_quality: "unknown",
    failed_items: failed.map((i) => ({
      document_id: i.document_id, ordnungsnummer: i.ordnungsnummer,
      reason: i.outcome === "failed" ? "conversion_failed" : "unreachable", permanent: i.outcome === "failed",
    })),
    retry_after_seconds: null,
    profile: { profile: collection.profileSlug, extraction: "none", extraction_skipped_reason: "no_extractor_harness", answer_harness_source: "tenant_harness" },
    privacy: null,
    references: null,
    source_redacted: null,
    completeness: { items_pages_incomplete: 0, items_pages_unknown: 0, items_not_reported: 0, items: [] },
  };
}

function summary(state: KbOrderState, order: FakeOrder): J {
  const r = report(state, order);
  const collection = collectionOf(state, order)!;
  return {
    order_id: order.id,
    external_ref: order.externalRef,
    case_reference: collection.caseReference,
    knowledge_base_id: collection.knowledgeBaseId,
    kind: order.kind,
    state: order.state,
    chat_ready: r.chat_ready,
    difference: r.difference,
    progress: r.progress,
    failed_items: r.failed_items.length,
    completeness: { items_pages_incomplete: 0, items_pages_unknown: 0, items_not_reported: 0 },
    profile_slug: collection.profileSlug,
    callback_target: order.callbackTarget ?? null,
    request_fingerprint: order.fingerprint,
    manifest_version: order.manifestVersion,
    created_at: order.createdAt,
    updated_at: order.createdAt,
  };
}

/** Newest first, the id breaking a tie, as list_orders sorts. */
const newestFirst = (a: FakeOrder, b: FakeOrder) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1);

function filtered(rc: KbOrderRoute, state: KbOrderState): FakeOrder[] {
  const q = rc.url.searchParams;
  const wanted = q.get("state");
  const ref = q.get("external_ref");
  const contains = q.get("external_ref_contains")?.toLowerCase();
  return state.orders
    .filter((o) => o.tenantId === rc.tenantId && (!wanted || o.state === wanted) && (!ref || o.externalRef === ref))
    .filter((o) => !contains || o.externalRef.toLowerCase().includes(contains))
    .sort(newestFirst);
}

function listOrders(rc: KbOrderRoute, state: KbOrderState): J {
  const q = rc.url.searchParams;
  const limit = Number(q.get("limit") ?? 50);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new Refusal(422, { detail: [{ type: "less_than_equal", loc: ["query", "limit"], msg: "Input should be between 1 and 200" }] });
  }
  let rows = filtered(rc, state);
  const cursor = q.get("cursor");
  if (cursor) {
    let mark: { created_at: string; id: string };
    try {
      mark = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { created_at: string; id: string };
      if (typeof mark.created_at !== "string" || typeof mark.id !== "string") throw new Error("cursor");
    } catch {
      throw detailRefusal(422, "Invalid order cursor");
    }
    rows = rows.filter((o) => o.createdAt < mark.created_at || (o.createdAt === mark.created_at && o.id < mark.id));
  }
  const page = rows.slice(0, limit);
  const more = rows.length > limit;
  const last = page.at(-1);
  return {
    items: page.map((o) => summary(state, o)),
    has_more: more,
    next_cursor: more && last ? Buffer.from(JSON.stringify({ created_at: last.createdAt, id: last.id })).toString("base64url") : null,
  };
}

const orderNotFound = () => detailRefusal(404, "Order not found");
function orderOf(rc: KbOrderRoute, state: KbOrderState, id: string): FakeOrder {
  const order = state.orders.find((o) => o.id === id && o.tenantId === rc.tenantId);
  if (!order || !collectionOf(state, order)) throw orderNotFound();
  return order;
}

function orderDetail(rc: KbOrderRoute, state: KbOrderState, id: string): J {
  const order = orderOf(rc, state, id);
  const list = filtered(rc, state);
  const all = state.orders.filter((o) => o.tenantId === rc.tenantId).sort(newestFirst);
  const at = all.indexOf(order);
  const newer = all.slice(0, at).reverse().find((o) => list.includes(o));
  const older = all.slice(at + 1).find((o) => list.includes(o));
  const inList = list.includes(order);
  return {
    order: summary(state, order),
    report: report(state, order),
    items: order.items.map((i) => ({ ...i, title: i.title ?? null, document_type: null, folder: null, pages: null, detail: i.detail ?? null })),
    fetch_attempts: [],
    callbacks: [],
    previous_id: newer?.id ?? null,
    next_id: older?.id ?? null,
    position: inList ? list.indexOf(order) + 1 : 0,
    total: list.length,
  };
}

const CAVEATS: Record<string, string> = {
  "retrieval.token":
    "The bearer token the source system sent is replaced before the body is stored. The token itself is kept encrypted where the fetch needs it; nothing reads it back out of here.",
  created_at: "The timestamp the source system sent is validated on arrival and not stored. `recorded_at` beside this manifest is when the platform wrote the order row.",
  retrieval: "The retrieval descriptor is pinned to the corpus rather than kept per order, and it carries a bearer token, so it is never shown here.",
  profile:
    "What is stored is the profile the corpus was created from, not the field this order sent: a first order that omits it takes the tenant's default, and a later order's value is discarded once it matches. The profile in use is in the report above; this reconstruction cannot say whether the field was sent.",
  items:
    "Each item's `document_id`, `version` and `checksum` are this order's — they make up the fingerprint. The rest (`path`, `media_type`, `title`, `document_type`, `folder`, `pages`) is taken from the most recent delivery at the same fingerprint, which section 12.5 requires, so it need not be what this order sent. The order the items are listed in is not recorded either; they are shown by `document_id`, the order the fingerprint is computed in.",
};

function manifest(rc: KbOrderRoute, state: KbOrderState, id: string): J {
  const order = orderOf(rc, state, id);
  if (order.requestBody) {
    const delivered = clone(order.requestBody);
    if (delivered.retrieval && typeof delivered.retrieval === "object" && delivered.retrieval.token != null) delivered.retrieval.token = "[redacted]";
    return {
      order_id: order.id,
      source: "delivered",
      manifest: delivered,
      item_count: Array.isArray(delivered.items) ? delivered.items.length : 0,
      caveats: [{ field: "retrieval.token", note: CAVEATS["retrieval.token"] }],
      recorded_at: order.createdAt,
    };
  }
  const collection = collectionOf(state, order)!;
  const items = [...order.items]
    .sort((a, b) => (a.document_id < b.document_id ? -1 : 1))
    .map(({ document_id, ordnungsnummer, path: itemPath, version, checksum, media_type, title }) => ({
      document_id, ordnungsnummer, path: itemPath, version, checksum, media_type, ...(title ? { title } : {}),
    }));
  return {
    order_id: order.id,
    source: "reconstructed",
    manifest: {
      kind: order.kind,
      external_ref: order.externalRef,
      case_reference: collection.caseReference,
      manifest_version: order.manifestVersion,
      fingerprint: order.fingerprint,
      ...(order.callbackTarget ? { callback: { target: order.callbackTarget } } : {}),
      items,
    },
    item_count: items.length,
    caveats: ["created_at", "retrieval", "profile", "items"].map((field) => ({ field, note: CAVEATS[field] })),
    recorded_at: order.createdAt,
  };
}

function byRef(rc: KbOrderRoute, state: KbOrderState, ref: string): J {
  if (!rc.ordersEnabled) {
    throw new Refusal(404, orderError("unknown_knowledge_base", "The knowledge-base order resource is not enabled for this tenant.", undefined, "order_resource_disabled"));
  }
  const latest = state.orders.filter((o) => o.tenantId === rc.tenantId && o.externalRef === ref).sort(newestFirst)[0];
  if (!latest || !collectionOf(state, latest)) {
    throw new Refusal(404, orderError("unknown_knowledge_base", `No knowledge base with external reference '${ref}' for this tenant.`));
  }
  const hold = collectionOf(state, latest)?.preparationHold;
  return { ...report(state, latest), ...(since(state, "2026.12.10") && hold && { preparation_hold: hold }) };
}

function binding(rc: KbOrderRoute, state: KbOrderState, kbId: string): J {
  if (!/^[0-9a-f-]{36}$/i.test(kbId)) return { ordered: false, template_for: [] };
  const templates = templateFor(state, rc.tenantId, kbId);
  const collection = state.collections.find((c) => c.tenantId === rc.tenantId && c.knowledgeBaseId === kbId);
  if (!collection) return { ordered: false, template_for: templates };
  const latest = state.orders.filter((o) => o.tenantId === rc.tenantId && o.externalRef === collection.externalRef).sort(newestFirst)[0];
  const r = latest ? report(state, latest) : undefined;
  return {
    ordered: true,
    template_for: templates,
    external_ref: collection.externalRef,
    case_reference: collection.caseReference,
    profile_slug: collection.profileSlug,
    retrieval_base_url: "https://source.example.com/files/",
    retrieval_expires_at: null,
    target_fingerprint: latest?.fingerprint ?? null,
    state: r?.state ?? null,
    chat_ready: r?.chat_ready ?? null,
    progress: r?.progress ?? null,
    last_order_at: latest?.createdAt ?? null,
  };
}

/** A collection and its order, as a source system's order leaves them. */
export function seedKbOrder(
  state: KbOrderState,
  kbs: FakeKb[],
  init: { tenantId: string; externalRef: string; profileSlug: string; state?: FakeOrder["state"]; items?: number; groups?: string[]; delivered?: boolean; createdAt?: string },
): { order: FakeOrder; collection: FakeCollection } {
  let collection = state.collections.find((c) => c.tenantId === init.tenantId && c.externalRef === init.externalRef);
  if (!collection) {
    const kb = { id: randomUUID(), tenant_id: init.tenantId, name: `Order ${init.externalRef}` };
    kbs.push(kb);
    collection = {
      tenantId: init.tenantId, knowledgeBaseId: kb.id, externalRef: init.externalRef, caseReference: `Case ${init.externalRef}`,
      profileSlug: init.profileSlug, documents: init.items ?? 2, groups: init.groups ?? [], status: "active", columns: [],
    };
    state.collections.push(collection);
  }
  if (since(state, "m5") && collection.progress && ["running", "stopping"].includes(collection.progress.status)) {
    collection.progress.status = "stopped";
    collection.progress.reason = reasonFor("superseded_by_source_order", [], state.release);
    if (collection.batch?.status === "running") collection.batch.status = "stopped";
  }
  const finished = (init.state ?? "completed") === "completed";
  const items: FakeOrderItem[] = Array.from({ length: init.items ?? 2 }, (_, i) => ({
    document_id: `doc-${i + 1}`,
    ordnungsnummer: String(i + 1),
    version: "1",
    checksum: `sha256:${sha256(`${init.externalRef}/${i}`)}`,
    media_type: "application/pdf",
    path: `files/${i + 1}.pdf`,
    title: `Document ${i + 1}`,
    outcome: finished ? "ready" : i === 0 ? "ready" : "outstanding",
  }));
  const fingerprint = `sha256:${sha256(pyJson(items.map((i) => [i.document_id, i.version, i.checksum])))}`;
  const order: FakeOrder = {
    id: randomUUID(),
    tenantId: init.tenantId,
    externalRef: init.externalRef,
    kind: "full",
    state: init.state ?? "completed",
    manifestVersion: 1,
    fingerprint,
    createdAt: init.createdAt ?? new Date(Date.now() + state.orders.length).toISOString(),
    items,
    ...(init.delivered
      ? {
          requestBody: {
            kind: "full", external_ref: init.externalRef, case_reference: collection.caseReference, manifest_version: 1, fingerprint,
            retrieval: { base_url: "https://source.example.com/files/", token: "source-token" },
            items: items.map(({ outcome: _o, ...item }) => item),
          },
        }
      : {}),
  };
  state.orders.push(order);
  return { order, collection };
}

// --- previews, idempotent create, order settings, preparation (m3) --------

/**
 * Everything a profile or settings write touches, to put back afterwards:
 * a preview runs the real write and the instance rolls its transaction back,
 * and a refused settings write leaves nothing behind.
 */
function savepoint(rc: KbOrderRoute, state: KbOrderState): () => void {
  const saved = {
    settings: clone(state.settings),
    callbackSecrets: clone(state.callbackSecrets),
    profiles: clone(state.profiles),
    agents: clone(state.agents),
    managed: clone(state.managed),
    collections: clone(state.collections),
    harnesses: [...rc.harnesses],
    kbs: [...rc.kbs],
  };
  return () => {
    Object.assign(state, {
      settings: saved.settings,
      callbackSecrets: saved.callbackSecrets,
      profiles: saved.profiles,
      agents: saved.agents,
      managed: saved.managed,
      collections: saved.collections,
    });
    rc.harnesses.splice(0, rc.harnesses.length, ...saved.harnesses);
    rc.kbs.splice(0, rc.kbs.length, ...saved.kbs);
  };
}

const previewOf = (plan: J, result: J) => ({ dry_run: true, plan: { steps: {}, affected_collections: [], older_collections: [], ...plan }, result });

function previewCreate(rc: KbOrderRoute, state: KbOrderState): J {
  const restore = savepoint(rc, state);
  try {
    const result = createProfile(rc, state);
    const steps: J = {};
    for (const step of STEPS) if (result.profile[step]?.harness_id) steps[step] = result.limits.step_ownership[step] ? "created" : "kept";
    return previewOf({ template: "created", steps }, result);
  } finally {
    restore();
  }
}

function previewSave(rc: KbOrderRoute, state: KbOrderState, slug: string): J {
  const profile = state.profiles.get(key(rc.tenantId, slug));
  const before = profile ? bindings(state, profile) : undefined;
  const existing = new Set(rc.harnesses.map((h) => h.id));
  const owned = new Set([...state.managed].filter(([, m]) => m.tenantId === rc.tenantId && m.slug === slug).map(([id]) => id));
  const restore = savepoint(rc, state);
  try {
    const result = saveProfile(rc, state, slug);
    const after = bindings(state, state.profiles.get(key(rc.tenantId, slug))!);
    const steps: J = {};
    for (const step of STEPS) {
      const was = before?.[step] ?? null;
      const now = after[step];
      if (now) steps[step] = now === was ? "kept" : existing.has(now) ? "adopted" : "created";
      else if (was && owned.has(was)) steps[step] = rc.harnesses.some((h) => h.id === was) ? "released" : "deleted";
    }
    const mine = state.collections.filter((c) => c.tenantId === rc.tenantId && c.profileSlug === slug && c.status === "active");
    return previewOf(
      {
        template: "kept",
        steps,
        affected_collections: result.impact.changed_steps.length ? mine.map((c) => c.knowledgeBaseId) : [],
        older_collections: mine.filter((c) => c.profileComparison === "older" || (since(state, "m5") && c.changedSteps?.length)).map((c) => c.knowledgeBaseId),
      },
      result,
    );
  } finally {
    restore();
  }
}

function previewRemove(rc: KbOrderRoute, state: KbOrderState, slug: string): J {
  const profile = state.profiles.get(key(rc.tenantId, slug));
  const before = profile ? bindings(state, profile) : undefined;
  const restore = savepoint(rc, state);
  try {
    const result = removeProfile(rc, state, slug);
    const steps: J = {};
    for (const step of STEPS) {
      const id = before?.[step];
      if (!id) continue;
      steps[step] = result.deleted_managed_harnesses.includes(id) ? "deleted" : result.kept_managed_harnesses.some((k: J) => k.harness_id === id) ? "released" : "kept";
    }
    return previewOf({ template: result.template_knowledge_base_deleted ? "deleted" : "kept", steps }, result);
  } finally {
    restore();
  }
}

const header = (rc: KbOrderRoute, name: string) => {
  const value = rc.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/** POST order-profiles with an optional Idempotency-Key: a repeat of a successful request answers its original result (m3). */
function createWithKey(rc: KbOrderRoute, state: KbOrderState, dryRun: boolean): [number, unknown, Record<string, string>?] {
  const given = since(state, "m3") ? header(rc, "idempotency-key") : undefined;
  if (given === undefined) return dryRun ? [200, previewCreate(rc, state)] : [201, createProfile(rc, state)];
  if (since(state, "m5")) validateKey(given);
  else if (!/^[\x21-\x7e]{1,255}$/.test(given)) throw new Refusal(400, orderError("idempotency_key_invalid", "Idempotency-Key must be 1 to 255 visible ASCII characters."));
  const at = `${rc.tenantId}/create/${given}`;
  const fingerprint: J = { copy_of: null, ...(rc.json as J) };
  if (fingerprint.copy_of_version == null) delete fingerprint.copy_of_version;
  const digest = sha256(pyJson(fingerprint));
  const stored = state.idempotency.get(at);
  if (stored && stored.digest !== digest) {
    if (since(state, "m5")) throw httpRefusal(409, "idempotency_conflict", "Idempotency-Key was already used for a different request to this operation.");
    throw new Refusal(409, orderError("idempotency_conflict", "This Idempotency-Key was already used for a different request."));
  }
  if (stored) {
    // A preview reads the record without reserving the key.
    if (dryRun) return [200, previewOf({ replayed: true, template: "kept" }, clone(stored.body))];
    return [stored.status, clone(stored.body), { "Idempotent-Replayed": "true" }];
  }
  if (dryRun) return [200, previewCreate(rc, state)];
  const body = createProfile(rc, state);
  state.idempotency.set(at, { digest, status: 201, body: clone(body) });
  return [201, body];
}

const SETTING_KEYS = ["retrieval_sources", "callback_targets", "default_profile", "default_answer_harness", "chat_external_ref_claim"];

/** GET order-settings: the five settings, their version, and which callback targets have a secret. */
function settingsView(state: KbOrderState, tenantId: string): J {
  const current = section(state, tenantId);
  const secrets = state.callbackSecrets.get(tenantId);
  return {
    kb_orders_version: kbOrdersVersion(state, tenantId),
    settings: Object.fromEntries(SETTING_KEYS.map((k) => [k, current[k] ?? null])),
    callback_secrets_set: Object.fromEntries(Object.keys((current.callback_targets ?? {}) as J).map((name) => [name, Boolean(secrets?.has(`kb_order_callback:${name}`))])),
  };
}

/** refusal_body: FastAPI's detail with the catalog's code beside the order routes' error envelope. */
const settingsRefusal = (status: number, message: string, code: string, reason: string) =>
  new Refusal(status, { detail: message, code, message, error: { code, message, reason_code: reason } }, reason);

function patchOrderSettings(rc: KbOrderRoute, state: KbOrderState, dryRun: boolean): J {
  const body = (rc.json ?? {}) as J;
  const refused = missingFields(body, ["kb_orders_version"]) ?? extraFields(body, ["kb_orders_version", "settings", "profile_access", "callback_secrets"]) ?? extraFields(body.settings ?? {}, SETTING_KEYS);
  if (refused) throw refused;
  if (body.kb_orders_version !== kbOrdersVersion(state, rc.tenantId)) {
    throw settingsRefusal(
      409,
      "The tenant's KB Order settings were changed by another administrator. Reload and review the current settings before saving.",
      "profile_conflict",
      "order_settings_version_conflict",
    );
  }
  const restore = savepoint(rc, state);
  let committed = false;
  try {
    const stored = clone(section(state, rc.tenantId));
    const next: J = { ...stored, ...clone((body.settings ?? {}) as J) };
    const access = (body.profile_access ?? {}) as J;
    if (Object.keys(access).length) {
      const known = entries(state, rc.tenantId);
      const profiles: J = { ...(next.profiles ?? {}) };
      for (const [slug, choice] of Object.entries(access)) {
        if (!(slug in known)) throw settingsRefusal(422, `No profile '${slug}' is configured for this tenant.`, "profile_unknown", "kb_order_profile_unknown");
        profiles[slug] = { ...known[slug], access: clone(choice) };
      }
      next.profiles = profiles;
    }
    const targets = (next.callback_targets ?? {}) as J;
    const secretEdits = (body.callback_secrets ?? {}) as Record<string, string | null>;
    for (const [name, value] of Object.entries(secretEdits)) {
      if (value !== null && !(name in targets)) {
        throw settingsRefusal(422, `Configure callback target '${name}' before setting its secret.`, "order_settings_invalid", "order_settings_callback_target_unknown");
      }
    }
    if (next.default_profile != null && !(next.default_profile in entries(state, rc.tenantId))) {
      throw settingsRefusal(422, `default_profile '${String(next.default_profile)}' is not a configured profile.`, "order_settings_invalid", "order_settings_default_unknown");
    }
    if (next.default_answer_harness != null && !/^[0-9a-f-]{36}$/i.test(String(next.default_answer_harness))) {
      throw settingsRefusal(422, "default_answer_harness must be a harness id.", "order_settings_invalid", "order_settings_invalid");
    }
    let written: J | null;
    try {
      written = orderSettingsForWrite(rc, state, stored, next);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      const message = String(error.body.detail ?? error.body.error?.message ?? "invalid");
      throw settingsRefusal(error.status, message, "order_settings_invalid", error.reason ?? "order_settings_invalid");
    }
    writeSection(state, rc.tenantId, written);
    const secrets = state.callbackSecrets.get(rc.tenantId) ?? new Map<string, string>();
    for (const [name, value] of Object.entries(secretEdits)) {
      if (value === null) secrets.delete(`kb_order_callback:${name}`);
      else secrets.set(`kb_order_callback:${name}`, new Date().toISOString());
    }
    state.callbackSecrets.set(rc.tenantId, secrets);
    const result = settingsView(state, rc.tenantId);
    const changed = SETTING_KEYS.filter((k) => !same(stored[k] ?? null, next[k] ?? null));
    const switched = (stored.chat_external_ref_claim ?? null) === null !== ((next.chat_external_ref_claim ?? null) === null);
    const affected = switched ? new Set(state.collections.filter((c) => c.tenantId === rc.tenantId).map((c) => c.knowledgeBaseId)).size : 0;
    if (dryRun) {
      return {
        dry_run: true,
        result,
        plan: { changed_settings: changed, profile_access: Object.keys(access).sort(), callback_secrets: Object.keys(secretEdits).sort(), collections_affected_by_gate: affected },
      };
    }
    committed = true;
    return result;
  } finally {
    if (!committed) restore();
  }
}

const aggregate = (counts: J) => {
  const present = Object.keys(counts);
  if (!present.length || (present.length === 1 && present[0] === "not_started")) return "not_started";
  if (present.length === 1) return present[0];
  return present.includes("running") ? "running" : "incomplete";
};
const uuidOf = (seed: string) => {
  const hex = sha256(seed);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

/** GET by-ref/{external_ref}/preparation: the accepted manifest's items, one page, with what reading and condensing recorded (m3). */
function byReference(rc: KbOrderRoute, state: KbOrderState, ref: string): FakeCollection {
  if (!rc.ordersEnabled) {
    throw new Refusal(404, orderError("unknown_knowledge_base", "The knowledge-base order resource is not enabled for this tenant.", undefined, "order_resource_disabled"));
  }
  const collection = state.collections.find((c) => c.tenantId === rc.tenantId && c.externalRef === ref);
  if (!collection) throw new Refusal(404, orderError("unknown_knowledge_base", "No collection with this external reference."));
  return collection;
}

function preparation(rc: KbOrderRoute, state: KbOrderState, ref: string): J {
  const collection = byReference(rc, state, ref);
  const m5 = since(state, "m5");
  const q = rc.url.searchParams;
  const include = since(state, "m4") ? q.getAll("include") : [];
  const invalidInclude = include.findIndex((part) => part !== "documents" && part !== "indexes" && !(m5 && part === "findings"));
  if (invalidInclude !== -1) {
    const message = m5 ? "Input should be 'documents', 'indexes' or 'findings'" : "Input should be 'documents' or 'indexes'";
    throw new Refusal(422, {
      detail: [{ type: "literal_error", loc: ["query", "include", invalidInclude], msg: message }],
      ...orderError("request_invalid", message, undefined, "request_invalid"),
    });
  }
  const limit = Number(q.get("limit") ?? 100);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new Refusal(422, { detail: [{ type: "less_than_equal", loc: ["query", "limit"], msg: "Input should be between 1 and 500" }] });
  }
  const after = q.get("after");
  const latest = state.orders.filter((o) => o.tenantId === rc.tenantId && o.externalRef === ref).sort(newestFirst)[0];
  const items = [...(latest?.items ?? [])].sort((a, b) => (a.document_id < b.document_id ? -1 : 1));
  const reading: J = {};
  const findings = include.includes("findings") ? visibleFindings(rc, collection) : undefined;
  const documents = items.map((item) => {
    const ready = item.outcome === "ready";
    const stage = ready ? "done" : "not_started";
    reading[stage] = (reading[stage] ?? 0) + 1;
    return {
      document_id: item.document_id,
      ...(findings && { open_findings: disclosed(findings.filter((f) => f.document_id === item.document_id)) }),
      stored_document_id: ready ? uuidOf(`${ref}/${item.document_id}`) : null,
      reading: { state: stage, reason: null, fingerprint: ready ? "fp-reading" : null, gaps: [], sections_read: ready ? 3 : null, sections_total: ready ? 3 : null,
        ...(since(state, "m4") ? { image_provenance_unchecked: false } : {}) },
      condensing: { state: "not_started", prepared_with: null, reason: null },
      indexes: { state: "not_started", reason: null, scope: "collection" },
      ...(include.includes("documents") ? { details: {
        source_attempt: null,
        conversion: { recorded: false, pages_declared: null, pages: null, pages_read: null, pages_missing: null, tables_failed: null, pictures_failed: null, failed_steps: null },
        ingestion: null,
        extraction: null,
        reading: ready ? {
          created_at: "2026-12-15T09:00:00Z", updated_at: "2026-12-15T09:00:00Z", latest_section_updated_at: null,
          sections_total: 3, sections_read: 3, sections_failed: 0, sections_pending: 0, sections_missing: 0,
        } : null,
        condensing_attempt: null,
      } } : {}),
    };
  });
  const rest = after === null ? documents : documents.filter((d) => d.document_id > after);
  const page = rest.slice(0, limit);
  const recorded = documents.some((d) => d.reading.fingerprint);
  return {
    external_ref: ref,
    profile_slug: collection.profileSlug,
    target_fingerprint: latest?.fingerprint ?? null,
    collection: {
      documents: documents.length,
      profile_comparison: m5 ? comparison(collection, recorded) : collection.profileComparison ?? (recorded ? "current" : "unknown"),
      ...(m5 && collection.changedSteps && { changed_steps: collection.changedSteps, first_changed_step: collection.changedSteps[0] ?? null }),
      ...(m5 && collection.progress && { preparation: collection.progress }),
      ...(findings && { open_findings: disclosed(findings), findings: findingCounts(findings) }),
      current_fingerprints: { reading: "fp-reading", condensing: null, indexes: sha256("[]") },
      recorded_reading_fingerprints: recorded ? ["fp-reading"] : [],
      reading: { state: aggregate(reading), enabled: true, counts: reading },
      condensing: { state: "not_started", enabled: false, counts: { not_started: documents.length } },
      indexes: { state: "not_started", enabled: false, missing: [], fingerprint: null },
      ...(since(state, "m4") ? { image_provenance_unchecked: 0 } : {}),
      ...(include.includes("indexes") ? { index_details: { lists: collection.indexLists ?? [], registers: [] } } : {}),
    },
    documents: page,
    next_cursor: rest.length > limit ? page.at(-1)!.document_id : null,
  };
}

// --- hidden and locked ----------------------------------------------------

/** A step harness a profile keeps: GET /harnesses leaves it out (m2). */
export function hiddenHarness(state: KbOrderState, harnessId: string): boolean {
  return since(state, "m2") && state.managed.has(harnessId);
}

export function harnessProfileOwner(state: KbOrderState, harnessId: string, mayRead: boolean): J {
  return since(state, "m4") && mayRead ? { managed_by_profile_slug: state.managed.get(harnessId)?.slug ?? null } : {};
}

export function mayReadProfiles(rc: Pick<KbOrderRoute, "keyScopes" | "permissions">): boolean {
  return rc.keyScopes ? rc.keyScopes.some((scope) => scope === "knowledge_base" || scope === "admin") : rc.permissions.includes("settings.manage");
}

/** A profile's own empty template: GET /knowledge-bases leaves it out (m2). */
export function hiddenKnowledgeBase(state: KbOrderState, tenantId: string, kbId: string, documents: number): boolean {
  return since(state, "m2") && documents === 0 && templateFor(state, tenantId, kbId).length > 0 && !state.collections.some((c) => c.knowledgeBaseId === kbId);
}

const KIT_OPERATION_WRITES = /^\/api\/v1\/harnesses\/([0-9a-f-]{36})\/(activate|publish|discard-draft|rollback)$/;
const PLAIN_WRITES = /^\/api\/v1\/harnesses\/([0-9a-f-]{36})(?:\/(deactivate|default))?$/;
const KB_WRITES = /^\/api\/v1\/knowledge-bases\/([0-9a-f-]{36})(\/documents\/upload|\/documents\/active)?$/;

/** A direct write to a managed step harness or a profile's template: 409 with a pointer to the profile. */
function lockedWrite(rc: KbOrderRoute, state: KbOrderState): Refusal | undefined {
  if (!since(state, "m2") || rc.method === "GET") return undefined;
  const coded = KIT_OPERATION_WRITES.exec(rc.path);
  const plain = coded ? undefined : PLAIN_WRITES.exec(rc.path);
  const graph = since(state, "m5") ? graphHarness(rc, state) : undefined;
  const harnessId = coded?.[1] ?? plain?.[1] ?? graph;
  const owner = harnessId ? state.managed.get(harnessId) : undefined;
  if (owner && owner.tenantId === rc.tenantId) {
    const message = `Edit this preparation step in Settings → KB Order, profile ${owner.slug}.`;
    const visible = !graph || !rc.allowedHarnessIds?.length || rc.allowedHarnessIds.includes(graph);
    const fields = visible && since(state, "m4") && mayReadProfiles(rc) ? { reason_code: "kb_order_managed_harness", profile_slug: owner.slug } : {};
    return new Refusal(409, { ...(coded ? codedBody("conflict", message) : { detail: message }), ...fields });
  }
  if (since(state, "m5") && plain && rc.method === "DELETE" &&
    state.collections.some((c) => c.tenantId === rc.tenantId && c.extractorHarnessId === harnessId && !c.changedSteps)) {
    return new Refusal(409, codedBody("ordered_metadata_extractor_in_use"));
  }
  const kb = KB_WRITES.exec(rc.path);
  if (kb) {
    const slugs = templateFor(state, rc.tenantId, kb[1]!);
    if (slugs.length && hiddenKnowledgeBase(state, rc.tenantId, kb[1]!, rc.documentCount(kb[1]!))) {
      const message = `Edit this template in Settings → KB Order, profile ${slugs.join(", ")}.`;
      const fields = since(state, "m4") && mayReadProfiles(rc) ? { reason_code: "kb_order_managed_template", profile_slug: [...slugs].sort()[0] } : {};
      return new Refusal(409, { ...(kb[2] === "/documents/upload" ? codedBody("conflict", message) : { detail: message }), ...fields });
    }
  }
  return undefined;
}

// --- routes ---------------------------------------------------------------

/** The served OpenAPI of an older release. */
export function withKbOrderRelease(doc: J, release: KbOrderRelease, framework = since({ release }, "2026.12.8")): void {
  if (release !== "main") restoreOpenApi(doc, "cavelon-2026.12.10");
  if (!since({ release }, "2026.12.10")) restoreOpenApi(doc, "cavelon-2026.12.8");
  if (!framework) {
    // Framework publication is independent of the order status evidence.
    const hold = doc.components.schemas.OrderReport.properties.preparation_hold;
    restoreOpenApi(doc, "cavelon-pre-framework");
    if (hold) doc.components.schemas.OrderReport.properties.preparation_hold = hold;
  }
  if (since({ release }, "2026.12.8")) return;
  restoreOpenApi(doc, "cavelon-bfa7c7ada");
  if (release === "bfa7c7ada") return;
  restoreOpenApi(doc, "cavelon-e4fd4f90c");
  if (release === "e4fd4f90c") return;
  restoreOpenApi(doc, "cavelon-d3172d898");
  if (release === "d3172d898") return;
  restoreOpenApi(doc, "cavelon-238f049ae");
  if (release === "238f049ae") return;
  restoreOpenApi(doc, "cavelon-71f504ea2");
  if (release === "m5") {
    // Restore the published action list stripped as prose by trim-openapi.
    doc.components.schemas.JudgeCollectionFindingsIn.properties.action.description =
      "Judgement action: acknowledged, harmless, unjudged, or prepare_again.";
    return;
  }
  restoreOpenApi(doc, "cavelon-m4");
  if (release === "m4") return;
  olderOrders(doc, release);
}

function restoreOpenApi(doc: J, folder: string) {
  const previous = JSON.parse(readFileSync(new URL(`../../contracts/${folder}/openapi-changes.json`, import.meta.url), "utf8"));
  for (const [target, changes] of [[doc.paths, previous.paths], [doc.components.schemas, previous.schemas]]) {
    for (const [name, shape] of Object.entries(changes)) {
      if (shape === null) delete target[name];
      else target[name] = shape;
    }
  }
}

function olderOrders(doc: J, release: KbOrderRelease) {
  const profiles = "/api/v1/knowledge-bases/order-profiles";
  const preparation = "/api/v1/knowledge-bases/by-ref/{external_ref}/preparation";
  for (const route of [profiles, preparation]) {
    doc.paths[route].get.parameters = (doc.paths[route].get.parameters ?? []).filter((p: J) => p.name !== "include");
  }
  const schemas = doc.components.schemas as J;
  for (const [schema, fields] of Object.entries({
    OrderProfileOut: ["access_mode", "access_mode_chosen", "version", "collection_count"],
    HarnessResponse: ["managed_by_profile_slug"],
    PreparedDocument: ["details"],
    PreparedCollection: ["index_details", "image_provenance_unchecked"],
    ReadingEvidence: ["image_provenance_unchecked"],
  })) {
    const shape = schemas[schema];
    if (!shape) continue;
    for (const field of fields) delete shape.properties?.[field];
    if (shape.required) shape.required = shape.required.filter((field: string) => !fields.includes(field));
  }
  for (const [route, methods, statuses] of [
    [`${profiles}/{slug}/document`, ["get", "put"], ["404"]],
    [`${profiles}/{slug}`, ["delete"], ["404"]],
    [`${profiles}/{slug}/propagate-schema`, ["post"], ["404"]],
    ["/api/v1/harnesses/{harness_id}", ["patch"], ["409"]],
    ["/api/v1/knowledge-bases/{kb_id}", ["patch"], ["409"]],
  ] as const) {
    for (const method of methods) for (const status of statuses) delete doc.paths[route]?.[method]?.responses?.[status];
  }
  if (release === "m3") return;
  // m3 added the schema, order settings and preparation routes, previews and the idempotent create.
  delete doc.paths[`${profiles}/schema`];
  delete doc.paths["/api/v1/knowledge-bases/order-settings"];
  delete doc.paths[preparation];
  for (const op of [doc.paths[profiles]?.post, doc.paths[`${profiles}/{slug}/document`]?.put, doc.paths[`${profiles}/{slug}`]?.delete]) {
    if (op?.parameters) op.parameters = op.parameters.filter((p: J) => p.name !== "dry_run" && p.name !== "Idempotency-Key");
  }
  if (release === "m2") return;
  delete doc.paths[profiles]?.post;
  delete doc.paths[`${profiles}/{slug}`];
  delete schemas.OrderProfileDocumentIn?.properties?.renames;
  delete schemas.OrderProfileSaveImpact?.properties?.kept_managed_harnesses;
  delete schemas.TenantUpdateRequest?.properties?.kb_orders_version;
  const detail = schemas.TenantDetailResponse;
  if (detail) {
    delete detail.properties.kb_orders_version;
    detail.required = (detail.required ?? []).filter((k: string) => k !== "kb_orders_version");
  }
  if (release === "m0") delete doc.paths[`${profiles}/{slug}/document`];
}

const PROFILES = /^\/api\/v1\/knowledge-bases\/order-profiles(?:\/([^/]+)(\/document|\/propagate-schema)?)?$/;
const ORDERS = /^\/api\/v1\/knowledge-bases\/orders(?:\/([^/]+)(\/manifest)?)?$/;
const BY_REF = /^\/api\/v1\/knowledge-bases\/by-ref\/([^/]+)\/order$/;
const BINDING = /^\/api\/v1\/knowledge-bases\/([^/]+)\/order-binding$/;
const TENANT = /^\/api\/v1\/tenants\/([0-9a-f-]{36})$/;
const ORDER_SETTINGS = "/api/v1/knowledge-bases/order-settings";
const PREPARATION = /^\/api\/v1\/knowledge-bases\/by-ref\/([^/]+)\/preparation$/;
export function restoreSchema(schema: J, folder: string, name: string) {
  const { $defs, ...fields } = JSON.parse(readFileSync(new URL(`../../contracts/${folder}/${name}-changes.json`, import.meta.url), "utf8"));
  for (const [key, value] of Object.entries(fields)) {
    if (value === null) delete schema[key];
    else schema[key] = value;
  }
  for (const [key, value] of Object.entries($defs ?? {})) {
    if (value === null) delete schema.$defs[key];
    else schema.$defs[key] = value;
  }
}

export function kbOrderProfileSchema(release: KbOrderRelease, outputLimits?: KbOrderState["outputLimits"]): J {
  const contract = since({ release }, "d3172d898") ? "cavelon" : release === "238f049ae" ? "cavelon-238f049ae" : release === "m5" ? "cavelon-71f504ea2" : release === "m4" ? "cavelon-m4" : "cavelon-m3";
  const schema = JSON.parse(readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../contracts", contract, "order-profile-schema.json"), "utf8"));
  if (contract === "cavelon" && release !== "main") {
    restoreSchema(schema, "cavelon-2026.12.10", "order-profile-schema");
    if (release === "2026.12.10") return schema;
    // Both cuts published the same profile schema.
    const revision = release === "e4fd4f90c" ? "d3172d898" : release;
    restoreSchema(schema, `cavelon-${revision}`, "order-profile-schema");
  }
  if (outputLimits) {
    schema["x-warning-codes"].profile_output_limit = OUTPUT_ADVICE;
    delete schema["x-schema-version"];
    schema["x-schema-version"] = sha256(pyJson(schema));
  }
  return schema;
}

/** Answers a KB order route, a tenant PATCH or a locked write; false for any other request. */
export function handleKbOrders(state: KbOrderState, rc: KbOrderRoute): boolean {
  try {
    const locked = lockedWrite(rc, state);
    if (locked) throw locked;
    const result = route(rc, state);
    if (result === undefined) return false;
    rc.send(result[0], result[1], result[2]);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    rc.send(error.status, reasoned(state, error.body));
  }
  return true;
}

/** An m3 instance names the reason of every order-route refusal (`_fehler`); an older one sends none. */
function reasoned(state: KbOrderState, body: J): J {
  const inner = body.error;
  if (!inner || typeof inner !== "object") return body;
  const error = { ...(inner as J) };
  if (since(state, "m3")) error.reason_code ??= error.code === "profile_unknown" ? "kb_order_profile_unknown" : error.code;
  else delete error.reason_code;
  return { ...body, error };
}

function need(rc: KbOrderRoute, permission: string, keyScope?: string): void {
  if (rc.keyScopes) {
    if (keyScope && !rc.keyScopes.includes(keyScope) && !rc.keyScopes.includes("admin")) throw detailRefusal(403, `API key lacks the '${keyScope}' scope`);
    return;
  }
  if (!rc.permissions.includes(permission)) throw detailRefusal(403, `Missing permission: ${permission}`);
}
function needAdminKey(rc: KbOrderRoute): void {
  if (rc.keyScopes && !rc.keyScopes.includes("admin")) throw detailRefusal(403, "API key lacks the 'admin' scope");
}

function route(rc: KbOrderRoute, state: KbOrderState): [number, unknown, Record<string, string>?] | undefined {
  const { method } = rc;
  if (method === "POST" && /^\/api\/v1\/agents\/[^/]+\/research-guide\/preview$/.test(rc.path)) {
    if (!since(state, "e4fd4f90c")) return [404, { detail: "Not Found" }];
    need(rc, "agents.view");
    needAdminKey(rc);
    const draft = rc.json as J;
    const profiles = rc.permissions.includes("settings.manage") ? [...state.profiles.values()].filter(p => p.tenantId === rc.tenantId).map(p => p.slug) : [];
    const profile = draft.profile || profiles[0] || null;
    if (profile && !profiles.includes(profile)) return [404, { detail: "This solution has no such preview profile" }];
    const guide = draft.settings.enabled === false ? "" : draft.settings.replacement || "Orient. " + (draft.settings.addition ?? "");
    const descriptions: Record<string, string> = {};
    const effective: Record<string, string> = {};
    for (const { key, overrides = {} } of draft.bindings) {
      if (!["collection_overview", "lookup_index", "akt_overview", "lookup_akt_register", "search_documents", "list_documents", "read_document"].includes(key)) continue;
      const standard = `Standard text for ${key}.`;
      descriptions[key] = standard;
      effective[key] = [overrides.description_replacement || standard, overrides.description_addition].filter(Boolean).join("\n\n");
    }
    return [200, { profile, profiles, guide, descriptions, new_wording: {}, labels: {}, label_overrides: {}, mixed_labels: false,
      ...(since(state, "2026.12.10") && { effective_descriptions: effective }) }];
  }
  const tenant = TENANT.exec(rc.path);
  if (tenant && method === "PATCH") return [200, patchTenant(rc, state, tenant[1]!)];
  // An instance before m3 does not know dry_run and makes the change.
  const dryRun = since(state, "m3") && ["true", "1"].includes(rc.url.searchParams.get("dry_run") ?? "");
  if (rc.path === ORDER_SETTINGS) {
    if (!since(state, "m3")) return [404, { detail: "Not Found" }];
    need(rc, "settings.manage");
    needAdminKey(rc);
    if (method === "GET") return [200, settingsView(state, rc.tenantId)];
    if (method === "PATCH") return [200, patchOrderSettings(rc, state, dryRun)];
    return [405, { detail: "Method Not Allowed" }];
  }
  const administration = ADMINISTRATION.exec(rc.path);
  const findings = FINDINGS.exec(rc.path);
  if (administration || findings) {
    if (!since(state, "m5")) return [404, { detail: "Not Found" }];
    try {
      if (findings && !findings[2]) need(rc, "knowledge_bases.view", "knowledge_bases.order");
      else need(rc, "settings.manage", "admin");
    } catch (error) {
      if (error instanceof Refusal && error.status === 403) throw httpRefusal(403, "forbidden", error.body.detail);
      throw error;
    }
    if (administration) return administer(rc, state, administration);
    if (findings && method === (findings[2] ? "POST" : "GET")) {
      const ref = decodeURIComponent(findings[1]!);
      return findings[2] ? judge(rc, state, ref) : [200, listFindings(rc, byReference(rc, state, ref), state.release)];
    }
    return [405, { detail: "Method Not Allowed" }];
  }
  const profiles = PROFILES.exec(rc.path);
  if (profiles) {
    const [, rawSlug, tail] = profiles;
    const slug = rawSlug === undefined ? undefined : decodeURIComponent(rawSlug);
    if (slug === undefined) {
      if (method === "GET") {
        need(rc, "settings.manage", "knowledge_base");
        return [200, profileList(rc, state)];
      }
      if (method !== "POST" || !since(state, "m2")) return [405, { detail: "Method Not Allowed" }];
      need(rc, "settings.manage");
      needAdminKey(rc);
      return createWithKey(rc, state, dryRun);
    }
    if (slug === "schema" && tail === undefined && method === "GET" && since(state, "m3")) {
      need(rc, "settings.manage");
      needAdminKey(rc);
      return [200, kbOrderProfileSchema(state.release, state.outputLimits)];
    }
    if (tail === "/document") {
      if (state.release === "m0") return [404, { detail: "Not Found" }];
      need(rc, "settings.manage");
      needAdminKey(rc);
      const profile = state.profiles.get(key(rc.tenantId, slug));
      if (method === "GET") {
        if (!profile || !(slug in entries(state, rc.tenantId))) throw unknownProfile(slug, state);
        return [200, document(rc, state, profile)];
      }
      if (method === "PUT") return [200, dryRun ? previewSave(rc, state, slug) : saveProfile(rc, state, slug)];
      return [405, { detail: "Method Not Allowed" }];
    }
    if (tail === "/propagate-schema") {
      if (method !== "POST") return [405, { detail: "Method Not Allowed" }];
      need(rc, "settings.manage", "knowledge_base");
      need(rc, "knowledge_bases.manage", "knowledge_base");
      return [200, propagateSchema(rc, state, slug)];
    }
    if (method !== "DELETE" || !since(state, "m2")) return [404, { detail: "Not Found" }];
    need(rc, "settings.manage");
    needAdminKey(rc);
    return [200, dryRun ? previewRemove(rc, state, slug) : removeProfile(rc, state, slug)];
  }
  const prepared = PREPARATION.exec(rc.path);
  if (prepared && method === "GET") {
    if (!since(state, "m3")) return [404, { detail: "Not Found" }];
    need(rc, "knowledge_bases.view", "knowledge_bases.order");
    return [200, preparation(rc, state, decodeURIComponent(prepared[1]!))];
  }
  if (method !== "GET") return undefined;
  const orders = ORDERS.exec(rc.path);
  if (orders) {
    need(rc, "knowledge_bases.view", "knowledge_base");
    const [, id, tail] = orders;
    if (id === undefined) return [200, listOrders(rc, state)];
    return [200, tail ? manifest(rc, state, decodeURIComponent(id)) : orderDetail(rc, state, decodeURIComponent(id))];
  }
  const ref = BY_REF.exec(rc.path);
  if (ref) {
    need(rc, "knowledge_bases.view", "knowledge_bases.order");
    return [200, byRef(rc, state, decodeURIComponent(ref[1]!))];
  }
  const bindingRoute = BINDING.exec(rc.path);
  if (bindingRoute) {
    need(rc, "knowledge_bases.view", "knowledge_base");
    return [200, binding(rc, state, decodeURIComponent(bindingRoute[1]!))];
  }
  return undefined;
}

// --- ordered collection administration (m5) -------------------------------

const ADMINISTRATION = /^\/api\/v1\/knowledge-bases\/order-profiles\/([^/]+)\/(collections|preparations)(?:\/([^/]+)\/(affected-documents|cancel))?$/;
const FINDINGS = /^\/api\/v1\/knowledge-bases\/by-ref\/([^/]+)\/findings(\/judge)?$/;
const PREPARATION_STEPS = ["fetch", "convert", "privacy", "search", "metadata", "reading", "verify_quotes", "condensing", "indexes"];
const uuid = (id: unknown): id is string => typeof id === "string" && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id);

function graphHarness(rc: KbOrderRoute, state: KbOrderState): string | undefined {
  if (rc.method === "POST" && rc.path === "/api/v1/agents") {
    const body = (rc.json as J)?.harness_id;
    const query = rc.url.searchParams.get("harness_id");
    if (body && query && body !== query) throw detailRefusal(422, "harness_id in the query and body must match.");
    return body ?? rc.harnesses.find((h) => h.tenant_id === rc.tenantId && h.is_default)?.id;
  }
  const agent = /^\/api\/v1\/agents\/([^/]+)$/.exec(rc.path);
  return agent && ["PATCH", "DELETE"].includes(rc.method) ? state.graphAgentHarness.get(agent[1]!) : undefined;
}

function httpRefusal(status: number, code: string, detail: unknown): Refusal {
  const body = codedBody(code, detail);
  return new Refusal(status, { ...body, ...orderError(code, body.message) });
}

function validationRefusal(field: string, msg: string, location = "body"): Refusal {
  return httpRefusal(422, "request_invalid", [{ loc: [location, field], msg, type: "value_error" }]);
}

function validateKey(key: string) {
  const code = "idempotency_key_invalid";
  if (!key || key !== key.trim()) throw httpRefusal(400, code, "Idempotency-Key must not be empty or padded.");
  if (key.length > 200) throw httpRefusal(400, code, "Idempotency-Key must contain at most 200 characters.");
  if (/[^\x21-\x7e]/.test(key)) throw httpRefusal(400, code, "Idempotency-Key must contain printable ASCII characters only.");
}

function requestBody(rc: KbOrderRoute, allowed: string[]): J {
  if (!rc.json || typeof rc.json !== "object" || Array.isArray(rc.json)) throw validationRefusal("body", "A request body is required.");
  const extra = extraFields(rc.json, allowed);
  if (extra) throw httpRefusal(422, "request_invalid", extra.body.detail);
  return rc.json;
}

function pageLimit(rc: KbOrderRoute, fallback: number, max: number): number {
  const limit = Number(rc.url.searchParams.get("limit") ?? fallback);
  if (!Number.isInteger(limit) || limit < 1 || limit > max) throw validationRefusal("limit", `Input should be between 1 and ${max}`, "query");
  return limit;
}

function collectionsOf(rc: KbOrderRoute, state: KbOrderState, slug: string): FakeCollection[] {
  const mine = state.collections.filter((c) => c.tenantId === rc.tenantId && c.profileSlug === slug);
  return [...new Map(mine.map((c) => [c.knowledgeBaseId, c])).values()];
}

function comparison(c: FakeCollection, recorded: boolean, progress = true): string {
  if (progress && c.progress?.status === "stopped") return "stopped";
  if (progress && ["running", "stopping"].includes(c.progress?.status)) return "preparing";
  if (c.profileComparison && (progress || !["stopped", "preparing"].includes(c.profileComparison))) return c.profileComparison;
  if (c.changedSteps) return c.changedSteps.length ? "older" : "current";
  return recorded ? "current" : "unknown";
}

function profileCounts(rows: FakeCollection[]) {
  const first: Record<string, number> = {};
  let earlier = 0;
  let open = 0;
  for (const c of rows) {
    const step = c.changedSteps?.[0];
    if (step) {
      first[step] = (first[step] ?? 0) + 1;
      earlier++;
    }
    open += disclosed(c.findings ?? []);
  }
  return { earlier_profile_collections: earlier, first_changed_steps: first, ...(open && { open_findings: open }) };
}

function identity(rc: KbOrderRoute, c: FakeCollection) {
  return { external_ref: c.externalRef, knowledge_base_id: c.knowledgeBaseId, name: rc.kbs.find((k) => k.id === c.knowledgeBaseId)?.name ?? c.caseReference };
}

function collectionsPage(rc: KbOrderRoute, slug: string, rows: FakeCollection[]) {
  const collections = rows.toReversed().map((c) => ({
    ...identity(rc, c), case_reference: c.caseReference, documents: c.documents, pages: c.pages ?? 0,
    profile_comparison: comparison(c, c.documents > 0, false), open_findings: disclosed(c.findings ?? []), findings: findingCounts(c.findings ?? []),
  }));
  const ref = rc.url.searchParams.get("card_for");
  if (ref !== null) {
    const row = ref ? collections.find(c => c.external_ref === ref) : collections.find(c => c.open_findings) ?? collections[0];
    if (row) {
      const gaps = rows.find(c => c.externalRef === row.external_ref)?.notReadCompletely ?? [];
      Object.assign(row, { card: {
        documents: row.documents, pages: row.pages, size: "small", groups: 0, pages_unknown: 0,
        not_read_completely: gaps, not_read_completely_total: gaps.length, level_summaries: false, search_signposts: false,
      } });
    }
  }
  return {
    profile_slug: slug, collection_count: rows.length, documents_total: rows.reduce((n, c) => n + c.documents, 0),
    open_findings: collections.reduce((n, c) => n + c.open_findings, 0), collections,
  };
}

function sortedDocuments(documents: Array<{ id: string; name: string }>) {
  return documents.toSorted((a, b) => a.id < b.id ? -1 : 1);
}

export function reasonFor(code: string, documents: Array<{ id: string; name: string }> = [], release: KbOrderRelease = "main") {
  const found = catalog.find(e => e.code === code);
  const entry = (found && releaseCode(found, release)) ?? catalog.find(e => e.code === "preparation_failed")!;
  return { code: entry.code as string, message: [entry.message, entry.hint].filter(Boolean).join(" "), count: documents.length, documents: sortedDocuments(documents).slice(0, 25) };
}

function refused(reason: ReturnType<typeof reasonFor>): never {
  const status = ["ordered_collection_not_found", "preparation_batch_not_found"].includes(reason.code) ? 404 : 409;
  throw new Refusal(status, { ...orderError(reason.code, reason.message), reason });
}

function blocked(rc: KbOrderRoute, state: KbOrderState, c: FakeCollection) {
  if (!rc.ordersEnabled) return reasonFor("ordered_collection_not_found");
  if (["running", "stopping"].includes(c.progress?.status)) return reasonFor("collection_preparation_running");
  if (["queued", "running"].includes(c.batch?.status)) return reasonFor("preparation_collection_queued");
  if (state.orders.some((o) => o.tenantId === c.tenantId && o.externalRef === c.externalRef && ["accepted", "in_progress"].includes(o.state))) {
    return reasonFor("source_order_running");
  }
  if (c.blocker) return reasonFor(c.blocker.code, c.blocker.documents);
  if (c.progress?.status === "stopped") return null;
  if (!c.changedSteps) return reasonFor("collection_has_no_preparation_pin");
  if (!state.profiles.has(key(c.tenantId, c.profileSlug))) return reasonFor("preparation_incompatible");
  return c.changedSteps.length ? null : reasonFor("collection_profile_current", [], state.release);
}

function item(rc: KbOrderRoute, c: FakeCollection) {
  return { ...identity(rc, c), changed_steps: c.changedSteps ?? [], progress: c.progress ?? null, batch: c.batch ?? null };
}

// Model the published target as opaque per-step hashes. No preparation worker runs in the fake.
function targetSteps(state: KbOrderState, profile: FakeProfile): Record<string, string> {
  const b = profile.body;
  const bound = bindings(state, profile);
  const binding = (step: ProfileStep) => {
    const id = bound[step];
    return id ? [state.managed.has(id) ? "managed" : id, state.agents.get(id)] : null;
  };
  const values = {
    fetch: b.fetch, convert: [b.convert, b.tables, b.images], privacy: b.privacy, search: b.search,
    metadata: [b.metadata, binding("metadata")], reading: [b.reading, binding("reading")], verify_quotes: null,
    condensing: [b.condensing, binding("condensing")], indexes: [b.indexes, b.merging, binding("merging"),
      entries(state, profile.tenantId)[profile.slug]?.reading?.search_pointers === true],
  };
  return Object.fromEntries(Object.entries(values).map(([step, value]) => [step, sha256(pyJson(value))]));
}

function targetOf(state: KbOrderState, c: FakeCollection) {
  const profile = state.profiles.get(key(c.tenantId, c.profileSlug));
  return profile ? targetSteps(state, profile) : null;
}

function planItem(rc: KbOrderRoute, state: KbOrderState, c: FakeCollection, batch: boolean) {
  const current = targetOf(state, c);
  const stopped = c.progress?.status === "stopped" ? c.progress : undefined;
  const target = stopped?.target_steps ?? current;
  const refusal = batch && !same(target, current) ? reasonFor("preparation_profile_changed") : blocked(rc, state, c);
  const step = stopped?.step ?? c.changedSteps?.[0];
  const first = refusal ? null : step === "privacy" ? "convert" : step === "verify_quotes" ? "reading" : step;
  return {
    ...item(rc, c), target: sha256(pyJson(target)), first_step: first, steps: first ? PREPARATION_STEPS.slice(PREPARATION_STEPS.indexOf(first)) : [], refusal,
    cost: { documents: c.documents, pages: c.pages ?? null, documents_with_pages: c.pages == null ? 0 : c.documents, tokens: null, duration_ms: null,
      token_basis: "Recorded reading and summary calls", duration_basis: "No duration recorded.", recorded_since: null },
  };
}

function matchingRepair(c: FakeCollection, finding: J) {
  if (finding.kind === "reading_incomplete" || finding.kind === "reading_list_cut") {
    return c.repairableReadingIds?.includes(finding.id);
  }
  if (finding.kind !== "summary_incomplete") return false;
  const { level, group_key, reasons, reason_code } = finding.detail ?? {};
  const budget = reason_code === "ingestion_budget_exceeded";
  if (finding.stored_document_id != null) return budget && c.budgetStoppedDocumentIds?.includes(finding.stored_document_id);
  // When both causes are present, admission checks the stored cut-off first.
  const gaps = Array.isArray(reasons) && reasons.includes("output_cut_off") ? c.cutOffSummaries
    : budget ? c.budgetStoppedSummaries : undefined;
  return gaps?.some(gap => gap.level === level && gap.group_key === group_key);
}

function startRun(rc: KbOrderRoute, state: KbOrderState, c: FakeCollection, selected: J[] = []) {
  const plan = planItem(rc, state, c, false);
  let documents = c.documents;
  if (plan.refusal) {
    if (plan.refusal.code !== "collection_profile_current" || !selected.length || !selected.every(f => matchingRepair(c, f))) {
      refused(plan.refusal);
    }
    // The selection controls admission. The fake has no worker to schedule individual groups.
    const reading = selected.filter(f => f.kind !== "summary_incomplete");
    plan.first_step = reading.length ? "reading" : "condensing";
    plan.steps = [...(reading.length ? ["reading"] : []), ...(reading.length < selected.length ? ["condensing"] : [])];
    const docs = selected.filter(f => f.kind !== "summary_incomplete" || f.stored_document_id != null);
    documents = new Set(docs.map(f => f.stored_document_id ?? f.document_id)).size;
  }
  const id = randomUUID();
  const first = plan.first_step;
  c.progress = c.progress?.status === "stopped" ? { ...c.progress, id, status: "running", reason: null } : {
    id, status: "running", reason: null, started_at: new Date().toISOString(), step: first, first_step: first, target_steps: targetOf(state, c),
    documents, completed_documents_by_step: Object.fromEntries(PREPARATION_STEPS.map((step) => [step, plan.steps.includes(step) ? 0 : documents])),
  };
  return id;
}

type Answer = [number, unknown, Record<string, string>?];

function prepare(rc: KbOrderRoute, state: KbOrderState, slug: string, rows: FakeCollection[]): Answer {
  const { knowledge_base_id: kid = null, confirmation = null } = requestBody(rc, ["knowledge_base_id", "confirmation"]);
  if (kid !== null && !uuid(kid)) throw validationRefusal("knowledge_base_id", "Input should be a valid UUID");
  if (confirmation !== null && (typeof confirmation !== "string" || !/^[a-f0-9]{64}$/.test(confirmation))) throw validationRefusal("confirmation", "Invalid confirmation");
  const given = header(rc, "idempotency-key");
  if (given !== undefined) validateKey(given);
  const at = given && confirmation ? `${rc.tenantId}/preparation/${given}` : undefined;
  const digest = sha256(pyJson([slug, kid, confirmation]));
  const stored = at && state.idempotency.get(at);
  if (stored) {
    if (stored.digest !== digest) throw httpRefusal(409, "idempotency_conflict", "Idempotency-Key was already used for a different request to this operation.");
    return [stored.status, clone(stored.body), { "Idempotent-Replayed": "true" }];
  }
  const selected = rows.filter((c) => kid ? c.knowledgeBaseId === kid : c.changedSteps?.length);
  if (kid && !selected.length) refused(reasonFor("ordered_collection_not_found"));
  const collections = selected.map((c) => planItem(rc, state, c, !kid));
  const signature = collections.map((p) => [p.knowledge_base_id, p.target, p.first_step, p.refusal?.code ?? null]);
  const expected = sha256(pyJson([rc.tenantId, slug, kid, signature]));
  if (!confirmation) return [200, { confirmation: expected, collections }];
  if (kid && collections[0]?.refusal) refused(collections[0].refusal);
  if (confirmation !== expected) refused(reasonFor("preparation_profile_changed"));
  if (!selected.length) refused(reasonFor("collection_profile_current", [], state.release));
  const id = kid ? startRun(rc, state, selected[0]!) : randomUUID();
  if (!kid) {
    if (rows.some((c) => ["queued", "running"].includes(c.batch?.status))) refused(reasonFor("preparation_batch_active"));
    selected.forEach((c, i) => {
      const reason = collections[i]!.refusal;
      c.batch = { id, status: reason ? "refused" : "queued", reason };
    });
  }
  if (at) state.idempotency.set(at, { digest, body: { id }, status: 202 });
  return [202, { id }];
}

function administer(rc: KbOrderRoute, state: KbOrderState, match: RegExpExecArray): Answer {
  const slug = decodeURIComponent(match[1]!);
  const [, , route, id, action] = match;
  const rows = collectionsOf(rc, state, slug);
  const methodNotAllowed: Answer = [405, { detail: "Method Not Allowed" }];
  if (route === "collections") {
    if (action) return [404, { detail: "Not Found" }];
    if (rc.method !== "GET") return methodNotAllowed;
    if (!(slug in entries(state, rc.tenantId))) throw unknownProfile(slug, state);
    return [200, collectionsPage(rc, slug, rows)];
  }
  rows.sort((a, b) => a.externalRef < b.externalRef ? -1 : 1);
  if (action === "cancel") {
    if (rc.method !== "POST") return methodNotAllowed;
    if (!uuid(id)) throw validationRefusal("batch_id", "Invalid UUID", "path");
    const members = rows.filter((c) => c.batch?.id === id);
    if (!members.length) refused(reasonFor("preparation_batch_not_found"));
    const queued = members.filter((c) => c.batch?.status === "queued");
    for (const c of queued) c.batch!.status = "cancelled";
    return [200, { cancelled: queued.length }];
  }
  if (action === "affected-documents") {
    if (rc.method !== "GET") return methodNotAllowed;
    if (!uuid(id)) throw validationRefusal("knowledge_base_id", "Invalid UUID", "path");
    const limit = pageLimit(rc, 25, 100);
    const after = rc.url.searchParams.get("after");
    if (after !== null && !uuid(after)) throw validationRefusal("after", "Invalid UUID", "query");
    const c = rows.find((row) => row.knowledgeBaseId === id);
    if (!c) refused(reasonFor("ordered_collection_not_found"));
    const reason = blocked(rc, state, c);
    if (reason && !reason.count) refused(reason);
    const remaining = sortedDocuments(c.blocker?.documents ?? []).filter((doc) => !after || doc.id > after);
    const documents = remaining.slice(0, limit);
    return [200, { documents, count: reason?.count ?? 0, next_cursor: remaining.length > limit ? documents.at(-1)!.id : null }];
  }
  if (rc.method === "GET") return [200, rows.filter((c) => c.changedSteps?.length || c.progress || c.batch).map((c) => item(rc, c))];
  return rc.method === "POST" ? prepare(rc, state, slug, rows) : methodNotAllowed;
}

// --- findings (m5) -------------------------------------------------------

const findingKinds = JSON.parse(readFileSync(new URL("../../contracts/cavelon/openapi.json", import.meta.url), "utf8"))
  .components.schemas.CollectionFindingOut.properties.kind.enum as string[];

const openFinding = (f: J) => f.lifecycle === "active" && f.judgement !== "harmless";
const disclosed = (findings: J[]) => findings.filter((f) => openFinding(f) && f.category !== "evidence_check").length;

function findingCounts(findings: J[]) {
  const counts: Record<string, number> = { open: 0, unjudged: 0, acknowledged: 0, harmless: 0, closed: 0, confirmed_loss: 0, possible_loss: 0, evidence_check: 0 };
  for (const f of findings) {
    const status = f.lifecycle === "closed" ? "closed" : f.judgement;
    counts[status]!++;
    if (openFinding(f)) {
      counts.open!++;
      counts[f.category]!++;
    }
  }
  return counts;
}

/** Delegated readers see disclosed categories on their documents only, even in totals. */
function visibleFindings(rc: KbOrderRoute, c: FakeCollection): J[] {
  const all = c.findings ?? [];
  if (rc.keyScopes?.some((scope) => scope === "admin" || scope === "knowledge_bases.order") || rc.permissions.includes("settings.manage")) return all;
  return all.filter((f) => f.category !== "evidence_check" && (!rc.visibleFindingDocuments || rc.visibleFindingDocuments.includes(f.stored_document_id)));
}

function findingResult(c: FakeCollection, findings: J[], visible = c.findings ?? []) {
  return {
    external_ref: c.externalRef, knowledge_base_id: c.knowledgeBaseId, counts: findingCounts(visible),
    findings: findings.map((f) => ({ ...f, state: f.lifecycle === "closed" ? "closed" : f.judgement, counts_as_open: openFinding(f) })),
  };
}

function findingError(reason: string, message: string): never {
  const entry = kbOrderProfileSchema("m5")["x-reason-codes"][reason];
  throw profileError(entry.code, message, entry.http_status[0], reason);
}

const cursorKey = (f: J): string[] => [f.document_id, f.kind, f.id];
function compareKeys(a: string[], b: string[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  return 0;
}

function decodeCursor(cursor: string): string[] {
  try {
    const fields = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (Array.isArray(fields) && fields.length === 3 && fields.every((f) => typeof f === "string") && uuid(fields[2])) return fields;
  } catch {
    // All malformed cursors give the same refusal.
  }
  findingError("finding_cursor_invalid", "The pagination cursor is invalid.");
}

function listFindings(rc: KbOrderRoute, c: FakeCollection, release: KbOrderRelease) {
  const q = rc.url.searchParams;
  const state = (q.get("state") || "active").trim().toLowerCase();
  const kind = q.get("kind");
  const document = q.get("document")?.trim();
  const limit = pageLimit(rc, 100, 500);
  for (const [field, max] of Object.entries({ state: 40, kind: 64, document: 200, after: 4096 })) {
    if ([...(q.get(field) ?? "")].length > max) throw validationRefusal(field, "Filter is too long", "query");
  }
  if (!["open", "unjudged", "acknowledged", "harmless", "closed", "active", "all"].includes(state)) findingError("finding_filter_invalid", `Unknown state filter '${state}'.`);
  if (kind !== null && !findingKinds.includes(kind)) findingError("finding_filter_invalid", `Unknown finding kind '${kind}'.`);
  const visible = visibleFindings(rc, c);
  const matches = visible.filter((f) => {
    if (kind !== null && kind !== f.kind) return false;
    if (document && document !== f.document_id && document !== f.stored_document_id) return false;
    if (state === "all" || state === f.lifecycle) return true;
    return state === "open" ? openFinding(f) : f.lifecycle === "active" && f.judgement === state;
  }).sort((a, b) => compareKeys(cursorKey(a), cursorKey(b)));
  const after = q.has("after") ? decodeCursor(q.get("after")!) : null;
  const rest = after ? matches.filter((f) => compareKeys(cursorKey(f), after) > 0) : matches;
  const page = rest.slice(0, limit);
  const next = rest.length > limit ? Buffer.from(JSON.stringify(cursorKey(page.at(-1)!))).toString("base64url") : null;
  return { ...findingResult(c, page, visible), total: matches.length, next_cursor: next, ...(release === "main" && { unchecked_since: c.uncheckedSince ?? null }) };
}

function judge(rc: KbOrderRoute, state: KbOrderState, ref: string): Answer {
  const body = requestBody(rc, ["action", "finding_ids", "expected_updated_at", "note"]);
  const { finding_ids: ids = [], expected_updated_at: expected } = body;
  if (typeof body.action !== "string" || !body.action.length || body.action.length > 40) throw validationRefusal("action", "Invalid action");
  if (!Array.isArray(ids) || ids.length > 500 || !ids.every(uuid)) throw validationRefusal("finding_ids", "Expected up to 500 UUIDs");
  if (expected != null && (typeof expected !== "object" || Array.isArray(expected) || Object.keys(expected).length > 500 ||
    Object.entries(expected).some(([id, value]) => !uuid(id) || typeof value !== "string"))) throw validationRefusal("expected_updated_at", "Invalid versions");
  if (body.note != null && typeof body.note !== "string") throw validationRefusal("note", "Expected a string");
  const action = body.action.trim().toLowerCase();
  const start = action === "prepare_again";
  const c = start ? state.collections.find((row) => row.tenantId === rc.tenantId && row.externalRef === ref) : byReference(rc, state, ref);
  if (!c) refused(reasonFor("ordered_collection_not_found"));
  if (!start && !["acknowledged", "harmless", "unjudged"].includes(action)) findingError("finding_judgement_invalid", `Unknown judgement action '${action}'.`);
  if (!ids.length) findingError("finding_judgement_invalid", "At least one finding_id is required.");
  const note = body.note?.trim() || null;
  if (note && [...note].length > 1000) findingError("finding_judgement_invalid", "Judgement note must be at most 1,000 characters.");
  const selected = [...new Set(ids)].map((id) => c.findings?.find((f) => f.id === id) ?? findingError("finding_not_found", `No finding with id ${id} exists in this collection.`));
  if (selected.some((f) => f.lifecycle === "closed")) findingError("finding_closed", "Closed findings represent losses that no longer exist and cannot be judged.");
  if (expected && selected.some((f) => expected[f.id] !== f.updated_at)) findingError("finding_changed", "A selected finding has changed.");
  if (start) {
    const operation_id = startRun(rc, state, c, selected);
    return [202, { ...findingResult(c, selected), ...(since(state, "238f049ae") && { operation_id }) }];
  }
  const now = new Date().toISOString();
  for (const f of selected) {
    if (f.judgement !== "unjudged") {
      f.previous_judgement = { judgement: f.judgement, judged_by_id: f.judged_by_id, judged_by_name: f.judged_by_name, judged_at: f.judged_at, note: f.judgement_note };
    }
    const reset = action === "unjudged";
    Object.assign(f, { judgement: action, judged_at: reset ? null : now, judgement_note: reset ? null : note,
      judged_by_id: reset ? null : uuidOf(rc.tenantId), judged_by_name: reset ? null : "Administrator", updated_at: now });
  }
  return [200, findingResult(c, selected)];
}
