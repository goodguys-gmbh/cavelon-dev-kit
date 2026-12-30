import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Context } from "../src/command.js";
import { wait } from "../src/commands/async.js";
import { ApiClient } from "../src/http.js";

// Drive both the polling pauses and HTTP cancellation from the same clock.
// A response reflects the state at request time, before the network delay.
beforeEach(() => {
  vi.useFakeTimers({ now: 0, toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), ms);
    return controller.signal;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function poll(mode: "cli" | "mcp", ids: string[], timeout: number, reply: (path: string, at: number) => [number, unknown]) {
  const client = new ApiClient({ url: "https://instance.example" });
  const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
  const ctx = {
    mode, json: true, io: { env: {}, sleep }, client: async () => client, warn() {},
    contracts: async () => ({ openapi: async () => undefined }),
  } as unknown as Context;
  let active = 0;
  let peak = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const [delay, body] = reply(new URL(String(url)).pathname, Date.now());
    peak = Math.max(peak, ++active);
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delay);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(init.signal?.reason);
        }, { once: true });
      });
      return body instanceof Response ? body : Response.json(body);
    } finally {
      active--;
    }
  });
  const result = wait.run(ctx, { positionals: { operation: ids }, options: { timeout: timeout + "ms" } });
  // Handle an early rejection while the clock drains outstanding requests.
  await Promise.allSettled([result, vi.runAllTimersAsync()]);
  return { ...await result, peak };
}

const matrix = [5000, 90000].flatMap(timeout => [80, 200, 400].flatMap(delay => [1, 5].map(size => ({ timeout, delay, size }))));

it.each(matrix)("checks $size late successes at $timeout ms with $delay ms per response", async ({ timeout, delay, size }) => {
  const ids = Array.from({ length: size }, (_, i) => "op_" + i);
  const last: string[] = [];
  const result = await poll("cli", ids, timeout, (path, at) => {
    const id = path.split("/").pop()!;
    if (path.includes("/operations/")) {
      if (at >= timeout) last.push(id);
      return [delay, { id, kind: "test_run", status: at >= timeout - 300 ? "succeeded" : "running", result_ref: { type: "test_run", id } }];
    }
    return [delay, { id, status: "completed", summary: { passed: 1 } }];
  });
  expect(result.exitCode).toBe(0);
  expect(result.peak).toBe(size);
  const { waited_ms } = result.data as { waited_ms: number };
  expect(waited_ms).toBeGreaterThanOrEqual(timeout - 300 + 2 * delay);
  expect(waited_ms).toBeLessThanOrEqual(timeout + 2 * delay);
  expect(last).toEqual(waited_ms > timeout ? ids : []);
});

it.each(["cli", "mcp"] as const)("limits %s to five reads and one shared final round, in input order", async mode => {
  const ids = Array.from({ length: 12 }, (_, i) => "op_" + i);
  const timeout = mode === "cli" ? 90000 : 50000;
  const last: string[] = [];
  const result = await poll(mode, ids, 90000, (path, at) => {
    const id = path.split("/").pop()!;
    if (at >= timeout) last.push(id);
    return [at >= timeout ? 6000 : id === ids[0] ? 400 : 80, { id, kind: "scrape", status: "running" }];
  });
  expect(result.peak).toBe(5);
  expect(last).toEqual(ids.slice(0, 5));
  expect(result.data).toMatchObject({
    timeout_ms: timeout, waited_ms: timeout + 5000, timed_out: true, operations: ids.map(id => ({ id })),
    pending: ids, resume: "cavelon wait " + ids.join(" "),
  });
  expect(result.exitCode).toBe(6);
});

