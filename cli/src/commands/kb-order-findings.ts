import { CURSOR_OPTION, intOption, listOption, positional, stringOption, type CommandSpec, type Context, type Input } from "../command.js";
import { confirmation, PERSON_CONFIRMS_HELP } from "../confirm-token.js";
import { CavelonError, ExitCode, usageError } from "../errors.js";
import { keyValues, moreHint, table } from "../format.js";
import {
  callKbOrder, callKbOrderResult, judgementHint, kbOrderSupport, type KbOrderSupport, PROFILE_SLUG, preparationHint,
  reprepareHint, requireKbOrder,
} from "../kb-order-support.js";
import { cavelonCommand } from "../printed.js";
import { isUuid } from "../session.js";
import { ACCESS, followRun, START_OPTIONS, startOptions } from "./kb-order-preparation.js";
import { collectionRef, findingCountHelp, findingCounts, operationsOf } from "./kb-orders.js";

interface FindingResult {
  external_ref: string;
  knowledge_base_id: string;
  counts: Record<string, number>;
  findings: Finding[];
  operation_id?: string;
}

interface FindingsPage extends FindingResult {
  total: number;
  next_cursor?: string | null;
  unchecked_since?: string | null;
}

function findingsWarning(since?: string | null) {
  return since ? `Last known findings may be incomplete. Unchecked since ${since}. The instance retries automatically.` : undefined;
}

const REF = { name: "external-ref", description: "The collection's external reference.", required: true };

export const kbOrderFindings: CommandSpec = {
  name: "kb-order findings",
  summary: "Read a page of preparation findings for an ordered collection by external reference.",
  description:
    "Counts cover the visible collection. Total counts matches across all pages. Continue with --cursor.\n" +
    "Check detail.reason_code, detail.reason and detail.reasons. For output_cut_off, review the profile's step limit before retrying.\n" +
    "The instance closes findings when the underlying gap is resolved. Use --state closed to see them.\n" +
    findingCountHelp("counts") + "\nThe instance may refresh and store derived findings during this read.\n" +
    "Requires knowledge_bases.view (API key scope knowledge_bases.order).",
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_findings",
  operations: operationsOf("findings.list"),
  positionals: [REF],
  options: {
    state: { type: "string", value: "<state>", description: "active (default, includes harmless), open, unjudged, acknowledged, harmless, closed or all." },
    kind: { type: "string", value: "<kind>", description: "A finding kind published by the instance, for example reading_incomplete." },
    document: { type: "string", value: "<id>", description: "Manifest document_id or stored_document_id UUID." },
    limit: { type: "string", value: "<n>", description: "Findings per page (default 100, at most 500)." },
    cursor: CURSOR_OPTION,
  },
  examples: ["cavelon kb-order findings AZ-2026-17 --state open --limit 25", "cavelon kb-order findings AZ-2026-17 --document doc-1 --json"],
  async run(ctx, input) {
    const ref = collectionRef(input);
    const limit = intOption(input, "limit", { min: 1, max: 500, fallback: 100 })!;
    const after = stringOption(input, "cursor");
    if (after !== undefined && (!after || [...after].length > 4096)) throw usageError("Use the previous page's next_cursor (up to 4096 characters).");
    const document = stringOption(input, "document")?.trim();
    if (document !== undefined && (!document || [...document].length > 200)) throw usageError("Use a document ID of 1 to 200 characters.");
    const state = stringOption(input, "state") ?? "active";
    const kind = stringOption(input, "kind");
    const support = await requireKbOrder(ctx, "findings.list");
    const { findingFilters } = support;
    if (!findingFilters) {
      throw new CavelonError(ExitCode.failure, {
        code: "operation_unavailable",
        message: "The instance does not publish the state and kind choices for findings.",
        hint: preparationHint(support, ref),
        details: { operation: "findings.list", sent: false },
      });
    }
    if (!findingFilters.state.includes(state)) throw usageError(`Use --state with one of: ${findingFilters.state.join(", ")}.`);
    if (kind !== undefined && !findingFilters.kind.includes(kind)) throw usageError(`Use --kind with one of: ${findingFilters.kind.join(", ")}.`);
    const page = await callKbOrder<FindingsPage>(ctx, "findings.list", {
      params: { external_ref: [ref] }, query: { state, kind, document, after, limit },
    });
    const warning = findingsWarning(page.unchecked_since);
    const summary = keyValues([
      ["External ref", page.external_ref], ["Counts (visible collection)", findingCounts(page.counts)], ["Total matching", page.total],
    ]);
    const columns = ["id", "kind", "category", "document_id", "short_place", "lifecycle", "judgement", "updated_at"];
    const display = page.findings.map(row => ({ ...row, ...findingReasons(row) }));
    const width = 160;
    const rows = findingTable(ctx, display, columns, width);
    const fullText = page.findings.some(row => row.summary && row.summary.length > width) ? "Use --json for full summaries." : "";
    const command = cavelonCommand("kb-order", "findings", ref, "--state", state,
      ...(kind ? ["--kind", kind] : []), ...(document ? ["--document", document] : []), "--limit", String(limit));
    return {
      data: warning ? { ...page, warnings: [warning] } : page,
      text: [warning, summary, rows || (!warning && "No matching findings on this page."), fullText,
        findingCountHelp("counts"), judgementHint(support, ref), reprepareHint(support)].filter(Boolean).join("\n\n") + moreHint(page.next_cursor, command),
    };
  },
};

