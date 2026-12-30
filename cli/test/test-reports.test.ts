import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { randomUUID } from "node:crypto";
import { existsSync, promises as fs, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { COMMANDS } from "../src/commands/index.js";
import type { InStream } from "../src/io.js";
import { createMcpServer } from "../src/mcp.js";
import { operationAt, schemaErrors } from "../src/openapi.js";
import { openapiSnapshot, startFakeServer, type FakeServer } from "./fake-server.js";
import { askingClient, cli, login, sandbox } from "./helpers.js";

const a = randomUUID(), b = randomUUID(), suite = randomUUID();
const compare = ["test", "compare", a, b];
const report = ["test", "report", b];
const sb = sandbox();
let server: FakeServer;
let status: number;
let comparison: Record<string, any>;
let acceptance: Record<string, any>;
const side = (status: string) => ({ status, generated_answer: null, score: null, latency_ms: null });
const pair = (change: string, before: string, after: string) => ({
  case_id: randomUUID(), test_case_name: change, step_order: 0, attempt: 2, change, user_message: "private",
  a: side(before), b: side(after), delta: null,
});
async function connectMcp() {
  const io = { cwd: sb.home, env: sb.env, stdout: { write: () => true }, stderr: { write: () => true },
    stdin: Readable.from([]) as unknown as InStream, now: () => new Date(), sleep: async () => {} };
  const mcp = createMcpServer(io, COMMANDS);
  const [left, right] = InMemoryTransport.createLinkedPair();
  const client = askingClient();
  await mcp.connect(right);
  await client.connect(left);
  return client;
}

let reader: ReturnType<typeof askingClient>;
async function mcpSummary(name: "test_report" | "test_compare") {
  const args = name === "test_report" ? { run: b } : { run: a, other_run: b };
  const result = await reader.callTool({ name, arguments: args });
  expect(result.isError).toBeFalsy();
  return JSON.parse((result.content as Array<{ text: string }>)[0]!.text);
}

beforeAll(async () => {
  server = await startFakeServer(req => {
    if (req.path === `/api/v1/test-runs/${a}/compare/${b}`) return { status, body: comparison };
    if (req.path === `/api/v1/test-runs/${b}/report`) return { status, body: acceptance };
    return undefined;
  });
  const tenant = server.addTenant("acme");
  const second = server.addTenant("second");
  await login(sb, server.url, server.addToken({ kind: "pat", tenantIds: [tenant, second], defaultTenant: tenant }));
  reader = await connectMcp();
});
afterAll(async () => { await reader.close(); sb.cleanup(); await server.close(); });
beforeEach(() => {
  status = 200;
  const run = { created_at: null, config: {}, status: "completed", summary: { pass_rate: 0.3333, passed: 1, failed: 2 } };
  comparison = {
    suite_id: suite, comparable: true, non_comparable_reasons: [], overall_delta: 0,
    run_a: { ...run, id: a }, run_b: { ...run, id: b, summary: { ...run.summary, regressions: { against_baseline: false } } },
    a_is_b_reference: true, regressed: 1, improved: 1, unchanged: 1,
    pairs: [pair("regressed", "pass", "fail"), pair("improved", "fail", "pass"), pair("unchanged", "fail", "fail")],
  };
  acceptance = { kind: "run", run: { id: b, suite_id: suite, status: "completed" }, content_included: false,
    results: { steps: { comparable: true, passed: 2, failed: 1, pass_rate: 0.6667 } },
    gate: { applies: false, met: true }, failures: [], rows: [] };
});

it("separates a named reference from an approved baseline and pages step attempts without content", async () => {
  const result = await cli(sb, [...compare, "--json", "--limit", "2"]);
  expect(result.code).toBe(0);
  expect(result.json()).toMatchObject({
    comparable: true, a_is_b_reference: true, a_is_b_baseline: false,
    counts: { regressed: 1, improved: 1, still_failing: 1 },
    changes: { total: 3, next_cursor: "2", items: [{ change: "regressed", attempt: 2 }, { change: "improved" }] },
  });
  expect(result.stdout).not.toContain("private");
  comparison.run_b.summary.regressions.against_baseline = true;
  const next = await cli(sb, [...compare, "--json", "--cursor", "2"]);
  expect(next.json()).toMatchObject({ a_is_b_baseline: true, changes: { items: [{ change: "still_failing" }] } });
  const doc = JSON.parse(openapiSnapshot());
  const op = operationAt(doc, "GET", "/api/v1/test-runs/{run_id}/compare/{other_id}")!;
  expect(schemaErrors(doc, op.responses["200"]!.content!["application/json"]!.schema!, comparison)).toEqual([]);
});

const states = ["pending", "running", "completed", "cancelled", "failed", "degraded"];
const runs = states.flatMap(status => [false, true].map(empty => ({ status, empty })));
const matrix = runs.flatMap(first => runs.map(second => ({ first, second })));
async function checkComparison(expected: Record<string, unknown>) {
  const summary = (await cli(sb, [...compare, "--json"])).json();
  expect(summary).toMatchObject(expected);
  expect(await mcpSummary("test_compare")).toEqual(summary);
  return (await cli(sb, compare)).stdout;
}

it.each(matrix)("checks $first vs $second in text, JSON and MCP", async ({ first, second }) => {
  for (const [run, state] of [[comparison.run_a, first], [comparison.run_b, second]]) {
    run.status = state.status;
    if (state.empty) run.summary = {};
  }
  const provisional = [first, second].some(run => ["pending", "running"].includes(run.status));
  const comparable = first.status === "completed" && second.status === "completed" ? true : null;
  const text = await checkComparison({ provisional, server_comparable: true, comparable,
    run_a: { has_evaluated_results: true }, run_b: { has_evaluated_results: true },
    comparison_reason: comparable ? null : expect.stringContaining("completed") });
  expect(text.includes("Provisional")).toBe(provisional);
  expect(text).toContain(comparable ? "\nComparable" : "Comparability unknown");
  expect(text).toContain("Raw server_comparable: true");
  expect(text).not.toContain("no evaluated results");
});

it.each(["pending", "running", "cancelled", "completed"])("uses a %s run's fail before its summary is available", async status => {
  comparison.run_b.status = status;
  comparison.run_b.summary = {};
  comparison.pairs = [pair("regressed", "pass", "fail")];
  comparison.improved = comparison.unchanged = 0;
  const text = await checkComparison({ run_b: { has_evaluated_results: true }, comparable: status === "completed" ? true : null,
    comparison_reason: status === "completed" ? null : expect.stringContaining("completed") });
  expect(text).toMatch(/regressed.*pass.*fail/);
  expect(text).not.toContain("no evaluated results");
});

it.each(["running", "cancelled", "completed"])("leaves missing evidence unknown opposite a %s run", async status => {
  comparison.run_a.status = "cancelled";
  comparison.run_a.summary = {};
  comparison.run_b.status = status;
  comparison.run_b.summary = {};
  comparison.regressed = comparison.improved = comparison.unchanged = 0;
  for (const hasRow of [false, true]) {
    comparison.pairs = hasRow ? [{ ...pair("new", "pass", "pass"), a: null }] : [];
    comparison.new = comparison.pairs.length;
    const text = await checkComparison({ run_a: { has_evaluated_results: null }, run_b: { has_evaluated_results: hasRow || null },
      comparable: null, counts: null, changes: null, ...(status === "running" && { comparison_reason: expect.stringContaining("completed") }) });
    expect(text).toContain("evaluated results unknown");
    expect(text).not.toContain("no evaluated results");
    expect(text).not.toContain("Step attempts:");
  }
});

it.each(["not_evaluated", "pass", "fail"])("checks an older summary against returned %s steps", async step => {
  comparison.run_a.summary = comparison.run_b.summary = { passed: 1, behavior_evaluated: 1, comparable: true };
  comparison.pairs = [pair("unchanged", step, step)];
  comparison.regressed = comparison.improved = 0;
  const evaluated = step !== "not_evaluated";
  const evidence = { has_evaluated_results: evaluated, ...(evaluated ? {} : { evaluation_note: expect.stringContaining("summary") }) };
  const text = await checkComparison({ comparable: evaluated || null, run_a: evidence, run_b: evidence });
  if (evaluated) expect(text).toContain("\nComparable");
  else {
    expect(text).toContain("no evaluated results");
    expect(text).toContain("summary");
    expect(text).toContain("Comparability unknown");
  }
});

const cancelled = {
  total: 2, missing_results: 1, not_run: 1, passed: 1, failed: 0, behavior_evaluated: 1,
  comparable: false, non_comparable_reasons: ["not_run"],
};

it.each(["a", "b", "both"])("uses returned steps after cancellation on %s despite planned totals", async which => {
  for (const key of ["a", "b"]) {
    if (which === "both" || which === key) Object.assign(comparison[`run_${key}`], { status: "cancelled", summary: { ...cancelled } });
    else comparison[`run_${key}`].summary = { passed: 1 };
  }
  comparison.regressed = comparison.improved = 0;
  comparison.comparable = false;
  comparison.non_comparable_reasons = ["not_run"];
  for (const [step, missing, storedNotRun] of [
    ["not_evaluated", 1, false], ["pass", 1, false], ["not_evaluated", 0, true], ["not_evaluated", 0, false],
  ] as const) {
    const row = (status: string) => pair("unchanged", which === "b" ? "pass" : status, which === "a" ? "pass" : status);
    comparison.pairs = storedNotRun ? [row(step), row("not_run")] : [row(step)];
    comparison.unchanged = comparison.pairs.length;
    const expected: Record<string, unknown> = { comparable: false, non_comparable_reasons: ["not_run"] };
    for (const key of ["a", "b"]) {
      const run = comparison[`run_${key}`];
      const stopped = run.status === "cancelled";
      if (stopped) run.summary.missing_results = missing;
      const evaluated = !stopped || step === "pass";
      expected[`run_${key}`] = { has_evaluated_results: evaluated, evaluation_source: "steps",
        evaluation_note: evaluated ? null : expect.stringContaining("summary") };
    }
    const text = await checkComparison(expected);
    expect(text).toContain(step === "pass" ? "returned steps" : "no evaluated results");
    expect(text.includes("Step results disagree")).toBe(step !== "pass");
  }
});

it.each(["a", "b"])("uses counts only once deletion removes the last step on %s", async key => {
  const run = comparison[`run_${key}`];
  run.summary = { total_steps: 2, executed_steps: 2, passed: 1, failed: 0, behavior_evaluated: 1, unevaluated_steps: 1 };
  comparison.regressed = comparison.improved = 0;
  // Deleting a scored case can leave a preparation step and the original summary.
  comparison.pairs = [pair("unchanged", key === "a" ? "not_evaluated" : "pass", key === "b" ? "not_evaluated" : "pass")];
  const remaining = await checkComparison({ comparable: null, [`run_${key}`]: {
    has_evaluated_results: false, evaluation_note: expect.stringContaining("summary"),
  } });
  expect(remaining).toContain("no evaluated results");
  const change = key === "a" ? "new" : "missing";
  comparison.pairs = [{ ...pair(change, "pass", "pass"), [key]: null }];
  comparison.unchanged = 0;
  comparison[change] = 1;
  const deleted = await checkComparison({ comparable: true, [`run_${key}`]: {
    has_evaluated_results: true, evaluation_source: "summary", evaluation_note: null,
  } });
  expect(deleted).toContain("stored summary");
  run.summary = {};
  expect(await checkComparison({ comparable: null, [`run_${key}`]: {
    has_evaluated_results: null, evaluation_source: null,
  } })).toContain("evaluated results unknown");
});

it.each(["a", "b"] as const)("reports only the returned preparation step while %s is running", async key => {
  const row = pair("unchanged", "pass", "pass");
  row[key].status = "not_evaluated";
  comparison.pairs = [row];
  comparison.improved = comparison.regressed = 0;
  Object.assign(comparison[`run_${key}`], { status: "running", config: { case_steps: { [row.case_id]: 2 } }, summary: {} });
  const text = await checkComparison({ provisional: true, comparable: null, comparison_reason: expect.stringContaining("completed"),
    [`run_${key}`]: { has_evaluated_results: false, evaluation_source: "steps", evaluation_note: null } });
  expect(text).toContain("no evaluated results (returned steps)");
});

it("checks the returned steps beyond the local page of changes", async () => {
  comparison.pairs = Array.from({ length: 105 }, () => pair("case_changed", "not_evaluated", "not_evaluated"));
  comparison.regressed = comparison.improved = comparison.unchanged = 0;
  comparison.case_changed = 105;
  comparison.run_a.summary = comparison.run_b.summary = {};
  comparison.pairs[104].a.status = "pass";
  comparison.pairs[104].b.status = "fail";
  const text = await checkComparison({ comparable: true, changes: { total: 105, next_cursor: "20" } });
  expect(text).toContain("More:");
  expect(text).toContain("has evaluated results");
});

it("checks each side independently for disjoint cases", async () => {
  comparison.run_a.summary = { total_steps: 1, passed: 1 };
  comparison.run_b.summary = {};
  comparison.pairs = [{ ...pair("missing", "not_evaluated", "pass"), b: null }, { ...pair("new", "pass", "fail"), a: null }];
  comparison.new = comparison.missing = 1;
  comparison.regressed = comparison.improved = comparison.unchanged = 0;
  expect(await checkComparison({ run_a: { has_evaluated_results: false }, run_b: { has_evaluated_results: true }, comparable: null }))
    .toContain("no evaluated results");
  comparison.pairs[0].a.status = "pass";
  expect(await checkComparison({ comparable: true })).toContain("\nComparable");
});

it("keeps positive step evidence over zero counts and distinguishes zero from absent counts", async () => {
  comparison.run_a.summary = { behavior_evaluated: 0 };
  comparison.run_b.summary = { passed: 0, failed: 0 };
  const text = await checkComparison({ comparable: true, run_a: { has_evaluated_results: true }, run_b: { has_evaluated_results: true } });
  expect(text).toContain("Step results disagree");
  comparison.pairs = [];
  expect(await checkComparison({ comparable: null, run_a: { has_evaluated_results: false }, run_b: { has_evaluated_results: false } }))
    .toContain("no evaluated results");
  comparison.run_b.summary = { passed: 0 };
  expect(await checkComparison({ run_b: { has_evaluated_results: null } })).toContain("evaluated results unknown");
});

it("requires a pass or fail among returned steps even without totals", async () => {
  comparison.run_a.summary = comparison.run_b.summary = {};
  comparison.pairs = [pair("unchanged", "future_status", "not_evaluated")];
  comparison.regressed = comparison.improved = 0;
  delete comparison.unchanged;
  const text = await checkComparison({ run_a: { has_evaluated_results: false }, run_b: { has_evaluated_results: false } });
  expect(text).toContain("no evaluated results");
});

it.each(states)("keeps a blocker decisive with a %s run", async state => {
  comparison.run_b.status = state;
  comparison.run_b.summary = {};
  comparison.comparable = false;
  comparison.non_comparable_reasons = ["judge_changed"];
  const summary = (await cli(sb, [...compare, "--json"])).json();
  expect(summary).toMatchObject({ server_comparable: false, comparable: false, non_comparable_reasons: ["judge_changed"] });
  expect(await mcpSummary("test_compare")).toEqual(summary);
  expect((await cli(sb, compare)).stdout).toMatch(/Not comparable.*judge_changed/);
});

it("requires measured outcomes even when an older summary has no behavior count", async () => {
  comparison.pairs = [];
  comparison.run_a.summary = { passed: 1 };
  comparison.run_b.summary = { failed: 1 };
  expect((await cli(sb, [...compare, "--json"])).json()).toMatchObject({ comparable: true });
  for (const summary of [{ comparable: true }, { behavior_evaluated: 0, passed: 1 }, { executed_steps: 1 }, { passed: 0, failed: 0 }]) {
    comparison.run_a.summary = summary;
    expect((await cli(sb, [...compare, "--json"])).json()).toMatchObject({ comparable: null, comparison_reason: expect.any(String) });
  }
});

it("keeps a run's blockers even when the pair omits them and preserves the raw flag", async () => {
  comparison.run_b.summary = { passed: 1, comparable: false, non_comparable_reasons: ["technical_errors"] };
  const blocked = (await cli(sb, [...compare, "--json"])).json();
  expect(blocked).toMatchObject({ server_comparable: true, comparable: false, non_comparable_reasons: ["technical_errors"] });
  expect(await mcpSummary("test_compare")).toEqual(blocked);
  comparison.run_b.summary = { passed: 1 };
  delete comparison.comparable;
  expect((await cli(sb, [...compare, "--json"])).json()).toMatchObject({
    server_comparable: null, comparable: null, comparison_reason: expect.any(String),
  });
});

it("retains diagnostic errors when the instance reports only technical failures", async () => {
  comparison.run_b.status = "degraded";
  comparison.run_b.summary = { behavior_evaluated: 0, errors: 1, comparable: false, non_comparable_reasons: ["technical_errors"] };
  comparison.comparable = false;
  comparison.non_comparable_reasons = ["technical_errors"];
  comparison.pairs = [pair("newly_erroring", "pass", "error")];
  comparison.newly_erroring = 1;
  expect((await cli(sb, [...compare, "--json"])).json()).toMatchObject({
    comparable: false, counts: { newly_erroring: 1 }, changes: { items: [{ change: "newly_erroring" }] },
  });
  expect((await cli(sb, compare)).stdout).toContain("newly_erroring");
});

it("lists score movements independently of status, using the instance threshold", async () => {
  const scored = pair("unchanged", "pass", "pass");
  comparison.pairs = [{ ...scored, a: { ...scored.a, score: 1 }, b: { ...scored.b, score: 0.8 }, delta: -0.2, score_change: "down" },
    { ...scored, delta: -0.01, score_change: null }, { ...pair("unchanged", "fail", "fail"), delta: 0.1, score_change: "up" }];
  comparison.score_down = comparison.score_up = 1;
  expect((await cli(sb, [...compare, "--json"])).json()).toMatchObject({
    counts: { still_failing: 1, score_down: 1, score_up: 1 },
    changes: { total: 2, items: [{ change: "unchanged", score_change: "down", delta: -0.2 }, { change: "still_failing", score_change: "up" }] },
  });
  expect((await cli(sb, compare)).stdout).toMatch(/unchanged.*down.*-0\.2/);
});

it("marks incomparable measurements and keeps a changed case distinct", async () => {
  comparison.comparable = false;
  comparison.non_comparable_reasons = ["judge_changed"];
  comparison.run_a.config = { experience: "waiting" };
  comparison.pairs.push(pair("case_changed", "fail", "fail"), pair("newly_erroring", "pass", "error"));
  comparison.case_changed = comparison.newly_erroring = 1;
  const result = await cli(sb, compare);
  expect(result.stdout).toMatch(/not comparable.*judge_changed/i);
  expect(result.stdout).toContain("no release gate");
  expect(result.stdout).toContain("case_changed");
  expect(result.stdout).toContain("newly_erroring");
  expect(result.stdout).toMatch(/no release verdict/i);
  expect((await cli(sb, [...compare, "--json"])).json()).toMatchObject({ run_a: { experience_measurement: "waiting", release_vote: false } });
});

it("keeps a clipped label visible, drops answer text and bounds older unclassified pairs", async () => {
  const row = comparison.pairs[2];
  row.test_case_name = "long".repeat(1000);
  row.a.generated_answer = "unpublished";
  delete row.change;
  const result = await cli(sb, [...compare, "--json"]);
  expect(result.stdout).toContain("more characters");
  expect(result.stdout).not.toContain("unpublished");
  expect(result.json()).toMatchObject({ counts: { still_failing: null } });
});

it("does not assume missing fields, hide HTTP refusals or use a different run", async () => {
  delete comparison.a_is_b_reference;
  delete comparison.suite_id;
  expect((await cli(sb, [...compare, "--json"])).json()).toMatchObject({ a_is_b_baseline: null, a_is_b_reference: null });
  comparison.run_b.id = a;
  expect((await cli(sb, compare)).code).not.toBe(0);
  status = 404;
  comparison = { detail: "One or both runs not found" };
  expect((await cli(sb, compare)).stderr).toContain("same suite");
  status = 403;
  expect((await cli(sb, report)).code).toBe(7);
});

it("keeps unavailable fields unknown and the raw api aliases usable", async () => {
  delete acceptance.gate;
  delete acceptance.content_included;
  expect((await cli(sb, [...report, "--json"])).json()).toMatchObject({ gate: { applies: null, met: null }, content_included: null });
  for (const args of [["compare_runs", "-p", `run_id=${a}`, "-p", `other_id=${b}`], ["get_run_report", "-p", `run_id=${b}`, "-p", "format=json"]]) {
    expect((await cli(sb, ["api", ...args])).code).toBe(0);
  }
  server.state.openapiWithout = ["GET /api/v1/test-runs/{run_id}/compare/{other_id}", "GET /api/v1/test-runs/{run_id}/report"];
  try {
    for (const args of [compare, report]) {
      const old = await cli(sb, [...args, "--json"], { env: { CAVELON_CACHE_DIR: path.join(sb.home, "old") } });
      expect(old.code).toBe(1);
      expect(old.stdout).toContain("operation_unavailable");
    }
  } finally { server.state.openapiWithout = []; }
});

it.each([["csv", "text/csv; charset=utf-8"], ["html", "text/html"], ["pdf", "application/pdf"]])("preserves %s bytes and refuses files created during the read", async (format, media) => {
  const original = globalThis.fetch;
  const bytes = Buffer.from([0, 13, 10, 255]);
  const file = `result.${format}`;
  let race = false;
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (!String(url).endsWith(`/${b}/report?format=${format}`)) return original(url, init);
    await new Promise(resolve => setTimeout(resolve, 80));
    if (race) writeFileSync(path.join(sb.home, `other.${format}`), "local");
    return new Response(bytes, { headers: { "content-type": media } });
  });
  try {
    const args = [...report, "--format", format, "--output", file];
    expect((await cli(sb, args)).code).toBe(0);
    expect(readFileSync(path.join(sb.home, file))).toEqual(bytes);
    race = true;
    expect((await cli(sb, [...report, "--format", format, "--output", `other.${format}`])).code).toBe(4);
    expect(readFileSync(path.join(sb.home, `other.${format}`), "utf8")).toBe("local");
  } finally { fetch.mockRestore(); }
});

