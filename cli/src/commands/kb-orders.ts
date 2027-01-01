import { stringifyJson } from "../integer-json.js";
import path from "node:path";
import { boolOption, CURSOR_OPTION, intOption, positional, stringOption, type CommandSpec, type Context, type Input } from "../command.js";
import { CavelonError, ExitCode, usageError } from "../errors.js";
import { clip, keyValues, moreHint, table } from "../format.js";
import { readTextFile, writeFileAtomic } from "../fsutil.js";
import {
  callKbOrder,
  KB_ORDER_OPERATIONS,
  kbOrderSupport,
  reprepareHint,
  NO_PREPARATION,
  type KbOrderOperation,
  type KbOrderSupport,
  type KbOrderProfileDocument,
  type KbOrderProfileListEntry as ProfileListEntry,
} from "../kb-order-support.js";
import { GENERATED_TOKEN, isGenerated } from "../markers.js";
import { toYaml } from "../package-format.js";
import { confinedPath } from "../paths.js";
import { cavelonCommand, fill } from "../printed.js";
import { isUuid } from "../session.js";
import { resolveKbId } from "./work.js";

/**
 * Reading KB order profiles, orders and an ordered collection's state. Each
 * command names a logical operation of kb-order-support.ts, which refuses one
 * an older instance does not offer before anything is sent. Nothing here
 * writes to the instance; `profile --output` writes a snapshot file in the
 * solution folder.
 */

type J = Record<string, unknown>;

// Split the lists into short groups with a common key. Preserve copyable order IDs.
function listTable(rows: J[], columns: string[]): string {
  if (columns[0] === "slug" || columns[0] === "external_ref") {
    rows = rows.map((row, i) => ({ ...row, "#": i + 1 }));
    columns = ["#", ...columns];
  }
  const available = 80 - 2 * (columns.length - 1);
  const widths = columns.map(c => Math.max(c.length, ...rows.map(row => String(row[c] ?? "").length)));
  const whole = ["order_id", "#"];
  const used = (limit: number) => widths.reduce((sum, w, i) => {
    const column = columns[i]!;
    return sum + (whole.includes(column) ? w : Math.max(column.length, Math.min(w, limit)));
  }, 0);
  let width = 60;
  while (width > 1 && used(width) > available) width--;
  return table(rows, columns, width, whole);
}

export function collectionRef(input: Input): string {
  const ref = positional(input, "external-ref")!;
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(ref)) throw usageError("Use an external reference of 1 to 120 letters, digits, - or _.");
  return ref;
}

export const findingCountHelp = (field: "counts" | "collection.findings") =>
  `${field}.open includes evidence_check. open_findings counts only confirmed and possible losses.\n` +
  "Acknowledged findings stay open. Harmless and closed findings do not count as open.\n" +
  "Reader permissions can limit findings and counts.";

export const findingCounts = (counts: J) => Object.entries(counts).map(([name, count]) => `${name} ${String(count)}`).join(", ");

