import type { Context } from "./command.js";
import { CavelonError, ExitCode } from "./errors.js";
import { clip } from "./format.js";
import { failedAssertions } from "./trace-view.js";
import { callStable } from "./invoke.js";
import type { Operation } from "./operations.js";
import { cavelonCommand } from "./printed.js";

/**
 * An operation says whether the work finished; the record it points to says
 * whether the work passed. A test run whose cases failed is a succeeded
 * operation (the run itself completed), so before a wait calls it a success
 * the kit reads the run's summary and, when cases did not pass, names them.
 */

/** The fields of a test run (TestRunResponse) the kit reads. */
export interface TestRunState {
  operation_id?: string | null;
  /** The batch whose first pass this run is, for a profile that repeats its cases as separate runs. */
  batch_id?: string | null;
  /** Runs until the batch's last pass ended. Unset on an instance older than batches. */
  batch_operation_id?: string | null;
  id: string;
  suite_id: string;
  suite_name?: string | null;
  status: string;
  summary?: Record<string, unknown>;
  /** What the run was started with and, on recent instances, what its agents held (`stamp`). */
  config?: Record<string, unknown>;
}

/** The fields of a test result (TestResultResponse) the kit reads. */
export interface TestResultState {
  id: string;
  test_case_name?: string | null;
  step_order?: number | null;
  status: string;
  conversation_id?: string | null;
  agent_run_id?: string | null;
  /** The agent that answered the step. */
  agent_slug?: string | null;
  /** What the step answered. */
  generated_answer?: string | null;
  llm_judge_score?: number | null;
  llm_judge_reasoning?: string | null;
  judge_breakdown?: Record<string, unknown> | null;
  error_message?: string | null;
  /** The step's tool calls; the OpenAPI publishes only `items: {}`, so each row is read defensively. */
  tool_calls?: unknown;
}

/**
 * What the step's knowledge searches found, as a recent instance records it on
 * each search's row in `tool_calls` (`content_gap`, `usable_evidence`, …),
 * each value once, in the order of the calls. Null when the result carries no
 * rows or no row carries the field: an older instance, or a run recorded
 * before it.
 */
export function caseKnowledgeOutcomes(r: TestResultState): string[] | null {
  if (!Array.isArray(r.tool_calls)) return null;
  const outcomes: string[] = [];
  for (const row of r.tool_calls) {
    const outcome = row && typeof row === "object" ? (row as Record<string, unknown>).knowledge_outcome : undefined;
    if (typeof outcome === "string" && outcome && !outcomes.includes(outcome)) outcomes.push(outcome);
  }
  return outcomes.length ? outcomes : null;
}

/** Result statuses that are no pass: a failed verdict and a step that could not run or be scored. */
export const NOT_PASSED: ReadonlySet<string> = new Set(["fail", "error"]);

/** The summary's pass, fail and error counts (regression-testing docs: "pass / fail / error counts"). */
export function caseCounts(summary: Record<string, unknown> | undefined): { failed: number | null; errors: number } {
  const failed = behaviorFailures(summary);
  return { failed: failed === undefined ? 0 : failed, errors: summaryCount(summary, "errors") };
}

function validCount(value: unknown): value is number | null | undefined {
  return value == null || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
}

/** A rounded rate cannot override a failure count. Null means a failure with no exact count, undefined no verdict. */
function behaviorFailures(summary: Record<string, unknown> | undefined): number | null | undefined {
  const { passed, failed, behavior_evaluated: evaluated, pass_rate: rate } = summary ?? {};
  if (validCount(failed) && failed != null && failed > 0) return failed;
  if (!validCount(passed) || !validCount(failed) || !validCount(evaluated) || evaluated === 0) return undefined;
  if (passed != null && evaluated != null) {
    if (passed > evaluated) return undefined;
    if (passed < evaluated) return failed == null ? evaluated - passed : undefined;
  }

  if (rate != null) {
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0 || rate > 1) return undefined;
    if (rate === 1) return passed === 0 ? undefined : 0;
    return failed === 0 || (passed != null && passed === evaluated) ? undefined : null;
  }
  // Older instances can report only the passed count.
  if (rate === null) return undefined;
  return (passed ?? 0) > 0 || (evaluated != null && failed === 0) ? 0 : undefined;
}