it("separates run evaluation, reference blockers and the gate", async () => {
  acceptance.gate.applies = true;
  acceptance.baseline = { compared_run_id: a, non_comparable_reasons: ["judge_changed"] };
  const summary = (await cli(sb, [...report, "--json"])).json();
  expect(summary).toMatchObject({ run_evaluable: true, gate: { applies: true, met: true },
    reference: { compared_run_id: a, comparable: false, non_comparable_reasons: ["judge_changed"] } });
  expect(summary).not.toHaveProperty("comparable");
  const text = (await cli(sb, report)).stdout;
  expect(text).toContain("Run evaluable: true");
  expect(text).toContain(`Comparable with reference ${a}: false — judge_changed`);
  expect(text).toContain("Gate applies. Met: true");
  acceptance.baseline.non_comparable_reasons = [];
  const before = server.state.requests.length;
  const command = `cavelon test compare ${a} ${b}`;
  expect((await cli(sb, [...report, "--json"])).json()).toMatchObject({
    reference: { comparable: null, comparison_reason: expect.any(String), next_command: command },
  });
  const unknown = (await cli(sb, report)).stdout;
  expect(unknown).toContain(`Comparable with reference ${a}: unknown`);
  expect(unknown).toContain(command);
  expect(await mcpSummary("test_report")).toMatchObject({
    reference: { comparable: null, comparison_reason: expect.any(String), next_command: expect.stringContaining("test_compare") },
  });
  expect(server.state.requests.slice(before).filter(r => r.path.includes("/test-runs/")).map(r => r.path))
    .toEqual(Array(3).fill(`/api/v1/test-runs/${b}/report`));
  for (const baseline of [null, { compared_run_id: null, non_comparable_reasons: [] }, { compared_run_id: a }]) {
    acceptance.baseline = baseline;
    expect((await cli(sb, [...report, "--json"])).json()).toMatchObject({ reference: { comparable: null } });
  }
});