const SELECTION = {
  "finding-id": { type: "string", multiple: true, value: "<uuid>", description: "Visible finding UUID from kb-order findings. Repeat for 1 to 500 distinct findings." },
  cursor: { ...CURSOR_OPTION, description: "Start selection at this cursor from kb-order findings --state all." },
  confirm: START_OPTIONS.confirm,
} as const;
const REVIEW = "The preview reads up to ten pages of 500 findings. A person confirms the selected IDs, updated_at values and any unchecked_since timestamp.\n" +
  "Review again if a finding changes or the warning appears, changes or clears. Reading requires knowledge_bases.view (API key scope knowledge_bases.order).\n" +
  ACCESS + "\n" + PERSON_CONFIRMS_HELP;
const EXAMPLE_ID = "12345678-1234-4123-8123-123456789abc";

export const kbOrderJudge: CommandSpec = {
  name: "kb-order judge",
  summary: "Preview and confirm a tenant-wide judgement of selected findings. Starts no preparation.",
  description: "Acknowledged findings stay open. Harmless findings leave the open count. Unjudged clears the judgement.\n" + REVIEW,
  readOnly: false,
  mcpTool: "kb_order_judge",
  operations: operationsOf("findings.list", "findings.judge"),
  positionals: [REF, { name: "action", description: "acknowledged, harmless or unjudged.", required: true }],
  options: {
    ...SELECTION,
    note: { type: "string", value: "<text>", description: "Administrator note for acknowledged or harmless, up to 1,000 characters after trimming." },
  },
  examples: [`cavelon kb-order judge AZ-2026-17 acknowledged --finding-id ${EXAMPLE_ID} --note Reviewed`],
  run: (ctx, input) => reviewFindings(ctx, input, false),
};

function reprepareFindingsEffect(upperSummaries: boolean) {
  const extra = "Where supported, a cut-off group or collection summary can get one fresh attempt. Check the step limit first. " +
    "Selecting a group or collection summary can also retry cut-off summaries for unselected groups and the collection, costing extra model calls. " +
    "If a selected group or collection hit the budget, the run can also retry other budget-stopped groups and the collection. ";
  return "The server sets the scope of preparation without judgement at acceptance, and the preview shows no work plan. " +
    "On a current profile, targeted reading repair retries only matching open reading gaps from the selection. " +
    (upperSummaries ? extra : "") +
    "Where supported, a new run can retry reading and summaries stopped by the monthly ingestion budget. " +
    "For a budget stop, first raise the budget or wait for its reset, then explicitly prepare again. " +
    "With a changed profile or when resuming a stopped run, preparation can cover the whole collection, including newly added documents. " +
    "This can spend tenant model budget.";
}

