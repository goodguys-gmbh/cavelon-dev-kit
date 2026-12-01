import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const script = "../scripts/live-check.mjs";
const { liveCheck } = await import(script);
const record = {
  origin: "https://kit.invalid", tenantId: randomUUID(), harnessId: randomUUID(), release: "2026.01.01",
  suites: { smoke: { id: randomUUID(), experience: "off" } },
};
const pin = createHash("sha256").update(JSON.stringify([record.origin, record.tenantId])).digest("hex");
const who = {
  instance: { url: record.origin, version: record.release }, tenant: { id: record.tenantId, mode: "tenant" },
  credential: { published: true, source: "login", kind: "api_key", name: "devkit-cli", scopes: ["admin"], permissions: ["playground.use"] },
};
const runId = randomUUID();
const operation = { id: "op_test_run_" + runId.replaceAll("-", ""), status: "succeeded", raw: "private details" };
const passed = {
  settled: true, failed_cases: 0, operations: [operation],
  runs: [{ run_id: runId, status: "completed", summary: { passed: 2 }, experience: { insights: 0, agents: ["private details"] } }],
};
let cwd: string;
beforeEach(async () => { cwd = await mkdtemp(path.join(tmpdir(), "kit-check-test-")); });
afterEach(async () => { await rm(cwd, { recursive: true, force: true }); });

function fixture() {
  const ready = vi.fn(async () => true);
  const invoke = vi.fn((_args: string[], _timeout: number): { code: number, data: unknown } => ({ code: 0, data: passed }))
    .mockReturnValueOnce({ code: 0, data: who })
    .mockReturnValueOnce({ code: 0, data: { instance: { version: record.release }, features: { operations_api_enabled: true } } })
    .mockReturnValueOnce({ code: 0, data: [{ id: record.suites.smoke.id, harness_id: record.harnessId }] });
  const options = { record, pin, args: ["smoke"], cwd, env: { HOME: cwd }, ready, invoke };
  return { options, invoke, ready };
}

describe("contributor live-check runner (stub CLI only)", () => {
  it.each([
    { record: { ...record, origin: "https://other.invalid" } }, { record: { ...record, origin: record.origin + "/extra" } },
    { record: { ...record, tenantId: randomUUID() } }, { record: { ...record, harnessId: "" } },
    { env: { CAVELON_URL: "https://other.invalid" } }, { env: { CAVELON_TENANT: randomUUID() } },
    { args: [] }, { args: ["unlisted"] }, { args: ["toString"] }, { args: ["smoke", "smoke"] },
  ])("rejects an unapproved target or request before any connection %#", async overrides => {
    const { options, ready, invoke } = fixture();
    const receipt = await liveCheck({ ...options, ...overrides });
    expect(receipt.result).not.toBe("passed");
    expect(invoke).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
  });

  it.each([
    ["cavelon.yaml", "instance: {url: https://other.invalid}"],
    ["cavelon.yaml", "tenant: {id: other}"], ["cavelon.yaml", "harness: other"],
    ["env/unused.yaml", "tenant: other"], ["env/unused.yaml", "url: https://other.invalid"],
    ["env/unused.yaml", "instance: ["],
  ])("checks %s even from a nested directory", async (file, contents) => {
    const { options, invoke, ready } = fixture();
    await mkdir(path.join(cwd, "env"));
    await mkdir(path.join(cwd, "child"));
    await writeFile(path.join(cwd, "cavelon.yaml"), "tenant: " + record.tenantId);
    await writeFile(path.join(cwd, file), contents);
    expect((await liveCheck({ ...options, cwd: path.join(cwd, "child") })).result).not.toBe("passed");
    expect(invoke).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
  });

  it.each([
    { code: 7, data: who }, { code: 0, data: {} },
    { code: 0, data: { ...who, instance: { ...who.instance, url: "https://other.invalid" } } },
    { code: 0, data: { ...who, instance: { ...who.instance, version_cached_at: "earlier" } } },
    { code: 0, data: { ...who, instance: { ...who.instance, version: "older" } } },
    { code: 0, data: { ...who, tenant: { ...who.tenant, id: randomUUID() } } },
    { code: 0, data: { ...who, tenant: { ...who.tenant, mode: "platform" } } },
    ...[{ kind: "personal_access_token" }, { name: "another" }, { scopes: ["admin", "other"] },
      { permissions: [] }, { source: "environment" }, { published: false }].map(change =>
      ({ code: 0, data: { ...who, credential: { ...who.credential, ...change } } })),
  ])("stops after unverifiable whoami %#", async reply => {
    const { options, ready } = fixture();
    const invoke = vi.fn(() => reply);
    expect((await liveCheck({ ...options, invoke })).result).toContain("could not be verified");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(ready).not.toHaveBeenCalled();
  });

  it("stops when Test is unavailable", async () => {
    const { options, ready, invoke } = fixture();
    ready.mockResolvedValue(false);
    expect((await liveCheck(options)).result).toContain("readiness failed");
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it.each([
    { operations: false, listing: [] }, { operations: true, listing: [{ id: randomUUID(), name: record.suites.smoke.id }] },
    { operations: true, listing: [{ id: record.suites.smoke.id, harness_id: randomUUID() }] },
  ])("requires the operations API and exact suite binding before starting %#", async ({ operations, listing }) => {
    const { options } = fixture();
    const invoke = vi.fn()
      .mockReturnValueOnce({ code: 0, data: who })
      .mockReturnValueOnce({ code: 0, data: { instance: { version: record.release }, features: { operations_api_enabled: operations } } })
      .mockReturnValueOnce({ code: 0, data: listing });
    const receipt = await liveCheck({ ...options, invoke });
    expect(receipt.result).not.toBe("passed");
    expect(invoke).toHaveBeenCalledTimes(operations ? 3 : 2);
  });

  it("pins every call and emits a minimal receipt for a waited suite", async () => {
    const { options, invoke } = fixture();
    const receipt = await liveCheck(options);
    expect(receipt).toMatchObject({ result: "passed", release: record.release, suite: "smoke", run_id: runId,
      operation_id: operation.id, passed: 2, failed: 0, insights: { held: 0, handed: null }, exit_codes: { whoami: 0, test_run: 0 } });
    expect(JSON.stringify(receipt)).not.toContain("private details");
    expect(JSON.stringify(receipt)).not.toContain(record.tenantId);
    const target = ["--instance", record.origin, "--tenant", record.tenantId, "--json"];
    expect(invoke.mock.calls).toEqual([
      [["whoami", ...target], 30_000],
      [["api", "read_capabilities", ...target], 30_000],
      [["api", "list_suites", "-p", "harness_id=" + record.harnessId, "--limit", "0", ...target], 30_000],
      [["test", "run", "--harness", record.harnessId, "--suite", record.suites.smoke.id, "--experience", "off",
        "--idempotency-key", expect.any(String), "--wait", "--timeout", "5m", ...target], 330_000],
    ]);
  });

  it.each([
    { code: 6, data: { ...passed, settled: false } }, { code: 0, data: { runs: [{ run_id: runId, operation_id: operation.id }] } },
  ])("preserves available IDs on timeout or a start without completion", async reply => {
    const { options, invoke } = fixture();
    invoke.mockReturnValueOnce(reply);
    const receipt = await liveCheck(options);
    expect(receipt).toMatchObject({ exit_codes: { test_run: reply.code }, operation_id: operation.id, run_id: runId });
    expect(receipt.result).not.toBe("passed");
    expect(invoke).toHaveBeenCalledTimes(4);
  });
});
