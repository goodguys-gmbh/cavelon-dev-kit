import { randomUUID } from "node:crypto";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { COMMANDS } from "../src/commands/index.js";
import type { InStream, Io } from "../src/io.js";
import { createMcpServer } from "../src/mcp.js";
import { startFakeServer, traceFixture, type FakeServer } from "./fake-server.js";
import { askingClient, cli, sandbox, type Sandbox } from "./helpers.js";

type Credential = "restricted" | "unrestricted" | "person" | "older";
const credentials: Credential[] = ["restricted", "unrestricted", "person", "older"];
const allowed = randomUUID();
const traceOwner = randomUUID();
const traceId = randomUUID();
const snapshot = randomUUID();
const restriction = "This concerns every solution of the tenant and needs an API key without a solution restriction.";
let sb: Sandbox;
let server: FakeServer;
let tenant: string;
let environments: Partial<Record<Credential, ReturnType<typeof newEnvironment>>>;

beforeEach(async () => {
  sb = sandbox();
  server = await startFakeServer();
  tenant = server.addTenant("example");
  environments = {};
  server.state.features.sandbox_feature_enabled = true;
  server.state.features.database_connector_enabled = true;
  server.state.harnesses.push({ id: allowed, tenant_id: tenant, slug: "support", name: "Support", status: "active", is_default: false, memory_config: {}, settings: {} });
  writeFileSync(path.join(sb.home, "cavelon.yaml"), "harness: support\n");
});
afterEach(async () => {
  await server.close();
  sb.cleanup();
});

function newEnvironment(credential: Credential) {
  const token = server.addToken(credential === "person"
    ? { kind: "pat", tenantIds: [tenant], mayActivate: true, expiresAt: null }
    : { kind: "key", tenantIds: [tenant], ...(credential === "older" ? { omitHarnessIds: true } :
      credential === "restricted" ? { allowedHarnessIds: [allowed] } : {}) });
  return { CAVELON_URL: server.url, CAVELON_TOKEN: token };
}

function environment(credential: Credential) {
  return environments[credential] ??= newEnvironment(credential);
}

function writePackage() {
  const dir = path.join(sb.home, "package");
  mkdirSync(dir);
  writeFileSync(path.join(dir, "agents.yaml"), "- slug: service\n  name: Service\n  llm_provider: openai\n  llm_model: gpt-4o-mini\n  parallel_tool_calls: false\n");
  writeFileSync(path.join(dir, "manifest.yaml"), [
    "scope: agent_graph", "package_version: v3", "source_tenant_slug: example",
    `source_tenant_id: ${tenant}`, "exported_at: '2026-01-01T00:00:00Z'\n",
  ].join("\n"));
}

function fail(method: string, route: RegExp, status: number, detail: string) {
  server.state.failures.push({ method, path: route, status, detail });
}

function run(credential: Credential, args: string[], cwd = sb.home) {
  return cli(sb, args, { env: environment(credential), cwd });
}

async function mcp(credential: Credential, name: string, args: Record<string, unknown> = {}) {
  const io: Io = {
    stdout: { write: () => true }, stderr: { write: () => true },
    stdin: Readable.from([]) as unknown as InStream, env: { ...sb.env, ...environment(credential) },
    cwd: sb.home, now: () => new Date(), sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
  };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const service = createMcpServer(io, COMMANDS);
  const client = askingClient();
  await service.connect(serverSide);
  await client.connect(clientSide);
  try {
    const result = await client.callTool({ name, arguments: args });
    return { body: JSON.parse((result.content as Array<{ text: string }>)[0]!.text), isError: result.isError };
  } finally {
    await client.close();
    await service.close();
  }
}

it.each(credentials)("reports solution restrictions for %s in text, JSON and MCP", async credential => {
  const text = await run(credential, ["whoami"]);
  const json = (await run(credential, ["whoami", "--json"])).json<{ credential: Record<string, unknown> }>().credential;
  const tool = await mcp(credential, "whoami");
  expect(text.code).toBe(0);
  expect(tool.isError).not.toBe(true);
  expect(tool.body.credential).toMatchObject({ ...json, expires_at: json.expires_at === null ? null : expect.any(String) });
  expect(tool.body.credential.harness_ids).toEqual(json.harness_ids);
  if (credential === "person") {
    expect(text.stdout).not.toMatch(/^solutions:/m);
    expect(json).not.toHaveProperty("harness_ids");
  } else {
    expect(json.scopes).toEqual(["admin"]);
    expect(text.stdout).toMatch(credential === "restricted" ? new RegExp(`solutions:\\s+restricted to ${allowed}`) :
      credential === "unrestricted" ? /solutions:\s+unrestricted/ : /solutions:\s+unknown/);
    if (credential === "older") expect(json).not.toHaveProperty("harness_ids");
    else expect(json).toHaveProperty("harness_ids", credential === "restricted" ? [allowed] : null);
  }
});