export const kbOrderReprepareFindings: CommandSpec = {
  name: "kb-order reprepare-findings",
  summary: "Preview and confirm a preparation request from selected findings.",
  description: "Available where the instance offers prepare_again. " + reprepareFindingsEffect(true) + "\n" +
    "Matching gaps include failed reading sections and timed-out list windows still open in ready documents. Confirmed results are kept. A new run on a current profile is refused with collection_profile_current if any selected finding is ineligible or the instance lacks targeted repair.\n" +
    "Use kb-order reprepare to preview resuming saved work. From findings, a stopped reading repair is replanned for the selected remaining gaps on its saved target. The server refuses if the collection pin differs from that target. Other stopped runs resume on the saved target and reconcile the document set.\n" +
    "There is no retry key. Check kb-order preparations before retrying.\n" + REVIEW,
  readOnly: false,
  mcpTool: "kb_order_reprepare_findings",
  operations: operationsOf("findings.list", "findings.judge", "preparation", "preparations.list"),
  positionals: [REF],
  options: { ...SELECTION, wait: START_OPTIONS.wait, timeout: START_OPTIONS.timeout },
  examples: [`cavelon kb-order reprepare-findings AZ-2026-17 --finding-id ${EXAMPLE_ID}`],
  run: (ctx, input) => reviewFindings(ctx, input, true),
};

type Finding = {
  id: string;
  updated_at: string;
  lifecycle: string;
  judgement: string;
  kind: string;
  category: string;
  document_id: string;
  stored_document_id?: string | null;
  short_place: string;
  place?: unknown;
  counts?: unknown;
  summary?: string;
  detail?: { level?: unknown; reason_code?: unknown; reason?: unknown; reasons?: unknown } | null;
};

function mayRetryUpperSummaries({ kind, stored_document_id, detail }: Finding) {
  if (kind === "reading_incomplete" || kind === "reading_list_cut") return false;
  // Upper summaries can have a document_id too. Warn unless the stored document is clear.
  if (detail?.level != null && detail.level !== "document") return true;
  return typeof stored_document_id !== "string" || !isUuid(stored_document_id);
}

const namedReason = (value: unknown): value is string => typeof value === "string" && Boolean(value.trim());

// A summary can have several causes. Only the instance can assign a reason_code.
function findingReasons({ detail }: Finding) {
  const { reason_code, reason, reasons } = detail ?? {};
  const names = Array.isArray(reasons) ? reasons.filter(namedReason) : [];
  // Overwrite any unexpected top-level values in the display copy, even when detail is absent.
  return {
    reason_code: namedReason(reason_code) ? reason_code : undefined,
    reason: namedReason(reason) ? reason : undefined,
    reasons: names.length ? names : undefined,
  };
}

const REASON_FIELDS = ["reason_code", "reason", "reasons"] as const;

function reasonList(names: string[] | undefined, width: number) {
  const text = names?.join(", ");
  if (!names || !text || text.length <= width || !names.includes("output_cut_off")) return text;
  // Keep the cut-off visible without changing the order in JSON.
  return ["output_cut_off", ...names.filter(r => r !== "output_cut_off")].join(", ");
}

