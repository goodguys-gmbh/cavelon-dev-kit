import { confirmation, PERSON_CONFIRMS_HELP } from "../confirm-token.js";
import { idempotencyKey, stableKey, UUID_KEY_OPTION, withRetryKey } from "../features.js";
import { canonical } from "../package-format.js";
import { timeoutMs } from "./async.js";
import { boolOption, type Context, CURSOR_OPTION, intOption, pageOf, positional, stringOption, type CommandSpec, type Input } from "../command.js";
import { CavelonError, ExitCode, usageError } from "../errors.js";
import { keyValues, moreHint, table } from "../format.js";
import { callKbOrder, callKbOrderResult, kbOrderSupport, type KbOrderProfileDocument, preparationHint, PROFILE_SLUG, reprepareHint, requireKbOrder } from "../kb-order-support.js";
import { cavelonCommand } from "../printed.js";
import { isUuid } from "../session.js";
import { operationsOf, pointerCounts } from "./kb-orders.js";

export const SLUG = { name: "slug", description: "The profile slug from kb-order profiles.", required: true };
export const ACCESS = "Requires settings.manage (API key scope admin).";
const REVIEW = "Where supported, kb-order reprepare previews one start or resume.";
export const PREPARATION_WAIT_LIMIT = "Local wait limit reached. Follow the accepted preparation's status.";
const LIST_HELP = "The instance returns the whole list. The kit pages it locally. Continue with --cursor. " + ACCESS;
export const LIST_OPTIONS = {
  limit: { type: "string", value: "<n>", description: "Collections per page (default 25, at most 100)." },
  cursor: CURSOR_OPTION,
} as const;

export function profileSlug(input: Input): string {
  const slug = positional(input, "slug")!;
  if (!PROFILE_SLUG.test(slug)) throw usageError("Use a profile slug from kb-order profiles.");
  return slug;
}

export function listInput(input: Input) {
  const slug = profileSlug(input);
  const limit = intOption(input, "limit", { min: 1, max: 100, fallback: 25 })!;
  const cursor = stringOption(input, "cursor");
  if (cursor !== undefined && (!/^\d+$/.test(cursor) || !Number.isSafeInteger(Number(cursor)))) {
    throw usageError("Use the numeric next_cursor from the previous page.");
  }
  return { slug, limit, cursor };
}

interface Collection {
  external_ref: string;
  card?: Record<string, unknown> | null;
  knowledge_base_id: string;
  documents: number;
  pages: number;
  profile_comparison: string;
  open_findings?: number;
  findings?: Record<string, number>;
}

interface Overview {
  profile_slug: string;
  collection_count: number;
  documents_total: number;
  open_findings?: number;
  collections: Collection[];
}

export const kbOrderCollections: CommandSpec = {
  name: "kb-order collections",
  summary: "List a profile's collections with document and page counts, profile comparison and finding counts.",
  description:
    "Totals cover the whole profile. The instance may refresh and store derived findings during this read.\n" +
    "Check run status separately with kb-order preparations. " + REVIEW + "\n" + LIST_HELP,
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_collections",
  operations: operationsOf("profile.collections"),
  positionals: [SLUG],
  options: {
    ...LIST_OPTIONS,
    "card-for": { type: "string", value: "<external-ref>", description: "Include the overview card for a wholly readable collection. An empty string selects the initial collection." },
  },
  examples: ["cavelon kb-order collections court-files --limit 10"],
  async run(ctx, input) {
    const { slug, limit, cursor } = listInput(input);
    const ref = stringOption(input, "card-for");
    const overview = await callKbOrder<Overview>(ctx, "profile.collections", {
      params: { slug: [slug] }, query: { card_for: ref }, fields: ref === undefined ? [] : ["card_for"],
    });
    // The server selects a card before local pagination. Keep it even if its row is on another page.
    const selected = overview.collections.find(c => c.card);
    const card = selected ? { ...selected.card, external_ref: selected.external_ref } : undefined;
    const cardText = card ? "Collection card\n" + keyValues(Object.entries(card)) : ref !== undefined ? "No collection card returned." : "";
    const { items, next_cursor } = pageOf(overview.collections, limit, cursor);
    const totals = keyValues([
      ["Profile", overview.profile_slug], ["Collections", overview.collection_count],
      ["Documents", overview.documents_total], ["Open findings", overview.open_findings],
    ]);
    const rows = items.map((item) => ({
      ...item,
      findings: item.findings && Object.entries(item.findings).filter(([, n]) => n > 0).map(([key, n]) => `${key} ${n}`).join(", "),
    }));
    const columns = ["external_ref", "knowledge_base_id", "documents", "pages", "profile_comparison"];
    if (items.some((item) => item.open_findings !== undefined)) columns.push("open_findings");
    if (items.some((item) => item.findings)) columns.push("findings");
    const review = items.some((item) => ["older", "preparing", "stopped"].includes(item.profile_comparison)) ? reprepareHint(await kbOrderSupport(ctx), slug) : "";
    return {
      data: { ...overview, collections: items, ...(card && { card }), next_cursor, ...(review && { next: review }) },
      text: [totals, cardText, table(rows, columns, 60, ["external_ref", "findings"]) || "No collections on this page.", review].filter(Boolean).join("\n\n") +
        moreHint(next_cursor, cavelonCommand("kb-order", "collections", slug, "--limit", String(limit), ...(ref === undefined ? [] : ["--card-for", ref]))),
    };
  },
};

