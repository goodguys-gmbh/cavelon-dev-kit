import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CASE_STATUSES, NOT_PASSED_COUNTS, WAITING_COUNTS } from "../src/results.js";
import { CONTRACTS, startFakeServer, toolCallRow, traceFixture, type FakeServer } from "./fake-server.js";
import { cli, login, sandbox, type Sandbox } from "./helpers.js";

let server: FakeServer;
let sb: Sandbox;
let tenant: string;
let supportHarnessId: string;

beforeAll(async () => {
  server = await startFakeServer();
  tenant = server.addTenant("acme", "Acme");
  sb = sandbox();
  await login(sb, server.url, server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant }));
  const created = await cli(sb, ["harness", "new", "support", "--json"]);
  supportHarnessId = created.json<{ id: string }>().id;
  server.state.suites.push(
    { id: "5a17e000-0000-4000-8000-000000000001", tenant_id: tenant, name: "smoke", harness_id: supportHarnessId, archived_at: null },
    { id: "5a17e000-0000-4000-8000-000000000002", tenant_id: tenant, name: "regression", harness_id: supportHarnessId, archived_at: null },
    { id: "5a17e000-0000-4000-8000-000000000003", tenant_id: tenant, name: "old", harness_id: supportHarnessId, archived_at: "2026-01-01T00:00:00Z" },
  );
});
afterAll(async () => {
  sb.cleanup();
  await server.close();
});
beforeEach(() => {
  server.state.defaultSteps = ["queued", "running", "succeeded"];
  server.state.serveOperations = true;
  server.state.serveSse = true;
});

type WaitOutput = { operations: Array<{ id: string; status: string }>; settled: boolean; timed_out: boolean; resume?: string };

describe("wait", () => {
  it("preserves the direct test run read error and accepts older operations without links", async () => {
    server.state.failures = [{ method: "GET", path: /\/test-runs\/[^/]+$/, status: 503 }];
    try {
      const direct = await cli(sb, ["test", "run", "--suite", "smoke", "--wait", "--json"]);
      expect(direct.code).toBe(8);
      expect(direct.json()).toMatchObject({ error: { code: "server_error", status: 503 } });
      const older = server.addOperation("test_run", tenant, ["succeeded"]);
      expect((await cli(sb, ["wait", older.id])).code).toBe(0);
    } finally {
      server.state.failures = [];
    }
  });

  it("keeps a known failure without case details alongside an unknown verdict", async () => {
    const id = crypto.randomUUID();
    server.state.runs.push({ id, tenant_id: tenant, suite_id: crypto.randomUUID(), summary: { failed: 1, pass_rate: 0 } });
    const failed = server.addOperation("test_run", tenant, ["succeeded"], { resultRef: { type: "test_run", id } });
    const missing = server.addOperation("test_run", tenant, ["succeeded"], { resultRef: { type: "test_run", id: crypto.randomUUID() } });
    server.state.failures = [{ method: "GET", path: /\/results$/, status: 503 }];
    try {
      const result = await cli(sb, ["wait", missing.id, failed.id, "--json"]);
      expect(result.code).toBe(1);
      expect(result.json()).toMatchObject({
        failed_results: [{ operation_id: failed.id, failed_cases: 1, cases: [] }],
        unknown_results: [{ operation_id: missing.id, verdict: "unknown", status: 404 }],
      });
      expect((await cli(sb, ["wait", missing.id])).stdout).toContain("verdict unknown");
      expect((await cli(sb, ["watch", missing.id])).stdout).toContain("verdict unknown");
    } finally {
      server.state.failures = [];
    }
  });

  it.each([
    { status: "running", summary: { passed: 1 } },
    { status: "completed", summary: {} },
    { status: "completed", summary: { total: 1 } },
    { status: "completed", summary: { passed: 0 } },
    { status: "completed", summary: { passed: 1, failed: 0, pass_rate: 0.5 } },
    { status: "completed", summary: { passed: 1, behavior_evaluated: 0 } },
    { status: "completed", summary: { passed: 3, behavior_evaluated: 2 } },
    { status: "completed", summary: { passed: 2, behavior_evaluated: 2, pass_rate: 0.5 } },
    { status: "completed", summary: { passed: 1, behavior_evaluated: 2, failed: 0 } },
    { status: "completed", summary: { passed: 0, pass_rate: 1 } },
  ])("rejects a $status run without a final verdict for a succeeded operation", async ({ status, summary }) => {
    const id = crypto.randomUUID();
    server.state.runs.push({ id, tenant_id: tenant, suite_id: crypto.randomUUID(), status, summary });
    const op = server.addOperation("test_run", tenant, ["succeeded"], { resultRef: { type: "test_run", id } });
    const result = await cli(sb, ["wait", op.id, "--json"]);
    expect(result.code).toBe(1);
    expect(result.json()).toMatchObject({ unknown_results: [{ id, verdict: "unknown" }] });
  });

  it.each([
    { summary: { passed: 3, failed: 1, behavior_evaluated: 3, pass_rate: 1 }, failed: 1 },
    { summary: { passed: 1, behavior_evaluated: 2, pass_rate: 1 }, failed: 1 },
    { summary: { pass_rate: 0.5 }, failed: null },
    { summary: { pass_rate: 0 }, failed: null },
    { summary: { pass_rate: 1 }, failed: 0 },
  ])("prioritizes failed steps over rates and uses a rate alone when needed ($summary)", async ({ summary, failed }) => {
    const previous = server.state.runSummary;
    server.state.runSummary = summary;
    server.state.defaultSteps = ["succeeded"];
    try {
      const result = await cli(sb, ["test", "run", "--suite", "smoke", "--wait", "--json"]);
      expect(result.code).toBe(failed === 0 ? 0 : 1);
      expect(result.json()).not.toHaveProperty("unknown_results");
      expect(result.json()).toMatchObject({ failed_cases: failed });
      if (failed !== 0) expect(result.json()).toMatchObject({ failed_results: [{ failed_cases: failed }] });
    } finally {
      server.state.runSummary = previous;
    }
  });

  it.each([["running", 6], ["needs_action", 5]] as const)("preserves %s with an unreadable test link", async (status, code) => {
    const op = server.addOperation("test_run", tenant, [status], { resultRef: { type: "test_run", id: crypto.randomUUID() } });
    const result = await cli(sb, ["wait", op.id, "--timeout", "0", "--json"]);
    expect(result.code).toBe(code);
    expect(result.json()).not.toHaveProperty("unknown_results");
  });

  it("shares the wait deadline across IDs and leaves unobserved IDs pending", async () => {
    const ids = Array.from({ length: 6 }, () => server.addOperation("scrape", tenant, ["running"]).id);
    server.state.interruptions = ids.slice(0, 5).map(id => ({ method: "GET", path: new RegExp(id + "$"), mode: "stall" }));
    try {
      const result = await cli(sb, ["wait", ...ids, "--timeout", "100ms", "--json"]);
      expect(result.code).toBe(6);
      expect(result.json()).toMatchObject({ timed_out: true, settled: false, operations: [], pending: ids, resume: "cavelon wait " + ids.join(" ") });
      expect(server.state.operations.get(ids[5]!)!.reads).toBe(0);
    } finally {
      server.state.interruptions = [];
    }
    const once = await cli(sb, ["wait", ...ids, "--timeout", "0", "--json"]);
    expect(once.json()).toMatchObject({ timed_out: false, operations: ids.map(id => ({ id, status: "running" })) });
  });

  it("bounds linked test reads and keeps the operation status and a resume command", async () => {
    const id = crypto.randomUUID();
    const op = server.addOperation("test_run", tenant, ["succeeded"], { resultRef: { type: "test_run", id } });
    server.state.interruptions = [{ method: "GET", path: new RegExp(id + "$"), mode: "stall" }];
    try {
      const result = await cli(sb, ["wait", op.id, "--timeout", "200ms", "--json"]);
      expect(result.code).toBe(6);
      expect(result.json()).toMatchObject({
        operations: [{ id: op.id, status: "succeeded" }], timed_out: true, resume: "cavelon wait " + op.id,
        unknown_results: [{ id, verdict: "unknown", exit_code: 6 }],
      });
    } finally {
      server.state.interruptions = [];
    }
  });

  it.each(["omitted", "incomplete", "corrected"])("counts the last valid verdict once when a pass is %s", async change => {
    server.state.defaultSteps = ["running", "succeeded"];
    server.state.batchPasses = [
      { status: "completed", summary: { passed: 1, behavior_evaluated: 3, pass_rate: 0.3333 } },
      { summary: { passed: 2 } },
    ];
    const fetch = globalThis.fetch;
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const response = await fetch(url, init);
      if (!String(url).includes("/batches/")) return response;
      const batch = await response.json() as { status: string; runs: { summary: object }[] };
      if (batch.status === "completed") {
        if (change === "omitted") batch.runs.shift();
        else batch.runs[0]!.summary = change === "corrected" ? { passed: 3, pass_rate: 1 } : {};
      }
      return Response.json(batch);
    });
    try {
      const result = await cli(sb, ["test", "run", "--suite", "smoke", "--wait", "--timeout", "2s", "--json"]);
      expect(result.code, result.stdout).toBe(change === "corrected" ? 0 : 1);
      expect(result.json()).toMatchObject(change === "corrected" ? { failed_cases: 0 } :
        { failed_cases: 2, failed_results: [{ failed_cases: 2 }], unknown_results: [{ verdict: "unknown" }] });
    } finally {
      spy.mockRestore();
      server.state.batchPasses = null;
    }
  });

  it("allows future passes in a running batch and accepts older batches without a plan", async () => {
    server.state.defaultSteps = ["running"];
    server.state.batchPasses = [{ summary: { passed: 1 }, status: "completed" }, { summary: { passed: 1 } }];
    try {
      const start = await cli(sb, ["test", "run", "--suite", "smoke", "--json"]);
      const id = start.json<{ operation_ids: string[] }>().operation_ids[0]!;
      const batch = server.state.batches.at(-1)!;
      batch.runs.pop();
      const running = await cli(sb, ["wait", id, "--timeout", "0", "--json"]);
      expect(running.code).toBe(6);
      expect(running.json()).not.toHaveProperty("unknown_results");
      server.state.operations.get(id)!.steps = ["succeeded"];
      delete batch.repetitions;
      const older = await cli(sb, ["wait", id, "--json"]);
      expect(older.code).toBe(0);
      expect(older.json()).not.toHaveProperty("unknown_results");
      const pass = server.state.runs.find(r => r.id === batch.runs[0])!;
      pass.summary = { total: 2 };
      const incomplete = await cli(sb, ["wait", id, "--json"]);
      expect(incomplete.code).toBe(1);
      expect(incomplete.json()).toMatchObject({ unknown_results: [{ id: batch.id }] });
      pass.summary = { passed: 1, behavior_evaluated: 2 };
      const failed = await cli(sb, ["wait", id, "--json"]);
      expect(failed.json()).toMatchObject({ failed_results: [{ id: pass.id, failed_cases: 1 }] });
      pass.summary = { passed: 1 };
      batch.planned = 2;
      const withPlan = await cli(sb, ["wait", id, "--json"]);
      expect(withPlan.code).toBe(1);
      expect(withPlan.json()).toMatchObject({ unknown_results: [{ id: batch.id, verdict: "unknown" }] });
    } finally {
      server.state.batchPasses = null;
    }
  });

  it("labels the start status when a direct wait runs out of time reading a verdict", async () => {
    server.state.defaultSteps = ["succeeded"];
    server.state.interruptions = [{ method: "GET", path: /\/test-runs\/[^/]+$/, mode: "stall" }];
    try {
      const args = ["test", "run", "--suite", "smoke", "--wait", "--timeout", "300ms"];
      const result = await cli(sb, [...args, "--json"]);
      expect(result.code).toBe(6);
      expect(result.json()).toMatchObject({
        operations: [{ status: "succeeded" }], timed_out: true, runs: [{ start_status: "pending" }],
        unknown_results: [{ verdict: "unknown", exit_code: 6 }],
      });
      expect(result.json<{ runs: unknown[] }>().runs[0]).not.toHaveProperty("status");
      const text = await cli(sb, args);
      expect(text.stdout).toContain("Test verdict unknown");
      expect(text.stdout).toContain("pending at start");
      expect(text.stdout).not.toContain("the runs go on");
      expect(text.stdout.match(/cavelon wait /g)).toHaveLength(1);
    } finally {
      server.state.interruptions = [];
    }
  });

  it("bounds optional Experience reads by the direct wait deadline without losing a verdict", async () => {
    server.state.defaultSteps = ["succeeded"];
    server.state.batchPasses = [{ summary: { passed: 1 } }, { summary: { passed: 1 } }];
    const path = /\/test-runs\/[^/]+$/;
    server.state.interruptions = [{ method: "GET", path, mode: "stall" }];
    const before = server.state.requests.length;
    try {
      const result = await cli(sb, ["test", "run", "--suite", "smoke", "--wait", "--timeout", "300ms", "--json"],
        { env: { CAVELON_HTTP_TIMEOUT_MS: "1000" } });
      expect(result.code).toBe(0);
      expect(result.json()).toMatchObject({ settled: true, timed_out: false, runs: [{ status: "completed" }, { status: "completed" }] });
      expect(server.state.requests.slice(before).filter(r => path.test(r.path))).toHaveLength(1);
      const { waited_ms } = result.json<{ waited_ms: number }>();
      expect(waited_ms).toBeGreaterThanOrEqual(250);
      expect(waited_ms).toBeLessThan(950);
    } finally {
      server.state.interruptions = [];
      server.state.batchPasses = null;
    }
  });

  it("returns when the operation succeeds (exit 0)", async () => {
    const op = server.addOperation("document_ingestion", tenant, ["queued", "running", "succeeded"]);
    const result = await cli(sb, ["wait", op.id, "--json"]);
    expect(result.code).toBe(0);
    expect(result.json<WaitOutput>()).toMatchObject({ settled: true, timed_out: false, operations: [{ id: op.id, status: "succeeded" }] });
  });

  it("stops at the timeout with the current state, and the next wait resumes (exit 6, then 0)", async () => {
    const op = server.addOperation("test_run", tenant, ["running", "running", "running", "running", "running", "running", "running", "running", "succeeded"]);
    const first = await cli(sb, ["wait", op.id, "--timeout", "100ms", "--json"]);
    expect(first.code).toBe(6);
    const state = first.json<WaitOutput>();
    expect(state).toMatchObject({ settled: false, timed_out: true, timeout_ms: 100, resume: `cavelon wait ${op.id}` });
    expect((state as WaitOutput & { waited_ms: number }).waited_ms).toBeGreaterThanOrEqual(100);
    expect(state.operations[0]!.status).toBe("running");

    const text = await cli(sb, ["wait", op.id, "--timeout", "0"]);
    expect(text.code).toBe(6);
    expect(text.stdout).toMatch(new RegExp(`Wait with: cavelon wait ${op.id}`));
    // A timeout of 0 reads the state once; it never claims to have waited.
    const once = await cli(sb, ["wait", op.id, "--timeout", "0", "--json"]);
    expect(once.json<WaitOutput & { timeout_ms: number }>()).toMatchObject({ settled: false, timed_out: false, timeout_ms: 0 });

    const second = await cli(sb, ["wait", op.id, "--timeout", "30s", "--json"]);
    expect(second.code).toBe(0);
    expect(second.json<WaitOutput>().operations[0]!.status).toBe("succeeded");
  });

  it("refuses a completed batch whose result links to a different batch", async () => {
    const op = server.addOperation("test_run_batch", tenant, ["succeeded"], {
      resultRef: { type: "test_run_batch", id: "batch-a", href: "/api/v1/test-suites/suite/batches/batch-b" },
    });
    const result = await cli(sb, ["wait", op.id, "--json"]);
    expect(result.code).toBe(1);
    expect(result.json()).toMatchObject({ error: { code: "invalid_batch_reference" } });
  });

  it("returns on needs_action with the reason and the Admin link (exit 5)", async () => {
    const op = server.addOperation("test_run", tenant, ["running", "needs_action"], {
      action: { reason: "2 answers wait for a manual verdict.", admin_url: "https://admin.example/test-suites/runs/1" },
    });
    const result = await cli(sb, ["wait", op.id]);
    expect(result.code).toBe(5);
    expect(result.stdout).toMatch(/needs a person: 2 answers wait for a manual verdict/);
    expect(result.stdout).toMatch(/https:\/\/admin\.example\/test-suites\/runs\/1/);
  });

  it("reports a failure with the server's code (exit 1)", async () => {
    const op = server.addOperation("document_ingestion", tenant, ["failed"], { error: { code: "document_ingestion_failed", message: "Unreadable PDF" } });
    const result = await cli(sb, ["wait", op.id, "--json"]);
    expect(result.code).toBe(1);
    expect(result.json<{ operations: Array<{ error: { code: string } }> }>().operations[0]!.error.code).toBe("document_ingestion_failed");
  });

  it("waits for several at once and exits with the most urgent code", async () => {
    const ok = server.addOperation("document_ingestion", tenant, ["succeeded"]);
    const stuck = server.addOperation("document_ingestion", tenant, ["needs_action"]);
    expect((await cli(sb, ["wait", ok.id, stuck.id])).code).toBe(5);
  });

  it("explains unknown ids and a missing operations API", async () => {
    expect((await cli(sb, ["wait", "not-an-op"])).code).toBe(2);
    const unknown = await cli(sb, ["wait", "op_test_run_00000000000000000000000000000000", "--json"]);
    expect(unknown.code).toBe(1);
    expect(unknown.json<{ error: { code: string } }>().error.code).toBe("operation_not_found");
    server.state.serveOperations = false;
    const off = await cli(sb, ["wait", "op_test_run_00000000000000000000000000000000", "--json"]);
    expect(off.json<{ error: { code: string } }>().error.code).toBe("operations_unavailable");
  });

  it("rejects a malformed timeout (exit 2)", async () => {
    expect((await cli(sb, ["wait", "op_x", "--timeout", "soon"])).code).toBe(2);
  });
});