function findingTable(ctx: Context, rows: Array<ReturnType<typeof findingReasons> & { summary?: string }>, columns: string[], width: number) {
  const terminal = ctx.io.stdout.columns ?? Number(ctx.io.env.COLUMNS);
  const reasonWidth = terminal > 0 ? Math.max(16, Math.min(60, terminal - "  reason_code: ".length)) : 60;
  let clipped = false;
  const cell = (value?: string) => {
    if (!value || value.length <= reasonWidth) return value;
    clipped = true;
    return value.slice(0, reasonWidth - 1) + "…";
  };
  const display = rows.map(row => ({
    ...row, reason_code: cell(row.reason_code), reason: cell(row.reason), reasons: cell(reasonList(row.reasons, reasonWidth)),
  }));
  const fields = REASON_FIELDS.filter(key => display.some(row => row[key]));
  const summary = rows.some(row => row.summary) ? ["summary"] : [];
  let text = table(display, [...columns, ...fields, ...summary], width);
  if (terminal > 0 && fields.length && text.split("\n").some(line => line.length > terminal)) {
    // The table already fills a narrow terminal. Keep each row's causes directly below it.
    const lines = table(display, [...columns, ...summary], width).split("\n");
    display.forEach((row, index) => {
      for (const key of fields) {
        const value = row[key];
        if (value) lines[index + 1] += `\n  ${key}: ${value.replace(/\s+/g, " ")}`;
      }
    });
    text = lines.join("\n");
  }
  return text + (clipped ? "\nUse --json for all reasons." : "");
}

function findingForReview(row: Finding, prepare: boolean) {
  const { id, updated_at, lifecycle, judgement, kind, category, document_id, short_place, place, counts } = row;
  return {
    id, updated_at, lifecycle, judgement, kind, category, document_id, short_place,
    ...(place !== undefined && { place }),
    ...(counts !== undefined && { counts }),
    ...(prepare && row.summary && { summary: row.summary }),
    ...findingReasons(row),
  };
}

/** Keep only the selected evidence and never combine pages from different collections. */
async function readSelection(ctx: Context, ref: string, ids: string[], after?: string, prepare = false) {
  const selected = new Map<string, Finding>();
  const wanted = new Set(ids);
  let kb: string | undefined;
  let unchecked_since: string | null | undefined;
  for (let page = 0; page < 10; page++) {
    const current = await callKbOrder<FindingsPage>(ctx, "findings.list", {
      params: { external_ref: [ref] }, query: { state: "all", limit: 500, after },
    });
    if (current.external_ref !== ref || !isUuid(current.knowledge_base_id) || (kb && kb !== current.knowledge_base_id)) {
      throw new CavelonError(ExitCode.conflict, { code: "finding_changed", message: "The collection changed. Read the findings again." });
    }
    kb = current.knowledge_base_id;
    unchecked_since ??= current.unchecked_since;
    for (const row of current.findings) {
      if (wanted.has(row.id)) selected.set(row.id, row);
    }
    if (selected.size === wanted.size || !current.next_cursor) break;
    after = current.next_cursor;
  }
  const rows = ids.flatMap(id => selected.get(id) ?? []);
  return {
    current: { knowledge_base_id: kb!, findings: rows.map(row => findingForReview(row, prepare)), unchecked_since },
    upperSummaries: prepare && rows.some(mayRetryUpperSummaries),
  };
}

async function judgementOffer(ctx: Context, ref: string, prepare: boolean) {
  const support = await kbOrderSupport(ctx);
  const offer = support.judgement;
  if (offer && (prepare ? offer.prepareAgain : offer.actions.length)) return offer;
  const read = support.operations["findings.list"] ? `Read with ${cavelonCommand("kb-order", "findings", ref)}.` : preparationHint(support, ref);
  throw new CavelonError(ExitCode.failure, {
    code: "operation_unavailable",
    message: `The instance does not publish ${prepare ? "prepare_again with preparation status" : "judgement of visible finding versions"}.`,
    hint: prepare ? reprepareHint(support) : read,
    details: { operation: "findings.judge", sent: false },
  });
}