interface Status {
  id: string;
  status: string;
  step?: string;
  reason?: { code: string; message: string; count: number } | null;
}

export interface PreparationProgress extends Status {
  search_pointers?: unknown;
  skipped_documents?: number;
  started_at: string;
  first_step: string;
  step: string;
  documents: number;
  completed_documents_by_step: Record<string, number>;
}

export interface Preparation {
  external_ref: string;
  knowledge_base_id: string;
  changed_steps: string[];
  progress?: PreparationProgress | null;
  batch?: Status | null;
}

export function interruptedByOrder(run?: Status | null) {
  return run?.reason?.code === "superseded_by_source_order" && (run.status === "stopping" || run.status === "stopped");
}

// Progress includes the live catalog message and hint. The code alone predates automatic continuation.
function interruptionNote(message?: string) {
  switch (message) {
    case "A source order took priority. The preparation continues by itself after the order ends.":
      return "Preparation continues automatically under a new run ID. Follow the collection and check the new reason if it stays stopped.";
    case "A source order took priority. Resume after it finishes.":
      return "After the order ends, preview a manual resume and get approval.";
    default:
      return "Follow the collection after the order ends. Supporting instances continue automatically under a new run ID. On older instances, preview a manual resume.";
  }
}

// The worker keeps the same running ID across metadata slices. The API does
// not say whether this particular run has crossed the admission deadline.
export function preparationNote(run?: Status | null) {
  if (interruptedByOrder(run)) return interruptionNote(run?.reason?.message);
  if (run?.status === "running" && run.step === "metadata") {
    return "After 45 minutes, metadata extraction can continue automatically from saved work on supporting instances if it made progress or is waiting for capacity. Keep following this run ID.";
  }
  if (run?.status !== "stopped") return undefined;
  switch (run.reason?.code) {
    case "time_limit": return "Metadata extraction reached its time limit without automatic continuation. Preview a resume from saved progress.";
    case "cleanup_incomplete": return "Wait for cleanup storage to become available before previewing a resume.";
    case "acl_reconciliation_pending": return "Wait for document permissions to finish updating before previewing a resume.";
    default: return undefined;
  }
}

export function statusLine(label: "Batch" | "Run" | "Previous run", run: Status): string {
  const { id, status, reason } = run;
  // A batch can retain the old catalog hint across an upgrade. Only live progress tells us how to continue.
  if (label === "Batch" && interruptedByOrder(run)) return `Batch ${id} ${status} — ${reason?.code}. Check current collection progress.`;
  const affected = reason?.count ? ` (${reason.count} affected documents)` : "";
  const note = preparationNote(run);
  const message = reason ? ` — ${reason.code}${affected}${reason.message ? " " + reason.message : ""}` : "";
  const line = `${label} ${id} ${status}${message}`;
  if (status !== "stopped" || interruptedByOrder(run)) return note ? `${line} ${note}` : line;
  // Current stop messages already include the catalog hint.
  if (note && reason?.message) return line;
  return `${line} ${note ?? "Review the interrupted step in Admin before previewing a resume."}`;
}

