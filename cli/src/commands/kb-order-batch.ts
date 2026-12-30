import { boolOption, listOption, pageOf, positional, type CommandSpec, type Context, type Input } from "../command.js";
import { confirmation, PERSON_CONFIRMS_HELP } from "../confirm-token.js";
import { CavelonError, ExitCode, type ExitCodeValue, usageError } from "../errors.js";
import { stableKey } from "../features.js";
import { moreHint } from "../format.js";
import { callKbOrderResult, kbOrderSupport, type KbOrderSupport, reprepareHint, requireKbOrder } from "../kb-order-support.js";
import { canonical } from "../package-format.js";
import { cavelonCommand } from "../printed.js";
import { isUuid } from "../session.js";
import {
  ACCESS, LIST_OPTIONS, PREPARATION_WAIT_LIMIT, SLUG, START_OPTIONS, acceptPreparation, cancelHint, listInput, pollPreparations,
  interruptedByOrder, preparationNote, previewPreparation, profileSlug, startOptions, statusLine, type Plan, type Preparation,
} from "./kb-order-preparation.js";
import { operationsOf } from "./kb-orders.js";

function selectionOf(input: Input) {
  const all = boolOption(input, "all");
  const ids = listOption(input, "knowledge-base-id").map(id => id.toLowerCase()).sort((a, b) => a.localeCompare(b, "en"));
  if ((all && ids.length) || !ids.every(isUuid) || new Set(ids).size !== ids.length) {
    throw usageError("Select --all or distinct collection UUIDs with --knowledge-base-id.");
  }
  if (!all && !ids.length && input.options.confirm) throw usageError("Select --all or give the complete list of collection UUIDs before confirming.");
  return { all, ids, flags: all ? ["--all"] : ids.flatMap(id => ["--knowledge-base-id", id]) };
}

function describe(plan: Plan) {
  const { cost, refusal } = plan;
  return [
    `${plan.external_ref} (${plan.knowledge_base_id}), target ${plan.target}`,
    `${cost.documents} documents, ${cost.pages ?? "unknown"} pages (recorded for ${cost.documents_with_pages} documents). Previous usage: ${cost.tokens ?? "unknown"} tokens, ${cost.duration_ms ?? "unknown"} ms.`,
    `Changed: ${plan.changed_steps.join(", ")}. Steps: ${plan.steps.join(", ") || "none"}.`,
    plan.progress?.status === "stopped" ? statusLine("Previous run", plan.progress) : preparationNote(plan.progress),
    refusal && `Blocked: ${refusal.code} — ${refusal.message} (${refusal.count} affected documents)`,
  ].filter(Boolean).join(" ");
}

async function followBatch(ctx: Context, slug: string, id: string, plans: Plan[], wait: number, canCancel: boolean, limit: number) {
  // A refusal can belong to a live batch elsewhere. Never attribute that batch's status to this one.
  function members(rows: Preparation[]) {
    const byId = new Map(rows.filter(row => row.batch?.id === id).map(row => [row.knowledge_base_id, row]));
    return plans.map(({ knowledge_base_id, external_ref, refusal }) => {
      const member = byId.get(knowledge_base_id);
      const batch = member?.batch;
      const preparation_note = preparationNote(batch?.status === "running" || interruptedByOrder(batch) ? member?.progress : batch);
      return { knowledge_base_id, external_ref, preparation_note, batch: batch ?? null, refusal: batch?.status === "refused" ? batch.reason ?? refusal : refusal };
    });
  }
  const { rows, timedOut, unavailable } = await pollPreparations(ctx, slug, wait, current =>
    members(current).every(({ batch, refusal }) => batch ? ["completed", "stopped", "cancelled", "refused"].includes(batch.status) : !!refusal));
  const results = members(rows);
  const page = pageOf(results, limit, undefined);
  const stopped = results.some(row => row.batch?.status === "stopped");
  const missing = results.some(row => !row.batch && !row.refusal);
  const refused = results.filter(row => row.batch?.status === "refused" || (!row.batch && row.refusal)).length;
  const cancelled = results.filter(row => row.batch?.status === "cancelled").length;
  const next = [
    `Check batch ${id} with ${cavelonCommand("kb-order", "preparations", slug, "--batch-id", id)}.`,
    results.some(row => interruptedByOrder(row.batch)) && `Check the latest collection runs with ${cavelonCommand("kb-order", "preparations", slug)}.`,
    results.some(row => row.batch?.status === "stopped" && !interruptedByOrder(row.batch)) && "Review the stopped step in Admin before previewing a single resume.",
    canCancel && results.some(row => row.batch?.status === "queued") && cancelHint(slug, id),
  ].filter(Boolean).join(" ");
  const outcome = stopped || unavailable || missing || refused + cancelled === results.length ? ExitCode.needsAction : ExitCode.ok;
  return {
    data: { batch_id: id, ...page, refused, cancelled, timed_out: timedOut, next },
    text: [
      ...page.items.map(row => {
        const fallback = row.refusal ? `Blocked: ${row.refusal.code} — ${row.refusal.message}` : "Status unavailable.";
        const status = row.batch ? statusLine("Batch", row.batch) : fallback;
        const note = (row.batch?.status === "running" || interruptedByOrder(row.batch)) && row.preparation_note;
        return [`${row.external_ref} (${row.knowledge_base_id}): ${status}`, note].filter(Boolean).join(" ");
      }),
      `${refused} of ${page.total} refused. ${cancelled} cancelled.`, timedOut && PREPARATION_WAIT_LIMIT, next,
    ].filter(Boolean).join("\n"),
    exitCode: timedOut ? ExitCode.timeout : outcome,
  };
}

