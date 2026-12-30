import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { COMMANDS } from "../src/commands/index.js";
import { Contracts } from "../src/contracts.js";
import { ApiClient } from "../src/http.js";
import { parseJson } from "../src/integer-json.js";
import type { InStream } from "../src/io.js";
import { createMcpServer } from "../src/mcp.js";
import { schemaErrors } from "../src/openapi.js";
import { spanAttributes } from "../src/trace-view.js";
import { seedQueryTool } from "./fake-database.js";
import { CONTRACTS, startFakeServer, type FakeServer } from "./fake-server.js";
import { askingClient, cli, login, sandbox, type Sandbox } from "./helpers.js";

// Keep the fixtures and assertions in wire form. A second JSON.parse would hide the loss.
const id = "1234567890123456789";
const row = '[1234567890123456789,-1234567890123456789,{"id":1234567890123456789},"1234567890123456789",0,1.25]';
const answer = `{"outcome":"ok","duration_ms":1,"columns":["a","b","c","d","e","f"],"model_text":"one row","rows":[${row}]}`;
let server: FakeServer;
let sb: Sandbox;
let tenant: string;

beforeEach(async () => {
  sb = sandbox();
  server = await startFakeServer();
  tenant = server.addTenant("example");
  server.state.features.database_connector_enabled = true;
  await login(sb, server.url, server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant }));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  sb.cleanup();
  await server.close();
});

function intercept(route: string, text: string, type = "application/json") {
  const calls: { url: URL; body: string }[] = [];
  const original = globalThis.fetch;
  vi.stubGlobal("fetch", (input: Parameters<typeof fetch>[0], options?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== server.url || url.pathname !== route) return original(input, options);
    calls.push({ url, body: String(options?.body) });
    return Promise.resolve(new Response(text, { headers: { "content-type": type } }));
  });
  return calls;
}

async function tool(name: string, args: Record<string, unknown>) {
  const mcp = createMcpServer({
    cwd: sb.home, env: sb.env, stdout: { write: () => true }, stderr: { write: () => true },
    stdin: Readable.from([]) as unknown as InStream, now: () => new Date(), sleep: async () => {},
  }, COMMANDS);
  const client = askingClient();
  const [a, b] = InMemoryTransport.createLinkedPair();
  await mcp.connect(b);
  await client.connect(a);
  try {
    const result = await client.callTool({ name, arguments: args });
    expect(result.structuredContent).toBeUndefined();
    return (result.content as { text: string }[])[0]!.text;
  } finally { await client.close(); await mcp.close(); }
}

it.each([false, true])("preserves database cells in text, JSON and MCP (draft %s)", async draft => {
  const { query, tool: definition } = seedQueryTool(server.state.db, tenant);
  if (draft) {
    await cli(sb, ["harness", "new", "support", "--name", "Support"]);
    server.editConfig(tenant, pkg => { (pkg.tools as unknown[]).push(definition); });
    expect((await cli(sb, ["init", "--instance", server.url, "--tenant", tenant, "--harness", "support"])).code).toBe(0);
    expect((await cli(sb, ["pull"])).code).toBe(0);
  }
  const route = "/api/v1/database-connectors/queries/" + (draft ? "" : query.id + "/") + "test-run";
  const calls = intercept(route, answer);
  const value = ["order_no=A-1", "email=reader@example.com"];
  const args = ["db", "test-run", query.slug, ...(draft ? ["--draft"] : []), ...value.flatMap(v => ["--value", v])];
  const text = await cli(sb, args);
  expect(text.code, text.stderr + text.stdout).toBe(0);
  expect.soft(text.stdout).toContain(`-${id}`);
  expect.soft(text.stdout).toContain(`{"id":${id}}`);
  expect.soft((await cli(sb, [...args, "--json"])).stdout).toContain(row);
  expect.soft(await tool("db_test_run", { query: query.slug, draft, value })).toContain(row);
  expect(calls).toHaveLength(3);
});

it("sends integer parameters and lists as numbers and leaves string parameters alone", async () => {
  const { query } = seedQueryTool(server.state.db, tenant);
  query.parameters = [{ name: "one", type: "integer" }, { name: "many", type: "number", list: true }, { name: "label", type: "string" }];
  const calls = intercept(`/api/v1/database-connectors/queries/${query.id}/test-run`, answer);
  const values = [`one=${id}`, `many=[0,-${id},2.5]`, `label=${id}`];
  const result = await cli(sb, ["db", "test-run", query.slug, ...values.flatMap(v => ["--value", v])]);
  expect(result.code, result.stderr).toBe(0);
  expect(calls[0]?.body).toContain(`"values":{"one":${id},"many":[0,-${id},2.5],"label":"${id}"}`);
});