const obj = (value: unknown): J => (value && typeof value === "object" && !Array.isArray(value) ? (value as J) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
export const operationsOf = (...names: KbOrderOperation[]) => names.map((name) => `${KB_ORDER_OPERATIONS[name].method} ${KB_ORDER_OPERATIONS[name].path}`);

const SAVE_EFFECTS =
  "Saving starts no preparation. " +
  "collection.changed_steps (even []) marks a pin. Running and pending preparation keep the pinned settings. " +
  "For a pin with profile_comparison set to older, review re-preparation. For stopped, check whether to resume. " +
  "An older profile alone does not prove mixed results. An empty save impact covers only the compared steps. Pins can still differ. " +
  "For legacy collections without a pin, wait until reading finishes even if the order is completed. " +
  "Reading that starts after the save can use the new settings. Previously completed reading keeps its results. " +
  "If results are mixed, consider a new reference with the current profile. Unpinned collections cannot be re-prepared in place. " +
  "If you cannot verify the pin, wait for reading to finish.";

export const PROFILE_SAVE_GUIDANCE =
  "Before saving, check each reference with `cavelon kb-order preparation` if available. " + SAVE_EFFECTS;

export function profileSaveGuidance(support: KbOrderSupport): string {
  const advice = support.operations.preparation ? PROFILE_SAVE_GUIDANCE : `${NO_PREPARATION} ${SAVE_EFFECTS}`;
  return `${advice} ${reprepareHint(support)}`;
}

const MANAGED_OBJECTS =
  "A profile's own template knowledge base and the step harnesses it manages are hidden from `kb` and `harness list` on a recent instance and changed only through the profile.";

// --- profiles -------------------------------------------------------------


/** At most this many documents are read to fill a profile list; a tenant has a handful. */
const DOCUMENTS_READ = 25;

export const kbOrderProfiles: CommandSpec = {
  name: "kb-order profiles",
  summary: "List the tenant's KB order profiles with access mode, version and whether each is usable.",
  description:
    "Shows access mode, whether it was chosen, the document version and the collection count when the list publishes them.\n" +
    "Where available, includes earlier collections, counts by first changed step and open findings.\n" +
    "On older instances, reads up to 25 usable profile documents for access and version unless --brief is set. The list needs\n" +
    "settings.manage (API key scope knowledge_base). Reading older profile documents needs the admin key scope. " +
    MANAGED_OBJECTS,
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_profiles",
  operations: operationsOf("profiles.list"),
  operationModes: { "older instances without --brief": operationsOf("profile.read") },
  options: { brief: { type: "boolean", description: "Use one list request without computing versions or fetching profile documents." } },
  examples: ["cavelon kb-order profiles", "cavelon kb-order profiles --brief --json"],
  async run(ctx, input) {
    const brief = boolOption(input, "brief");
    const support = await kbOrderSupport(ctx);
    const { profileListVersion } = support;
    const entries = await callKbOrder<ProfileListEntry[]>(ctx, "profiles.list", {
      query: { include: profileListVersion && !brief ? "version" : undefined },
    });
    const documents = brief || profileListVersion ? undefined : await documentsOf(ctx, entries);
    const items = entries.map((entry) => {
      const doc = documents?.get(entry.slug);
      const access = obj(obj(obj(doc?.profile).use).access);
      return {
        ...entry,
        access_mode: entry.access_mode ?? text(access.mode) ?? null,
        access_mode_chosen: entry.access_mode_chosen ?? (typeof access.mode_chosen === "boolean" ? access.mode_chosen : null),
        version: entry.version ?? doc?.version ?? null,
        template_storage: doc ? (text(obj(doc.limits).template_storage) ?? null) : null,
      };
    });
    const rows = items.map((item) => ({
      ...item,
      access: item.access_mode ? `${item.access_mode}${item.access_mode_chosen === false ? " (not chosen)" : ""}` : "",
      answers: item.answer_harness_name ? `${item.answer_harness_name}${item.answer_harness_source ? ` (${item.answer_harness_source})` : ""}` : "",
      earlier: item.earlier_profile_collections,
      first_changed_steps: Object.entries(item.first_changed_steps ?? {}).map(([step, count]) => `${step} ${count}`).join(", "),
      extraction: item.extraction_will_run ? "runs" : (item.extraction_skipped_reason ?? ""),
      usable: item.usable ? "yes" : `no: ${item.blocked_reason ?? item.blocked_code ?? "blocked"}`,
      version: item.version ? item.version.slice(0, 12) : "",
    }));
    const columns = [
      "slug", "name", "usable", ...(!brief || entries.some((entry) => "access_mode" in entry) ? ["access"] : []),
      ...(brief ? [] : ["version"]),
    ];
    const counts = [
      ...(items.some((item) => item.collection_count !== undefined) ? ["collection_count"] : []),
      ...(items.some((item) => item.earlier_profile_collections !== undefined) ? ["earlier"] : []),
      ...(rows.some((row) => row.first_changed_steps) ? ["first_changed_steps"] : []),
      ...(items.some((item) => item.open_findings !== undefined) ? ["open_findings"] : []),
    ];
    const review = items.some((item) => item.earlier_profile_collections)
      ? `\n${reprepareHint(support)}` : "";
    const next = items.length ? `\nRead one: ${cavelonCommand("kb-order", "profile", fill("slug"))}` : "";
    return {
      data: { items, documents_read: documents !== undefined && documents.size > 0 },
      text: ([
        listTable(rows, columns),
        counts.length ? listTable(rows, ["slug", ...counts]) : "",
        !brief ? listTable(rows, ["slug", "answers", "extraction"]) : "",
      ].filter(Boolean).join("\n\n") || "No KB order profiles in this tenant.") + next + review,
    };
  },
};

/** Each usable profile's document, by slug; stops at the first refusal of the credential, which holds for all of them. */
async function documentsOf(ctx: Context, entries: ProfileListEntry[]): Promise<Map<string, KbOrderProfileDocument>> {
  const out = new Map<string, KbOrderProfileDocument>();
  const usable = entries.filter((e) => e.usable);
  if (!usable.length) return out;
  if (!(await kbOrderSupport(ctx)).operations["profile.read"]) {
    ctx.warn("This instance does not offer reading a profile's document, so access mode and version are not shown.");
    return out;
  }
  if (usable.length > DOCUMENTS_READ) {
    ctx.warn(`Access mode and version are shown for the first ${DOCUMENTS_READ} of ${usable.length} usable profiles; ${cavelonCommand("kb-order", "profile", fill("slug"))} reads any one.`);
  }
  for (const entry of usable.slice(0, DOCUMENTS_READ)) {
    try {
      out.set(entry.slug, await callKbOrder<KbOrderProfileDocument>(ctx, "profile.read", { params: { slug: [entry.slug] } }));
    } catch (error) {
      if (!(error instanceof CavelonError)) throw error;
      if (error.exitCode === ExitCode.unauthorized) {
        ctx.warn("Reading a profile's document needs settings.manage (an API key: the admin scope), so access mode and version are not shown.");
        return out;
      }
      ctx.warn(`Profile ${entry.slug}: ${error.message}`);
    }
  }
  return out;
}

/** The profile page's nine steps in their order, each with the parts of the document it shows; step 7 sets nothing. */
export const PROFILE_STEPS: ReadonlyArray<{ step: number; title: string; parts: readonly string[] }> = [
  { step: 1, title: "Fetch", parts: ["fetch"] },
  { step: 2, title: "Convert", parts: ["convert", "tables", "images"] },
  { step: 3, title: "Redact personal data", parts: ["privacy"] },
  { step: 4, title: "Make searchable", parts: ["search"] },
  { step: 5, title: "Metadata", parts: ["metadata"] },
  { step: 6, title: "Read", parts: ["reading"] },
  { step: 7, title: "Verify quotes", parts: [] },
  { step: 8, title: "Condense", parts: ["condensing"] },
  { step: 9, title: "Indexes", parts: ["indexes", "merging"] },
];

/** Shown by a step of its own or by `use`; everything else of a part is a setting. */
const NOT_SETTINGS = new Set(["enabled", "skipped_reason", "harness_id", "model", "instruction", "custom", "other", "columns", "column_order", "lists", "lists_read", "search_pointers"]);

function value(v: unknown): string {
  if (Array.isArray(v)) return v.map((x) => (typeof x === "object" ? stringifyJson(x) : String(x))).join(",");
  return typeof v === "object" ? stringifyJson(v) : String(v);
}

/** `key=value` for what is set; null and empty values leave the platform's default. */
function settings(part: J): string[] {
  const out = Object.entries(part)
    .filter(([key, v]) => !NOT_SETTINGS.has(key) && v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0))
    .map(([key, v]) => `${key}=${clip(value(v), 60)}`);
  const other = Object.keys(obj(part.other)).filter((key) => {
    const v = obj(part.other)[key];
    return v !== null && v !== undefined && !(typeof v === "object" && Object.keys(v as object).length === 0);
  });
  if (other.length) out.push(`other: ${other.join(", ")}`);
  return out;
}