function previewOnly(
  { slug, collections }: { slug: string; collections: Plan[] }, ids: string[], all: boolean, blocked: number, support: KbOrderSupport,
): { next: string; exitCode: ExitCodeValue } | undefined {
  const actual = new Set(collections.map(row => row.knowledge_base_id.toLowerCase()));
  if (ids.length && (actual.size !== ids.length || ids.some(id => !actual.has(id)))) {
    const next = `The IDs must match the full stale set. ${reprepareHint(support, slug, ids.find(id => actual.has(id)))}`;
    return { next, exitCode: ExitCode.conflict };
  }
  if (!actual.size) return { next: "No stale collections.", exitCode: ExitCode.ok };
  if (blocked === actual.size) return { next: "Review blockers in Admin before trying again.", exitCode: ExitCode.needsAction };
  if (!all && !ids.length) {
    const select = cavelonCommand("kb-order", "reprepare-batch", slug, "--all");
    return { next: `Review all pages, then explicitly select all with ${select} or specify every collection UUID.`, exitCode: ExitCode.ok };
  }
}

export const kbOrderReprepareBatch: CommandSpec = {
  name: "kb-order reprepare-batch",
  summary: "Preview all stale collections of a profile and start a batch with explicit selection and a person's approval.",
  description:
    "Without selection this only previews. Review every page. Select --all or repeat --knowledge-base-id for the complete set.\n" +
    "For a subset, use kb-order reprepare separately. Blocked members can be refused while other members proceed.\n" +
    "Exit 5 if all members were cancelled or refused. Counts cover every page.\n" +
    "Approval covers the whole batch, including other pages. It can spend tenant model budget. Reuse the key on retry.\n" +
    "Check the accepted batch with kb-order preparations --batch-id. " + ACCESS + "\n" + PERSON_CONFIRMS_HELP,
  readOnly: false,
  mcpTool: "kb_order_reprepare_batch",
  operations: operationsOf("preparations.start", "profile.read", "preparations.list"),
  positionals: [SLUG],
  options: {
    all: { type: "boolean", description: "Select all stale collections of this profile explicitly." },
    "knowledge-base-id": { type: "string", multiple: true, value: "<uuid>", description: "Require this exact set of stale collection UUIDs instead of --all." },
    ...LIST_OPTIONS,
    ...START_OPTIONS,
    wait: { ...START_OPTIONS.wait, description: "Poll this batch until all members finish or the wait times out." },
  },
  examples: ["cavelon kb-order reprepare-batch court-files", "cavelon kb-order reprepare-batch court-files --all --json"],
  async run(ctx, input) {
    const { slug, limit, cursor } = listInput(input);
    const { all, ids, flags } = selectionOf(input);
    const { wait, given } = startOptions(ctx, input);
    const support = await kbOrderSupport(ctx);
    if (!support.batchPreparation) throw new CavelonError(ExitCode.failure, {
      code: "operation_unavailable", message: "This instance does not publish the complete batch preparation contract.",
      hint: reprepareHint(support, slug), details: { sent: false },
    });

    const read = () => previewPreparation(ctx, slug, {});
    const plan = await read();
    const page = pageOf(plan.collections, limit, cursor);
    const blocked = plan.collections.filter(row => row.refusal).length;
    const preview = {
      slug, profile_version: plan.profile_version, ...page, blocked, changed: false, sent: false,
      items: page.items.map(row => ({ ...row, preparation_note: preparationNote(row.progress) })),
    };
    const summary = `Profile ${slug}, version ${plan.profile_version}. ${page.total} stale collections, ${blocked} blocked.`;
    const lines = [summary, ...page.items.map(describe)];
    const base = ["kb-order", "reprepare-batch", slug];
    const more = moreHint(page.next_cursor, cavelonCommand(...base, ...flags, "--limit", String(limit)));
    const stop = previewOnly(plan, ids, all, blocked, support);
    if (stop) {
      ctx.changePreview = {};
      return {
        data: { ...preview, next: stop.next }, text: [...lines, stop.next].join("\n") + more,
        exitCode: input.options.confirm ? ExitCode.conflict : stop.exitCode,
      };
    }

    // A previous batch ID distinguishes a new attempt after a cancellation from a retry of the original request.
    const change = { ...plan, selection: all ? "all" : ids };
    const key = given ?? stableKey(canonical(change));
    const words = [...base, ...flags, "--idempotency-key", key, "--confirm"];
    const what = [summary, "Start the entire batch across all pages? This can spend tenant model budget.",
      ...plan.collections.slice(0, 25).map(describe), page.total > 25 && `Plus ${page.total - 25} more. Review every page before approving.`].filter(Boolean).join("\n");
    const gate = await confirmation(ctx, input, "kb_order_reprepare_batch", { ...change, idempotency_key: key }, {
      person: { what, words, requireToken: true },
      replay: { options: { "idempotency-key": key } },
    });
    if (!gate.confirmed) {
      const confirm = gate.confirm(cavelonCommand(...words));
      return {
        data: { ...preview, idempotency_key: key, confirm, ...gate.fields },
        text: [...lines, gate.where, gate.mismatch, "The entire batch can spend tenant model budget. Review every page.",
          `Nothing was changed. Confirm with: ${confirm}`].filter(Boolean).join("\n") + more,
        exitCode: gate.exitCode,
      };
    }
    const fresh = await read();
    if (canonical(fresh) !== canonical(plan)) throw new CavelonError(ExitCode.conflict, {
      code: "preparation_profile_changed", message: "The batch changed during approval. Nothing was started.",
      hint: `Review a new preview with ${cavelonCommand(...base)}.`, details: { sent: false },
    });
    const { operationId, replayed } = await acceptPreparation(ctx, slug, key, { confirmation: plan.confirmation },
      cavelonCommand(...base), async () => {
        const current = await read();
        return { profile_version: current.profile_version, ...pageOf(current.collections, limit, undefined) };
      });
    const result = await followBatch(ctx, slug, operationId, plan.collections, wait, support.operations["preparations.cancel"], limit);
    return {
      data: { slug, idempotency_key: key, replayed, sent: true, changed: !replayed, ...result.data },
      text: `${replayed ? "Previously accepted" : "Accepted"} batch ${operationId}. Idempotency-Key: ${key}\n${result.text}`,
      exitCode: result.exitCode,
    };
  },
};