it("keeps history counts in the table and structured output, and sends exact API query parameters", async () => {
  const { query } = seedQueryTool(server.state.db, tenant);
  const calls = intercept(`/api/v1/database-connectors/queries/${query.id}/runs`, `{"items":[{"affected_rows":${id}}]}`);
  const args = ["db", "runs", query.slug];
  expect.soft((await cli(sb, args)).stdout).toContain(id);
  expect.soft((await cli(sb, [...args, "--json"])).stdout).toContain(`"affected_rows":${id}`);
  expect.soft(await tool("db_runs", { query: query.slug })).toContain(`"affected_rows":${id}`);
  await cli(sb, ["api", "list_database_query_runs", "query_id=" + query.id, "-p", "offset=" + id]);
  expect(calls.at(-1)?.url.searchParams.get("offset")).toBe(id);
});

it("round-trips an API body from inline JSON, file, stdin and MCP", async () => {
  const query = randomUUID();
  const calls = intercept(`/api/v1/database-connectors/queries/${query}/test-run`, answer);
  const body = `{"values":{"cells":${row}}}`;
  writeFileSync(path.join(sb.home, "body.json"), body);
  const args = ["api", "test_run_database_query", "query_id=" + query, "--body"];
  expect.soft((await cli(sb, [...args, body])).stdout).toContain(`"id": ${id}`);
  for (const arg of ["@body.json", "-"]) {
    expect.soft((await cli(sb, [...args, arg, "--json"], { stdin: body })).stdout).toContain(row);
  }
  const result = await tool("api", { operation: args[1], params: ["query_id=" + query], body });
  expect.soft(result).toContain(row);
  expect(calls.map(c => c.body)).toEqual([body, body, body]);
  expect(result).toContain('"sent":false');
  intercept("/api/v1/harnesses", answer);
  expect(await tool("api", { operation: "list_harnesses" })).toContain(row);
});

it("refuses already rounded numeric MCP input before dispatch", async () => {
  const calls = intercept("/api/v1/harnesses", "[]");
  const result = await tool("api", { operation: "list_harnesses", body: 9007199254740992 });
  expect(result).toContain("string");
  expect(calls).toHaveLength(0);
});

it("truncates the API list and preserves the integer and warning", async () => {
  intercept("/api/v1/harnesses", `{"items":[${id},2],"total":2}`);
  const result = await cli(sb, ["api", "list_harnesses", "--limit", "1", "--json"]);
  expect(result.stdout).toContain(`"items":[${id}]`);
  expect(result.stderr).toContain("Showing 1 of 2");
});

it("reads JSON text embedded in a trace", () => {
  expect(String(spanAttributes(`{"id":${id}}`)?.id)).toBe(id);
});

it("keeps numbers in operation events", async () => {
  const op = randomUUID();
  intercept(`/api/v1/operations/${op}/events`, `data: {"id":"${op}","status":"succeeded","progress":{"current":${id}}}\n\n`, "text/event-stream");
  const result = await cli(sb, ["watch", op, "--timeout", "500ms", "--json"]);
  expect(result.stdout).toContain(`"current":${id}`);
});

it("keeps numbers in chat events", async () => {
  await cli(sb, ["harness", "new", "support", "--name", "Support"]);
  intercept("/api/v1/chat", `data: {"type":"complete","answer":"done","limit_error":{"example":${id}}}\n\n`, "text/event-stream");
  const result = await cli(sb, ["chat", "Hi", "--harness", "support", "--sse", "--json"]);
  expect(result.stdout).toContain(`"example":${id}`);
});

it("keeps profile limits in output and snapshot files", async () => {
  intercept("/api/v1/knowledge-bases/order-profiles/example/document", `{"profile":{},"version":"1","limits":{"example":${id}}}`);
  const result = await cli(sb, ["kb-order", "profile", "example", "--output", "profile.json", "--json"]);
  expect(result.code, result.stdout).toBe(0);
  expect.soft(result.stdout).toContain(`"example":${id}`);
  expect(readFileSync(path.join(sb.home, "profile.json"), "utf8")).toContain(`"example": ${id}`);
});