export function preparationProgress(run?: PreparationProgress | null): string {
  if (!run) return "";
  const pointers = pointerCounts(run.search_pointers);
  const counts = Object.entries(run.completed_documents_by_step ?? {}).map(([step, count]) => `${step} ${count}/${run.documents}`);
  return [
    statusLine("Run", run),
    pointers ? `Reading pointers: ${pointers}` : "",
    `Started ${run.started_at} at ${run.first_step}, current step ${run.step}`,
    run.skipped_documents ? `Skipped documents: ${run.skipped_documents}` : "",
    counts.length ? `Completed documents by step: ${counts.join(", ")}` : "",
  ].filter(Boolean).join("\n");
}

export function cancelHint(slug: string, batchId: string): string {
  return `Preview cancellation of waiting collections with ${cavelonCommand("kb-order", "cancel-batch", slug, batchId)}. Running steps continue.`;
}

function statusFilter(input: Input) {
  const operationId = stringOption(input, "operation-id")?.toLowerCase();
  const batchId = stringOption(input, "batch-id")?.toLowerCase();
  if (batchId !== undefined && (operationId !== undefined || !isUuid(batchId))) throw usageError("Use a batch UUID or a run UUID, never both.");
  if (operationId !== undefined && !isUuid(operationId)) throw usageError("Use the preparation run UUID returned at acceptance.");
  const flags: string[] = [];
  if (batchId) flags.push("--batch-id", batchId);
  if (operationId) flags.push("--operation-id", operationId);
  const label = batchId ? `Batch ${batchId}` : `Run ${operationId}`;
  const missing = flags.length ? `${label} is not visible on this page.` : "No preparations on this page.";
  const matches = (row: Preparation) => (!batchId || row.batch?.id === batchId) && (!operationId || row.progress?.id === operationId);
  return { operationId, batchId, flags, missing, matches };
}

export const kbOrderPreparations: CommandSpec = {
  name: "kb-order preparations",
  summary: "List profile differences, preparation runs, batches and reasons for stops or refusals.",
  description: "Includes collections with run or batch history even when no steps differ. " +
    "Follow running metadata extraction under the same ID across automatic continuations. " + REVIEW + "\n" + LIST_HELP,
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_preparations",
  operations: operationsOf("preparations.list"),
  positionals: [SLUG],
  options: {
    ...LIST_OPTIONS,
    "batch-id": { type: "string", value: "<uuid>", description: "Show only members still visible for this batch ID." },
    "operation-id": { type: "string", value: "<uuid>", description: "Show only the accepted run with this ID if still visible." },
  },
  examples: ["cavelon kb-order preparations court-files --json"],
  async run(ctx, input) {
    const { slug, limit, cursor } = listInput(input);
    const { operationId, batchId, flags, missing, matches } = statusFilter(input);
    const rows = await callKbOrder<Preparation[]>(ctx, "preparations.list", { params: { slug: [slug] } });
    const matching = rows.filter(matches);
    const page = pageOf(matching, limit, cursor);
    if (operationId && !matching.length) {
      const next = `Check the collection for a newer run with ${cavelonCommand("kb-order", "preparations", slug)}.`;
      return { data: { profile_slug: slug, ...page, next }, text: `${missing} ${next}` };
    }
    const support = await kbOrderSupport(ctx);
    const runningOnly = matching.length > 0 && matching.every(row => row.progress?.status === "running" && row.batch?.status !== "queued");
    const interrupted = page.items.some(row => interruptedByOrder(row.progress ?? row.batch));
    const review = runningOnly ? "Check progress again with kb-order preparations." : [
      interrupted && `Follow the affected collections with ${cavelonCommand("kb-order", "preparations", slug)}. Check the latest stop reason.`,
      !interrupted && matching.some(row => row.batch?.status === "stopped" || row.progress?.status === "stopped") && "Review the stopped step in Admin before resuming.",
      !interrupted && reprepareHint(support, slug),
      !interrupted && !operationId && !batchId && support.batchPreparation && matching.some(row => row.changed_steps.length) &&
        `Preview all differences with ${cavelonCommand("kb-order", "reprepare-batch", slug)}.`,
      batchId && support.operations["preparations.cancel"] && matching.some(row => row.batch?.status === "queued") &&
        cancelHint(slug, batchId),
    ].filter(Boolean).join(" ");
    const entries = page.items.map((row) => [
      `${row.external_ref} (${row.knowledge_base_id})`,
      `Changed steps: ${row.changed_steps.join(", ") || "none"}`,
      preparationProgress(row.progress),
      row.batch && statusLine("Batch", row.batch),
    ].filter(Boolean).join("\n"));
    return {
      data: {
        profile_slug: slug, ...page,
        items: page.items.map(row => ({
          ...row, preparation_note: preparationNote(row.progress) ?? (interruptedByOrder(row.batch) ? undefined : preparationNote(row.batch)),
        })),
        ...(entries.length > 0 && { next: review }),
      },
      text: (`Profile ${slug}, ${page.total} collections with differences or preparation history\n\n` +
        (entries.length ? [...entries, review].join("\n\n") : missing)) +
        moreHint(page.next_cursor, cavelonCommand("kb-order", "preparations", slug, ...flags, "--limit", String(limit))),
    };
  },
};