const names = (items: unknown): string[] => list(items).map((item) => text(obj(item).name) ?? clip(stringifyJson(item), 40));

/** A step a harness runs: on or off, its model, who owns the harness and the first line of its instruction. */
function harnessStep(part: J, owned: boolean | undefined): string[] {
  if (part.enabled === false) return ["off"];
  const custom = obj(part.custom);
  const owner = Object.keys(custom).length ? `custom harness${list(custom.reasons).length ? ` (${list(custom.reasons).join(", ")})` : ""}` : owned === false ? "shared harness" : owned ? "managed harness" : undefined;
  const instruction = text(part.instruction) ?? text(obj(part.other).instruction);
  return [
    "on",
    ...(text(part.model) ? [`model ${part.model as string}`] : []),
    ...(owner ? [owner] : []),
    ...(instruction ? [`instruction: ${clip(instruction.split("\n")[0]!.trim(), 80)}`] : []),
  ];
}

/** Only the instance knows which list definitions the reader can supply. */
export function profileListLines(raw: unknown): string[] {
  const limits = obj(raw);
  const lines: string[] = [];
  for (const [name, value] of Object.entries(obj(limits.list_sources))) {
    const producer = obj(value);
    const source = text(producer.source);
    const reason = text(producer.reason);
    const suffix = reason ? ` (${reason})` : "";
    if (source) lines.push(`List ${name}: ${source}${suffix}`);
  }
  for (const item of list(limits.warnings)) {
    const warning = obj(item);
    const columns = list(warning.columns).map(text).filter(Boolean).join(", ");
    const detail = [text(warning.reason_code), columns, text(warning.message)].filter(Boolean).join(": ");
    if (detail) lines.push(`Profile warning: ${detail}`);
  }
  return lines;
}