describe("watch", () => {
  it("streams changes until the operation ends", async () => {
    const op = server.addOperation("scrape", tenant, ["queued", "running", "succeeded"]);
    const result = await cli(sb, ["watch", op.id, "--json"]);
    expect(result.code).toBe(0);
    const lines = result.stdout.trim().split("\n").map((l) => JSON.parse(l) as { operation: { status: string } });
    expect(lines.map((l) => l.operation.status)).toEqual(["queued", "running", "succeeded"]);
  });

  it("reconnects when the connection drops mid-stream", async () => {
    server.state.dropStreams = 2;
    const op = server.addOperation("scrape", tenant, ["queued", "running", "running", "succeeded"]);
    const result = await cli(sb, ["watch", op.id, "--json"]);
    expect(result.code, result.stderr + result.stdout).toBe(0);
    const statuses = result.stdout.trim().split("\n").map((l) => (JSON.parse(l) as { operation: { status: string } }).operation.status);
    expect(statuses.at(-1)).toBe("succeeded");
    expect(server.state.dropStreams).toBe(0);
  });

  it("falls back to polling when the instance has no event stream", async () => {
    server.state.serveSse = false;
    const op = server.addOperation("scrape", tenant, ["running", "failed"]);
    const result = await cli(sb, ["watch", op.id]);
    expect(result.code).toBe(1);
    expect(result.stdout).toMatch(/running[\s\S]*failed/);
  });
});