interface AffectedDocuments {
  count: number;
  documents: Array<{ id: string; name: string }>;
  next_cursor: string | null;
}

export const kbOrderAffectedDocuments: CommandSpec = {
  name: "kb-order affected-documents",
  summary: "Recheck which documents block preparation of one collection.",
  description: "Each page checks current inputs again. Continue with --cursor. Review blockers in Admin. " + ACCESS,
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_affected_documents",
  operations: operationsOf("preparations.affected"),
  positionals: [SLUG, { name: "knowledge-base-id", description: "The collection UUID from kb-order collections.", required: true }],
  options: {
    limit: { type: "string", value: "<n>", description: "Documents per page (default 25, at most 100)." },
    cursor: CURSOR_OPTION,
  },
  examples: ["cavelon kb-order affected-documents court-files 12345678-1234-4123-8123-123456789abc"],
  async run(ctx, input) {
    const slug = profileSlug(input);
    const id = positional(input, "knowledge-base-id")!;
    if (!isUuid(id)) throw usageError("Use the knowledge base UUID from kb-order collections.");
    const after = stringOption(input, "cursor");
    if (after !== undefined && !isUuid(after)) throw usageError("Use the previous page's next_cursor UUID.");
    const limit = intOption(input, "limit", { min: 1, max: 100, fallback: 25 })!;
    const page = await callKbOrder<AffectedDocuments>(ctx, "preparations.affected", {
      params: { slug: [slug], knowledge_base_id: [id] }, query: { after, limit },
    });
    return {
      data: page,
      text: [`Affected documents: ${page.count}`, table(page.documents, ["id", "name"]), page.count ? "Review blockers in Admin." : ""]
        .filter(Boolean).join("\n") + moreHint(page.next_cursor, cavelonCommand("kb-order", "affected-documents", slug, id, "--limit", String(limit))),
    };
  },
};

export interface Plan extends Preparation {
  target: string;
  first_step: string | null;
  steps: string[];
  refusal: Status["reason"];
  cost: {
    documents: number;
    pages: number | null;
    documents_with_pages: number;
    tokens: number | null;
    duration_ms: number | null;
    token_basis: string;
    duration_basis: string;
  };
}