/** One line or a few per step, then `use`: what a person checks at a glance. */
export function profileView(slug: string, doc: KbOrderProfileDocument): string {
  const profile = obj(doc.profile);
  const limits = obj(doc.limits);
  const owned = obj(limits.step_ownership) as Record<string, boolean | undefined>;
  const lines: string[] = [`Profile ${slug}${text(profile.name) ? ` (${profile.name as string})` : ""}`, `Version: ${doc.version}`];
  const storage = text(limits.template_storage);
  if (storage) {
    const shared = list(limits.template_shared_with).map(String);
    lines.push(`Template: ${storage}${shared.length ? `, shared with ${shared.join(", ")}` : ""}`);
  }
  lines.push("");
  const reading = obj(profile.reading);
  for (const { step, title, parts } of PROFILE_STEPS) {
    const said: string[] = [];
    if (step === 7) said.push(reading.enabled === false ? "off (Read is off)" : "checks the quotes Read produces; nothing to set");
    for (const name of parts) {
      const part = profile[name];
      if (name === "indexes") {
        const indexes = names(part);
        if (indexes.length) said.push(`indexes: ${indexes.join(", ")}`);
        continue;
      }
      const p = obj(part);
      if (name === "metadata") {
        said.push(...harnessStep(p, owned.metadata));
        if (p.enabled === false && text(p.skipped_reason)) said[said.length - 1] = `off (${p.skipped_reason as string})`;
        const columns = names(p.columns);
        if (columns.length) said.push(`columns: ${columns.join(", ")}`);
      } else if (name === "reading" || name === "condensing" || name === "merging") {
        if (name === "merging" && p.enabled === false) continue;
        said.push(...(name === "merging" ? ["merging", ...harnessStep(p, owned.merging).slice(1)] : harnessStep(p, owned[name])));
        if (name === "reading" && p.enabled !== false) {
          const lists = names(p.lists);
          if (lists.length) said.push(`lists: ${lists.join(", ")}`);
          if (Array.isArray(p.lists_read)) said.push(`reads: ${(p.lists_read as unknown[]).map(String).join(", ") || "none"}`);
        }
      }
      if (p.enabled !== false) said.push(...settings(p).map((s) => (parts.length > 1 && name !== "merging" && name !== "indexes" ? `${name}.${s}` : s)));
    }
    const none = step === 9 ? "no indexes, merging off" : "platform defaults";
    lines.push(`${String(step).padStart(2)}. ${title}: ${said.length ? said.join("; ") : none}`);
    if (step === 6) lines.push(...profileListLines(limits).map(line => `    ${line}`));
  }
  const use = obj(profile.use);
  const chat = obj(use.chat);
  const access = obj(use.access);
  const groups = list(access.groups).map(String);
  lines.push(
    "",
    "Use",
    `    Chat: ${text(chat.name) ?? "none"}${text(chat.source) ? ` (${chat.source as string})` : ""}`,
    `    Access: ${text(access.mode) ?? "?"}${groups.length ? ` (${groups.join(", ")})` : ""}${access.mode_chosen === false ? ", not chosen: follows the tenant's sign-in gate until a person chooses" : ""}`,
  );
  if (text(access.sign_in_claim)) lines.push(`    Sign-in claim: ${access.sign_in_claim as string}`);
  const retrieval = settings(obj(use.retrieval));
  lines.push(`    Retrieval: ${retrieval.length ? retrieval.join("; ") : "platform defaults"}`);
  const also = names(use.also);
  if (also.length) lines.push(`    Also: ${also.join(", ")}`);
  return lines.join("\n");
}

/**
 * Where a snapshot goes: a .yaml or .json file inside the solution folder,
 * new or a snapshot the kit wrote before. Checked before the profile is read.
 */