it.each(credentials)("reports an unmarked default only with known list coverage (%s)", async credential => {
  const known = credential === "person" || credential === "unrestricted";
  const status = await run(credential, ["status", "--json"]);
  expect(status.json()).toMatchObject({ solution: { state: { default_route: { known, current: null, is_default: false } } } });
  const preview = await run(credential, ["harness", "default"]);
  expect(preview.code, preview.stderr).toBe(0);
  expect(preview.stdout).toContain(known ? "no solution now" : "unknown (this instance does not say) now");
  const activation = await run(credential, ["activate", "--json"]);
  expect(activation.json()).toMatchObject({ default_route: { known, current: null, is_default: false } });
});

it.each(credentials)("keeps a visible default authoritative (%s)", async credential => {
  server.state.harnesses[0]!.is_default = true;
  const status = await run(credential, ["status", "--json"]);
  expect(status.json()).toMatchObject({ solution: { state: { default_route: { known: true, is_default: true } } } });
});

it.each(credentials)("qualifies a missing solution and Sandbox according to the credential (%s)", async credential => {
  const full = credential === "person" || credential === "unrestricted";
  const lookup = await run(credential, ["pull", "--harness", "missing", "--json"]);
  expect(lookup.code).toBe(1);
  expect(lookup.json()).toMatchObject({ error: {
    message: expect.stringContaining(full ? "No solution" : "No accessible solution"),
    hint: expect.stringContaining(full ? "harness new" : "solutions visible to this credential"),
  } });
  if (!full) expect(lookup.stdout).not.toContain("harness new");
  const sandboxResult = await run(credential, ["sandbox", "validate", "missing", "--json"]);
  expect(sandboxResult.json()).toMatchObject({ error: { message: expect.stringContaining(full ? "No Sandbox" : "No accessible Sandbox") } });

  writeFileSync(path.join(sb.home, "cavelon.yaml"), "harness: missing\n");
  const status = await run(credential, ["status", "--json"]);
  expect(status.json()).toMatchObject({ solution: { state: { unavailable: expect.stringContaining(full ? "has no solution" : "No accessible solution") } } });
  writePackage();
  const apply = await run(credential, ["apply", "--json"]);
  expect(apply.json()).toMatchObject({ error: { hint: expect.stringContaining(full ? "harness new" : "solutions visible to this credential") } });

  const empty = path.join(sb.home, "new");
  mkdirSync(empty);
  // An init outside an existing solution would otherwise interpret a miss as a draft request.
  unlinkSync(path.join(sb.home, "cavelon.yaml"));
  const init = await run(credential, ["init", "--harness", "missing", "--json"], empty);
  if (full) {
    expect(init.code, init.stdout).toBe(0);
    expect(server.state.harnesses.some(h => h.slug === "missing")).toBe(true);
  } else {
    expect(init.code).toBe(1);
    expect(init.stdout).toContain("No accessible solution");
    expect(init.stdout).not.toContain("harness new");
  }
});

it.each(credentials)("continues trace type detection after an unrelated refusal (%s)", async credential => {
  fail("GET", /\/triggers\/runs\/[^/]+\/traces$/, 403, "Trigger traces are unavailable.");
  fail("GET", /\/test-runs\/[^/]+\/results$/, 403, "Test results are unavailable.");
  server.state.traces.set(`conversation:${traceOwner}`, [traceFixture(traceId, traceOwner)]);
  const found = await run(credential, ["trace", traceOwner, "--json"]);
  expect(found.code, found.stdout).toBe(0);
  expect(found.json()).toMatchObject({ kind: "conversation", id: traceOwner });
  const spans = await run(credential, ["trace", traceOwner, "--trace", traceId, "--json"]);
  expect(spans.code, spans.stdout).toBe(0);
  const absent = await run(credential, ["trace", randomUUID(), "--json"]);
  expect(absent.json()).toMatchObject({ error: { status: 403, message: expect.stringContaining("Trigger traces are unavailable.") } });
  expect((await run(credential, ["trace", traceOwner, "--kind", "test", "--json"])).code).toBe(7);
  const operation = server.addOperation("test_run", tenant, ["succeeded"], { resultRef: { type: "test_run", id: traceOwner } });
  expect((await run(credential, ["trace", operation.id, "--json"])).json()).toMatchObject({
    error: { status: 403, message: expect.stringContaining("Test results are unavailable.") },
  });
  server.state.failures.shift();
  expect((await run(credential, ["trace", traceOwner, "--json"])).json()).toMatchObject({ kind: "conversation" });
  const noConversation = await run(credential, ["trace", randomUUID(), "--json"]);
  expect(noConversation.json()).toMatchObject({ error: { status: 403, message: expect.stringContaining("Test results are unavailable.") } });
});