export async function previewPreparation(ctx: Context, slug: string, selection: { knowledge_base_id: string } | Record<string, never>) {
  const params = { slug: [slug] };
  const response = await callKbOrderResult(ctx, "preparations.start", { params, body: selection, confirmation: false });
  const result = response.data as { confirmation: string; collections: Plan[] };
  const plans = result?.collections;
  const id = selection.knowledge_base_id;
  if (response.status !== 200 || !Array.isArray(plans) ||
      typeof result.confirmation !== "string" || !/^[a-f0-9]{64}$/.test(result.confirmation) ||
      (id && (plans.length !== 1 || plans[0]?.knowledge_base_id !== id)) ||
      plans.some(plan => !plan || !isUuid(plan.knowledge_base_id) || !plan.target || !plan.cost ||
        !Number.isSafeInteger(plan.cost.documents) || !Array.isArray(plan.changed_steps) || (!id && !plan.changed_steps.length) ||
        !Array.isArray(plan.steps) || (!plan.refusal && (!plan.first_step || plan.steps[0] !== plan.first_step))) ||
      new Set(plans.map(plan => plan.knowledge_base_id.toLowerCase())).size !== plans.length) {
    throw new CavelonError(ExitCode.failure, { code: "preparation_response_invalid", message: "Expected a preview for the requested selection. Check its status before continuing." });
  }
  const { version } = await callKbOrder<KbOrderProfileDocument>(ctx, "profile.read", { params });
  if (!version) throw new CavelonError(ExitCode.failure, { code: "preparation_response_invalid", message: "Cannot confirm without a profile version." });
  return { slug, profile_version: version, confirmation: result.confirmation, collections: plans };
}

async function previewOne(ctx: Context, slug: string, id: string) {
  const result = await previewPreparation(ctx, slug, { knowledge_base_id: id });
  const plan = result.collections[0]!;
  const change = {
    slug, knowledge_base_id: id, profile_version: result.profile_version, confirmation: result.confirmation,
    target: plan.target, first_step: plan.first_step, steps: plan.steps, changed_steps: plan.changed_steps,
    external_ref: plan.external_ref, cost: plan.cost, refusal: plan.refusal,
    previous_run: plan.progress?.id, previous_status: plan.progress?.status,
  };
  return { plan, change };
}

export async function pollPreparations(ctx: Context, slug: string, wait: number, done: (rows: Preparation[]) => boolean) {
  const deadline = ctx.io.now().getTime() + wait;
  let rows: Preparation[] = [];
  let unavailable = false;
  do {
    try {
      const current = await callKbOrder<Preparation[]>(ctx, "preparations.list", {
        params: { slug: [slug] }, ...(wait && { timeoutMs: Math.max(1, deadline - ctx.io.now().getTime()) }),
      });
      if (!Array.isArray(current) || current.some(row => !row || !isUuid(row.knowledge_base_id))) {
        throw new CavelonError(ExitCode.failure, { code: "preparation_response_invalid", message: "Expected preparation status by collection." });
      }
      rows = current;
    } catch (error) {
      // The write already succeeded. Preserve the accepted ID even if the status read fails.
      unavailable = true;
      ctx.warn(`Could not read the accepted preparation's status. ${error instanceof CavelonError ? error.hint ?? error.message : ""}`);
      break;
    }
    if (!wait || done(rows)) break;
    await ctx.io.sleep(Math.min(1000, Math.max(0, deadline - ctx.io.now().getTime())));
  } while (ctx.io.now().getTime() < deadline);
  const timedOut = wait > 0 && !done(rows) && ctx.io.now().getTime() >= deadline;
  return { rows, timedOut, unavailable };
}

export async function followRun(ctx: Context, slug: string, id: string, operationId: string, wait: number) {
  // Only the latest run is visible. A new source order or resume can supersede ours.
  const find = (rows: Preparation[]) => rows.find(row => row.knowledge_base_id === id);
  const { rows, timedOut, unavailable } = await pollPreparations(ctx, slug, wait, current => {
    const progress = find(current)?.progress;
    return !!progress && (progress.status === "completed" || progress.status === "stopped" || progress.id !== operationId);
  });
  const run = find(rows);
  const replaced = run?.progress && run.progress.id !== operationId;
  const progress = replaced ? null : run?.progress;
  const stopped = progress?.status === "stopped";
  const next = run && (replaced || interruptedByOrder(progress)) ? `Follow the collection with ${cavelonCommand("kb-order", "preparation", run.external_ref)}.`
    : stopped && run ? `Review the stop reason and check ${cavelonCommand("kb-order", "status", run.external_ref)} and ${cavelonCommand("kb-order", "findings", run.external_ref)} before previewing a resume.`
    : progress?.status === "completed" ? undefined : `Check run ${operationId} with ${cavelonCommand("kb-order", "preparations", slug, "--operation-id", operationId)}.`;
  return {
    data: { operation_id: operationId, progress: progress ?? null, preparation_note: preparationNote(progress), timed_out: timedOut, next },
    text: [preparationProgress(progress) || "No matching progress available.", timedOut && PREPARATION_WAIT_LIMIT, next].filter(Boolean).join("\n"),
    exitCode: timedOut ? ExitCode.timeout : stopped || unavailable || replaced ? ExitCode.needsAction : ExitCode.ok,
  };
}