async function snapshotTarget(ctx: Context, raw: string): Promise<{ file: string; json: boolean }> {
  const ext = path.extname(raw).toLowerCase();
  if (![".yaml", ".yml", ".json"].includes(ext)) throw usageError(`--output ${raw} must end in .yaml, .yml or .json.`, "The extension picks the format.");
  const file = await confinedPath(ctx, raw, "The output file", true);
  const existing = await readTextFile(file);
  if (existing !== undefined && !isGenerated(existing)) {
    throw new CavelonError(ExitCode.usage, {
      code: "output_exists",
      message: `${raw} exists and is not a snapshot the kit wrote; it was left alone.`,
      hint: "Name a new file, or remove that one yourself.",
    });
  }
  return { file, json: ext === ".json" };
}

/** The document as a snapshot to read and compare, not an input of `apply`. */
export async function writeSnapshot(ctx: Context, target: { file: string; json: boolean }, slug: string, doc: KbOrderProfileDocument, guidance: string, beforeReplace?: () => Promise<void>): Promise<void> {
  const instance = (await ctx.client()).url;
  const readAt = ctx.io.now().toISOString();
  const note = `${GENERATED_TOKEN}: snapshot of KB order profile ${slug} at version ${doc.version}, read ${readAt} from ${instance}. Not read by apply. ${guidance}`;
  const body = { slug, version: doc.version, read_at: readAt, profile: doc.profile, limits: doc.limits };
  const content = target.json ? `${stringifyJson({ snapshot: note, ...body }, null, 2)}\n` : `# ${note}\n${toYaml(body)}`;
  await writeFileAtomic(target.file, content, undefined, undefined, beforeReplace);
}

export const kbOrderProfile: CommandSpec = {
  name: "kb-order profile",
  summary: "Read a KB order profile: its nine steps and use, or save it as a snapshot file in the solution folder.",
  description:
    "Without --output it shows each step in the profile page's order (1 Fetch … 9 Indexes, then Use) with what is set; --json\n" +
    "returns the document, its version and the instance's limits. --output writes them to a .yaml or .json file inside the\n" +
    "solution folder: a snapshot to read and compare, not a file `apply` reads. It replaces only a snapshot the kit wrote.\n" +
    "Check limits.list_sources for each list's source and reason, and limits.warnings for advice where published.\n" +
    "For profile_output_limit, review the named step. Reasoning and visible text share its limit. If findings could not be checked, completeness is uncertain.\n" +
    "Needs settings.manage (an API key: the admin scope). " +
    PROFILE_SAVE_GUIDANCE,
  readOnly: false,
  destructive: true,
  mcpEffect: "With output, writes or replaces a local snapshot. The instance is unchanged.",
  mcpTool: "kb_order_profile",
  operations: operationsOf("profile.read"),
  positionals: [{ name: "slug", description: "The profile's slug (kb-order profiles lists them).", required: true }],
  options: { output: { type: "string", value: "<file>", description: "Write the document to this .yaml or .json file in the solution folder." } },
  examples: ["cavelon kb-order profile court-files", "cavelon kb-order profile court-files --output kb-orders/court-files.yaml"],
  async run(ctx, input) {
    const slug = positional(input, "slug")!;
    const output = stringOption(input, "output");
    const target = output ? await snapshotTarget(ctx, output) : undefined;
    const doc = await callKbOrder<KbOrderProfileDocument>(ctx, "profile.read", { params: { slug: [slug] } });
    const support = await kbOrderSupport(ctx);
    const guidance = profileSaveGuidance(support);
    const data: J = { slug, version: doc.version, profile: doc.profile, limits: doc.limits };
    if (target) {
      await writeSnapshot(ctx, target, slug, doc, guidance);
      data.written = output;
    }
    const pointerNote = support.searchPointers || obj(doc.profile.reading).search_pointers === true
      ? `reading.search_pointers=${obj(doc.profile.reading).search_pointers === true} (local profile setting, omitted when off). Showing pointers also requires a positive max_pointer_results on the search tool.`
      : undefined;
    data.note = [pointerNote, guidance].filter(Boolean).join(" ");
    return {
      data,
      text: [profileView(slug, doc), ...(pointerNote ? [pointerNote] : []), ...(output ? [`Wrote ${output} (a snapshot; apply does not read it).`] : []), guidance].join("\n\n"),
    };
  },
};

// --- orders ---------------------------------------------------------------