describe("kb upload", () => {
  it("uploads a folder in batches and returns one operation id per document", async () => {
    const kbId = "4c1b9a3e-0000-4000-8000-00000000c0de";
    server.state.kbs.push({ id: kbId, tenant_id: tenant, name: "FAQ" });
    const dir = path.join(sb.home, "docs");
    mkdirSync(path.join(dir, "sub"), { recursive: true });
    for (let i = 0; i < 23; i++) writeFileSync(path.join(dir, `doc-${i}.md`), `# Doc ${i}\n`);
    writeFileSync(path.join(dir, ".hidden.md"), "secret");
    writeFileSync(path.join(dir, "sub", "nested.pdf"), "%PDF");

    const dry = await cli(sb, ["kb", "upload", dir, "--kb", "FAQ", "--dry-run", "--json"]);
    expect(dry.json<{ count: number }>().count).toBe(23);

    server.state.requests.length = 0;
    const result = await cli(sb, ["kb", "upload", dir, "--kb", "FAQ", "-r", "--json"]);
    expect(result.code, result.stderr).toBe(0);
    const data = result.json<{ documents: unknown[]; operation_ids: string[] }>();
    expect(data.documents).toHaveLength(24);
    expect(data.operation_ids).toHaveLength(24);
    expect(data.operation_ids.every((id) => id.startsWith("op_document_ingestion_"))).toBe(true);
    const uploads = server.state.requests.filter((r) => r.path.endsWith("/documents/upload"));
    expect(uploads).toHaveLength(2);

    const waited = await cli(sb, ["wait", ...data.operation_ids.slice(0, 3), "--json"]);
    expect(waited.code).toBe(0);
  });

  it("waits when asked, and filters by extension", async () => {
    const dir = path.join(sb.home, "mixed");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "a.pdf"), "%PDF");
    writeFileSync(path.join(dir, "b.txt"), "text");
    const result = await cli(sb, ["kb", "upload", dir, "--kb", "4c1b9a3e-0000-4000-8000-00000000c0de", "--ext", "pdf", "--wait", "--json"]);
    expect(result.code).toBe(0);
    expect(result.json<{ documents: unknown[]; settled: boolean }>()).toMatchObject({ settled: true });
    expect(result.json<{ documents: unknown[] }>().documents).toHaveLength(1);
  });

  it("reports what was uploaded when a later batch fails", async () => {
    const dir = path.join(sb.home, "many");
    mkdirSync(dir, { recursive: true });
    for (let i = 0; i < 25; i++) writeFileSync(path.join(dir, `f-${String(i).padStart(2, "0")}.md`), "x");
    server.state.uploadsBeforeFailure = 1;
    try {
      const result = await cli(sb, ["kb", "upload", dir, "--kb", "FAQ", "--json"]);
      expect(result.code).toBe(8);
      const data = result.json<{ operation_ids: string[]; not_uploaded: string[]; unconfirmed_uploads: string[]; error: { code: string } }>();
      expect(data.operation_ids).toHaveLength(20);
      expect(data.not_uploaded).toHaveLength(0);
      expect(data.unconfirmed_uploads).toHaveLength(5);
      expect(data.error.code).toBe("server_error");
    } finally {
      server.state.uploadsBeforeFailure = Infinity;
    }
  });

  it("reports what was uploaded when the answer to a later batch breaks off", async () => {
    const dir = path.join(sb.home, "many-cut");
    mkdirSync(dir, { recursive: true });
    for (let i = 0; i < 25; i++) writeFileSync(path.join(dir, `f-${String(i).padStart(2, "0")}.md`), "x");
    server.state.interruptions = [{ method: "POST", path: /\/documents\/upload$/, mode: "cut", skip: 1 }];
    try {
      const result = await cli(sb, ["kb", "upload", dir, "--kb", "FAQ", "--json"]);
      expect(result.code, result.stdout).toBe(8);
      const data = result.json<{ operation_ids: string[]; not_uploaded: string[]; unconfirmed_uploads: string[]; error: { code: string } }>();
      expect(data.operation_ids).toHaveLength(20);
      expect(data.not_uploaded).toHaveLength(0);
      expect(data.unconfirmed_uploads).toHaveLength(5);
      expect(data.error.code).toBe("network_error");
    } finally {
      server.state.interruptions = [];
    }
  });

  it("needs --kb and an existing knowledge base", async () => {
    expect((await cli(sb, ["kb", "upload", sb.home])).code).toBe(2);
    const missing = await cli(sb, ["kb", "upload", path.join(sb.home, "docs"), "--kb", "Nope", "--json"]);
    expect(missing.code).toBe(1);
    expect(missing.json<{ error: { code: string } }>().error.code).toBe("kb_not_found");
  });
});