it.each([true, false])("describes content access (%s) even when no failure details exist", async allowed => {
  acceptance.content_included = allowed;
  acceptance.rows = [{ status: "pass", score: 1 }];
  const file = `pass-${allowed}.json`;
  const result = await cli(sb, [...report, "--output", file]);
  expect(result.stdout).toContain(allowed ? "Result content access: permitted" : "Result content access: restricted");
  expect(result.stdout).not.toContain("Answer content");
  expect(JSON.parse(readFileSync(path.join(sb.home, file), "utf8"))).toEqual(acceptance);
});

it("only identifies a measurement when the Experience stamp records it", async () => {
  expect((await cli(sb, report)).stdout).not.toContain("Measurement only");
  acceptance.stamp = { experience: { off_for_run: true } };
  expect((await cli(sb, report)).stdout).toContain("Measurement only");
});

it("keeps a non-voting report separate from a release verdict and preserves the original download", async () => {
  const summary = await cli(sb, report);
  expect(summary.stdout).toContain("no release vote");
  expect(summary.stdout).toContain("restricted");
  const file = path.join(sb.home, "report.JSON");
  const saved = await cli(sb, [...report, "--json", "--output", file]);
  expect(saved.json()).toMatchObject({ written: file, gate: { applies: false, met: true }, content_included: false });
  expect(readFileSync(file, "utf8")).toEqual(JSON.stringify(acceptance));
  writeFileSync(file, "local");
  expect((await cli(sb, [...report, "--output", file])).code).toBe(4);
  expect(readFileSync(file, "utf8")).toBe("local");
  acceptance.run.id = a;
  expect((await cli(sb, [...report, "--output", "wrong.json"])).code).not.toBe(0);
  expect(existsSync(path.join(sb.home, "wrong.json"))).toBe(false);
});