export interface OrderSummary {
  order_id: string;
  external_ref: string;
  case_reference: string;
  knowledge_base_id: string;
  kind: string;
  state: string;
  chat_ready: boolean;
  progress: { done?: number; total?: number };
  failed_items: number;
  profile_slug?: string | null;
  created_at: string;
}

const progressOf = (progress: unknown) => {
  const p = obj(progress);
  return typeof p.done === "number" && typeof p.total === "number" ? `${p.done}/${p.total}` : "";
};

export const kbOrderOrders: CommandSpec = {
  name: "kb-order orders",
  summary: "List the tenant's KB orders, newest first, with state and progress.",
  description: "Needs knowledge_bases.view (an API key: the knowledge_base scope).",
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_orders",
  operations: operationsOf("orders.list"),
  options: {
    state: { type: "string", value: "<state>", description: "Only orders in this state: accepted, in_progress, completed, incomplete, failed or superseded." },
    ref: { type: "string", value: "<external-ref>", description: "Only orders of this external reference." },
    "ref-contains": { type: "string", value: "<text>", description: "Only orders whose external reference contains this text." },
    limit: { type: "string", value: "<n>", description: "Return at most n orders (default 50, at most 200)." },
    cursor: CURSOR_OPTION,
  },
  examples: ["cavelon kb-order orders --state failed", "cavelon kb-order orders --ref AZ-2026-17 --json"],
  async run(ctx, input) {
    const limit = intOption(input, "limit", { min: 1, max: 200, fallback: 50 })!;
    const page = await callKbOrder<{ items: OrderSummary[]; has_more: boolean; next_cursor?: string | null }>(ctx, "orders.list", {
      query: {
        state: stringOption(input, "state"),
        external_ref: stringOption(input, "ref"),
        external_ref_contains: stringOption(input, "ref-contains"),
        limit,
        cursor: stringOption(input, "cursor"),
      },
    });
    const rows = page.items.map((o) => ({ ...o, progress: progressOf(o.progress), chat_ready: o.chat_ready ? "yes" : "", profile: o.profile_slug ?? "" }));
    const columns = ["external_ref", "state", "progress", "failed_items", "chat_ready", "profile"];
    return {
      data: { items: page.items, has_more: page.has_more, next_cursor: page.next_cursor ?? null },
      text: (rows.length ? [listTable(rows, columns), listTable(rows, ["external_ref", "order_id", "created_at"])].join("\n\n") : "No orders.") + moreHint(page.next_cursor, cavelonCommand("kb-order", "orders")),
    };
  },
};

/** A retrieval token is replaced before the instance stores a manifest; this never prints one that is not. */
function withoutToken(manifest: J): J {
  const retrieval = obj(manifest.retrieval);
  if (retrieval.token === undefined || retrieval.token === null || retrieval.token === "[redacted]") return manifest;
  return { ...manifest, retrieval: { ...retrieval, token: "[redacted]" } };
}

export const kbOrderOrder: CommandSpec = {
  name: "kb-order order",
  summary: "Read one KB order: its report, items, fetch attempts and callbacks; --manifest adds what the order sent.",
  description:
    "The manifest is the body the order arrived with, its retrieval token replaced, or for an older order one the instance\n" +
    "reconstructs; its caveats say which. Needs knowledge_bases.view (an API key: the knowledge_base scope).",
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_order",
  operations: operationsOf("order.read"),
  operationModes: { "with --manifest": operationsOf("order.manifest") },
  positionals: [{ name: "order", description: "The order's id (kb-order orders lists them).", required: true }],
  options: { manifest: { type: "boolean", description: "Also read the order's manifest." } },
  examples: ["cavelon kb-order order <order-id>", "cavelon kb-order order <order-id> --manifest --json"],
  async run(ctx, input) {
    const id = positional(input, "order")!;
    const detail = await callKbOrder<J>(ctx, "order.read", { params: { order_id: [id] } });
    const manifest = boolOption(input, "manifest") ? await callKbOrder<J>(ctx, "order.manifest", { params: { order_id: [id] } }) : undefined;
    const safe = manifest ? { ...manifest, manifest: withoutToken(obj(manifest.manifest)) } : undefined;
    const order = obj(detail.order);
    const report = obj(detail.report);
    const items = list(detail.items).map(obj);
    const attempts = list(detail.fetch_attempts).map(obj);
    const callbacks = list(detail.callbacks).map(obj);
    const parts = [
      keyValues([
        ["Order", order.order_id ?? id],
        ["External ref", order.external_ref],
        ["Case", order.case_reference],
        ["Kind", order.kind],
        ["State", order.state],
        ["Chat ready", order.chat_ready],
        ["Progress", progressOf(order.progress)],
        ["Profile", order.profile_slug ?? null],
        ["Created", order.created_at],
      ]),
      ...reportLines(report),
      listTable(items.map((i) => ({ ...i, title: i.title ?? "", detail: i.detail ?? "" })), ["ordnungsnummer", "title", "outcome", "detail", "document_id"]) || "No items.",
      ...(attempts.length ? [`Fetch attempts: ${attempts.length} item(s) retried or failed; --json lists them.`] : []),
      ...(callbacks.length ? [listTable(callbacks, ["event", "target", "attempts", "last_status", "delivered_at"])] : []),
      ...(safe ? [manifestLines(safe)] : []),
    ];
    return { data: { ...detail, ...(safe ? { manifest: safe } : {}) }, text: parts.join("\n\n") };
  },
};