describe("test run", () => {
  it("starts every suite of a harness and returns operation ids", async () => {
    const result = await cli(sb, ["test", "run", "--harness", "support", "--json"]);
    expect(result.code, result.stderr).toBe(0);
    const data = result.json<{ runs: Array<{ suite: string; operation_id: string }>; operation_ids: string[] }>();
    expect(data.runs.map((r) => r.suite)).toEqual(["smoke", "regression"]);
    expect(data.operation_ids).toHaveLength(2);
    const start = server.state.requests.filter((r) => r.method === "POST" && r.path.endsWith("/runs")).pop()!;
    expect(start.body).toEqual({ harness_id: supportHarnessId });
  });

  describe("suites that never vote in readiness (a campaign's question checks)", () => {
    const ids = {
      faq: "5a17e000-0000-4000-8000-0000000000a1",
      tagged: "5a17e000-0000-4000-8000-0000000000a2",
      marked: "5a17e000-0000-4000-8000-0000000000a3",
      votes: "5a17e000-0000-4000-8000-0000000000a4",
    };
    let harnessId: string;
    const startedFor = (since: number) =>
      server.state.requests.slice(since).filter((r) => r.method === "POST" && r.path.endsWith("/runs")).map((r) => r.path.split("/")[4]);

    beforeAll(async () => {
      harnessId = (await cli(sb, ["harness", "new", "campaigns", "--json"])).json<{ id: string }>().id;
      server.state.suites.push(
        { id: ids.faq, tenant_id: tenant, name: "faq", harness_id: harnessId, archived_at: null },
        // An older instance: only the tags say it is a campaign's question check.
        { id: ids.tagged, tenant_id: tenant, name: "Advent questions", harness_id: harnessId, archived_at: null, tags: ["engagement", "rule:advent-2026"] },
        // A recent instance: its own mark decides, whatever the tags say.
        { id: ids.marked, tenant_id: tenant, name: "Spring banner questions", harness_id: harnessId, archived_at: null, purpose: "engagement_check", counts_for_readiness: false },
        { id: ids.votes, tenant_id: tenant, name: "tagged but voting", harness_id: harnessId, archived_at: null, tags: ["engagement", "rule:x"], purpose: null, counts_for_readiness: true },
      );
    });

    it("skips them without --suite and lists them as skipped, by the instance's mark or, without one, by their tags", async () => {
      const since = server.state.requests.length;
      const result = await cli(sb, ["test", "run", "--harness", "campaigns", "--json"]);
      expect(result.code, result.stderr).toBe(0);
      const data = result.json<{ runs: Array<{ suite: string }>; skipped: Array<Record<string, unknown>> }>();
      expect(data.runs.map((r) => r.suite)).toEqual(["faq", "tagged but voting"]);
      expect(data.skipped).toEqual([
        { suite: "Advent questions", suite_id: ids.tagged, reason: "not_in_readiness" },
        { suite: "Spring banner questions", suite_id: ids.marked, purpose: "engagement_check", reason: "not_in_readiness" },
      ]);
      expect(startedFor(since)).toEqual([ids.faq, ids.votes]);

      const text = await cli(sb, ["test", "run", "--harness", "campaigns"], { env: { SHELL: "/bin/sh" } });
      expect(text.stdout).toMatch(/Skipped 2 suites that do not vote in readiness \(campaign question checks\): "Advent questions", "Spring banner questions"\. Run one with: cavelon test run --suite 'Advent questions'/);
    });

    it("leaves the whole run's exit code to the suites it ran", async () => {
      const since = server.state.requests.length;
      const result = await cli(sb, ["test", "run", "--harness", "campaigns", "--wait", "--json"]);
      expect(result.code, result.stdout).toBe(0);
      const data = result.json<{ runs: Array<{ suite: string }>; skipped: unknown[]; failed_cases: number }>();
      expect(data.failed_cases).toBe(0);
      expect(data.runs.map((r) => r.suite)).toEqual(["faq", "tagged but voting"]);
      expect(data.skipped).toHaveLength(2);
      expect(startedFor(since)).not.toContain(ids.tagged);
      expect(startedFor(since)).not.toContain(ids.marked);
    });

    it("runs one with --suite, and exits 1 on its failed case as for any suite", async () => {
      server.state.runSummary = { passed: 1, failed: 1, pass_rate: 0.5 };
      try {
        const since = server.state.requests.length;
        const result = await cli(sb, ["test", "run", "--suite", ids.marked, "--wait", "--json"]);
        expect(result.code, result.stdout).toBe(1);
        expect(result.json<{ skipped?: unknown }>().skipped).toBeUndefined();
        expect(startedFor(since)).toEqual([ids.marked]);
      } finally {
        server.state.runSummary = { passed: 2, failed: 0, pass_rate: 1 };
      }
    });

    it("says so when a solution has only such suites", async () => {
      const only = (await cli(sb, ["harness", "new", "only-campaigns", "--json"])).json<{ id: string }>().id;
      server.state.suites.push({ id: "5a17e000-0000-4000-8000-0000000000a5", tenant_id: tenant, name: "Door questions", harness_id: only, archived_at: null, tags: ["engagement", "rule:doors"] });
      const since = server.state.requests.length;
      const result = await cli(sb, ["test", "run", "--harness", "only-campaigns", "--json"]);
      expect(result.code).toBe(1);
      const error = result.json<{ error: { code: string; message: string } }>().error;
      expect(error.code).toBe("no_suites");
      expect(error.message).toMatch(/no test suites that vote in readiness\. Skipped 1 suite that does not vote in readiness .*"Door questions"/);
      expect(startedFor(since)).toEqual([]);
    });
  });

  describe("run profiles", () => {
    const ids = {
      smoke: "5a17e000-0000-4000-8000-0000000000b1",
      other: "5a17e000-0000-4000-8000-0000000000b2",
      older: "5a17e000-0000-4000-8000-0000000000b3",
      probe: "5a17e000-0000-4000-8000-0000000000b4",
    };
    let harnessId: string;
    const starts = (since: number) =>
      server.state.requests.slice(since).filter((r) => r.method === "POST" && r.path.endsWith("/runs"));

    beforeAll(async () => {
      harnessId = (await cli(sb, ["harness", "new", "profiled", "--json"])).json<{ id: string }>().id;
      server.state.suites.push(
        { id: ids.smoke, tenant_id: tenant, name: "orders", harness_id: harnessId, archived_at: null, profiles: ["s0", "s2"] },
        { id: ids.other, tenant_id: tenant, name: "returns", harness_id: harnessId, archived_at: null, profiles: ["s2"] },
        // A listing that does not say: the instance decides.
        { id: ids.older, tenant_id: tenant, name: "legacy", harness_id: harnessId, archived_at: null },
        // A suite a person keeps out of the vote is no campaign question check.
        { id: ids.probe, tenant_id: tenant, name: "probes", harness_id: harnessId, archived_at: null, purpose: null, counts_for_readiness: false, profiles: [] },
      );
    });

    it("runs the profile on each suite that has it and lists the others as skipped", async () => {
      const since = server.state.requests.length;
      const result = await cli(sb, ["test", "run", "--harness", "profiled", "--profile", "s0", "--json"]);
      expect(result.code, result.stderr).toBe(0);
      const data = result.json<{ runs: Array<{ suite: string }>; skipped: Array<Record<string, unknown>> }>();
      expect(data.runs.map((r) => r.suite)).toEqual(["orders", "legacy"]);
      expect(starts(since).map((r) => r.body)).toEqual([
        { harness_id: harnessId, profile: "s0" },
        { harness_id: harnessId, profile: "s0" },
      ]);
      expect(data.skipped).toEqual([
        { suite: "probes", suite_id: ids.probe, reason: "not_in_readiness" },
        { suite: "returns", suite_id: ids.other, reason: "no_profile" },
      ]);

      const text = await cli(sb, ["test", "run", "--harness", "profiled", "--profile", "s0"]);
      expect(text.stdout).toContain('Skipped 1 suite without the run profile "s0": "returns".');
      expect(text.stdout).toMatch(/Skipped 1 suite that does not vote in readiness: "probes"\./);
    });

    it("refuses a profile a named suite does not have, before anything is sent", async () => {
      const since = server.state.requests.length;
      const result = await cli(sb, ["test", "run", "--suite", ids.other, "--profile", "s0", "--json"]);
      expect(result.code).toBe(1);
      expect(result.json<{ error: { code: string } }>().error.code).toBe("profile_unknown");
      expect(starts(since)).toEqual([]);
    });

    it("sends the tags of --tags, and refuses them with --profile", async () => {
      const since = server.state.requests.length;
      const result = await cli(sb, ["test", "run", "--suite", ids.smoke, "--tags", "cat:a", "--tags", "cat:b", "--json"]);
      expect(result.code, result.stderr).toBe(0);
      expect(starts(since).map((r) => r.body)).toEqual([{ tags: ["cat:a", "cat:b"] }]);

      const both = await cli(sb, ["test", "run", "--suite", ids.smoke, "--tags", "cat:a", "--profile", "s0"]);
      expect(both.code).toBe(2);
      expect(both.stderr).toContain("Give --profile or --tags, not both.");
    });

    it.each([["profile", "s0"], ["tags", "cat:a"]])("refuses --%s when the run request schema is missing", async (field, value) => {
      server.state.openapiEdit = (doc) => {
        delete doc.paths["/api/v1/test-suites/{suite_id}/runs"].post.requestBody;
      };
      try {
        const since = server.state.requests.length;
        const result = await cli(sb, ["test", "run", "--suite", ids.smoke, `--${field}`, value, "--json"], {
          env: { CAVELON_CACHE_DIR: path.join(sb.home, `cache-missing-run-schema-${field}`) },
        });
        expect(result.code).toBe(1);
        expect(result.json()).toMatchObject({ error: { code: "operation_unavailable", details: { sent: false } } });
        expect(starts(since)).toEqual([]);
      } finally {
        server.state.openapiEdit = null;
      }
    });

    it.each([["profile", "s0"], ["tags", "cat:a"]])("refuses --%s without OpenAPI while preserving whole-suite fallback", async (field, value) => {
      server.state.serveOpenapi = false;
      try {
        const since = server.state.requests.length;
        const options = { env: { CAVELON_CACHE_DIR: path.join(sb.home, `cache-no-run-contract-${field}`) } };
        const result = await cli(sb, ["test", "run", "--suite", ids.smoke, `--${field}`, value, "--json"], options);
        expect(result.code).toBe(1);
        expect(result.json()).toMatchObject({ error: { code: "operation_unavailable", details: { sent: false } } });
        expect(starts(since)).toEqual([]);
        const ordinary = await cli(sb, ["test", "run", "--suite", ids.smoke, "--json"], options);
        expect(ordinary.code, ordinary.stderr).toBe(0);
        expect(starts(since)).toHaveLength(1);
        expect(starts(since)[0]!.body).toEqual({});
      } finally {
        server.state.serveOpenapi = true;
      }
    });

    it.each([["profile", "s0"], ["tags", "cat:a"]])("refuses --%s on an instance older than run profiles, before anything is sent", async (field, value) => {
      server.state.openapiEdit = (doc) => {
        delete doc.components.schemas.TestRunCreate.properties[field];
      };
      try {
        const since = server.state.requests.length;
        // A fresh cache: the kit keeps an instance's OpenAPI, and this one is played older.
        const result = await cli(sb, ["test", "run", "--suite", ids.smoke, `--${field}`, value, "--json"], {
          env: { CAVELON_CACHE_DIR: path.join(sb.home, `cache-older-than-profiles-${field}`) },
        });
        expect(result.code).toBe(1);
        const error = result.json<{ error: { code: string; details: { sent: boolean } } }>().error;
        expect(error.code).toBe("operation_unavailable");
        expect(error.details.sent).toBe(false);
        expect(starts(since)).toEqual([]);
      } finally {
        server.state.openapiEdit = null;
      }
    });
  });

  describe("experience", () => {
    const starts = (since: number) =>
      server.state.requests.slice(since).filter((r) => r.method === "POST" && r.path.endsWith("/runs"));

    it("sends off or waiting, and says the runs are a measurement", async () => {
      for (const value of ["off", "waiting"]) {
        const since = server.state.requests.length;
        const result = await cli(sb, ["test", "run", "--suite", "smoke", "--experience", value, "--json"]);
        expect(result.code, result.stderr).toBe(0);
        expect(starts(since).map((r) => r.body)).toEqual([{ experience: value }]);
        expect(result.json()).toMatchObject({ experience: value, measurement: true });
      }
      const text = await cli(sb, ["test", "run", "--suite", "smoke", "--experience", "off"]);
      expect(text.stdout).toContain(
        "These runs are a measurement without what the agents learned (experience off): it votes for no release gate or readiness and is no baseline.",
      );
    });

    it("sends nothing for on, which is what a test run does anyway, and refuses another value", async () => {
      const since = server.state.requests.length;
      const on = await cli(sb, ["test", "run", "--suite", "smoke", "--experience", "on", "--json"]);
      expect(on.code, on.stderr).toBe(0);
      expect(starts(since).map((r) => r.body)).toEqual([{}]);
      expect(on.json()).not.toHaveProperty("measurement");

      const wrong = await cli(sb, ["test", "run", "--suite", "smoke", "--experience", "none"]);
      expect(wrong.code).toBe(2);
      expect(wrong.stderr).toContain("--experience takes on, off or waiting.");
    });

    it("refuses off on an instance older than Experience, before anything is sent", async () => {
      server.state.openapiEdit = (doc) => {
        delete doc.components.schemas.TestRunCreate.properties.experience;
      };
      try {
        const since = server.state.requests.length;
        const result = await cli(sb, ["test", "run", "--suite", "smoke", "--experience", "off", "--json"], {
          env: { CAVELON_CACHE_DIR: path.join(sb.home, "cache-older-than-experience") },
        });
        expect(result.code).toBe(1);
        expect(result.json()).toMatchObject({ error: { code: "operation_unavailable", details: { sent: false } } });
        expect(result.json<{ error: { hint: string } }>().error.hint).toContain("older than Experience");
        expect(starts(since)).toEqual([]);
      } finally {
        server.state.openapiEdit = null;
      }
    });

    it("shows what the agents held and warns when none of it reached the run", async () => {
      server.state.runExperienceStamp = {
        enabled: true,
        insights: 3,
        agents: [{ slug: "classifier", insights: 3, hash: "h1" }],
        hash: "h",
        handed: { stages: 4, insights: 0 },
      };
      try {
        const result = await cli(sb, ["test", "run", "--suite", "smoke", "--wait", "--json"]);
        expect(result.code, result.stderr).toBe(0);
        const run = result.json<{ runs: Array<{ experience: Record<string, unknown> }> }>().runs[0]!;
        expect(run.experience).toEqual({
          measured: null,
          enabled: true,
          insights: 3,
          waiting: null,
          agents: [{ slug: "classifier", insights: 3, waiting: null }],
          handed: { stages: 4, insights: 0, waiting: null },
        });

        const text = await cli(sb, ["test", "run", "--suite", "smoke", "--wait"]);
        expect(text.stdout).toContain("Experience: the agents held 3 released insights (classifier 3); the run's stages were handed 0 over 4 stages.");
        expect(text.stdout).toContain("No insight reached this run.");
        const traceLine = text.stdout.match(/^cavelon trace (\S+)$/m);
        expect(traceLine).toBeTruthy();
        expect((await cli(sb, ["trace", traceLine![1]!, "--json"])).code).toBe(0);
        expect(text.stdout).toContain("experience_config.scope_path");

        // A trace of the run says the same above its cases.
        const id = result.json<{ runs: Array<{ run_id: string }> }>().runs[0]!.run_id;
        const trace = await cli(sb, ["trace", id, "--kind", "test", "--json"]);
        expect(trace.json()).toMatchObject({ kind: "test", experience: { insights: 3, handed: { insights: 0 } } });
      } finally {
        server.state.runExperienceStamp = null;
      }
    });

    it("names a measured run in its trace, and stays silent where the instance records no Experience", async () => {
      server.state.runExperienceStamp = { enabled: false, off_for_run: true, insights: 0, agents: [], hash: "h" };
      try {
        const run = await cli(sb, ["test", "run", "--suite", "smoke", "--experience", "off", "--json"]);
        const id = run.json<{ runs: Array<{ run_id: string }> }>().runs[0]!.run_id;
        const trace = await cli(sb, ["trace", id, "--kind", "test"]);
        expect(trace.stdout).toContain("Experience: a measurement without what the agents learned (experience off)");
        expect(trace.stdout).not.toContain("No insight reached this run.");
      } finally {
        server.state.runExperienceStamp = null;
      }
      const older = await cli(sb, ["test", "run", "--suite", "smoke", "--wait"]);
      expect(older.stdout).not.toContain("Experience");
    });
  });

  it("runs one suite and waits for its result", async () => {
    const result = await cli(sb, ["test", "run", "--suite", "smoke", "--wait", "--json"]);
    expect(result.code, result.stderr + result.stdout).toBe(0);
    const data = result.json<{ runs: Array<{ summary: { passed: number } }>; failed_cases: number; settled: boolean }>();
    expect(data).toMatchObject({ failed_cases: 0, settled: true });
    expect(data.runs[0]!.summary.passed).toBe(2);
  });

  it("waits on the run operation without reading a batch on an instance older than batches", async () => {
    const state = server.state;
    const offset = state.requests.length;
    state.runBatchContract = false;
    state.runSummary = { failed: 1 };
    const delayedRun = { method: "GET", path: /^\/api\/v1\/test-runs\/[^/]+$/, status: 404, remaining: 1 };
    state.failures.push(delayedRun);
    try {
      const result = await cli(sb, ["test", "run", "--suite", "smoke", "--wait", "--json"]);
      const id = state.runs.at(-1)!.id;
      expect(result.json()).toMatchObject({ runs: [{ run_id: id }], operations: [{ id: `op_test_run_${id.replaceAll("-", "")}` }], failed_cases: 1 });
      const reads = state.requests.slice(offset).filter((r) => r.method === "GET");
      expect(reads.filter((r) => r.path === `/api/v1/test-runs/${id}`)).toHaveLength(2);
      expect(reads.some((r) => r.path.includes("/batches/"))).toBe(false);
      expect(result.code).toBe(1);
      expect(result.json()).toMatchObject({ failed_results: [{ id, exit_code: 1, failed_cases: 1 }] });
    } finally {
      state.failures = state.failures.filter((f) => f !== delayedRun);
      state.runBatchContract = true;
      state.runSummary = { passed: 2, failed: 0, pass_rate: 1 };
    }
  });

  it("exits 1 when a case failed, though the run itself finished", async () => {
    server.state.runSummary = { passed: 1, failed: 1, pass_rate: 0.5 };
    try {
      const result = await cli(sb, ["test", "run", "--suite", "smoke", "--wait", "--json"]);
      expect(result.code).toBe(1);
      expect(result.json<{ failed_cases: number }>().failed_cases).toBe(1);
      const text = await cli(sb, ["test", "run", "--suite", "smoke", "--wait"]);
      expect(text.stdout.match(/cavelon trace /g)).toHaveLength(1);
    } finally {
      server.state.runSummary = { passed: 2, failed: 0, pass_rate: 1 };
    }
  });

  describe("a run that measured nothing comparable", () => {
    afterAll(() => {
      server.state.runSummary = { passed: 2, failed: 0, pass_rate: 1 };
    });
    const notRun = { passed: 0, failed: 0, errors: 0, not_run: 3, comparable: false, non_comparable_reasons: ["unrun_steps"], pass_rate: null };
    const pendingReview = { passed: 0, failed: 0, errors: 0, pending_review: 2, comparable: false, pass_rate: null };

    async function waitOn(summary: Record<string, unknown>) {
      server.state.runSummary = summary;
      const started = await cli(sb, ["test", "run", "--suite", "smoke", "--json"]);
      expect(started.code, started.stdout).toBe(0);
      const operationId = started.json<{ operation_ids: string[] }>().operation_ids[0]!;
      return { testRun: await cli(sb, ["test", "run", "--suite", "smoke", "--wait"]), wait: await cli(sb, ["wait", operationId, "--json"]) };
    }

    it("exits 1 when steps were not run, from test run --wait and from wait, and names the count", async () => {
      const { testRun, wait } = await waitOn(notRun);
      expect(testRun.code, testRun.stdout).toBe(1);
      expect(testRun.stdout).toMatch(/smoke: completed {2}passed 0 {2}failed 0 {2}errors 0 {2}3 not run {2}pass_rate null {2}not comparable \(unrun_steps\)/);
      expect(testRun.stdout).toMatch(/finished, but cases did not pass: 3 not run/);
      expect(wait.code, wait.stdout).toBe(1);
      expect(wait.json<{ failed_results: Array<Record<string, unknown>> }>().failed_results[0]).toMatchObject({
        counts: { not_run: 3 },
        comparable: false,
        non_comparable_reasons: ["unrun_steps"],
        exit_code: 1,
      });
    });

    it("exits 5 when answers wait for a manual verdict, from test run --wait and from wait", async () => {
      const { testRun, wait } = await waitOn(pendingReview);
      expect(testRun.code, testRun.stdout).toBe(5);
      expect(testRun.stdout).toMatch(/finished, but answers wait for a person: 2 pending review/);
      expect(wait.code, wait.stdout).toBe(5);
      expect(wait.json<{ failed_results: Array<Record<string, unknown>> }>().failed_results[0]).toMatchObject({ counts: { pending_review: 2 }, exit_code: 5 });
    });

    it("waits for every pass of a batch and fails when a case failed in one of them", async () => {
      // A profile that repeats its cases as separate runs: the first pass passed, the second did not.
      server.state.batchPasses = [{ summary: { passed: 2, failed: 0, pass_rate: 1 } }, { summary: { passed: 1, failed: 1, pass_rate: 0.5 } }];
      try {
        const started = await cli(sb, ["test", "run", "--suite", "smoke", "--json"]);
        expect(started.code, started.stdout).toBe(0);
        const data = started.json<{ runs: Array<{ batch_id?: string }>; operation_ids: string[] }>();
        expect(data.operation_ids[0]).toMatch(/^op_test_run_batch_/);
        expect(data.runs[0]!.batch_id).toBeTruthy();
        const waited = await cli(sb, ["test", "run", "--suite", "smoke", "--wait"]);
        expect(waited.code, waited.stdout).toBe(1);
        expect(waited.stdout).toMatch(/smoke \(pass 1 of 2\): completed {2}passed 2 {2}failed 0/);
        expect(waited.stdout).toMatch(/smoke \(pass 2 of 2\): completed {2}passed 1 {2}failed 1/);
      } finally {
        server.state.batchPasses = null;
      }
    });

    it("keeps suite names stable in JSON and reports pass numbers and Experience for every pass", async () => {
      server.state.batchPasses = [4, 9].map((insights, i) => ({
        summary: { passed: i + 1 },
        experienceStamp: { enabled: true, insights, handed: { stages: 2, insights: i + 1 } },
      }));
      const args = ["test", "run", "--suite", "smoke", "--experience", "waiting", "--wait"];
      try {
        const json = await cli(sb, [...args, "--json"]);
        expect(json.code, json.stdout).toBe(0);
        const ids = server.state.batches.at(-1)!.runs;
        expect(json.json()).toMatchObject({
          measurement: true, experience: "waiting",
          runs: [4, 9].map((insights, i) => ({
            run_id: ids[i], suite: "smoke", pass: i + 1, planned_passes: 2, summary: { passed: i + 1 },
            experience: { measured: "waiting", insights, handed: { stages: 2, insights: i + 1 } },
          })),
        });
        const text = await cli(sb, args);
        expect(text.stdout).toMatch(/the agents held 4 released insights[\s\S]*the agents held 9 released insights/);
        expect(text.stdout.match(/a measurement/g)).toHaveLength(1);
      } finally {
        server.state.batchPasses = null;
      }
    });

    it("traces a batch operation to each pass and opens the returned run commands", async () => {
      server.state.batchPasses = [{ summary: { passed: 1 } }, { summary: { passed: 2 } }];
      try {
        const started = await cli(sb, ["test", "run", "--suite", "smoke", "--json"]);
        const operation = started.json<{ operation_ids: string[] }>().operation_ids[0]!;
        const batch = server.state.batches.at(-1)!;
        const trace = await cli(sb, ["trace", operation]);
        expect(trace.code, trace.stdout).toBe(0);
        for (const [index, id] of batch.runs.entries()) {
          const page = await cli(sb, ["trace", operation, "--limit", "1", "--cursor", String(index), "--json"]);
          const command = `cavelon trace ${id}`;
          expect(page.json()).toMatchObject({
            kind: "test_run_batch", batch_id: batch.id, planned_passes: 2,
            passes: { total: 2, next_cursor: index === 0 ? "1" : null, items: [{ pass: index + 1, run_id: id, trace_command: command }] },
          });
          expect(trace.stdout).toContain(command);
          const opened = await cli(sb, [...command.split(" ").slice(1), "--json"]);
          expect(opened.json()).toMatchObject({ kind: "test", run_id: id });
        }
      } finally {
        server.state.batchPasses = null;
      }
    });

    it("fails a completed batch when a pass worker failed without case counters", async () => {
      server.state.batchPasses = [{ summary: { passed: 1 } }, { status: "failed", summary: { error: "Worker stopped during setup" } }];
      try {
        const direct = await cli(sb, ["test", "run", "--suite", "smoke", "--wait", "--json"]);
        expect(direct.code, direct.stdout).toBe(1);
        const data = direct.json<WaitOutput>();
        expect(data).toMatchObject({
          failed_cases: 0,
          failed_results: [{ id: server.state.batches.at(-1)!.runs[1], status: "failed", error: "Worker stopped during setup", counts: {}, exit_code: 1 }],
        });
        const resumed = await cli(sb, ["wait", data.operations[0]!.id]);
        expect(resumed.code).toBe(1);
        expect(resumed.stdout).toContain("worker failed: Worker stopped during setup");
      } finally {
        server.state.batchPasses = null;
      }
    });

    it("says why a case waits: the short reason next to the count, the case's own reason, and the explain to run", async () => {
      server.state.runResults = [
        { name: "Refund policy", status: "calibration_required", error_message: "knowledge_base_not_ready: Policies has no ready documents" },
        { name: "Greets", status: "pass" },
      ];
      try {
        const { testRun, wait } = await waitOn({ passed: 1, failed: 0, errors: 0, calibration_required: 1, comparable: false, pass_rate: null });
        expect(testRun.code, testRun.stdout).toBe(5);
        expect(testRun.stdout).toContain("smoke: completed  passed 1  failed 0  errors 0  1 calibration required (a knowledge base or value the case needs was not ready)");
        expect(testRun.stdout).toContain("Refund policy (step 1)  calibration_required: knowledge_base_not_ready: Policies has no ready documents");
        expect(testRun.stdout).toContain("What to do: cavelon explain calibration_required");
        expect(wait.json<{ failed_results: Array<{ cases: unknown[] }> }>().failed_results[0]!.cases).toEqual([
          expect.objectContaining({ case: "Refund policy", status: "calibration_required", reason: expect.stringContaining("knowledge_base_not_ready") }),
        ]);
      } finally {
        server.state.runResults = null;
      }
    });

    it("exits 1 for a run the instance marks not comparable without a count, and for an older instance's null pass rate", async () => {
      for (const summary of [
        { passed: 0, failed: 0, errors: 0, comparable: false, non_comparable_reasons: ["no_behavior_verdict"], pass_rate: null },
        { passed: 0, failed: 0, errors: 0, pass_rate: null },
      ]) {
        const { testRun, wait } = await waitOn(summary);
        expect(testRun.code, testRun.stdout).toBe(1);
        expect(testRun.stdout).toMatch(/it measured nothing comparable and has no pass rate/);
        expect(wait.code, wait.stdout).toBe(1);
      }
    });

    it("an older instance's summary without the newer counts still passes", async () => {
      const { testRun, wait } = await waitOn({ passed: 2, failed: 0, errors: 0 });
      expect(testRun.code, testRun.stdout).toBe(0);
      expect(wait.code, wait.stdout).toBe(0);
    });
  });

  it.each([
    { summary: { failed: 1 }, code: 1 },
    { summary: { pending_review: 1 }, code: 5 },
    { summary: { passed: 1 }, code: 6 },
  ])("returns $code and the pending operation when another suite's batch has settled", async ({ summary, code }) => {
    const suite = { id: "5a17e000-0000-4000-8000-0000000000ce", name: "Pending suite", tenant_id: tenant, harness_id: null, archived_at: null };
    server.state.suites.push({ ...suite, operationSteps: ["running"] });
    server.state.defaultSteps = ["succeeded"];
    server.state.batchPasses = [{ summary: { passed: 1 } }, { summary }];
    try {
      const result = await cli(sb, ["test", "run", "--suite", "smoke", "--suite", suite.id, "--wait", "--timeout", "0", "--json"]);
      expect(result.code, result.stdout).toBe(code);
      const data = result.json<WaitOutput>();
      expect(data.operations).toMatchObject([{ status: "succeeded" }, { status: "running" }]);
      expect(data.resume).toBe(`cavelon wait ${data.operations[1]!.id} --timeout 0`);
    } finally {
      server.state.batchPasses = null;
      server.state.suites.pop();
    }
  });

  it("--wait ends its output with the one command that resumes, with the same timeout (exit 6)", async () => {
    server.state.defaultSteps = ["queued", ...Array<"running">(12).fill("running"), "succeeded"];
    const text = await cli(sb, ["test", "run", "--suite", "smoke", "--wait", "--timeout", "100ms"]);
    expect(text.code).toBe(6);
    const lines = text.stdout.trimEnd().split("\n");
    const last = lines.at(-1)!;
    expect(last).toMatch(/^Still running after the timeout; the runs go on\. Resume: cavelon wait op_test_run_\S+ --timeout 100ms$/);
    // Said once, at the end.
    expect(text.stdout.match(/cavelon wait/g)).toHaveLength(1);

    const json = await cli(sb, ["test", "run", "--suite", "smoke", "--wait", "--timeout", "100ms", "--json"]);
    expect(json.code).toBe(6);
    const resume = json.json<{ resume: string }>().resume;
    expect(resume).toMatch(/^cavelon wait op_test_run_\S+ --timeout 100ms$/);
    // The command works as printed: each call resumes, until the run finishes.
    let again = await cli(sb, resume.split(" ").slice(1));
    for (let i = 0; i < 30 && again.code === 6; i++) again = await cli(sb, resume.split(" ").slice(1));
    expect(again.code, again.stdout).toBe(0);
  });

  it("names a suite that does not exist", async () => {
    const result = await cli(sb, ["test", "run", "--suite", "ghost", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json<{ error: { code: string } }>().error.code).toBe("suite_not_found");
  });
});

describe("trace", () => {
  it("summarises a trigger run's traces, its spans, and one span in full", async () => {
    const runId = "7aace000-0000-4000-8000-000000000001";
    const traceId = "7aace000-0000-4000-8000-0000000000aa";
    server.state.traces.set(`trigger:${runId}`, [traceFixture(traceId, null)]);
    const list = await cli(sb, ["trace", runId, "--json"]);
    expect(list.code, list.stderr).toBe(0);
    expect(list.json<{ kind: string; traces: { items: Array<{ trace_id: string; spans: number }> } }>()).toMatchObject({
      kind: "trigger",
      traces: { items: [{ trace_id: traceId, spans: 3 }] },
    });

    const spans = await cli(sb, ["trace", runId, "--trace", traceId, "--json"]);
    const items = spans.json<{ spans: { items: Array<{ name: string; status: string; error: string | null }> } }>().spans.items;
    expect(items.map((s) => s.name)).toEqual(["Main", "generate", "search_documents"]);
    expect(items[2]).toMatchObject({ status: "error", error: expect.stringMatching(/tool exploded/) });

    const span = await cli(sb, ["trace", runId, "--trace", traceId, "--span", `${traceId}-span-2`, "--json"]);
    const detail = span.json<{ input: string; output: unknown }>();
    expect(typeof detail.input).toBe("string");
    expect(detail.input).toMatch(/more characters/);
    const full = await cli(sb, ["trace", runId, "--trace", traceId, "--span", `${traceId}-span-2`, "--full", "--json"]);
    expect(full.json<{ input: { prompt: string } }>().input.prompt).toHaveLength(5000);

    const text = await cli(sb, ["trace", runId]);
    expect(text.stdout).toContain(`Spans of a trace, by the trigger run id and the trace_id in its row: cavelon trace ${runId} --kind trigger --trace ${traceId}`);
    expect(list.json<{ traces: { items: Array<{ spans_command: string }> } }>().traces.items[0]!.spans_command).toBe(
      `cavelon trace ${runId} --kind trigger --trace ${traceId}`,
    );
  });

  it("shows the knowledge outcome the agent recorded on a search, and none on an instance that records none", async () => {
    const runId = "7aace000-0000-4000-8000-000000000002";
    const traceId = "7aace000-0000-4000-8000-0000000000ab";
    server.state.traces.set(`trigger:${runId}`, [traceFixture(traceId, null, { knowledgeOutcome: "content_gap" })]);
    const spans = await cli(sb, ["trace", runId, "--trace", traceId, "--json"]);
    const items = spans.json<{ spans: { items: Array<{ name: string; type: string; knowledge_outcome: string | null }> } }>().spans.items;
    expect(items.map((s) => [s.type, s.knowledge_outcome])).toEqual([
      ["agent", null],
      ["llm", null],
      ["tool", "content_gap"],
      ["retrieval", "content_gap"],
    ]);
    const text = await cli(sb, ["trace", runId, "--trace", traceId]);
    expect(text.stdout).toMatch(/STATUS\s+KNOWLEDGE_OUTCOME/);
    expect(text.stdout).toMatch(/search_documents\s+error\s+content_gap/);
    const span = await cli(sb, ["trace", runId, "--trace", traceId, "--span", `${traceId}-span-3`, "--json"]);
    expect(span.json()).toMatchObject({ name: "search_documents", knowledge_outcome: "content_gap" });

    const older = "7aace000-0000-4000-8000-000000000003";
    server.state.traces.set(`trigger:${older}`, [traceFixture("7aace000-0000-4000-8000-0000000000ac", null)]);
    const plain = await cli(sb, ["trace", older, "--trace", "7aace000-0000-4000-8000-0000000000ac"]);
    expect(plain.stdout).not.toMatch(/KNOWLEDGE_OUTCOME/);
    const plainJson = await cli(sb, ["trace", older, "--trace", "7aace000-0000-4000-8000-0000000000ac", "--json"]);
    expect(plainJson.json<{ spans: { items: Array<{ knowledge_outcome: string | null }> } }>().spans.items.every((s) => s.knowledge_outcome === null)).toBe(true);
  });

  it("names the agent that answered each test step, and why a handoff_to step failed", async () => {
    const reason = "Observed handoffs to []; a handoff to ticket-agent is required.";
    server.state.runResults = [
      {
        name: "Family ticket price",
        status: "fail",
        agent_slug: "front-desk",
        llm_judge_score: 0,
        error_message: reason,
        judge_breakdown: {
          evaluation_kind: "hybrid",
          judge_skipped: true,
          deterministic_criteria: [
            { type: "handoff_to", label: "Handed off to ticket-agent", passed: false, expected: "ticket-agent", observed: [], reasoning: reason },
            { type: "answered_by", label: "Answered by ticket-agent", passed: false, expected: "ticket-agent", observed: "front-desk", reasoning: "Agent front-desk answered; ticket-agent must answer." },
          ],
        },
      },
      { name: "Greets", status: "pass", agent_slug: "front-desk" },
      // An instance that records no agent for a step.
      { name: "Opening hours", status: "pass", agent_slug: null },
    ];
    try {
      const started = await cli(sb, ["test", "run", "--suite", "smoke", "--json"]);
      const runId = started.json<{ runs: Array<{ run_id: string }> }>().runs[0]!.run_id;
      const json = await cli(sb, ["trace", runId, "--json"]);
      const items = json.json<{ results: { items: Array<{ case: string; agent: string | null; reason?: string; judge_breakdown?: unknown }> } }>().results.items;
      expect(items.map((r) => [r.case, r.agent])).toEqual([
        ["Family ticket price", "front-desk"],
        ["Greets", "front-desk"],
        ["Opening hours", null],
      ]);
      expect(items[0]).toMatchObject({ reason, judge_breakdown: { deterministic_criteria: [expect.objectContaining({ type: "handoff_to", passed: false }), expect.objectContaining({ type: "answered_by" })] } });
      const text = await cli(sb, ["trace", runId]);
      expect(text.stdout).toMatch(/^CASE\s+STEP\s+STATUS\s+SCORE\s+AGENT\s/m);
      expect(text.stdout).toContain(
        [
          "Did not pass:",
          "  Family ticket price (step 1)  fail",
          `    ${reason}`,
          "    Assertions (0 of 2 passed):",
          `      FAIL  Handed off to ticket-agent [handoff_to] (expected "ticket-agent", observed []): ${reason}`,
          '      FAIL  Answered by ticket-agent [answered_by] (expected "ticket-agent", observed "front-desk"): Agent front-desk answered; ticket-agent must answer.',
          "    Answer: Hello",
          "    Answered by: front-desk",
        ].join("\n"),
      );
      // Each step's assertions and answer are in the JSON too, whatever its status.
      const steps = json.json<{ results: { items: Array<{ answer: string | null; assertions: Array<Record<string, unknown>> }> } }>().results.items;
      expect(steps[0]!.answer).toBe("Hello");
      expect(steps[0]!.assertions).toEqual([
        { type: "handoff_to", label: "Handed off to ticket-agent", passed: false, expected: "ticket-agent", observed: [], reasoning: reason },
        { type: "answered_by", label: "Answered by ticket-agent", passed: false, expected: "ticket-agent", observed: "front-desk", reasoning: "Agent front-desk answered; ticket-agent must answer." },
      ]);
      expect(steps[1]!.assertions).toEqual([]);
    } finally {
      server.state.runResults = null;
    }
  });

  it("follows an operation id to its test run's results", async () => {
    const started = await cli(sb, ["test", "run", "--suite", "smoke", "--json"]);
    const opId = started.json<{ operation_ids: string[] }>().operation_ids[0]!;
    const result = await cli(sb, ["trace", opId, "--json"]);
    expect(result.code, result.stderr).toBe(0);
    const data = result.json<{ kind: string; results: { items: Array<{ case: string; conversation_id: string | null }> } }>();
    expect(data.kind).toBe("test");
    expect(data.results.items.map((r) => r.case)).toEqual(["Greets", "Answers"]);
  });

  it("reads a conversation's traces", async () => {
    const conversation = "11111111-1111-4111-8111-111111111111";
    server.state.traces.set(`conversation:${conversation}`, [traceFixture("c0000000-0000-4000-8000-000000000001", conversation)]);
    // Guessed: the trigger and test routes answer nothing useful, the conversation does.
    const result = await cli(sb, ["trace", conversation, "--json"]);
    expect(result.code).toBe(0);
    expect(result.json<{ kind: string }>().kind).toBe("conversation");
    const named = await cli(sb, ["trace", conversation, "--kind", "conversation", "--json"]);
    expect(named.json<{ kind: string }>().kind).toBe("conversation");
    // Named, an empty kind is shown as empty rather than skipped.
    const empty = await cli(sb, ["trace", conversation, "--kind", "test", "--json"]);
    expect(empty.json<{ kind: string; results: { items: unknown[] } }>()).toMatchObject({ kind: "test", results: { items: [] } });
  });

  describe("a test run's cases", () => {
    const conversation = "c0a7e000-0000-4000-8000-000000000001";
    const traceId = "c0a7e000-0000-4000-8000-0000000000aa";
    const caseRun = "c0a7e000-0000-4000-8000-0000000000bb";

    beforeAll(() => {
      server.state.traces.set(`conversation:${conversation}`, [traceFixture(traceId, conversation)]);
      server.state.runResults = [
        // A case answered in a conversation also names the agent's run: its traces are under the conversation.
        { name: "Refund limit", status: "pass", conversation_id: conversation, agent_run_id: caseRun, llm_judge_score: 0.55, llm_judge_reasoning: "Names the limit but not the approver." },
        { name: "Greets", status: "pass", llm_judge_score: 0.9 },
        { name: "Escalates", status: "fail", llm_judge_score: 0.1, llm_judge_reasoning: "Did not escalate." },
        // A recent instance's rows: what each knowledge search found, beside a tool that searches nothing.
        {
          name: "Holiday hours",
          status: "fail",
          llm_judge_score: 0.2,
          llm_judge_reasoning: "Says it does not know.",
          tool_calls: [toolCallRow("content_gap"), toolCallRow(undefined, "compute"), toolCallRow("unusable_hits"), toolCallRow("content_gap")],
        },
        { name: "Return window", status: "pass", tool_calls: [toolCallRow("usable_evidence")] },
      ];
    });
    afterAll(() => {
      server.state.runResults = null;
    });

    async function testRunId(): Promise<string> {
      const started = await cli(sb, ["test", "run", "--suite", "smoke", "--json"]);
      return started.json<{ runs: Array<{ run_id: string }> }>().runs[0]!.run_id;
    }

    /** The command on the line that starts with `label`, split as a shell would. */
    function printed(stdout: string, label: string): string[] {
      const line = stdout.split("\n").find((l) => l.startsWith(label));
      expect(line, `no line "${label}" in:\n${stdout}`).toBeDefined();
      return line!.slice(line!.indexOf("cavelon ")).split(" ").slice(1);
    }

    it("print the drill-down with the id each route needs, and each command works as printed", async () => {
      const runId = await testRunId();
      const view = await cli(sb, ["trace", runId]);
      expect(view.code, view.stderr).toBe(0);
      const byCase = printed(view.stdout, "A case's traces, by the conversation_id in its row:");
      expect(byCase).toEqual(["trace", conversation, "--kind", "conversation"]);
      expect(view.stdout).not.toContain(`cavelon trace ${caseRun}`);

      const traces = await cli(sb, byCase);
      expect(traces.code, traces.stderr).toBe(0);
      const spansOf = printed(traces.stdout, "Spans of a trace, by the conversation id and the trace_id in its row:");
      expect(spansOf).toEqual(["trace", conversation, "--kind", "conversation", "--trace", traceId]);

      const spans = await cli(sb, spansOf);
      expect(spans.code, spans.stderr).toBe(0);
      // The span suggested first is the one that failed, never the root span, which carries no content.
      const oneSpan = printed(spans.stdout, "One span in full (the one that failed), by the span_id in its row:");
      const span = await cli(sb, oneSpan);
      expect(span.code, span.stderr).toBe(0);
      expect(JSON.parse(span.stdout)).toMatchObject({ span_id: `${traceId}-span-3`, name: "search_documents", status: "error" });

      const json = await cli(sb, ["trace", runId, "--json"]);
      const items = json.json<{ results: { items: Array<{ case: string; trace_command: string | null }> } }>().results.items;
      expect(items.map((r) => r.trace_command)).toEqual([`cavelon trace ${conversation} --kind conversation`, null, null, null, null]);
    });

    it("show the judge's reasoning for every judged case, a pass too", async () => {
      const runId = await testRunId();
      const view = await cli(sb, ["trace", runId]);
      expect(view.stdout).toContain("Did not pass:\n  Escalates (step 1)  fail\n    Did not escalate.");
      expect(view.stdout.split("Did not escalate.").length - 1).toBe(1);
      expect(view.stdout).toContain("Passed:\n  Refund limit (step 1)  pass  score 0.55\n    Judge: Names the limit but not the approver.\n    Answer: Hello");
      // A pass the instance sent no reasoning for shows its score and its answer.
      expect(view.stdout).toContain("  Greets (step 1)  pass  score 0.9\n    Answer: Hello");
      const json = await cli(sb, ["trace", runId, "--json"]);
      const items = json.json<{ results: { items: Array<{ case: string; judge_reasoning: string | null }> } }>().results.items;
      expect(items.map((r) => [r.case, r.judge_reasoning])).toEqual([
        ["Refund limit", "Names the limit but not the approver."],
        ["Greets", null],
        ["Escalates", "Did not escalate."],
        ["Holiday hours", "Says it does not know."],
        ["Return window", null],
      ]);
    });

    it("name each case's knowledge outcomes from its tool calls, and nothing for an older instance's rows", async () => {
      const runId = await testRunId();
      const view = await cli(sb, ["trace", runId]);
      expect(view.stdout).toMatch(/ {2}Holiday hours \(step 1\) {2}fail\n(?: {4}.*\n)*? {4}Knowledge: content_gap, unusable_hits\n/);
      // Rows without the field (an older instance) and a case without rows add no line.
      expect(view.stdout.match(/Knowledge:/g)).toHaveLength(1);
      const json = await cli(sb, ["trace", runId, "--json"]);
      const items = json.json<{ results: { items: Array<{ case: string; knowledge_outcomes: string[] | null }> } }>().results.items;
      expect(items.map((r) => [r.case, r.knowledge_outcomes])).toEqual([
        ["Refund limit", null],
        ["Greets", null],
        ["Escalates", null],
        ["Holiday hours", ["content_gap", "unusable_hits"]],
        ["Return window", ["usable_evidence"]],
      ]);
    });

    it("a wrong id gets a hint naming the id to use", async () => {
      const runId = await testRunId();
      // A test run's id where the route needs a conversation id.
      const wrongOwner = await cli(sb, ["trace", runId, "--trace", traceId, "--json"]);
      expect(wrongOwner.code).toBe(1);
      const error = wrongOwner.json<{ error: { code: string; message: string; hint: string } }>().error;
      expect(error.code).toBe("trace_not_found");
      expect(error.message).toContain(`No trace ${traceId} under trigger run or conversation ${runId}`);
      expect(error.hint).toMatch(/a conversation id with --kind conversation \(a test case's traces are under its conversation_id/);
      expect(error.hint).toContain(`List them with: cavelon trace ${runId}`);

      // The agent's run id named as a conversation.
      const asConversation = await cli(sb, ["trace", caseRun, "--kind", "conversation", "--json"]);
      expect(asConversation.code).toBe(1);
      expect(asConversation.json<{ error: { code: string; hint: string } }>().error).toMatchObject({
        code: "run_not_found",
        hint: expect.stringContaining("--kind conversation takes a conversation id (a test case's conversation_id"),
      });
      const named = await cli(sb, ["trace", caseRun, "--kind", "conversation", "--trace", traceId, "--json"]);
      expect(named.json<{ error: { code: string; hint: string } }>().error).toMatchObject({ code: "trace_not_found", hint: expect.stringContaining("conversation_id") });
    });
  });

  it("says when nothing has that id", async () => {
    const result = await cli(sb, ["trace", "99999999-9999-4999-8999-999999999999", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json<{ error: { code: string } }>().error.code).toBe("run_not_found");
  });
});

describe("test-case statuses that are neither pass nor fail", () => {
  const statuses = CASE_STATUSES.map((s) => s.status);

  it("are the five the instance records, each tied to the summary counts test run prints", () => {
    expect(statuses).toEqual(["calibration_required", "pending_review", "not_run", "not_evaluated", "skip"]);
    // Every count test run prints is a failed verdict or one of these statuses, so each has an explanation.
    const verdicts = ["failed", "errors", "technical_errors", "unmeasurable_cases"];
    const explained = new Set(CASE_STATUSES.flatMap((s) => s.counts));
    for (const count of [...NOT_PASSED_COUNTS, ...WAITING_COUNTS].filter((c) => !verdicts.includes(c))) expect(explained, count).toContain(count);
    // Each count they name is a field of the run summary the instance publishes.
    const openapi = JSON.parse(readFileSync(path.join(CONTRACTS, "openapi.json"), "utf8")) as { components: { schemas: Record<string, { properties: object }> } };
    const summary = openapi.components.schemas.TestRunSummary!.properties;
    for (const count of explained) expect(Object.keys(summary), count).toContain(count);
  });

  it("explain answers each, by status, summary count or label, with what to do next", async () => {
    for (const name of [...statuses, "skipped", "cases_not_run", "Calibration Required"]) {
      const result = await cli(sb, ["explain", name, "--json"]);
      expect(result.code, `${name}: ${result.stderr}`).toBe(0);
      expect(result.json()).toMatchObject({ kind: "test_case_status", message: expect.any(String), hint: expect.any(String) });
    }
    const text = await cli(sb, ["explain", "calibration_required"]);
    expect(text.stdout).toMatch(/meaning: +The instance did not run the case\. .*knowledge_base_not_ready/);
    expect(text.stdout).toMatch(/docs: +http:\/\/\S+\/docs\/concepts\/regression-testing#preflight-is-decided-when-the-run-is-accepted/);
  });

  it("are listed in the cavelon-testing skill", () => {
    const skill = readFileSync(path.join(CONTRACTS, "..", "..", "plugin", "skills", "cavelon-testing", "SKILL.md"), "utf8");
    for (const status of statuses) expect(skill, status).toContain(`\`${status}\``);
  });
});

describe("kb upload of a file named like an existing document", () => {
  const kbId = "4c1b9a3e-0000-4000-8000-00000000d0c5";
  let folder: string;
  let file: string;
  /** A fresh sandbox per test, re-reading the OpenAPI, as the instance changes between them. */
  let own: Sandbox;

  type Match = { file: string; filename: string; document_id: string; plan: string; outcome?: string };
  const active = () => server.state.documents.filter((d) => d.kb_id === kbId && !d.deleted && d.is_active);
  const seed = (filename: string, created_at = "2026-10-01T10:00:00Z") => {
    const id = crypto.randomUUID();
    server.state.documents.push({ id, tenant_id: tenant, kb_id: kbId, filename, size: 10, is_active: true, deleted: false, created_at });
    return id;
  };

  beforeAll(() => {
    server.state.kbs.push({ id: kbId, tenant_id: tenant, name: "Bergbahn" });
  });
  beforeEach(async () => {
    server.state.documents = server.state.documents.filter((d) => d.kb_id !== kbId);
    // An instance whose upload replaces only the ids it is given, unless a test plays another.
    server.state.uploadReplace = "ids";
    own = sandbox();
    own.env.CAVELON_CONTRACT_TTL_SECONDS = "0";
    await login(own, server.url, server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant }));
    folder = path.join(own.home, "faq");
    mkdirSync(folder, { recursive: true });
    file = path.join(folder, "bergbahn-faq.md");
    writeFileSync(file, "# Bergbahn FAQ\n");
    writeFileSync(path.join(folder, "new.md"), "# New\n");
  });
  afterEach(() => {
    own.cleanup();
    server.state.uploadReplace = "name";
  });

  it("is named in the dry run and after the upload, and stays active without --replace", async () => {
    const old = seed("bergbahn-faq.md");
    const dry = await cli(own, ["kb", "upload", folder, "--kb", "Bergbahn", "--dry-run"]);
    expect(dry.code, dry.stderr).toBe(0);
    expect(dry.stdout).toContain(`bergbahn-faq.md exists (${old.slice(0, 8)}…) and stays active`);
    expect(dry.stdout).toMatch(/--replace replaces the existing document/);
    const dryJson = await cli(own, ["kb", "upload", folder, "--kb", "Bergbahn", "--dry-run", "--json"]);
    expect(dryJson.json<{ existing: Match[] }>().existing).toEqual([{ file: path.join("faq", "bergbahn-faq.md"), filename: "bergbahn-faq.md", document_id: old, plan: "stays_active" }]);
    expect(active()).toHaveLength(1);

    const result = await cli(own, ["kb", "upload", folder, "--kb", "Bergbahn", "--json"]);
    expect(result.code, result.stderr).toBe(0);
    expect(result.json<{ existing: Match[] }>().existing).toMatchObject([{ document_id: old, outcome: "stays_active" }]);
    // Both versions answer now: the warning was the point.
    expect(active().map((d) => d.filename).sort()).toEqual(["bergbahn-faq.md", "bergbahn-faq.md", "new.md"]);
  });

  it("--replace sends replace_doc_ids where the upload takes it, and needs no --confirm", async () => {
    const old = seed("bergbahn-faq.md");
    const dry = await cli(own, ["kb", "upload", file, "--kb", "Bergbahn", "--replace", "--dry-run"]);
    expect(dry.stdout).toContain(`bergbahn-faq.md exists (${old.slice(0, 8)}…) and is replaced once the new file is verified`);
    server.state.requests.length = 0;
    const result = await cli(own, ["kb", "upload", file, "--kb", "Bergbahn", "--replace", "--json"]);
    expect(result.code, result.stderr).toBe(0);
    expect(result.json<{ existing: Match[] }>().existing).toMatchObject([{ document_id: old, plan: "replace_by_id", outcome: "replace_requested" }]);
    expect(active().map((d) => d.id)).not.toContain(old);
    expect(server.state.requests.some((r) => r.method === "PATCH")).toBe(false);
  });

  it.each(["order", "sync", "upload", undefined])("does not promise a name match for source type %s", async source_type => {
    server.state.uploadReplace = "name";
    seed("bergbahn-faq.md");
    const fetch = globalThis.fetch;
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const response = await fetch(url, init);
      if (!String(url).endsWith("/documents")) return response;
      const [document] = await response.json() as object[];
      return Response.json([{ ...document, source_type }]);
    });
    try {
      const dry = await cli(own, ["kb", "upload", file, "--kb", "Bergbahn", "--dry-run", "--json"]);
      expect(dry.json()).toMatchObject({ existing: [{ plan: source_type === "order" || source_type === "sync" ? "stays_active" : "may_replace_by_name" }] });
    } finally {
      spy.mockRestore();
    }
  });

  it("reads replaced_document_ids from an instance that replaces by name, by default unless --keep-both", async () => {
    server.state.uploadReplace = "name";
    const old = seed("bergbahn-faq.md");
    const dry = await cli(own, ["kb", "upload", file, "--kb", "Bergbahn", "--dry-run"]);
    expect(dry.stdout).toContain("may be replaced by the upload (--keep-both keeps it)");
    const replaced = await cli(own, ["kb", "upload", file, "--kb", "Bergbahn", "--json"]);
    expect(replaced.code, replaced.stderr).toBe(0);
    const data = replaced.json<{ existing: Match[]; documents: Array<{ replaced_document_ids?: string[] }> }>();
    expect(data.existing).toMatchObject([{ document_id: old, plan: "replaced_by_name", outcome: "replaced" }]);
    expect(data.documents[0]!.replaced_document_ids).toEqual([old]);
    expect(active()).toHaveLength(1);

    const kept = await cli(own, ["kb", "upload", file, "--kb", "Bergbahn", "--keep-both"]);
    expect(kept.code, kept.stderr).toBe(0);
    expect(kept.stdout).toMatch(/exists \(.{8}…\) and stays active/);
    expect(kept.stdout).not.toMatch(/--replace replaces/);
    expect(active()).toHaveLength(2);
  });

  it("falls back to deactivating the old document on an instance without replace_doc_ids, only with --confirm", async () => {
    server.state.uploadReplace = "none";
    const old = seed("bergbahn-faq.md");
    const before = server.state.requests.length;
    const preview = await cli(own, ["kb", "upload", file, "--kb", "Bergbahn", "--replace", "--json"]);
    expect(preview.code, preview.stderr).toBe(0);
    const shown = preview.json<{ uploaded: boolean; next_command: string; confirm_token: string; existing: Match[] }>();
    expect(shown).toMatchObject({ uploaded: false, existing: [{ document_id: old, plan: "deactivate" }] });
    expect(shown.next_command).toMatch(/cavelon kb upload .*bergbahn-faq\.md['"]? --kb Bergbahn --replace .*--confirm [0-9a-f]{12}/);
    expect(server.state.requests.slice(before).filter((r) => r.method !== "GET")).toEqual([]);

    const bare = await cli(own, ["kb", "upload", file, "--kb", "Bergbahn", "--replace", "--confirm", "--json"]);
    expect(bare.code).toBe(5);
    expect(server.state.requests.slice(before).filter((r) => r.method !== "GET")).toEqual([]);
    const result = await cli(own, ["kb", "upload", file, "--kb", "Bergbahn", "--replace", "--confirm", shown.confirm_token, "--json"]);
    expect(result.code, result.stderr).toBe(0);
    expect(result.json<{ existing: Match[] }>().existing).toMatchObject([{ document_id: old, outcome: "deactivated" }]);
    expect(active().map((d) => d.id)).not.toContain(old);
    expect(server.state.documents.find((d) => d.id === old)).toMatchObject({ is_active: false, deleted: false });
  });

  it("deactivates the older duplicates the instance's replacement does not reach", async () => {
    const older = seed("bergbahn-faq.md", "2026-09-01T10:00:00Z");
    const newer = seed("bergbahn-faq.md", "2026-10-01T10:00:00Z");
    const preview = await cli(own, ["kb", "upload", file, "--kb", "Bergbahn", "--replace", "--json"]);
    expect(preview.json<{ existing: Match[] }>().existing).toMatchObject([
      { document_id: newer, plan: "replace_by_id" },
      { document_id: older, plan: "deactivate" },
    ]);
    const result = await cli(own, ["kb", "upload", file, "--kb", "Bergbahn", "--replace", "--confirm", preview.json<{ confirm_token: string }>().confirm_token, "--json"]);
    expect(result.code, result.stderr).toBe(0);
    expect(active().map((d) => d.filename)).toEqual(["bergbahn-faq.md"]);
  });

  it("refuses --replace with --keep-both", async () => {
    expect((await cli(own, ["kb", "upload", file, "--kb", "Bergbahn", "--replace", "--keep-both"])).code).toBe(2);
  });
});