it.each(["cli", "mcp"] as const)("keeps failed passes on %s when the final batch read stalls", async mode => {
  const reads: number[] = [];
  const result = await poll(mode, ["op_a"], 5000, (path, at) => {
    if (path.includes("/operations/")) return [80, {
      id: "op_a", kind: "test_run_batch", status: mode === "mcp" && at >= 5000 ? "succeeded" : "running", progress: { current: at >= 2000 ? 2 : 1 },
      result_ref: { type: "test_run_batch", id: "a", href: "/api/v1/test-suites/s/batches/a" },
    }];
    if (path.endsWith("/results")) return [80, []];
    reads.push(at);
    const runs = ["first", "second"].slice(0, at >= 2000 ? 2 : 1).map(id => ({ id, status: "completed", summary: { failed: 1 } }));
    return [at >= 5000 ? 6000 : 80, { id: "a", suite_id: "s", repetitions: 3, runs }];
  });
  expect(result.exitCode).toBe(1);
  expect(reads).toHaveLength(3);
  expect(reads[0]).toBe(80);
  expect(reads[1]).toBeGreaterThan(2000);
  expect(reads[2]).toBe(5080);
  expect(result.data).toMatchObject({
    pending: ["op_a"], timed_out: true, failed_results: [{ id: "first" }, { id: "second" }],
  });
});

it("rechecks only pending IDs when the first verdict read expires", async () => {
  const requests: string[] = [];
  const result = await poll("mcp", ["op_done", "op_test"], 560, (path, at) => {
    const id = path.split("/").pop()!;
    if (at >= 560) requests.push(id);
    if (id === "op_done") return [80, { id, kind: "scrape", status: "succeeded" }];
    if (id === "op_test") return [400, { id, kind: "test_run", status: "succeeded", result_ref: { type: "test_run", id: "run" } }];
    return [400, { id, status: "completed", summary: { passed: 1 } }];
  });
  expect(requests).toEqual(["op_test", "run"]);
  expect(result.exitCode).toBe(0);
  expect(result.data).toMatchObject({ timed_out: false, waited_ms: 1360 });
  expect(result.data).not.toHaveProperty("unknown_results");
});

it.each([
  { missing: "pass", later: [] },
  { missing: "verdict", later: [{ id: "first", status: "completed", summary: {} }] },
])("keeps a failed pass when a later batch omits its $missing", async ({ later }) => {
  const result = await poll("cli", ["op_a"], 5000, (path, at) => {
    if (path.includes("/operations/")) return [400, {
      id: "op_a", kind: "test_run_batch", status: at >= 5000 ? "succeeded" : "running",
      result_ref: { type: "test_run_batch", id: "a", href: "/api/v1/test-suites/s/batches/a" },
    }];
    if (path.endsWith("/results")) return [400, []];
    const runs = at >= 5000 ? later : [{ id: "first", status: "completed", summary: { failed: 1 } }];
    return [400, { id: "a", suite_id: "s", repetitions: 2, runs }];
  });
  expect(result.data).toMatchObject({ failed_results: [{ id: "first" }], unknown_results: [{ id: "a" }] });
  expect(result.exitCode).toBe(1);
});

it.each(["cli", "mcp"] as const)("uses the corrected verdict for the same pass on %s", async mode => {
  const result = await poll(mode, ["op_a"], 5000, (path, at) => {
    const done = at >= 3000;
    if (path.includes("/operations/")) return [80, {
      id: "op_a", kind: "test_run_batch", status: done ? "succeeded" : "running",
      result_ref: { type: "test_run_batch", id: "a", href: "/api/v1/test-suites/s/batches/a" },
    }];
    if (path.endsWith("/results")) return [80, []];
    return [80, { id: "a", suite_id: "s", repetitions: 2, runs: [
      { id: "first", status: "completed", summary: done ? { passed: 1 } : { failed: 1 } },
      { id: "second", status: done ? "completed" : "running", summary: { passed: 1 } },
    ] }];
  });
  expect(result.exitCode).toBe(0);
  expect(result.data).toMatchObject({ settled: true });
  expect(result.data).not.toHaveProperty("failed_results");
});

it.each(["cli", "mcp"] as const)("stops taking queued IDs after a fatal status error on %s", async mode => {
  const ids = Array.from({ length: 12 }, (_, i) => "op_" + i);
  const started: string[] = [];
  await expect(poll(mode, ids, 0, path => {
    const id = path.split("/").pop()!;
    started.push(id);
    if (id === ids[0]) return [1, Response.json({}, { status: 503 })];
    return [400, { id, kind: "scrape", status: "running" }];
  })).rejects.toMatchObject({ status: 503 });
  expect(started).toEqual(ids.slice(0, 5));
});