function manifestLines(manifest: J): string {
  const caveats = list(manifest.caveats).map(obj);
  return [
    `Manifest (${text(manifest.source) ?? "?"}, ${String(manifest.item_count ?? "?")} items, recorded ${String(manifest.recorded_at ?? "?")})`,
    ...caveats.map((c) => `- ${String(c.field)}: ${clip(String(c.note ?? ""), 200)}`),
  ].join("\n");
}

/** How an ordered collection's items were read, from the report's completeness block; null where the instance does not report it. */
export function readingSummary(report: J): { reported: number; states: Record<string, number>; summary_missing: number } | null {
  const items = list(obj(report.completeness).items).map(obj);
  const readings = items.map((i) => i.reading).filter((r) => r !== undefined);
  if (!readings.length) return null;
  const states: Record<string, number> = {};
  let missing = 0;
  for (const reading of readings) {
    if (reading === null) continue;
    const r = obj(reading);
    const state = text(r.state) ?? "unknown";
    states[state] = (states[state] ?? 0) + 1;
    if (r.summary === false && state !== "pending" && state !== "failed") missing++;
  }
  return { reported: readings.filter((r) => r !== null).length, states, summary_missing: missing };
}

export function pointerCounts(raw: unknown): string | undefined {
  const result = obj(raw);
  if (typeof result.complete !== "boolean") return undefined;
  const counts = Object.entries(obj(result.kinds)).slice(0, 4).map(([kind, value]) => {
    const row = obj(value);
    return `${kind} ${String(row.stored ?? "?")}/${String(row.enumerated ?? "?")} stored, ${String(row.failed ?? "?")} failed`;
  });
  return [result.complete ? "complete" : "incomplete", ...counts].join(", ");
}

function reportLines(report: J): string[] {
  if (!Object.keys(report).length) return [];
  const failed = list(report.failed_items).map(obj);
  const completeness = obj(report.completeness);
  const profile = obj(report.profile);
  const difference = obj(report.difference);
  const reading = readingSummary(report);
  const out = [
    keyValues([
      ["Reading pointers", pointerCounts(completeness.search_pointers)],
      ["Difference", Object.keys(difference).length ? Object.entries(difference).map(([k, v]) => `${k} ${String(v)}`).join(", ") : undefined],
      ["Estimated completion", report.estimated_completion ?? undefined],
      ["Extraction", text(profile.extraction) ? `${profile.extraction as string}${text(profile.extraction_skipped_reason) ? ` (${profile.extraction_skipped_reason as string})` : ""}` : undefined],
      ["Answer harness", profile.answer_harness_source ?? undefined],
      [
        "Completeness",
        Object.keys(completeness).length
          ? `pages incomplete ${String(completeness.items_pages_incomplete ?? 0)}, unknown ${String(completeness.items_pages_unknown ?? 0)}, not reported ${String(completeness.items_not_reported ?? 0)}`
          : undefined,
      ],
      [
        "Reading",
        reading
          ? `${Object.entries(reading.states).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}${reading.summary_missing ? `; summary missing ${reading.summary_missing}` : ""}`
          : list(completeness.items).length
            ? "not reported by this instance"
            : "no item reported yet",
      ],
    ]),
  ];
  if (failed.length) out.push(listTable(failed, ["ordnungsnummer", "reason", "permanent", "document_id"]));
  return out;
}