it("leaves the destination available for retry after a partial report write", async () => {
  const file = path.join(sb.home, "retry.json");
  const args = [...report, "--output", file];
  const open = fs.open, write = fs.writeFile;
  const error = Object.assign(new Error("Disk full"), { code: "ENOSPC" });
  const direct = vi.spyOn(fs, "writeFile").mockImplementation(async (name, data, options) => {
    if (name !== file) return write(name, data, options);
    await write(name, "partial", options);
    throw error;
  });
  const staged = vi.spyOn(fs, "open").mockImplementation(async (name, flags, mode) => {
    const handle = await open(name, flags, mode);
    if (flags === "wx" && path.dirname(String(name)) === sb.home) {
      handle.writeFile = async () => { await handle.write("partial"); throw error; };
    }
    return handle;
  });
  try {
    expect((await cli(sb, args)).code).toBe(1);
    expect(existsSync(file)).toBe(false);
  } finally { direct.mockRestore(); staged.mockRestore(); }
  expect((await cli(sb, args)).code).toBe(0);
  expect(readFileSync(file, "utf8")).toEqual(JSON.stringify(acceptance));
});

it("warns about an incomplete report if exclusive writing fails without hard links", async () => {
  const file = path.join(sb.home, "partial.json");
  const link = vi.spyOn(fs, "link").mockRejectedValue(Object.assign(new Error(), { code: "ENOTSUP" }));
  const open = fs.open;
  const fallback = vi.spyOn(fs, "open").mockImplementation(async (name, flags, mode) => {
    const handle = await open(name, flags, mode);
    if (name === file) handle.writeFile = async () => {
      await handle.write("partial");
      throw Object.assign(new Error(), { code: "ENOSPC" });
    };
    return handle;
  });
  try {
    const result = await reader.callTool({ name: "test_report", arguments: { run: b, output: "partial.json" } });
    expect(result.isError).toBe(true);
    expect(JSON.parse((result.content as Array<{ text: string }>)[0]!.text)).toMatchObject({
      error: { code: "output_write_failed", message: expect.stringContaining(file + " may be incomplete") },
    });
    expect(readFileSync(file, "utf8")).toBe("partial");
    expect((await cli(sb, [...report, "--output", file])).code).toBe(4);
    expect(readFileSync(file, "utf8")).toBe("partial");
  } finally { fallback.mockRestore(); link.mockRestore(); }
});