it("preserves capabilities across a cold read, cache hit and offline read", async () => {
  const calls = intercept("/api/v1/meta/capabilities", `{"instance":{"version":"1"},"example":${id}}`);
  const contracts = () => new Contracts(new ApiClient({ url: server.url }), sb.env, () => new Date());
  expect.soft(String((await contracts().liveCapabilities())?.example)).toBe(id);
  expect.soft(String((await contracts().capabilities())?.example)).toBe(id);
  expect.soft(String((await contracts().cachedOnly<any>("capabilities.json"))?.value.example)).toBe(id);
  expect(calls).toHaveLength(1);
});

it("checks both sides of the published OpenAPI maximum even when they round to the same Number", async () => {
  const client = new ApiClient({ url: server.url, token: server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant }) });
  const doc = await new Contracts(client, sb.env, () => new Date()).openapi();
  const field = (doc.components!.schemas as any).LoopControlInput.properties.expected_version;
  const max = 9223372036854776000n;
  expect.soft(schemaErrors(doc, field, max)).toEqual([]);
  expect.soft(schemaErrors(doc, field, max + 1n).join()).toContain(String(max));
  expect(schemaErrors(doc, field, 0).join()).toContain(">= 1");
});

it("checks an operator's storage limit against the exact maximum from capabilities", async () => {
  const maximum = "9223372036854775807";
  intercept("/api/v1/meta/capabilities", readFileSync(path.join(CONTRACTS, "meta-capabilities.json"), "utf8"));
  const token = server.addToken({ kind: "pat", tenantIds: [tenant], platform: true, globalRole: "platform_admin" });
  const preview = (value: string) => cli(sb, ["limits", "set", "max_storage_bytes", value, "--tenant", "example", "--json"], {
    env: { CAVELON_URL: server.url, CAVELON_TOKEN: token },
  });
  const allowed = await preview(maximum);
  expect(allowed.code, allowed.stdout).toBe(0);
  expect(allowed.stdout).toContain(`"max_storage_bytes":${maximum}`);
  const refused = await preview("9223372036854775808");
  expect(refused.code, refused.stdout).toBe(3);
  expect(refused.stdout).toContain(`"maximum":${maximum}`);
  expect(refused.stdout).toContain('"sent":false');
});

it("keeps quota counts exact when calculating a display percentage", async () => {
  const maximum = "9223372036854775807";
  intercept("/api/v1/meta/capabilities", `{"instance":{"version":"1"},"limits":{"values":[],"tenant_quotas":{
    "path":"/api/v1/tenants/current/quota-usage","values":[{"key":"steps","value":${maximum},"used":${id}}]}}}`);
  intercept("/api/v1/tenants/current/quota-usage", `{"storage_bytes":{"current":${id},"limit":${maximum}}}`);
  const result = await cli(sb, ["limits", "--json"]);
  expect(result.code, result.stdout).toBe(0);
  expect.soft(result.stdout).toContain(`"key":"storage_bytes","current":${id},"limit":${maximum}`);
  expect.soft(result.stdout).toContain(`"key":"steps","value":${maximum},"unit":"count","used":${id}`);
  expect((await cli(sb, ["limits"])).stdout).toContain(`${id} of ${maximum} (13%)`);
});

it.each(["update_tenant_limits", "pause_loop"])("refuses an oversized %s before dispatch or MCP confirmation with an exponent bound", async operation => {
  const doc = readFileSync(path.join(CONTRACTS, "openapi.json"), "utf8").replaceAll("9223372036854776000", "9.223372036854776e+18");
  sb.env.CAVELON_CACHE_DIR = path.join(sb.home, "exponent-cache");
  const contracts = intercept("/openapi.json", doc);
  const run = randomUUID();
  const loop = randomUUID();
  const pause = operation === "pause_loop";
  const params = pause ? ["run_id=" + run, "loop_id=" + loop, "Idempotency-Key=" + randomUUID()] : ["tenant_id=" + tenant];
  const route = pause ? `/api/v1/triggers/runs/${run}/loops/${loop}/pause` : `/api/v1/tenants/${tenant}/limits`;
  const writes = intercept(route, "{}");
  const input = "10000000000000000000";
  const body = `{"${pause ? "expected_version" : "max_storage_bytes"}":${input}}`;
  const result = await cli(sb, ["api", operation, ...params, "--body", body, "--json"]);
  expect.soft(result.code, result.stdout).toBe(3);
  const mcp = await tool("api", { operation, params, body });
  expect.soft(mcp).not.toContain("confirm_token");
  for (const output of [result.stdout, mcp]) {
    expect.soft(output).toContain(input);
    expect.soft(output).toContain("9223372036854776000");
  }
  expect(contracts.length).toBeGreaterThan(0);
  expect(writes).toHaveLength(0);
});