function summaryCount(summary: Record<string, unknown> | undefined, key: string): number {
  const value = Number(summary?.[key] ?? 0);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Counts that are no pass. Besides a failed or errored verdict, a step or case
 * that was never measured makes the run say nothing about the solution; the
 * instance then marks it not comparable and leaves out its pass rate. An
 * instance older than a count does not send it, which reads as 0.
 */
export const NOT_PASSED_COUNTS = ["failed", "errors", "technical_errors", "not_run", "cases_not_run", "missing_results", "unmeasurable_cases", "skipped"];
/** Counts a person clears: a manual verdict, or a value or knowledge base the case needs. */
export const WAITING_COUNTS = ["pending_review", "calibration_required"];

/** The instance's regression-testing page, where its results table names the statuses. */
export const TESTING_PAGE = "concepts/regression-testing";

/**
 * A result status that is neither a pass nor a failed verdict. Agents meet
 * these in `test run` and `trace` and look them up with `cavelon explain`,
 * but they are no error code, so the instance's catalog does not list them;
 * the meanings follow the instance's regression-testing docs.
 */
export interface CaseStatus {
  status: string;
  /** The run summary's counts of this status. */
  counts: string[];
  /** A few words, printed next to the count. */
  short: string;
  meaning: string;
  next: string;
  /** The section of the regression-testing page that says more. */
  section: string;
}

export const CASE_STATUSES: readonly CaseStatus[] = [
  {
    status: "calibration_required",
    counts: ["calibration_required"],
    short: "a knowledge base or value the case needs was not ready",
    meaning:
      "The instance did not run the case. When it accepted the run (its preflight), a knowledge base the case needs had no ready documents (knowledge_base_not_ready), or a {{var:…}} value the case refers to was not set (tenant_value_missing); the result's reason names which. The run keeps that verdict even if the documents become ready while it runs.",
    next: "Wait until the knowledge base's documents are processed (`cavelon wait` on the upload's operation), or set the value (`cavelon variables set`), then start a new run.",
    section: "preflight-is-decided-when-the-run-is-accepted",
  },
  {
    status: "pending_review",
    counts: ["pending_review"],
    short: "the answer waits for a person's verdict",
    meaning: "The case ran, and its answer waits for a manual verdict: Auto-Evaluate is off for the suite, so no judge scored it.",
    next: "Tell the person: they set Pass, Fail or Skip on the result in the instance. To have the judge score it, turn Auto-Evaluate on for the suite and run it again.",
    section: "reviewing-results",
  },
  {
    status: "not_run",
    counts: ["not_run", "cases_not_run", "missing_results"],
    short: "the step produced no result",
    meaning:
      "The step produced no result: the run was cancelled or stopped before it (after repeated provider refusals, for example), or the case was held back before any step ran. The run is not comparable and has no pass rate.",
    next: "`cavelon trace <test-run-id>` shows which steps ran and the reasons recorded; fix the cause and start a new run.",
    section: "reviewing-results",
  },
  {
    status: "not_evaluated",
    counts: ["unevaluated_steps"],
    short: "a preparation step, not scored",
    meaning:
      "A preparation step (`evaluate: false`, or a fixed response): it sets up the dialog for a later step and is not scored, so it counts toward neither side of the pass rate. It does not fail a run.",
    next: "Nothing, unless the step should be judged: then give it `evaluate: true` and a reference answer or criteria.",
    section: "reviewing-results",
  },
  {
    status: "skip",
    counts: ["skipped"],
    short: "the step was skipped",
    meaning: "The step was skipped: a person set a Skip verdict to park the case, or the run was cancelled before the step. The run is not comparable and has no pass rate.",
    next: "When the case applies again, a person replaces the Skip verdict in the instance; after a cancelled run, start a new one.",
    section: "reviewing-results",
  },
];

/** A case status by its name or a summary count's, as people write it: "Calibration Required", "skipped". */
export function caseStatus(name: string): CaseStatus | undefined {
  const wanted = name.trim().toLowerCase().replaceAll(" ", "_").replaceAll("-", "_");
  return CASE_STATUSES.find((s) => s.status === wanted || s.counts.includes(wanted));
}

export interface RunVerdict {
  /** Every count above 0 that is no pass, by the summary's own field names. */
  counts: Record<string, number>;
  /** False when the instance says the run cannot be compared; null when it does not say. */
  comparable: boolean | null;
  non_comparable_reasons: string[];
  /** 0 passed; 1 failed or measured nothing; 5 answers wait for a person. */
  exit_code: 0 | 1 | 5;
}

/**
 * Whether a finished run passed, by its summary. The regression-testing docs
 * say to treat a run without a pass rate as failed; an instance that publishes
 * `comparable` says so directly, and an older one sends `pass_rate: null`.
 */
export function runVerdict(summary: Record<string, unknown> | undefined): RunVerdict {
  const counts: Record<string, number> = {};
  const failed = behaviorFailures(summary);
  for (const key of [...NOT_PASSED_COUNTS, ...WAITING_COUNTS]) {
    const value = key === "failed" ? failed : summaryCount(summary, key);
    if (value != null && value > 0) counts[key] = value;
  }
  const said = summary?.comparable;
  const comparable = typeof said === "boolean" ? said : summary && "pass_rate" in summary && summary.pass_rate == null ? false : null;
  const reasons = Array.isArray(summary?.non_comparable_reasons) ? summary.non_comparable_reasons.map(String) : [];
  let exitCode: RunVerdict["exit_code"] = 0;
  if (failed === null || NOT_PASSED_COUNTS.some((k) => k in counts)) exitCode = 1;
  else if (WAITING_COUNTS.some((k) => k in counts)) exitCode = 5;
  else if (comparable === false) exitCode = 1;
  return { counts, comparable, non_comparable_reasons: reasons, exit_code: exitCode };
}

/** "3 not run, 2 pending review (the answer waits for a person's verdict)": a waiting count says why. */
export function countsText(counts: Record<string, number>): string {
  return Object.entries(counts)
    .map(([key, value]) => {
      const why = WAITING_COUNTS.includes(key) ? caseStatus(key)?.short : undefined;
      return `${value} ${key === "errors" ? "errored" : key.replaceAll("_", " ")}${why ? ` (${why})` : ""}`;
    })
    .join(", ");
}

/** How a test run treated what the solution's agents learned from earlier runs (Experience), as the run records it. */
export interface RunExperience {
  /** "off" or "waiting" when the run measured: it votes for no release gate or readiness and is no baseline; null for a usual run. */
  measured: "off" | "waiting" | null;
  /** Whether an agent of the solution learns, as the run's stamp records it; null when the stamp does not say. */
  enabled: boolean | null;
  /** The released insights the agents held when the run started. */
  insights: number | null;
  /** The insights waiting for review that a "waiting" run held too. */
  waiting: number | null;
  agents: Array<{ slug: string; insights: number | null; waiting: number | null }>;
  /** What the run's stages were handed, once the run is done. */
  handed: { stages: number | null; insights: number | null; waiting: number | null } | null;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * A test run's Experience from its `config`: the choice it was started with
 * (`config.experience`) and what its agents held and handed
 * (`config.stamp.experience`). Undefined on an instance that records neither.
 */
export function runExperience(config: unknown): RunExperience | undefined {
  const cfg = record(config);
  const choice = cfg?.experience;
  const stamp = record(record(cfg?.stamp)?.experience);
  if (choice === undefined && !stamp) return undefined;
  const measured =
    choice === "off" || stamp?.off_for_run === true ? "off" : choice === "waiting" || stamp?.waiting_for_run === true ? "waiting" : null;
  const handed = record(stamp?.handed);
  const agents = Array.isArray(stamp?.agents) ? stamp.agents : [];
  return {
    measured,
    enabled: typeof stamp?.enabled === "boolean" ? stamp.enabled : null,
    insights: count(stamp?.insights),
    waiting: count(stamp?.waiting),
    agents: agents
      .map(record)
      .filter((a): a is Record<string, unknown> => typeof a?.slug === "string")
      .map((a) => ({ slug: a.slug as string, insights: count(a.insights), waiting: count(a.waiting) })),
    handed: handed ? { stages: count(handed.stages), insights: count(handed.insights), waiting: count(handed.waiting) } : null,
  };
}

/** The measurement a run was, in words; empty for a usual run. */
export function measuredText(measured: RunExperience["measured"]): string {
  if (!measured) return "";
  const what = measured === "off" ? "without what the agents learned (experience off)" : "with the insights that wait for review (experience waiting)";
  return `a measurement ${what}: it votes for no release gate or readiness and is no baseline`;
}

/**
 * A run's Experience in a line or two: what the agents held, what the stages
 * were handed, and a warning when agents that hold insights handed none to a
 * run that should have received them. Empty when no agent learns.
 */
export function experienceLines(experience: RunExperience | undefined): string[] {
  if (!experience) return [];
  const lines: string[] = [];
  if (experience.measured) lines.push(`Experience: ${measuredText(experience.measured)}.`);
  if (experience.enabled === true || experience.insights !== null) {
    const parts: string[] = [];
    if (experience.insights !== null) {
      const perAgent = experience.agents.filter((a) => a.insights !== null).map((a) => `${a.slug} ${a.insights}`);
      parts.push(
        `the agents held ${experience.insights} released insight${experience.insights === 1 ? "" : "s"}` +
          (perAgent.length ? ` (${perAgent.join(", ")})` : "") +
          (experience.waiting ? `, ${experience.waiting} waiting for review` : ""),
      );
    }
    const h = experience.handed;
    if (h && h.insights !== null) {
      parts.push(
        `the run's stages were handed ${h.insights}${h.waiting ? ` (+${h.waiting} waiting)` : ""}` +
          (h.stages !== null ? ` over ${h.stages} stage${h.stages === 1 ? "" : "s"}` : ""),
      );
    }
    if (parts.length) lines.push(`Experience: ${parts.join("; ")}.`);
  }
  const h = experience.handed;
  if (experience.measured !== "off" && h?.insights === 0 && !h.waiting && (experience.insights ?? 0) > 0) {
    lines.push(
      "  No insight reached this run. An agent that keeps its insights apart (experience_config.scope_path) hands a case only " +
        "what was filed under that case's own value, so cases whose inputs carry other values than the real runs receive nothing.",
    );
  }
  return lines;
}

/** The case statuses behind a run's counts, for the `cavelon explain` that says what to do. */
function explainedStatuses(counts: Record<string, number>): string[] {
  const statuses = Object.keys(counts).map((key) => caseStatus(key)?.status);
  return [...new Set(statuses.filter((s): s is string => Boolean(s)))];
}

/** At most this many cases are named per run; `cavelon trace <run>` lists them all. */
const MAX_CASES = 5;
const REASON_CHARS = 500;
/** A failed step's answer is shown this long under it; `cavelon trace <run>` shows more. */
const ANSWER_CHARS = 200;

export interface FailedCase {
  case: string;
  step: number | null;
  status: string;
  /** What the instance recorded: the error, else the judge's reasoning. */
  reason: string | null;
  /** The trigger run a trigger case started. */
  run_id: string | null;
  /** The step's assertions that failed (`answered_by billing`); none when the instance sends no breakdown. */
  failed_assertions: string[];
  /** The step's answer, shortened. */
  answer: string | null;
}

export interface ResultFailure {
  type: "test_run";
  status?: "failed" | "cancelled" | "degraded";
  error?: string;
  id: string;
  suite: string;
  failed_cases: number | null;
  errored_cases: number;
  /** Every count of the summary above 0 that is no pass, by its field name. */
  counts: Record<string, number>;
  comparable: boolean | null;
  non_comparable_reasons: string[];
  /** 1: cases failed or were not measured; 5: answers wait for a person. */
  exit_code: 1 | 5;
  cases: FailedCase[];
  trace: string;
}

export function failedCase(r: TestResultState, max = REASON_CHARS): FailedCase {
  const reason = r.error_message ?? r.llm_judge_reasoning ?? null;
  return {
    case: r.test_case_name ?? r.id,
    step: r.step_order ?? null,
    status: r.status,
    reason: reason ? clip(reason, max) : null,
    run_id: r.agent_run_id ?? null,
    failed_assertions: failedAssertions(r.judge_breakdown),
    answer: r.generated_answer ? clip(r.generated_answer.replace(/\s+/g, " ").trim(), ANSWER_CHARS) : null,
  };
}

/** The suite's batch GET lists the passes in execution order. */
export interface TestRunBatch {
  id: string;
  suite_id: string;
  suite_name?: string | null;
  repetitions?: number;
  summary?: { passes?: { planned?: number } };
  runs: Array<Pick<TestRunState, "id" | "status" | "summary">>;
}

export async function readTestBatch(ctx: Context, suiteId: string, batchId: string): Promise<TestRunBatch> {
  const batch = await callStable<TestRunBatch>(ctx, "GET", "/api/v1/test-suites/{suite_id}/batches/{batch_id}", "test runs", {
    params: { suite_id: [suiteId], batch_id: [batchId] },
  });
  batch.repetitions ??= batch.summary?.passes?.planned;
  return batch;
}

export function readLinkedBatch(ctx: Context, ref: NonNullable<Operation["result_ref"]>): Promise<TestRunBatch> {
  const match = /^\/api\/v1\/test-suites\/([^/]+)\/batches\/([^/]+)$/.exec(ref.href ?? "");
  if (!match || match[2] !== ref.id) {
    throw new CavelonError(ExitCode.failure, { code: "invalid_batch_reference", message: `Missing or invalid result link for test run batch ${ref.id}.` });
  }
  return readTestBatch(ctx, match[1]!, ref.id);
}

export interface OperationTestResult {
  run?: TestRunState;
  batch?: TestRunBatch;
  verdictIds?: ReadonlySet<string>;
  experiences?: Map<string, RunExperience>;
  failures: ResultFailure[];
  unknown?: {
    id: string;
    verdict: "unknown";
    code: string;
    status?: number;
    exit_code: CavelonError["exitCode"];
    hint: string;
  };
}

export function unknownLine(result: NonNullable<OperationTestResult["unknown"]>): string {
  return `  Test verdict unknown for ${result.id} (${result.code}). ${result.hint}`;
}

/**
 * The run's Experience (what its agents held and handed, and whether it was a
 * measurement). A run that cannot be read only goes without these lines: its
 * results are what the trace is for.
 */
export async function testRunExperience(ctx: Context, id: string) {
  try {
    const run = await callStable<TestRunState>(ctx, "GET", "/api/v1/test-runs/{run_id}", "test runs", { params: { run_id: [id] } });
    return runExperience(run.config);
  } catch (error) {
    if (error instanceof CavelonError) return undefined;
    throw error;
  }
}

/** Optional reads share the wait budget, after all available verdicts are known. */
export async function readResultDetails(ctx: Context, result: OperationTestResult, deadline = Infinity, includeExperience = false) {
  for (const failure of result.failures) {
    if (Date.now() >= deadline) return;
    try {
      const results = await callStable<TestResultState[]>(ctx, "GET", "/api/v1/test-runs/{run_id}/results", "test results", { params: { run_id: [failure.id] } });
      failure.cases = results.filter((r) => NOT_PASSED.has(r.status) || WAITING_COUNTS.includes(r.status)).slice(0, MAX_CASES).map((r) => failedCase(r));
    } catch (error) {
      if (!(error instanceof CavelonError)) throw error;
      ctx.warn(`Could not read the cases of test run ${failure.id} (${error.message}).`);
    }
  }
  // Only the individual run carries its Experience stamp.
  if (includeExperience && result.batch) {
    result.experiences = new Map();
    for (const pass of result.batch.runs) {
      if (Date.now() >= deadline) return;
      const exp = await testRunExperience(ctx, pass.id);
      if (exp) result.experiences.set(pass.id, exp);
    }
  }
}

function hasVerdict(run: Pick<TestRunState, "status" | "summary">): boolean {
  if (run.status !== "completed") return ["failed", "degraded", "cancelled"].includes(run.status);
  const summary = record(run.summary);
  return runVerdict(summary).exit_code !== 0 || behaviorFailures(summary) === 0;
}

function runFailure(run: TestRunState): ResultFailure | undefined {
  // Active passes can already carry partial counts. Only a terminal pass has a verdict.
  const stopped = run.status === "failed" || run.status === "cancelled" || run.status === "degraded" ? run.status : undefined;
  if (!stopped && run.status !== "completed") return undefined;
  const verdict = runVerdict(run.summary);
  const exitCode = stopped ? ExitCode.failure : verdict.exit_code;
  if (exitCode === 0) return undefined;
  const { failed, errors } = caseCounts(run.summary);
  return {
    type: "test_run",
    id: run.id,
    suite: run.suite_name ?? run.suite_id,
    failed_cases: failed,
    errored_cases: errors,
    ...verdict,
    exit_code: exitCode,
    ...(stopped ? { status: stopped } : {}),
    ...(stopped && typeof run.summary?.error === "string" ? { error: clip(run.summary.error, REASON_CHARS) } : {}),
    cases: [],
    trace: cavelonCommand("trace", run.id),
  };
}

async function readSingleRun(ctx: Context, id: string): Promise<TestRunState> {
  const read = () => callStable<TestRunState>(ctx, "GET", "/api/v1/test-runs/{run_id}", "test runs", { params: { run_id: [id] } });
  try {
    return await read();
  } catch (error) {
    // The operation may become visible before its result. Retry a missing run once.
    if (!(error instanceof CavelonError) || error.status !== 404) throw error;
    return read();
  }
}

/** The start response also identifies the result when an older operation omits its link. */
export async function readOperationTestResult(ctx: Context, op: Operation, start?: TestRunState): Promise<OperationTestResult | undefined> {
  try {
    return await readResult(ctx, op, start);
  } catch (error) {
    const ref = op.result_ref;
    if (!(error instanceof CavelonError) || error.code === "invalid_batch_reference") throw error;
    if (start && error.exitCode !== ExitCode.timeout && error.code !== "test_result_unavailable") throw error;
    const id = ref?.id ?? start?.batch_id ?? start?.id;
    if (!id) throw error;
    if (op.status === "succeeded") {
      return {
        failures: [],
        unknown: {
          id, verdict: "unknown", code: error.code, status: error.status, exit_code: error.exitCode,
          hint: error.exitCode === ExitCode.timeout
            ? "The wait expired while reading the verdict. Use resume to check again."
            : `Check again with ${cavelonCommand("wait", op.id)}.`,
        },
      };
    }
    if (start || ref?.type !== "test_run") throw error;
    ctx.warn(`Could not read test run ${ref.id} to see whether its cases passed (${error.message}); \`${cavelonCommand("trace", ref.id)}\` shows them.`);
    return undefined;
  }
}

async function readResult(ctx: Context, op: Operation, start?: TestRunState): Promise<OperationTestResult | undefined> {
  const ref = op.result_ref;
  let batch: TestRunBatch | undefined;
  if (ref?.type === "test_run_batch") batch = await readLinkedBatch(ctx, ref);
  else if (!ref && start?.batch_id && start.batch_operation_id === op.id) batch = await readTestBatch(ctx, start.suite_id, start.batch_id);
  if (batch) {
    const failures: ResultFailure[] = [];
    const planned = batch.repetitions ?? batch.runs.length;
    const finished = new Set<string>();
    for (const pass of batch.runs) {
      if (pass.id && hasVerdict(pass)) finished.add(pass.id);
      const failure = runFailure({ ...pass, suite_id: batch.suite_id, suite_name: batch.suite_name });
      if (failure) failures.push(failure);
    }
    if (op.status === "succeeded" && (finished.size < planned || !finished.size)) {
      return {
        batch, failures, verdictIds: finished,
        unknown: {
          id: batch.id, verdict: "unknown", code: "test_result_unavailable", exit_code: ExitCode.failure,
          hint: batch.repetitions == null
            ? `Missing pass verdicts. Check again with ${cavelonCommand("wait", op.id)}.`
            : `Found ${finished.size} of ${planned} planned pass verdicts. Check again with ${cavelonCommand("wait", op.id)}.`,
        },
      };
    }
    return { batch, failures, verdictIds: finished };
  }
  const id = ref?.type === "test_run" ? ref.id : (ref ? undefined : start?.id);
  if (!id) return undefined;
  const run = await readSingleRun(ctx, id);
  if (op.status === "succeeded") {
    if (run?.id !== id || !hasVerdict(run)) {
      throw new CavelonError(ExitCode.failure, {
        code: "test_result_unavailable", message: `No final verdict for test run ${id}.`,
        hint: `Check again with ${cavelonCommand("wait", op.id)}.`,
      });
    }
  }
  const failure = runFailure(run);
  return { run, failures: failure ? [failure] : [] };
}

/** "Counter loop (step 1)". */
export function caseLabel(c: Pick<FailedCase, "case" | "step">): string {
  return c.step === null ? c.case : `${c.case} (step ${c.step})`;
}

function failureHeading(failure: ResultFailure): string {
  const head = `  test run ${failure.id} (${failure.suite})`;
  if (failure.status === "cancelled") return `${head} was cancelled${failure.error ? ": " + failure.error : ""}`;
  if (failure.status === "failed") return `${head} worker failed${failure.error ? ": " + failure.error : ""}`;
  const counts = countsText(failure.counts);
  if (failure.status === "degraded") return `${head} finished degraded after technical errors${counts ? ": " + counts : ""}`;
  if (failure.failed_cases === null) return `${head} finished with a pass rate below 1 and no failure count`;
  if (!counts) return `${head} finished, but it measured nothing comparable and has no pass rate`;
  return `${head} finished, but ${failure.exit_code === 5 ? "answers wait for a person" : "cases did not pass"}: ${counts}`;
}

/** The failure as lines under the operation. */
export function failureLines(failure: ResultFailure, includeTrace = true): string {
  const lines = [failureHeading(failure)];
  if (failure.comparable === false && failure.non_comparable_reasons.length) lines.push(`  Not comparable: ${failure.non_comparable_reasons.join(", ")}`);
  for (const c of failure.cases) {
    lines.push(`    ${caseLabel(c)}  ${c.status}${c.reason ? ": " + c.reason : ""}`);
    if (c.failed_assertions.length) lines.push(`      failed: ${c.failed_assertions.join(", ")}`);
    if (c.answer) lines.push(`      answer: ${c.answer}`);
  }
  const shown = failure.cases.length;
  const total = (failure.failed_cases ?? 0) + failure.errored_cases + WAITING_COUNTS.reduce((sum, key) => sum + (failure.counts[key] ?? 0), 0);
  if (total > shown) lines.push(`    … ${total - shown} more`);
  const statuses = explainedStatuses(failure.counts);
  if (statuses.length) lines.push(`  What to do: ${statuses.map((s) => cavelonCommand("explain", s)).join("; ")}`);
  if (includeTrace) lines.push(`  Look closer: ${failure.trace}`);
  return lines.join("\n");
}
