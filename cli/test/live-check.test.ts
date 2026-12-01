import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const script = "../scripts/live-check-session.mjs";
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
  const session = {
    identify: vi.fn(async (): Promise<any> => ({ data: who })),
    capabilities: vi.fn(async () => ({ instance: { version: record.release }, features: { operations_api_enabled: true } })),
    suites: vi.fn(async (): Promise<any[]> => [{ id: record.suites.smoke.id, harness_id: record.harnessId }]),
    principal: vi.fn(async (): Promise<any> => ({ kind: "api_key", tenant_id: record.tenantId, mode: "tenant",
      api_key: { name: "devkit-cli", scopes: ["admin"] }, permissions: ["playground.use"] })),
    start: vi.fn(async (): Promise<any> => ({ data: passed })),
  };
  const connect = vi.fn(() => session);
  const options = { record, pin, args: ["smoke"], cwd, env: { HOME: cwd }, ready, connect };
  return { options, connect, ready, ...session };
}

describe("contributor live-check runner (stub CLI only)", () => {
  it.each([
    { record: { ...record, origin: "https://other.invalid" } }, { record: { ...record, origin: record.origin + "/extra" } },
    { record: { ...record, tenantId: randomUUID() } }, { record: { ...record, harnessId: "" } },
    { env: { CAVELON_URL: "https://other.invalid" } }, { env: { CAVELON_TENANT: randomUUID() } },
    { args: [] }, { args: ["unlisted"] }, { args: ["toString"] }, { args: ["smoke", "smoke"] },
  ])("rejects an unapproved target or request before any connection %#", async overrides => {
    const { options, ready, connect } = fixture();
    const receipt = await liveCheck({ ...options, ...overrides });
    expect(receipt.result).not.toBe("passed");
    expect(connect).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
  });

  it.each([
    ["cavelon.yaml", "instance: {url: https://other.invalid}"],
    ["cavelon.yaml", "tenant: {id: other}"], ["cavelon.yaml", "harness: other"],
    ["env/unused.yaml", "tenant: other"], ["env/unused.yaml", "url: https://other.invalid"],
    ["env/unused.yaml", "instance: ["],
  ])("checks %s even from a nested directory", async (file, contents) => {
    const { options, connect, ready } = fixture();
    await mkdir(path.join(cwd, "env"));
    await mkdir(path.join(cwd, "child"));
    await writeFile(path.join(cwd, "cavelon.yaml"), "tenant: " + record.tenantId);
    await writeFile(path.join(cwd, file), contents);
    expect((await liveCheck({ ...options, cwd: path.join(cwd, "child") })).result).not.toBe("passed");
    expect(connect).not.toHaveBeenCalled();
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
    const { options, ready, identify, start } = fixture();
    identify.mockResolvedValue({ exitCode: reply.code, data: reply.data });
    expect((await liveCheck(options)).result).toContain("could not be verified");
    expect(identify).toHaveBeenCalledTimes(1);
    expect(ready).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it("stops at a failed readiness check", async () => {
    const { options, ready, capabilities } = fixture();
    ready.mockResolvedValue(false);
    expect((await liveCheck(options)).result).toContain("readiness failed");
    expect(capabilities).not.toHaveBeenCalled();
  });

  it("stops before listing suites when operations are disabled", async () => {
    const { options, capabilities, suites } = fixture();
    capabilities.mockResolvedValue({ instance: { version: record.release }, features: { operations_api_enabled: false } });
    expect((await liveCheck(options)).result).not.toBe("passed");
    expect(suites).not.toHaveBeenCalled();
  });

  it.each([{ id: randomUUID(), name: record.suites.smoke.id }, { archived_at: "2026-01-01" }, { harness_id: randomUUID() }])(
    "stops at the listing when only one suite binding field differs %#", async change => {
      const { options, suites, principal, start } = fixture();
      suites.mockResolvedValue([{ id: record.suites.smoke.id, harness_id: record.harnessId, ...change }]);
      expect((await liveCheck(options)).result).toContain("Allowlisted suite");
      expect(suites).toHaveBeenCalledWith(record.harnessId);
      expect(principal).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    });

  it.each([{ tenant_id: null }, { tenant_id: randomUUID() }, { mode: "platform" }, { kind: "personal_access_token" },
    { api_key: { name: "different", scopes: ["admin"] } }, { api_key: { name: "devkit-cli", scopes: [] } }, { permissions: [] }])(
    "refuses a changed or unverifiable principal at start %#", async change => {
      const { options, principal, start } = fixture();
      principal.mockResolvedValue({ ...await principal(), ...change });
      expect((await liveCheck(options)).result).toContain("acting key");
      expect(start).not.toHaveBeenCalled();
    });

  it("binds the session and starts the exact ID once", async () => {
    const { options, connect, start } = fixture();
    const receipt = await liveCheck(options);
    expect(receipt).toMatchObject({ result: "passed", release: record.release, suite: "smoke", run_id: runId,
      operation_id: operation.id, passed: 2, failed: 0, insights: { held: 0, handed: null }, exit_codes: { whoami: 0, test_run: 0 } });
    expect(JSON.stringify(receipt)).not.toContain("private details");
    expect(JSON.stringify(receipt)).not.toContain(record.tenantId);
    expect(connect.mock.calls).toEqual([[{ instance: record.origin, tenant: record.tenantId }]]);
    expect(start.mock.calls).toEqual([[{ id: record.suites.smoke.id, harness_id: record.harnessId }, "off"]]);
  });

  it.each([
    [true, "waiting", true, "waiting"], [false, "off", false, "off"], [undefined, undefined, null, null],
    ["private details", "private details", null, null],
  ])("separates requested mode, waited measurement and observed mode %#", async (measurement, measured, flag, observed) => {
    const { options, start } = fixture();
    start.mockResolvedValue({ data: { ...passed, measurement, runs: [{ ...passed.runs[0], experience: { measured } }] } });
    expect(await liveCheck(options)).toMatchObject({ result: "passed", requested_experience: "off", measurement: flag, observed_experience: observed });
  });

  it.each([
    { exitCode: 0, data: { ...passed, settled: false } }, { exitCode: 6, data: passed },
    { exitCode: 0, data: { runs: [{ run_id: runId, operation_id: operation.id }] } },
  ])("preserves IDs without a passing verdict or another start %#", async reply => {
    const { options, start } = fixture();
    start.mockResolvedValue(reply);
    const receipt = await liveCheck(options);
    expect(receipt).toMatchObject({ exit_codes: { test_run: reply.exitCode }, operation_id: operation.id, run_id: runId });
    expect(receipt.result).not.toBe("passed");
    expect(start).toHaveBeenCalledTimes(1);
  });
});