const CANCEL = "Only collections still queued at cancellation are removed from the queue. Running steps continue. Completed work is kept.";

export const kbOrderCancelBatch: CommandSpec = {
  name: "kb-order cancel-batch",
  summary: "Cancel waiting collections in a preparation batch with separate approval from a person.",
  description: CANCEL + " Use the batch UUID from kb-order preparations. " + ACCESS + "\n" + PERSON_CONFIRMS_HELP,
  readOnly: false,
  mcpTool: "kb_order_cancel_batch",
  operations: operationsOf("preparations.cancel"),
  positionals: [SLUG, { name: "batch-id", description: "The batch UUID returned at acceptance.", required: true }],
  options: { confirm: START_OPTIONS.confirm },
  examples: ["cavelon kb-order cancel-batch court-files 12345678-1234-4123-8123-123456789abc"],
  async run(ctx, input) {
    const slug = profileSlug(input);
    const id = positional(input, "batch-id")!.toLowerCase();
    if (!isUuid(id)) throw usageError("Use the preparation batch UUID returned at acceptance.");
    await requireKbOrder(ctx, "preparations.cancel");
    const change = { slug, batch_id: id };
    const what = `Would cancel the queue for profile ${slug}, batch ${id}. ${CANCEL}`;
    const words = ["kb-order", "cancel-batch", slug, id, "--confirm"];
    const gate = await confirmation(ctx, input, "kb_order_cancel_batch", change, { person: { what, words, requireToken: true } });
    if (!gate.confirmed) {
      const confirm = gate.confirm(cavelonCommand(...words));
      return {
        data: { ...change, effect: CANCEL, sent: false, changed: false, confirm, ...gate.fields },
        text: [what, gate.where, gate.mismatch, `Nothing was changed. Confirm with: ${confirm}`].filter(Boolean).join("\n"),
        exitCode: gate.exitCode,
      };
    }
    const answer = await callKbOrderResult(ctx, "preparations.cancel", { params: { slug: [slug], batch_id: [id] } });
    const cancelled = (answer.data as { cancelled?: number })?.cancelled;
    if (answer.status !== 200 || cancelled === undefined || !Number.isSafeInteger(cancelled) || cancelled < 0) {
      throw new CavelonError(ExitCode.failure, { code: "preparation_response_invalid", message: "Expected a cancellation count. Check the batch before retrying." });
    }
    return {
      data: { ...change, cancelled, sent: true, changed: cancelled > 0, effect: CANCEL },
      text: `Cancelled ${cancelled} waiting collections in batch ${id}. ${CANCEL}`,
    };
  },
};