export const START_OPTIONS = {
  "idempotency-key": UUID_KEY_OPTION,
  confirm: { type: "string", value: "<token>", mcpToken: true, description: "Confirm the exact preview with its token, including in a personal terminal." },
  wait: { type: "boolean", cliOnly: true, description: "Poll this run until completion, stop or timeout." },
  timeout: { type: "string", cliOnly: true, value: "<duration>", description: "Limit local polling (default 90s, maximum 1h). The server keeps working. Follow the accepted ID with kb-order preparations." },
} as const;

export function startOptions(ctx: Context, input: Input) {
  const timeout = stringOption(input, "timeout");
  const wait = boolOption(input, "wait") ? timeoutMs(ctx, timeout) : 0;
  if (wait > 3600000 || (timeout !== undefined && !wait)) throw usageError("Use --timeout with --wait and a duration from 1ms to 1h.");
  const given = stringOption(input, "idempotency-key") === undefined ? undefined : idempotencyKey(input);
  return { wait, given };
}

export async function acceptPreparation(
  ctx: Context, slug: string, key: string, body: { knowledge_base_id?: string; confirmation: string },
  preview: string, refresh: () => Promise<unknown>,
) {
  let answer;
  try {
    answer = await callKbOrderResult(ctx, "preparations.start", {
      params: { slug: [slug] }, headers: { "Idempotency-Key": key },
      body,
    });
  } catch (error) {
    if (!(error instanceof CavelonError) || error.status !== 409) throw withRetryKey(error, key);
    const current = await refresh().catch(() => undefined);
    throw new CavelonError(ExitCode.conflict, {
      code: error.code, message: error.message, status: 409,
      hint: `${error.hint ?? ""} Check ${cavelonCommand("kb-order", "preparations", slug)} and review a new preview with ${preview}.`.trim(),
      details: { refusal: error.details, current, idempotency_key: key },
    });
  }
  const operationId = (answer.data as { id?: string })?.id;
  if (answer.status !== 202 || !operationId || !isUuid(operationId)) throw new CavelonError(ExitCode.failure, {
    code: "preparation_response_invalid", message: "Expected an accepted preparation ID. Check progress before retrying.",
    details: { idempotency_key: key },
  });
  const replayed = answer.headers?.get("idempotent-replayed") === "true";
  return { operationId, replayed };
}