it.each([401, 500])("keeps a trace type probe's %s fatal", async status => {
  fail("GET", /\/triggers\/runs\/[^/]+\/traces$/, status, "Trace probe failed.");
  const result = await run("person", ["trace", traceOwner, "--json"]);
  expect(result.json()).toMatchObject({ error: { status } });
  expect(server.state.requests.some(r => r.path.includes("/test-runs/") || r.path.includes("/conversations/"))).toBe(false);
});

it.each(credentials)("preserves the instance's restriction reason for KB order and database calls (%s)", async credential => {
  const reason = credential === "restricted" ? restriction : "Missing permission.";
  fail("POST", /\/order-profiles\/example\/preparations$/, 403, reason);
  fail("GET", /\/database-connectors\/connections$/, 403, credential === "restricted" ?
    "Database connectors need an API key without a workflow restriction; this key is limited to specific workflows." : reason);
  for (const [command, permission] of [
    [["kb-order", "reprepare", "example", allowed], "settings.manage"],
    [["db", "connections"], "database_connectors.view"],
  ] as const) {
    const result = await run(credential, [...command, "--json"]);
    expect(result.code, result.stdout).toBe(7);
    const { error } = result.json<{ error: { message: string; hint?: string } }>();
    if (credential === "restricted") {
      expect(error.message).toMatch(/API key without a (solution|workflow) restriction/);
      expect(error.hint ?? "").not.toContain(permission);
    } else {
      expect(error.message).toContain(reason);
      expect(error.hint).toContain(permission);
    }
  }
});

it.each(credentials)("offers an explicit published harness_id after a 404 (%s)", async credential => {
  fail("GET", /\/agents$/, 404, "Harness not found");
  fail("POST", /\/agent-graph\/import\/preview$/, 404, "Harness not found");
  const noId = await run(credential, ["api", "list_agent_definitions", "--json"]);
  expect(noId.json()).toMatchObject({ error: { status: 404, hint: expect.stringContaining("harness_id") } });
  expect(server.state.requests.findLast(r => r.path.endsWith("/agents"))?.query.has("harness_id")).toBe(false);
  const explicit = await run(credential, ["api", "list_agent_definitions", `harness_id=${allowed}`, "--json"]);
  expect(explicit.json()).toMatchObject({ error: { status: 404 } });
  expect(explicit.json<{ error: object }>().error).not.toHaveProperty("hint");
  const tool = await mcp(credential, "api", { operation: "list_agent_definitions" });
  expect(tool.isError).toBe(true);
  expect(tool.body).toMatchObject({ error: { status: 404, hint: expect.stringContaining("harness_id") } });
  const write = await run(credential, ["api", "preview_agent_graph_package_import", "--body", '{"package":{}}', "--json"]);
  expect(write.json()).toMatchObject({ error: { status: 404, hint: expect.stringContaining("harness_id") } });
  expect(server.state.requests.findLast(r => r.path.endsWith("/import/preview"))?.body).toEqual({ package: {} });
  const writeWithId = await run(credential, ["api", "preview_agent_graph_package_import", "--body", JSON.stringify({ package: {}, harness_id: allowed }), "--json"]);
  expect(writeWithId.json<{ error: object }>().error).not.toHaveProperty("hint");
  fail("GET", /\/harnesses$/, 404, "No list.");
  const unrelated = await run(credential, ["api", "list_harnesses", "--json"]);
  expect(unrelated.json<{ error: object }>().error).not.toHaveProperty("hint");
});

it("keeps a refused rollback and apply uncompleted after successful previews", async () => {
  server.state.publications.set(allowed, {
    published_version: 2, draft_revision: 3, has_draft: true, draft_change_count: 0, changes: [],
    readiness: { blockers: [] }, waiting_runs_affected: 0, waiting_runs: [], review_run_ids: [],
    published_snapshots: [{ id: snapshot, version: 1 }], can_rollback: true,
  });
  writePackage();
  const env = environment("person");
  const apply = await cli(sb, ["apply", "--json"], { env });
  const previewId = apply.json<{ preview_id: string }>().preview_id;
  expect(previewId, apply.stdout).toBeTruthy();
  const rollback = await cli(sb, ["harness", "rollback", "--json"], { env });
  expect(rollback.json()).toMatchObject({ changed: false });
  fail("POST", /\/rollback$/, 404, "Harness not found");
  fail("POST", /\/agent-graph\/import$/, 404, "Harness not found");
  for (const args of [
    ["harness", "rollback", "--confirm"],
    ["apply", "--confirm", previewId],
  ]) {
    const result = await cli(sb, [...args, "--json"], { env });
    expect(result.code).toBe(1);
    expect(result.json()).toEqual({ error: expect.objectContaining({ status: 404, code: "not_found" }) });
    expect((await cli(sb, args, { env })).stdout).not.toMatch(/completed|applied:/);
  }
  const status = await cli(sb, ["status", "--offline", "--json"], { env });
  expect(status.json()).toMatchObject({ solution: { open_previews: [{ preview_id: previewId }] } });
  expect(server.state.publications.get(allowed)?.published_version).toBe(2);
});