export const kbOrderStatus: CommandSpec = {
  name: "kb-order status",
  summary: "Read the latest order report of an ordered collection by its external reference, reading state included.",
  description:
    "The report the source system polls: state, progress, difference, failed items, completeness and, where the instance\n" +
    "reports it, reading and summary progress. A preparation_hold reports gaps in the published collection while deliveries continue.\n" +
    "Even after completed, check completeness and use kb-order findings to inspect gaps. On a 404, check the external reference first. If the reason is\n" +
    "order_resource_disabled, also check the tenant's Knowledge base orders setting. Needs knowledge_bases.view (API key scope knowledge_bases.order).",
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_status",
  operations: operationsOf("order.by-ref"),
  positionals: [{ name: "external-ref", description: "The collection's external reference.", required: true }],
  examples: ["cavelon kb-order status AZ-2026-17"],
  async run(ctx, input) {
    const ref = positional(input, "external-ref")!;
    let report: J;
    try {
      report = await callKbOrder<J>(ctx, "order.by-ref", { params: { external_ref: [ref] } });
    } catch (error) {
      if (error instanceof CavelonError && error.status === 404) {
        throw new CavelonError(error.exitCode, {
          code: error.code,
          message: error.message,
          hint: `${error.hint ?? "Check the external reference in this tenant."} \`${cavelonCommand("kb-order", "orders", "--ref-contains", fill("part"))}\` finds its orders.`,
          status: error.status,
          details: error.details,
        });
      }
      throw error;
    }
    const reading = readingSummary(report);
    const hold = obj(report.preparation_hold);
    const holdCode = text(hold.code);
    const affected = hold.affected_documents;
    const holdLine = holdCode && typeof affected === "number"
      ? `${holdCode} (${affected === 0 ? "no documents identified" : `${affected} affected document${affected === 1 ? "" : "s"}`}). See ${cavelonCommand("kb-order", "findings", ref)}.`
      : undefined;
    const head = keyValues([
      ["External ref", report.external_ref ?? ref],
      ["Case", report.case_reference],
      ["Order", report.order_id],
      ["State", report.state],
      ["Chat ready", report.chat_ready],
      ["Progress", progressOf(report.progress)],
      ["Profile", obj(report.profile).profile ?? null],
      ["Preparation hold", holdLine],
    ]);
    return { data: { ...report, reading_summary: reading }, text: [head, ...reportLines(report)].join("\n\n") };
  },
};

// --- binding --------------------------------------------------------------

export const kbOrderBinding: CommandSpec = {
  name: "kb-order binding",
  summary: "Whether a knowledge base is an ordered collection or a profile's template, and how far its order is.",
  description: `Needs knowledge_bases.view. ${MANAGED_OBJECTS}`,
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_binding",
  operations: operationsOf("order.binding"),
  positionals: [{ name: "kb", description: "The knowledge base's name or id; a profile's hidden template by its name too.", required: true }],
  examples: ["cavelon kb-order binding Records"],
  async run(ctx, input) {
    const ref = positional(input, "kb")!;
    let id: string;
    try {
      id = isUuid(ref) ? ref : (await resolveKbId(ctx, ref)).id;
    } catch (error) {
      // resolveKbId names a profile's hidden template; its binding is still readable.
      const template = error instanceof CavelonError && error.code === "kb_not_found" ? text(obj(error.details).knowledge_base_id) : undefined;
      if (!template) throw error;
      id = template;
    }
    const binding = await callKbOrder<J>(ctx, "order.binding", { params: { kb_id: [id] } });
    const templateFor = list(binding.template_for).map(String);
    const lines = [
      keyValues([
        ["Knowledge base", id],
        ["Ordered", binding.ordered],
        ...(binding.ordered
          ? ([
              ["External ref", binding.external_ref],
              ["Case", binding.case_reference],
              ["Profile", binding.profile_slug],
              ["State", binding.state],
              ["Chat ready", binding.chat_ready],
              ["Progress", progressOf(binding.progress)],
              ["Last order", binding.last_order_at],
            ] as Array<[string, unknown]>)
          : []),
        ["Template of", templateFor.length ? templateFor.join(", ") : undefined],
      ]),
      ...(templateFor.length
        ? [`This knowledge base is the template of KB order profile ${templateFor.join(", ")}: change it through the profile (${cavelonCommand("kb-order", "profile", templateFor[0]!)}).`]
        : []),
    ];
    return { data: { knowledge_base_id: id, ...binding }, text: lines.join("\n\n") };
  },
};
