import { promises as fs } from "node:fs";
import path from "node:path";
import { CURSOR_OPTION, intOption, pageOf, positional, stringOption, type CommandSpec } from "../command.js";
import { CavelonError, ExitCode, usageError } from "../errors.js";
import { clip, moreHint, table } from "../format.js";
import { callOperation, callStable, workflowOperation } from "../invoke.js";
import { confinedPath } from "../paths.js";
import { cavelonCommand } from "../printed.js";
import { measuredText, runExperience } from "../results.js";
import { isUuid } from "../session.js";

const COMPARE = "/api/v1/test-runs/{run_id}/compare/{other_id}";
const REPORT = "/api/v1/test-runs/{run_id}/report";
const RUN = { name: "run", required: true, description: "Test run UUID." };
const NOTICE = "No release verdict. Exit 0 means the read succeeded.";
const FORMATS = new Map([["json", "application/json"], ["html", "text/html"], ["pdf", "application/pdf"], ["csv", "text/csv"]]);

function runId(id: string) {
  if (!isUuid(id)) throw usageError("Give the test run UUID.");
  return id.toLowerCase();
}

function invalid(what: string): never {
  throw new CavelonError(ExitCode.server, { code: "invalid_test_response", message: `Unexpected ${what}. Check the run IDs and the instance version.` });
}

function label(value: unknown) {
  return typeof value === "string" ? clip(value.replace(/\s+/g, " "), 120) : null;
}

function reasons(values: unknown) {
  if (!Array.isArray(values)) return null;
  const items = values.slice(0, 10).map(label);
  if (values.length > items.length) items.push(`… ${values.length - items.length} more`);
  return items;
}

function reasonText(items: ReturnType<typeof reasons>) {
  return items?.length ? ` — ${items.join(", ")}` : "";
}

function flag(value: unknown) {
  return typeof value === "boolean" ? value : null;
}