export const kbOrderReprepare: CommandSpec = {
  name: "kb-order reprepare",
  summary: "Preview, start or resume preparation of one ordered collection (a person confirms).",
  description:
    "Use the profile slug and collection UUID from kb-order collections. A stopped run keeps its accepted target.\n" +
    "Review the steps and historical costs. Reuse the preview token and Idempotency-Key for this exact change.\n" +
    "A bare --confirm cannot start work. A changed plan requires a fresh review. Check progress with kb-order preparations.\n" +
    "The change is tenant-wide and can spend model budget. A person confirms even in YOLO mode. " + ACCESS + "\n" + PERSON_CONFIRMS_HELP,
  readOnly: false,
  mcpTool: "kb_order_reprepare",
  operations: operationsOf("preparations.start", "profile.read", "preparations.list"),
  positionals: [SLUG, { name: "knowledge-base-id", description: "The collection UUID from kb-order collections.", required: true }],
  options: START_OPTIONS,
  examples: ["cavelon kb-order reprepare court-files 12345678-1234-4123-8123-123456789abc --json"],
  async run(ctx, input) {
    const slug = profileSlug(input);
    const id = positional(input, "knowledge-base-id")!.toLowerCase();
    if (!isUuid(id)) throw usageError("Use the knowledge base UUID from kb-order collections.");
    const { given, wait } = startOptions(ctx, input);
    const support = await requireKbOrder(ctx, "preparations.start");
    if (!support.singlePreparation) throw new CavelonError(ExitCode.failure, {
      code: "operation_unavailable", message: "This instance does not publish the complete single-collection preparation contract.",
      hint: preparationHint(support), details: { sent: false },
    });

    const { plan, change } = await previewOne(ctx, slug, id);
    const { cost, refusal } = plan;
    const resume = plan.progress?.status === "stopped";
    const what = [
      `Would ${resume ? "resume" : "prepare"} ${plan.external_ref} (${id}) under ${slug}, current profile version ${change.profile_version}.`,
      `${resume ? "Previously accepted target" : "Target"} ${plan.target}. Steps: ${plan.steps.join(", ") || "none"}.`,
      `${cost.documents} documents, ${cost.pages ?? "unknown"} pages (recorded for ${cost.documents_with_pages} documents). This can spend tenant model budget.`,
    ].join(" ");
    const lines = [
      what, `Changed steps: ${plan.changed_steps.join(", ") || "none"}`,
      `Previous usage: ${cost.tokens ?? "unknown"} tokens, ${cost.duration_ms ?? "unknown"} ms. ${cost.token_basis}. ${cost.duration_basis}`,
      preparationProgress(plan.progress),
    ];
    const preview = { slug, knowledge_base_id: id, profile_version: change.profile_version, plan, resume, preparation_note: preparationNote(plan.progress), changed: false, sent: false };
    if (refusal) {
      ctx.changePreview = {};
      const next = refusal.count && support.operations["preparations.affected"]
        ? cavelonCommand("kb-order", "affected-documents", slug, id) : cavelonCommand("kb-order", "preparations", slug);
      return {
        data: { ...preview, next },
        text: [...lines, `Blocked: ${refusal.code} — ${refusal.message}`, next].filter(Boolean).join("\n"),
        exitCode: input.options.confirm ? ExitCode.conflict : ExitCode.needsAction,
      };
    }
    // A resume is a new attempt even when its server confirmation matches the original start.
    const key = given ?? stableKey(canonical(change));
    const words = ["kb-order", "reprepare", slug, id, "--idempotency-key", key, "--confirm"];
    const gate = await confirmation(ctx, input, "kb_order_reprepare", { ...change, idempotency_key: key }, {
      person: { what, words, requireToken: true },
      replay: { options: { "idempotency-key": key } },
    });
    if (!gate.confirmed) {
      const confirm = gate.confirm(cavelonCommand(...words));
      return {
        data: { ...preview, idempotency_key: key, confirm, ...gate.fields },
        text: [...lines, gate.where, gate.mismatch, `Nothing was changed. Confirm with: ${confirm}`].filter(Boolean).join("\n"),
        exitCode: gate.exitCode,
      };
    }

    // The server binds target and first step, but the scope may have changed during the person's dialog.
    const fresh = await previewOne(ctx, slug, id);
    if (canonical(fresh.change) !== canonical(change)) throw new CavelonError(ExitCode.conflict, {
      code: "preparation_profile_changed", message: "The preparation changed during approval. Nothing was started.",
      hint: `Review a new preview with ${cavelonCommand("kb-order", "reprepare", slug, id)}.`, details: { plan: fresh.plan, profile_version: fresh.change.profile_version, sent: false },
    });
    const { operationId, replayed } = await acceptPreparation(ctx, slug, key, { knowledge_base_id: id, confirmation: change.confirmation },
      cavelonCommand("kb-order", "reprepare", slug, id), async () => {
        const current = await previewOne(ctx, slug, id);
        return { plan: current.plan, profile_version: current.change.profile_version };
      });
    const result = await followRun(ctx, slug, id, operationId, wait);
    return {
      data: { slug, knowledge_base_id: id, resume, idempotency_key: key, replayed, sent: true, changed: !replayed, ...result.data },
      text: `${replayed ? "Previously accepted" : "Accepted"} preparation ${operationId} for ${id}. Idempotency-Key: ${key}\n${result.text}`,
      exitCode: result.exitCode,
    };
  },
};