function selectionInput(input: Input, prepare: boolean, offer: NonNullable<KbOrderSupport["judgement"]>) {
  const action = prepare ? "prepare_again" : positional(input, "action")!;
  if (!prepare && !offer.actions.includes(action)) throw usageError(`Use one of: ${offer.actions.join(", ")}.`);
  const note = stringOption(input, "note")?.trim();
  if (note && (action === "unjudged" || [...note].length > offer.noteLimit)) {
    throw usageError(`Use a note only for acknowledged or harmless, up to ${offer.noteLimit} characters after trimming.`);
  }
  const ids = listOption(input, "finding-id").map(id => id.toLowerCase());
  if (ids.length < offer.min || ids.length > offer.max || !ids.every(isUuid) || new Set(ids).size !== ids.length) {
    throw usageError(`Use --finding-id for ${offer.min} to ${offer.max} distinct finding UUIDs.`);
  }
  const cursor = stringOption(input, "cursor");
  if (cursor !== undefined && (!cursor || [...cursor].length > 4096)) throw usageError("Use the next_cursor from findings --state all.");
  return { action, note, ids, cursor };
}

function selectedVersions(current: Awaited<ReturnType<typeof readSelection>>["current"], count: number, list: string) {
  const { findings } = current;
  const missing = findings.length !== count;
  const inactive = findings.some(f => f.lifecycle === "closed") ? "finding_closed" : "finding_changed";
  if (missing || findings.some(f => f.lifecycle !== "active" || typeof f.updated_at !== "string" || !f.updated_at.trim())) {
    throw new CavelonError(ExitCode.conflict, {
      code: missing ? "finding_not_found" : inactive,
      message: missing ? "Some selected IDs were not visible within ten pages." : "Only active findings with updated_at can be selected.",
      hint: [findingsWarning(current.unchecked_since), `Review ${list}. For later pages, select with the corresponding cursor.`].filter(Boolean).join(" "),
      details: { current, sent: false },
    });
  }
  return Object.fromEntries(findings.map(f => [f.id, f.updated_at]));
}

// The findings page has no profile slug. Resolve it before approval so the accepted run can be followed.
async function statusProfile(ctx: Context, ref: string) {
  const page = await callKbOrder<{ profile_slug: string }>(ctx, "preparation", { params: { external_ref: [ref] }, query: { limit: 1 } });
  const slug = page.profile_slug;
  if (!slug || !PROFILE_SLUG.test(slug)) throw new CavelonError(ExitCode.failure, {
    code: "preparation_response_invalid", message: "Cannot follow preparation without a valid profile slug.", details: { sent: false },
  });
  return slug;
}

function judgementEffect(action: string, note?: string) {
  const message = `Set the tenant-wide judgement to ${action}. No preparation will start.`;
  return note ? `${message} Note: ${JSON.stringify(note)}` : message;
}

