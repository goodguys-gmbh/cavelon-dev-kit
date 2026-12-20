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
import { operationsOf } from "./kb-orders.js";

const SLUG = { name: "slug", description: "The profile slug from kb-order profiles.", required: true };
const ACCESS = "Requires settings.manage (API key scope admin).";
const REVIEW = "Where supported, kb-order reprepare previews one start or resume.";
const LIST_HELP = "The instance returns the whole list. The kit pages it locally. Continue with --cursor. " + ACCESS;
const LIST_OPTIONS = {
  limit: { type: "string", value: "<n>", description: "Collections per page (default 25, at most 100)." },
  cursor: CURSOR_OPTION,
} as const;

function profileSlug(input: Input): string {
  const slug = positional(input, "slug")!;
  if (!PROFILE_SLUG.test(slug)) throw usageError("Use a profile slug from kb-order profiles.");
  return slug;
}

function listInput(input: Input) {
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
  options: LIST_OPTIONS,
  examples: ["cavelon kb-order collections court-files --limit 10"],
  async run(ctx, input) {
    const { slug, limit, cursor } = listInput(input);
    const overview = await callKbOrder<Overview>(ctx, "profile.collections", { params: { slug: [slug] } });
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
      data: { ...overview, collections: items, next_cursor, ...(review && { next: review }) },
      text: [totals, table(rows, columns, 60, ["external_ref", "findings"]) || "No collections on this page.", review].filter(Boolean).join("\n\n") +
        moreHint(next_cursor, cavelonCommand("kb-order", "collections", slug, "--limit", String(limit))),
    };
  },
};

interface Status {
  id: string;
  status: string;
  reason?: { code: string; message: string; count: number } | null;
}

export interface PreparationProgress extends Status {
  skipped_documents?: number;
  started_at: string;
  first_step: string;
  step: string;
  documents: number;
  completed_documents_by_step: Record<string, number>;
}

interface Preparation {
  external_ref: string;
  knowledge_base_id: string;
  changed_steps: string[];
  progress?: PreparationProgress | null;
  batch?: Status | null;
}

function statusLine(label: string, { id, status, reason }: Status): string {
  const affected = reason?.count ? ` (${reason.count} affected documents)` : "";
  return `${label} ${id} ${status}` + (reason ? ` — ${reason.code}${affected} ${reason.message}` : "");
}

export function preparationProgress(run?: PreparationProgress | null): string {
  if (!run) return "";
  const counts = Object.entries(run.completed_documents_by_step ?? {}).map(([step, count]) => `${step} ${count}/${run.documents}`);
  return [
    statusLine("Run", run),
    `Started ${run.started_at} at ${run.first_step}, current step ${run.step}`,
    run.skipped_documents ? `Skipped documents: ${run.skipped_documents}` : "",
    counts.length ? `Completed documents by step: ${counts.join(", ")}` : "",
  ].filter(Boolean).join("\n");
}