it.each(["", "-"])("orders integers on both sides of %s9.223372036854776e+18 in either notation", sign => {
  const doc = { openapi: "3.1.0", paths: {} };
  const keyword = sign ? "minimum" : "maximum";
  const bound = "9223372036854776000";
  const schema = (raw: string) => parseJson(`{"type":"integer","${keyword}":${sign}${raw}}`) as Record<string, unknown>;
  const number = (raw: string) => parseJson(sign + raw);
  for (const spelling of [bound, "9.223372036854776e+18"]) {
    const field = schema(spelling);
    expect(schemaErrors(doc, field, number("9223372036854775999"))).toEqual([]);
    expect(schemaErrors(doc, field, number(bound))).toEqual([]);
    expect(schemaErrors(doc, field, number("9.223372036854776e+18"))).toEqual([]);
    const outside = sign + "9223372036854776001";
    const message = schemaErrors(doc, field, parseJson(outside)).join();
    expect.soft(message).toContain(sign + bound);
    expect.soft(message).toContain(outside);
    expect(schemaErrors(doc, field, number("1e19")).join()).toContain(sign + bound);
  }
  const exact = "9223372036854775807";
  const inverse = parseJson(`{"${sign ? "maximum" : "minimum"}":${sign}${exact}}`) as Record<string, unknown>;
  expect(schemaErrors(doc, inverse, 1).join()).toContain(sign + exact);
});

it("reuses identical OpenAPI bytes, restores exact inline limits only on demand and observes refreshes", async () => {
  sb.env.CAVELON_CACHE_DIR = path.join(sb.home, "contract-reuse");
  const contracts = new Contracts(new ApiClient({ url: server.url, token: server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant }) }), sb.env, () => new Date());
  const contract = (limit: string) => `{"openapi":"3.1.0","paths":{},"components":{"threshold":{"minimum":${limit}}}}`;
  const raw = contract("9223372036854775807");
  intercept("/openapi.json", raw);
  const parser = vi.spyOn(JSON, "parse");
  try {
    const doc = await contracts.openapi();
    const threshold = doc.components!.threshold as Record<string, unknown>;
    expect(schemaErrors(doc, threshold, null).join()).not.toContain("minimum");
    expect.soft(await contracts.openapi()).toBe(doc);
    const reads = () => parser.mock.calls.filter(([text]) => text === raw).length;
    expect.soft(reads()).toBe(1);
    expect.soft(schemaErrors(doc, threshold, 1).join()).toContain("9223372036854775807");
    expect.soft(schemaErrors(doc, threshold, 9223372036854775806n).join()).toContain("9223372036854775807");
    expect.soft(schemaErrors(doc, threshold, 9223372036854775807n)).toEqual([]);
    const reference = { $ref: "#/components/threshold" };
    expect(schemaErrors(doc, reference, 9223372036854775808n)).toEqual([]);
    expect(schemaErrors(doc, reference, 9007199254740993n).join()).toContain("9223372036854775807");
    expect.soft(reads()).toBeLessThanOrEqual(2);
    intercept("/openapi.json", contract("9223372036854775806"));
    const next = await contracts.openapi({ refresh: true });
    expect(next).not.toBe(doc);
    expect(schemaErrors(next, next.components!.threshold as Record<string, unknown>, 1).join()).toContain("9223372036854775806");
  } finally { parser.mockRestore(); }
});

it("bounds validators and releases rejected inputs across 100 MCP previews", async () => {
  // A single child process permits deterministic garbage collection while the MCP session stays open.
  await promisify(execFile)(process.execPath, ["--expose-gc", "test/fixtures/mcp-integer-memory.mjs"], {
    env: { ...sb.env, CAVELON_NO_UPDATE_CHECK: "1" },
  });
});