async function reviewFindings(ctx: Context, input: Input, prepare: boolean) {
  const ref = collectionRef(input);
  const offer = await judgementOffer(ctx, ref, prepare);
  const { action, note, ids, cursor } = selectionInput(input, prepare, offer);
  const list = cavelonCommand("kb-order", "findings", ref, "--state", "all");
  const wait = prepare ? startOptions(ctx, input).wait : 0;
  const read = () => readSelection(ctx, ref, ids, cursor, prepare);
  const { current, upperSummaries } = await read();
  const { findings, knowledge_base_id: kb } = current;
  const expected_updated_at = selectedVersions(current, ids.length, list);
  const slug = prepare ? await statusProfile(ctx, ref) : undefined;
  const body = { action, finding_ids: ids, expected_updated_at, ...(note && { note }) };
  // The first failed check can change without any finding version changing. It belongs to approval only.
  const change = { external_ref: ref, knowledge_base_id: kb, slug, ...body, unchecked_since: current.unchecked_since ?? undefined };
  const effect = prepare ? reprepareFindingsEffect(upperSummaries) : judgementEffect(action, note);
  const warning = findingsWarning(current.unchecked_since);
  const what = [warning, `${ref} (${kb}). ${effect}`].filter(Boolean).join(" ");
  const command = prepare ? "reprepare-findings" : "judge";
  const words = ["kb-order", command, ref, ...(prepare ? [] : [action]), ...ids.flatMap(id => ["--finding-id", id]),
    ...(cursor ? [`--cursor=${cursor}`] : []), ...(note ? [`--note=${note}`] : []), "--confirm"];
  const gate = await confirmation(ctx, input, prepare ? "kb_order_reprepare_findings" : "kb_order_judge", change, {
    person: { what: `${what} Selected versions: ${JSON.stringify(expected_updated_at)}`, words, requireToken: true },
  });
  if (!gate.confirmed) {
    const confirm = gate.confirm(cavelonCommand(...words));
    const columns = ["id", "kind", "category", "document_id", "short_place", "judgement", "updated_at"];
    return {
      data: { ...change, findings, unchecked_since: current.unchecked_since, ...(warning && { warnings: [warning] }),
        effect, sent: false, changed: false, confirm, ...gate.fields },
      text: [what, findingTable(ctx, findings, columns, prepare ? 160 : 60), gate.where, gate.mismatch,
        `Nothing was changed. Confirm with: ${confirm}`].filter(Boolean).join("\n"),
      exitCode: gate.exitCode,
    };
  }
  const response = await submitFindings(ctx, ref, body, read, list);
  return findingOutcome(ctx, response, change, wait);
}

async function submitFindings(
  ctx: Context, ref: string, body: Record<string, unknown>, read: () => ReturnType<typeof readSelection>, list: string,
) {
  try {
    return await callKbOrderResult(ctx, "findings.judge", { params: { external_ref: [ref] }, body });
  } catch (error) {
    if (!(error instanceof CavelonError) || error.status !== 409) throw error;
    const reason = (error.details as { reason_code?: string })?.reason_code ?? error.code;
    if (reason !== "finding_changed" && reason !== "finding_closed") throw error;
    const latest = await read().catch(() => undefined);
    throw new CavelonError(ExitCode.conflict, {
      code: error.code, message: error.message, status: 409,
      hint: `Review ${list} and present a fresh preview for approval. Do not retry automatically.`,
      details: { reason_code: reason, current: latest?.current },
    });
  }
}

async function findingOutcome(
  ctx: Context, response: Awaited<ReturnType<typeof submitFindings>>,
  change: { action: string; external_ref: string; knowledge_base_id: string; slug?: string }, wait: number,
) {
  const { action, external_ref: ref, knowledge_base_id: kb, slug } = change;
  const prepare = action === "prepare_again";
  const result = response.data as FindingResult;
  if (response.status !== (prepare ? 202 : 200) || result?.knowledge_base_id !== kb || result.external_ref !== ref ||
      !Array.isArray(result.findings) || !result.counts || (!prepare && result.operation_id !== undefined)) {
    throw new CavelonError(ExitCode.failure, {
      code: "preparation_response_invalid", message: "Unexpected judgement response. Check findings and preparation status before retrying.",
    });
  }
  const data = { ...result, action, sent: true, changed: true };
  if (!slug) return {
    data, text: [`Saved the judgement for ${result.findings.length} finding(s).`, findingCounts(result.counts), table(result.findings, ["id", "judgement", "updated_at"])].join("\n"),
  };
  if (!result.operation_id || !isUuid(result.operation_id)) {
    const next = `Accepted without a usable operation_id. Check ${ref} with ${cavelonCommand("kb-order", "preparations", slug)} before retrying.`;
    return { data: { ...data, slug, next }, text: next, exitCode: ExitCode.needsAction };
  }
  const status = await followRun(ctx, slug, kb, result.operation_id, wait);
  return {
    data: { ...data, slug, ...status.data },
    text: `Accepted preparation ${result.operation_id} for ${ref} without judgement.\n${status.text}`,
    exitCode: status.exitCode,
  };
}