function count(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

interface Run {
  id: string;
  status: string;
  config?: unknown;
  summary?: Record<string, unknown> & { regressions?: { against_baseline?: boolean } };
}

interface Pair {
  case_id?: string;
  test_case_name?: string;
  step_order?: number;
  attempt?: number;
  a?: { status: string } | null;
  b?: { status: string } | null;
  change?: string;
  score_change?: string | null;
  delta?: number | null;
}

interface Comparison {
  suite_id?: string;
  comparable: boolean;
  non_comparable_reasons?: string[];
  a_is_b_reference?: boolean;
  run_a: Run;
  run_b: Run;
  pairs: Pair[];
}

const SHARED_CHANGES = ["regressed", "improved", "newly_erroring", "case_changed", "unchanged"];
const UNSCORED = new Set(["not_evaluated", "error", "pending_review", "calibration_required", "skip", "not_run"]);

function stepEvidence(pairs: Pair[], side: "a" | "b", expected: number): boolean | null {
  // Check all attempts before paging. A partial list can prove a verdict exists, never its absence.
  let visible = 0;
  let known = true;
  for (const pair of pairs) {
    const step = pair[side];
    if (step === null) continue;
    if (step?.status === "pass" || step?.status === "fail") return true;
    if (!step || !UNSCORED.has(step.status)) known = false;
    visible++;
  }
  return known && expected > 0 && visible >= expected ? false : null;
}

function runView(run: Run, side: "a" | "b", pairs: Pair[], counts: Record<string, number | null>) {
  const summary = run.summary;
  const passed = count(summary?.passed), failed = count(summary?.failed);
  const legacy = (passed ?? 0) + (failed ?? 0);
  const scored = count(summary?.behavior_evaluated) ?? (legacy > 0 || (passed === 0 && failed === 0) ? legacy : null);
  const counted = scored === null ? null : scored > 0;
  // Only missing attempts belong to A alone, only new ones to B. Score moves overlap these buckets.
  const buckets = [...SHARED_CHANGES, side === "a" ? "missing" : "new"];
  const expected = buckets.reduce((sum, key) => sum + (counts[key] ?? 0), 0);
  const total = Math.max(expected, count(summary?.total_steps) ?? 0, count(summary?.total) ?? 0,
    count(summary?.executed_steps) ?? 0, (scored ?? 0) + (count(summary?.unevaluated_steps) ?? 0));
  // The instance corrects old preparation steps when reading them, but keeps the stored counts.
  const has_evaluated_results = stepEvidence(pairs, side, total) ?? counted;
  const evaluation_note = counted !== null && counted !== has_evaluated_results ? "Step results disagree with the stored summary." : null;
  const measured = runExperience(run.config)?.measured ?? null;
  return { id: run.id, status: label(run.status), has_evaluated_results, evaluation_note,
    experience_measurement: measured, release_vote: measured ? false : null };
}

// A blocker settles the question even before both runs finish. Absence of blockers alone proves nothing.
function comparisonDecision(blockers: ReturnType<typeof reasons>, server: boolean | null, missing: string | null) {
  if (blockers?.length || server === false) return { comparable: false, comparison_reason: null };
  if (missing) return { comparable: null, comparison_reason: missing };
  if (server === null) return { comparable: null, comparison_reason: "Instance did not report comparability." };
  return { comparable: true, comparison_reason: null };
}

function runLine(side: string, run: ReturnType<typeof runView>) {
  const evidence = run.has_evaluated_results === null ? "evaluated results unknown" : run.has_evaluated_results ? "has evaluated results" : "no evaluated results";
  return `${side} ${run.id} (${run.status ?? "unknown"}) — ${evidence}` + (run.evaluation_note ? `. ${run.evaluation_note}` : "") +
    (run.experience_measurement ? ` — ${measuredText(run.experience_measurement)}.` : "");
}

export const testCompare: CommandSpec = {
  name: "test compare",
  summary: "Compare two runs of the same suite, earlier run first.",
  description: "Check provisional first, then the kit's comparable. Only two completed runs with evaluated results can be comparable.\n" +
    "server_comparable is the instance's raw comparable field. Missing results can leave counts and changes unknown.\n" +
    "A regression reference can be a named run or part of an approved baseline. Missing evidence stays unknown.\n" +
    "Wait for both runs to finish before interpreting a provisional comparison. Score changes can occur without a status change.\n" +
    "Unchanged failures are listed as still_failing. Answers and prompts are omitted. " + NOTICE,
  readOnly: true,
  idempotent: true,
  mcpTool: "test_compare",
  operations: [`GET ${COMPARE}`],
  positionals: [RUN, { name: "other-run", required: true, description: "Later test run UUID." }],
  options: {
    limit: { type: "string", value: "<n>", description: "Changes per page (1–100, default 20)." },
    cursor: CURSOR_OPTION,
  },
  examples: ["cavelon test compare <run> <other-run> --json"],
  async run(ctx, input) {
    const a = runId(positional(input, "run")!);
    const b = runId(positional(input, "other-run")!);
    const limit = intOption(input, "limit", { min: 1, max: 100, fallback: 20 })!;
    const result = await callStable<Comparison & Record<string, unknown>>(ctx, "GET", COMPARE, "test comparisons", {
      params: { run_id: [a], other_id: [b] },
    }).catch(error => {
      if (!(error instanceof CavelonError) || error.status !== 404) throw error;
      throw new CavelonError(error.exitCode, { code: error.code, status: 404, message: error.message, details: error.details,
        hint: "Check that both runs exist in this tenant and belong to the same suite." });
    });
    if (result?.run_a?.id !== a || result.run_b?.id !== b || !Array.isArray(result.pairs)) invalid("test comparison");
    const keys = [...SHARED_CHANGES, "new", "missing", "score_up", "score_down"];
    const counts = Object.fromEntries(keys.map(key => [key, count(result[key])]));
    const run_a = runView(result.run_a, "a", result.pairs, counts), run_b = runView(result.run_b, "b", result.pairs, counts);
    const reference = flag(result.a_is_b_reference);
    // A named comparison can supply the regression reference when no baseline was approved.
    const baseline = reference === true ? flag(result.run_b.summary?.regressions?.against_baseline) : reference;
    // The instance can return true while both summaries are still empty.
    const runs = [result.run_a, result.run_b];
    const provisional = runs.some(run => !["completed", "degraded", "failed", "cancelled"].includes(run.status));
    const server_comparable = flag(result.comparable);
    // Older responses may carry the blockers only on the individual summaries.
    const pairReasons = reasons(result.non_comparable_reasons);
    const ownReasons = runs.flatMap(run => reasons(run.summary?.non_comparable_reasons) ?? []);
    const why = pairReasons?.length || !ownReasons.length ? pairReasons : reasons([...new Set(ownReasons)]);
    const evaluated = [run_a, run_b].every(run => run.has_evaluated_results);
    const missing = run_a.status !== "completed" || run_b.status !== "completed" ? "Both runs must have status completed." :
      !evaluated ? "Both runs need evidence of evaluated results." : null;
    const decision = comparisonDecision(why, runs.some(run => run.summary?.comparable === false) ? false : server_comparable, missing);
    // A matched pair can still diagnose a technical error even when no step got a verdict.
    const showChanges = evaluated || result.pairs.some(pair => pair.a && pair.b);
    let still = 0;
    let classified = true;
    const rows = result.pairs.flatMap(pair => {
      const before = label(pair.a?.status), after = label(pair.b?.status);
      let change = label(pair.change);
      if (!change) classified = false;
      const score_change = label(pair.score_change);
      const delta = Number.isFinite(pair.delta) ? pair.delta : null;
      if (change === "unchanged" && before === "fail" && after === "fail") {
        change = "still_failing";
        still++;
      }
      if (change === "unchanged" && !score_change) return [];
      return [{ change, case: label(pair.test_case_name), case_id: label(pair.case_id), step: count(pair.step_order), attempt: count(pair.attempt), before, after, score_change, delta }];
    });
    counts.still_failing = classified ? still : null;
    const changes = pageOf(rows, limit, stringOption(input, "cursor"));
    const data = { notice: NOTICE, suite_id: label(result.suite_id), run_a, run_b, provisional, server_comparable, ...decision, non_comparable_reasons: why,
      a_is_b_reference: reference, a_is_b_baseline: baseline, counts: showChanges ? counts : null, changes: showChanges ? changes : null };
    const verdict = decision.comparable === null ? `Comparability unknown — ${decision.comparison_reason}` :
      decision.comparable ? "Comparable" : "Not comparable";
    const text = [
      NOTICE, runLine("A", run_a), runLine("B", run_b),
      ...(provisional ? ["Provisional comparison. Check again when both runs finish."] : []),
      verdict + reasonText(why),
      `Raw server_comparable: ${server_comparable ?? "unknown"}`,
      `A is B's regression reference: ${reference ?? "unknown"}. In B's approved baseline: ${baseline ?? "unknown"}.`,
      ...(showChanges ? [
        "Step attempts: " + Object.entries(counts).map(([key, n]) => `${key} ${n ?? "?"}`).join(", "),
        table(changes.items, ["change", "case", "case_id", "step", "attempt", "before", "after", "score_change", "delta"]),
      ] : ["Step changes unavailable."]),
    ].join("\n").trimEnd() + moreHint(data.changes?.next_cursor, cavelonCommand("test", "compare", a, b));
    return { data, text };
  },
};

interface Report {
  kind: string;
  run: Run & { suite_id: string };
  content_included?: boolean;
  gate?: { applies?: boolean; met?: boolean };
  results?: { steps?: Record<string, unknown> };
  baseline?: { compared_run_id?: string | null; non_comparable_reasons?: string[] } | null;
  stamp?: unknown;
}

function reportView(value: unknown, id: string) {
  const report = value as Report;
  if (report?.kind !== "run" || report.run?.id !== id) invalid("test report");
  const steps = report.results?.steps;
  const gate = { applies: flag(report.gate?.applies), met: flag(report.gate?.met) };
  const measured = runExperience({ stamp: report.stamp })?.measured ?? null;
  const run_evaluable = flag(steps?.comparable);
  const ref = report.baseline?.compared_run_id;
  const compared_run_id = typeof ref === "string" && isUuid(ref) ? ref : null;
  const blockers = reasons(report.baseline?.non_comparable_reasons);
  const decision = comparisonDecision(blockers, null, compared_run_id
    ? "Reference status and results are unknown." : "No reference ID reported.");
  const next_command = compared_run_id && decision.comparable === null ? cavelonCommand("test", "compare", compared_run_id, id) : undefined;
  const counts = Object.fromEntries(["passed", "failed", "errors", "not_run"].map(key => [key, count(steps?.[key])]));
  return { status: label(report.run.status), suite_id: label(report.run.suite_id), content_included: flag(report.content_included),
    gate, experience_measurement: measured, counts, run_evaluable, run_non_comparable_reasons: reasons(steps?.non_comparable_reasons),
    reference: { compared_run_id, ...decision, non_comparable_reasons: blockers, next_command } };
}

export const testReport: CommandSpec = {
  name: "test report",
  summary: "Read a run's acceptance report or save the instance's original file.",
  description: "Returns a bounded JSON or text summary. Use --output for the full report with the content your access allows.\n" +
    "The report cannot verify the reference run's status. Use test compare with the reference first to check both runs.\n" +
    "Run evaluation, comparison with the reference and the gate are separate. A run can meet the gate without a release vote. " + NOTICE,
  readOnly: false,
  mcpEffect: "Read-only on the instance. With output, creates a new local file.",
  mcpTool: "test_report",
  operations: [`GET ${REPORT}`],
  positionals: [RUN],
  options: {
    format: { type: "string", value: "<format>", description: "json (default), html, pdf or csv where offered. Non-JSON formats require --output." },
    output: { type: "string", value: "<file>", description: "New file inside the solution with the matching extension. Existing files are refused." },
  },
  examples: ["cavelon test report <run> --json", "cavelon test report <run> --format pdf --output acceptance.pdf"],
  async run(ctx, input) {
    const id = runId(positional(input, "run")!);
    const raw = stringOption(input, "output");
    const format = stringOption(input, "format") ?? "json";
    const media = FORMATS.get(format);
    if (!media) throw usageError("Choose json, html, pdf or csv.");
    if (!raw && format !== "json") throw usageError(`Save this format with --output report.${format}.`);
    if (raw !== undefined && path.extname(raw).toLowerCase() !== `.${format}`) throw usageError(`Choose a new .${format} file inside the solution.`);
    const { doc, op } = await workflowOperation(ctx, "GET", REPORT, "test reports");
    if (!doc || !op.responses["200"]?.content?.[media]) {
      throw new CavelonError(ExitCode.failure, { code: "operation_unavailable", message: `This instance does not advertise ${format} test reports. Check api describe get_run_report.` });
    }
    const response = await callOperation(ctx, await ctx.client(), doc, op, {
      params: { run_id: [id], format: [format] }, preserveBytes: true, rawDownload: format !== "json",
    });
    if (response.status !== 200 || response.contentType.split(";")[0]!.trim().toLowerCase() !== media || !response.bytes?.length) invalid("test report format");
    const view = format === "json" ? reportView(response.data, id) : undefined;
    const lines = [NOTICE, `Run ${id}`];
    if (view) {
      const { gate, counts, reference } = view;
      lines.push(`Status: ${view.status ?? "unknown"}. Run evaluable: ${view.run_evaluable ?? "unknown"}` + reasonText(view.run_non_comparable_reasons),
        `Comparable with reference ${reference.compared_run_id ?? "(unknown)"}: ${reference.comparable ?? "unknown"}` + reasonText(reference.non_comparable_reasons),
        ...(reference.comparison_reason ? [reference.comparison_reason] : []),
        ...(reference.next_command ? [reference.next_command] : []),
        "Steps: " + Object.entries(counts).map(([key, n]) => `${key} ${n ?? "?"}`).join(", "),
        view.experience_measurement ? "Measurement only — no release vote." :
          gate.applies === false ? "This run has no release vote." :
          gate.applies === true ? `Gate applies. Met: ${gate.met ?? "unknown"}.` : "Release vote unknown.",
        `Result content access: ${view.content_included === null ? "unknown" : view.content_included ? "permitted" : "restricted"}.`);
    }
    if (raw) {
      const output = await confinedPath(ctx, raw, "The report", true);
      try {
        await fs.writeFile(output, response.bytes, { flag: "wx", mode: 0o600 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new CavelonError(ExitCode.conflict, { code: "output_exists", message: "Output file already exists. Choose a new file." });
        throw new CavelonError(ExitCode.failure, { code: "output_write_failed", message: "Could not save the report. Choose a new file in a writable directory." });
      }
      lines.push(`Wrote ${response.bytes.length} bytes to ${raw}.`);
    }
    return { data: { notice: NOTICE, run_id: id, format, ...view, ...(raw ? { written: raw, bytes: response.bytes.length } : {}) }, text: lines.join("\n") };
  },
};