it("refuses an unsafe destination, missing output or a response in another format", async () => {
  mkdirSync(path.join(sb.home, "inside"));
  symlinkSync(path.dirname(sb.home), path.join(sb.home, "outside"), "junction");
  for (const file of ["outside/r.json", "cache/r.json", "config/r.json", "inside/r.js"]) {
    expect((await cli(sb, [...report, "--output", file])).code).toBe(2);
  }
  expect((await cli(sb, [...report, "--format", "pdf"])).code).toBe(2);
  const mismatch = await cli(sb, [...report, "--format", "pdf", "--output", "wrong.pdf"]);
  expect(mismatch.code).not.toBe(0);
  expect(existsSync(path.join(sb.home, "wrong.pdf"))).toBe(false);
});

it("marks only comparison read-only in MCP and preserves CLI summaries and file boundaries", async () => {
  const client = await connectMcp();
  try {
    const tools = (await client.listTools()).tools;
    expect(tools.find(t => t.name === "test_compare")?.annotations?.readOnlyHint).toBe(true);
    expect(tools.find(t => t.name === "test_report")?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    acceptance.gate.applies = true;
    acceptance.baseline = { compared_run_id: a, non_comparable_reasons: ["judge_changed"] };
    comparison.run_b.status = "running";
    comparison.run_b.summary = {};
    for (const [name, args] of [["test_compare", { run: a, other_run: b }], ["test_report", { run: b }]] as const) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError).toBeFalsy();
      const summary = JSON.parse((result.content as Array<{ text: string }>)[0]!.text);
      expect(summary).toMatchObject(name === "test_compare" ? { provisional: true, comparable: null } :
        { run_evaluable: true, reference: { compared_run_id: a, comparable: false, non_comparable_reasons: ["judge_changed"] } });
      expect(summary).toEqual((await cli(sb, [...(name === "test_compare" ? compare : report), "--json"])).json());
    }
    expect((await client.callTool({ name: "test_report", arguments: { run: b, output: "cache/no.json" } })).isError).toBe(true);
    const before = server.state.requests.filter(r => r.path.endsWith("/report")).at(-1)!.headers["x-tenant-id"];
    const cwd = path.join(sb.home, "project");
    mkdirSync(cwd);
    writeFileSync(path.join(cwd, "cavelon.yaml"), `instance: ${server.url}\ntenant: second\nharness: example\npackage_version: v3\n`);
    const saved = await client.callTool({ name: "test_report", arguments: { solution_dir: cwd, run: b, output: "second.json" } });
    expect(saved.isError).toBeFalsy();
    expect(existsSync(path.join(cwd, "second.json"))).toBe(true);
    expect(server.state.requests.filter(r => r.path.endsWith("/report")).at(-1)!.headers["x-tenant-id"]).not.toBe(before);
  } finally { await client.close(); }
});