export const kbOrderPreparations: CommandSpec = {
  name: "kb-order preparations",
  summary: "List profile differences, preparation runs, batches and reasons for stops or refusals.",
  description: "Includes collections with run or batch history even when no steps differ. " + REVIEW + "\n" + LIST_HELP,
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_preparations",
  operations: operationsOf("preparations.list"),
  positionals: [SLUG],
  options: {
    ...LIST_OPTIONS,
    "operation-id": { type: "string", value: "<uuid>", description: "Show only the accepted run with this ID if still visible." },
  },
  examples: ["cavelon kb-order preparations court-files --json"],
  async run(ctx, input) {
    const { slug, limit, cursor } = listInput(input);
    const operationId = stringOption(input, "operation-id")?.toLowerCase();
    if (operationId !== undefined && !isUuid(operationId)) throw usageError("Use the preparation run UUID returned at acceptance.");
    const rows = await callKbOrder<Preparation[]>(ctx, "preparations.list", { params: { slug: [slug] } });
    const page = pageOf(operationId ? rows.filter(row => row.progress?.id === operationId) : rows, limit, cursor);
    const review = reprepareHint(await kbOrderSupport(ctx), slug);
    const entries = page.items.map((row) => [
      `${row.external_ref} (${row.knowledge_base_id})`,
      `Changed steps: ${row.changed_steps.join(", ") || "none"}`,
      preparationProgress(row.progress),
      row.batch && statusLine("Batch", row.batch),
    ].filter(Boolean).join("\n"));
    return {
      data: { profile_slug: slug, ...page, ...(entries.length > 0 && { next: review }) },
      text: (`Profile ${slug}, ${page.total} collections with differences or preparation history\n\n` +
        (entries.length ? [...entries, review].join("\n\n") : operationId ? `Run ${operationId} is not visible on this page.` : "No preparations on this page.")) +
        moreHint(page.next_cursor, cavelonCommand("kb-order", "preparations", slug, ...(operationId ? ["--operation-id", operationId] : []), "--limit", String(limit))),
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

interface Plan extends Preparation {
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

async function previewOne(ctx: Context, slug: string, id: string) {
  const params = { slug: [slug] };
  const response = await callKbOrderResult(ctx, "preparations.start", {
    params, body: { knowledge_base_id: id }, confirmation: false,
  });
  const result = response.data as { confirmation: string; collections: Plan[] };
  const plan = result?.collections?.[0];
  if (response.status !== 200 || !plan || result.collections.length !== 1 || plan.knowledge_base_id !== id ||
      !plan.target || !plan.cost || !Number.isSafeInteger(plan.cost.documents) || !Array.isArray(plan.changed_steps) || !Array.isArray(plan.steps) || typeof result.confirmation !== "string" ||
      !/^[a-f0-9]{64}$/.test(result.confirmation) || (!plan.refusal && (!plan.first_step || plan.steps[0] !== plan.first_step))) {
    throw new CavelonError(ExitCode.failure, { code: "preparation_response_invalid", message: "Expected a preview for exactly the requested collection. Check its status before continuing." });
  }
  const { version } = await callKbOrder<KbOrderProfileDocument>(ctx, "profile.read", { params });
  if (!version) throw new CavelonError(ExitCode.failure, { code: "preparation_response_invalid", message: "Cannot confirm without a profile version." });
  const change = {
    slug, knowledge_base_id: id, profile_version: version, confirmation: result.confirmation,
    target: plan.target, first_step: plan.first_step, steps: plan.steps, changed_steps: plan.changed_steps,
    external_ref: plan.external_ref, cost: plan.cost, refusal: plan.refusal,
    previous_run: plan.progress?.id, previous_status: plan.progress?.status,
  };
  return { plan, change };
}

async function followRun(ctx: Context, slug: string, id: string, operationId: string, wait: number) {
  const deadline = ctx.io.now().getTime() + wait;
  let progress: PreparationProgress | undefined;
  let unavailable = false;
  do {
    try {
      const rows = await callKbOrder<Preparation[]>(ctx, "preparations.list", {
        params: { slug: [slug] }, ...(wait && { timeoutMs: Math.max(1, deadline - ctx.io.now().getTime()) }),
      });
      // Only the latest run is visible. A new source order or resume can supersede ours.
      progress = rows.find(row => row.knowledge_base_id === id && row.progress?.id === operationId)?.progress ?? undefined;
    } catch (error) {
      // The write already succeeded. Preserve the accepted ID even if the status read fails.
      unavailable = true;
      ctx.warn(`Could not read the accepted preparation's status. ${error instanceof CavelonError ? error.hint ?? error.message : ""}`);
      break;
    }
    if (!wait || progress?.status === "completed" || progress?.status === "stopped") break;
    await ctx.io.sleep(Math.min(1000, Math.max(0, deadline - ctx.io.now().getTime())));
  } while (ctx.io.now().getTime() < deadline);
  const stopped = progress?.status === "stopped";
  const timedOut = wait > 0 && !stopped && progress?.status !== "completed" && ctx.io.now().getTime() >= deadline;
  const next = stopped ? `Review the stop reason, then preview a resume with ${cavelonCommand("kb-order", "reprepare", slug, id)}.`
    : progress?.status === "completed" ? undefined : `Check run ${operationId} with ${cavelonCommand("kb-order", "preparations", slug, "--operation-id", operationId)}.`;
  return {
    data: { operation_id: operationId, progress: progress ?? null, timed_out: timedOut, next },
    text: [preparationProgress(progress) || "No matching progress available.", timedOut && "Wait limit reached.", next].filter(Boolean).join("\n"),
    exitCode: timedOut ? ExitCode.timeout : stopped || unavailable ? ExitCode.needsAction : ExitCode.ok,
  };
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
  options: {
    "idempotency-key": UUID_KEY_OPTION,
    confirm: { type: "string", value: "<token>", mcpToken: true, description: "Confirm the exact preview with its token, including in a personal terminal." },
    wait: { type: "boolean", cliOnly: true, description: "Poll this run until completion, stop or timeout." },
    timeout: { type: "string", cliOnly: true, value: "<duration>", description: "Limit --wait (default 90s, maximum 1h)." },
  },
  examples: ["cavelon kb-order reprepare court-files 12345678-1234-4123-8123-123456789abc --json"],
  async run(ctx, input) {
    const slug = profileSlug(input);
    const id = positional(input, "knowledge-base-id")!.toLowerCase();
    if (!isUuid(id)) throw usageError("Use the knowledge base UUID from kb-order collections.");
    const timeout = stringOption(input, "timeout");
    const wait = boolOption(input, "wait") ? timeoutMs(ctx, timeout) : 0;
    if (wait > 3600000 || (timeout !== undefined && !wait)) throw usageError("Use --timeout with --wait and a duration from 1ms to 1h.");
    const given = stringOption(input, "idempotency-key") === undefined ? undefined : idempotencyKey(input);
    const support = await requireKbOrder(ctx, "preparations.start");
    if (!support.singlePreparation) throw new CavelonError(ExitCode.failure, {
      code: "operation_unavailable", message: "This instance does not publish the complete single-collection preparation contract.",
      hint: preparationHint(support), details: { sent: false },
    });

    const { plan, change } = await previewOne(ctx, slug, id);
    const { cost, refusal } = plan;
    const resume = plan.progress?.status === "stopped";
    const what = [
      `${resume ? "Resume" : "Prepare"} ${plan.external_ref} (${id}) under ${slug}, current profile version ${change.profile_version}.`,
      `${resume ? "Previously accepted target" : "Target"} ${plan.target}. Steps: ${plan.steps.join(", ") || "none"}.`,
      `${cost.documents} documents, ${cost.pages ?? "unknown"} pages (recorded for ${cost.documents_with_pages} documents). This can spend tenant model budget.`,
    ].join(" ");
    const lines = [
      what, `Changed steps: ${plan.changed_steps.join(", ") || "none"}`,
      `Previous usage: ${cost.tokens ?? "unknown"} tokens, ${cost.duration_ms ?? "unknown"} ms. ${cost.token_basis}. ${cost.duration_basis}`,
      preparationProgress(plan.progress),
    ];
    const preview = { slug, knowledge_base_id: id, profile_version: change.profile_version, plan, resume, changed: false, sent: false };
    if (refusal) {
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
    let answer;
    try {
      answer = await callKbOrderResult(ctx, "preparations.start", {
        params: { slug: [slug] }, headers: { "Idempotency-Key": key },
        body: { knowledge_base_id: id, confirmation: change.confirmation },
      });
    } catch (error) {
      if (!(error instanceof CavelonError) || error.status !== 409) throw withRetryKey(error, key);
      const current = await previewOne(ctx, slug, id).catch(() => undefined);
      throw new CavelonError(ExitCode.conflict, {
        code: error.code, message: error.message, status: 409,
        hint: `Check the current run with ${cavelonCommand("kb-order", "preparations", slug)} and review a new preview with ${cavelonCommand("kb-order", "reprepare", slug, id)}.`,
        details: { refusal: error.details, current: current && { plan: current.plan, profile_version: current.change.profile_version }, idempotency_key: key },
      });
    }
    const operationId = (answer.data as { id?: string })?.id;
    if (answer.status !== 202 || !operationId || !isUuid(operationId)) throw new CavelonError(ExitCode.failure, {
      code: "preparation_response_invalid", message: "Expected an accepted preparation ID. Check progress before retrying.",
      details: { idempotency_key: key },
    });
    const replayed = answer.headers?.get("idempotent-replayed") === "true";
    const result = await followRun(ctx, slug, id, operationId, wait);
    return {
      data: { slug, knowledge_base_id: id, resume, idempotency_key: key, replayed, sent: true, changed: !replayed, ...result.data },
      text: `${replayed ? "Previously accepted" : "Accepted"} preparation ${operationId} for ${id}. Idempotency-Key: ${key}\n${result.text}`,
      exitCode: result.exitCode,
    };
  },
};
