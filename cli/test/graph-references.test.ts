import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { stringify } from "yaml";
import { COMMANDS } from "../src/commands/index.js";
import type { InStream } from "../src/io.js";
import { fileDigests } from "../src/local-state.js";
import { createMcpServer } from "../src/mcp.js";
import { samplePackage, startFakeServer, type FakeServer } from "./fake-server.js";
import { askingClient, cli, login, sandbox, type Sandbox } from "./helpers.js";

let server: FakeServer;
let sb: Sandbox;
let tenant: string;
let other: string;
let cwd: string;
let denyExport = false;
let count = 0;
const file = "package/registry_entities.yaml";
const node = (slug: string, harness_slug = "support") => ({ slug, harness_slug, node_type: "router" });
const trigger = (slug: string, trigger_slug: string, harness_slug = "support") => ({
  slug, harness_slug, node_type: "trigger_start", config: { trigger_slug },
});
const edge = (from = "route", to = "helper", harness_slug = "support") => ({
  from_node_ref: { kind: "orchestration", slug: from }, to_node_ref: { kind: "agent", slug: to },
  edge_type: "pipeline", harness_slug,
});
const graph = { orchestration_nodes: [node("route"), { ...node("paused"), is_active: false }], graph_edges: [edge()], triggers: [] };
const write = (value: object) => writeFileSync(path.join(cwd, file), stringify(value));
function switchTenant() {
  const config = path.join(cwd, "cavelon.yaml");
  writeFileSync(config, readFileSync(config, "utf8").replace(/^tenant:.*/m, `tenant: ${other}`));
}
const run = (...args: string[]) => cli(sb, args, { cwd });
const validate = () => run("validate", "--offline", "--strict", "--json");
const exportsRead = () => server.state.requests.filter(r => r.path.endsWith("/agent-graph/export"));

beforeAll(async () => {
  server = await startFakeServer(r => denyExport && r.path.endsWith("/agent-graph/export") ? { status: 403 } : undefined);
  sb = sandbox();
  tenant = server.addTenant("acme", "Acme");
  other = server.addTenant("second", "Second");
  await login(sb, server.url, server.addToken({ kind: "pat", tenantIds: [tenant, other], defaultTenant: tenant }));
  for (const id of [tenant, other]) {
    expect((await cli(sb, ["harness", "new", "support", "--name", "Support", "--tenant", id])).code).toBe(0);
  }
  server.state.configs.set(other, { pkg: { ...samplePackage(), registry_entities: { ...graph, orchestration_nodes: [node("answer")] } }, version: 1 });
});
afterAll(async () => { sb.cleanup(); await server.close(); });
beforeEach(async () => {
  denyExport = false;
  server.state.previewExtras = {};
  server.state.configs.set(tenant, { pkg: { ...samplePackage(), registry_entities: graph }, version: 1 });
  cwd = path.join(sb.home, `solution-${++count}`);
  mkdirSync(cwd);
  expect((await run("init", "--instance", server.url, "--tenant", tenant, "--harness", "support")).code).toBe(0);
  expect((await run("pull")).code).toBe(0);
  server.state.requests.length = 0;
});

it("checks both ends and only fails strict for an unknown orchestration node in a complete solution pull", async () => {
  expect((await validate()).json()).toMatchObject({ findings: [], notice_count: 0 });
  write({ ...graph, graph_edges: [edge("rout", "helpr"), { ...edge("other", "other"), is_active: false }] });
  const result = await validate();
  expect(result.code, result.stdout).toBe(3);
  expect(result.json()).toMatchObject({ error_count: 0, warning_count: 1, notice_count: 1, findings: [
    { code: "graph_endpoint_unresolved", file, severity: "warning", suggestion: "route", path: "registry_entities.graph_edges[0].from_node_ref.slug" },
    { code: "graph_endpoint_unresolved", file, severity: "notice", suggestion: "helper", path: "registry_entities.graph_edges[0].to_node_ref.slug" },
  ] });
  const lines = readFileSync(path.join(cwd, file), "utf8").split("\n");
  for (const f of result.json<{findings: {line: number; message: string}[]}>().findings) {
    expect(lines[f.line - 1]).toMatch(/slug: (rout|helpr)$/);
    expect(f.message).toMatch(/pipeline.*support/);
  }
  expect(server.state.requests).toEqual([]);
  expect((await run("validate")).code).toBe(0);
  expect((await run("validate", "--strict")).stdout).toMatch(/notice graph_endpoint_unresolved .*registry_entities.yaml:\d+.*pipeline.*helpr.*support.*helper/);
});

it("keeps a partial node list, omitted triggers and a channel binding advisory even under strict", async () => {
  write({ orchestration_nodes: [trigger("start", "incoming")], graph_edges: [edge("route", "helpr")] });
  const partial = await validate();
  expect(partial.code, partial.stdout).toBe(0);
  expect(partial.json()).toMatchObject({ notice_count: 3, warning_count: 0, error_count: 0 });
  write({ triggers: [], orchestration_nodes: [trigger("start", "channel-chat"), { ...trigger("old", "missing"), is_active: false }] });
  const channel = await validate();
  expect(channel.code, channel.stdout).toBe(0);
  expect(channel.json()).toMatchObject({ notice_count: 1, findings: [{ severity: "notice", message: expect.stringMatching(/channel-chat.*support.*channel/i) }] });
});

it("checks active Trigger Start bindings per solution, trimming but preserving case", async () => {
  const triggers = ["support", "sales"].map(harness_slug => ({ slug: "incoming", harness_slug }));
  const nodes = [trigger("first", " incoming "), trigger("first", "incoming", "sales")];
  write({ triggers, orchestration_nodes: nodes });
  const cross = { code: "graph_trigger_unchecked", severity: "notice", message: expect.stringMatching(/incoming.*sales.*support.*server/i) };
  expect((await validate()).json()).toMatchObject({ valid: true, notice_count: 1, findings: [cross] });
  write({ triggers, orchestration_nodes: [...nodes, trigger("other", "incoming"), trigger("bad", "Incoming"), trigger("blank", " ")] });
  const result = await validate();
  expect(result.code).toBe(3);
  expect(result.json()).toMatchObject({ error_count: 3, findings: [cross,
    { code: "graph_trigger_duplicate", message: expect.stringMatching(/other.*incoming.*support.*first/), file, line: expect.any(Number) },
    { code: "graph_trigger_invalid", suggestion: "incoming", message: expect.stringMatching(/bad.*Incoming.*support/), file, line: expect.any(Number) },
    { code: "graph_trigger_invalid", message: expect.stringContaining("blank") },
  ] });
  for (const code of ["graph_trigger_invalid", "graph_trigger_duplicate", "graph_trigger_unchecked", "graph_endpoint_unresolved"]) {
    expect((await run("explain", code, "--json")).json()).toMatchObject({ code, hint: expect.any(String) });
  }
});

it("separates agent and node namespaces, resolves scoped, unique and unscoped matches, and reports ambiguity", async () => {
  const agents = ["support", "sales"].map(harness_slug => ({ slug: "helper", name: "Helper", llm_model: "gpt-4.1", llm_provider: "openai", parallel_tool_calls: false, harness_slug }));
  writeFileSync(path.join(cwd, "package/agents.yaml"), stringify(agents));
  writeFileSync(path.join(cwd, "package/harnesses.yaml"), stringify(agents.map(a => ({ slug: a.harness_slug, name: a.harness_slug }))));
  const nodes = [node("same"), node("same", "sales"), node("only"), node("route")];
  const edges = [edge("same"), edge("same", "helper", "sales"), edge("only", "helper", "sales")];
  write({ orchestration_nodes: nodes, graph_edges: edges });
  expect((await validate()).json()).toMatchObject({ findings: [] });
  const ambiguous = { ...edge("same"), harness_slug: undefined, to_node_ref: { kind: "orchestration", slug: "helper" } };
  write({ orchestration_nodes: [node("same"), { ...node("same", "sales"), is_active: false }, node("helper")], graph_edges: [ambiguous] });
  expect((await validate()).json()).toMatchObject({ findings: [] });
  write({ orchestration_nodes: nodes, graph_edges: [ambiguous] });
  expect((await validate()).json()).toMatchObject({ notice_count: 2, findings: [
    { message: expect.stringMatching(/same.*ambiguous/i) }, { message: expect.stringMatching(/orchestration.*helper/) },
  ] });
  write({ orchestration_nodes: [...nodes, { slug: "same" }, node("helper")], graph_edges: [ambiguous] });
  expect((await validate()).json()).toMatchObject({ findings: [] });
});

it("adds edge context to an invalid kind without duplicating the schema error", async () => {
  write({ ...graph, graph_edges: [{ ...edge(), to_node_ref: { kind: "agents", slug: "helper" } }] });
  expect((await validate()).json()).toMatchObject({ error_count: 1, findings: [
    { code: "package_schema_invalid", message: expect.stringMatching(/pipeline.*agents.*helper.*support/), file, line: expect.any(Number) },
  ] });
});

it("reports a missing selection once, including when config itself is absent", async () => {
  for (const extra of [{ config: {} }, {}]) {
    write({ orchestration_nodes: [{ ...node("start"), node_type: "trigger_start", ...extra }], triggers: [] });
    expect((await validate()).json()).toMatchObject({ error_count: 1, findings: [
      { file, message: expect.stringMatching(/Trigger Start.*start.*support/) },
    ] });
  }
});

it("does not infer completeness from a manifest or a pull at a requested format level", async () => {
  expect((await run("pull", "--format-level", "0")).code).toBe(0);
  write({ ...graph, graph_edges: [edge("unknown")] });
  expect((await validate()).json()).toMatchObject({ valid: true, notice_count: 1, warning_count: 0 });
});

it("checks only the bindings and edges the folder manages", async () => {
  writeFileSync(path.join(cwd, "cavelon.yaml"), "\nunmanaged: [/registry_entities/triggers, /registry_entities/graph_edges]\n", { flag: "a" });
  write({ triggers: [], orchestration_nodes: [trigger("start", "local")], graph_edges: [edge("missing")] });
  const result = await run("apply", "--json");
  expect(result.json()).toMatchObject({ previewed: true });
  expect(exportsRead()).toHaveLength(0);
});

it("keeps a locally present but unmanaged node list out of the completeness check", async () => {
  writeFileSync(path.join(cwd, "cavelon.yaml"), "\nunmanaged: [/registry_entities/orchestration_nodes]\n", { flag: "a" });
  const result = await validate();
  expect(result.json()).toMatchObject({ notice_count: 1 });
});

it("only reads one scoped export for open ends and leaves the preview and confirmation intact", async () => {
  await run("apply", "--json");
  expect(exportsRead()).toHaveLength(0);
  write({ graph_edges: [edge("route", "helpr"), edge("absent")] });
  const result = await run("apply", "--json");
  expect(result.code, result.stdout).toBe(0);
  expect(exportsRead()).toHaveLength(1);
  expect(exportsRead()[0]!.query.get("harness_id")).toBe(server.state.harnesses[0]!.id);
  expect(exportsRead()[0]!.query.get("scope")).toBe("agent_graph");
  expect(result.json()).toMatchObject({ previewed: true, ready: true, notice_count: 2, notices: [
    { file, line: expect.any(Number), message: expect.stringMatching(/pipeline.*helpr.*support.*export.*inactive/i) },
    { file, line: expect.any(Number), message: expect.stringMatching(/absent.*export.*skip/i) },
  ] });
  const id = result.json<{ preview_id: string }>().preview_id;
  const applied = await run("apply", "--confirm", id, "--json");
  expect(applied.code, applied.stdout).toBe(0);
  // Only the file safeguard reads again, after importing the edited graph.
  const calls = server.state.requests.filter(r => r.path.endsWith("/agent-graph/import") || r.path.endsWith("/agent-graph/export"));
  expect(calls.map(r => r.method)).toEqual(["GET", "POST", "GET"]);
});

const skipped = "registry_entities.graph_edges[0] left out (orchestration:route -> agent:helpr, pipeline) — target endpoint not found. Correct the kind or slug, add the node, or remove the edge.";

it("keeps both endpoint hints useful after an automatic import skips the edge", async () => {
  write({ ...graph, graph_edges: [edge("rout", "helpr")] });
  const message = skipped.replace("route ->", "rout ->").replace("target endpoint", "source and target endpoint");
  server.state.previewExtras = { left_out_edges: [message] };
  const applied = await run("apply", "--yolo");
  expect(applied.code, applied.stdout).toBe(0);
  expect(applied.stdout).toContain(message);
  expect(applied.stdout).toContain('Did you mean "route"');
  expect(applied.stdout).toContain('Did you mean "helper"');
  expect(applied.stdout).not.toContain("before confirming");
});

it("avoids a match claim when a skipped connection leaves all counters at zero", async () => {
  write({ ...graph, graph_edges: [{ ...edge(), edge_type: "" }] });
  const message = "registry_entities.graph_edges[0] left out (orchestration:route -> agent:helper, ?) — edge type missing. Set edge_type.";
  server.state.previewExtras = { left_out_edges: [message], summary: { creates: {}, updates: {}, deletes: {} } };
  const result = await run("apply");
  expect(result.code, result.stdout).toBe(0);
  expect(result.stdout).toContain(message);
  expect(result.stdout).not.toMatch(/already holds|already match|--confirm/);
  expect((await run("apply", "--json")).json()).toMatchObject({ nothing_to_import: true, warnings: [message] });
});

async function mcpApply(yolo: boolean) {
  const [left, right] = InMemoryTransport.createLinkedPair();
  await createMcpServer({
    stdout: { write: () => true }, stderr: { write: () => true }, stdin: Readable.from([]) as unknown as InStream,
    env: sb.env, cwd, now: () => new Date(), sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
  }, COMMANDS, {}, { yolo }).connect(right);
  const client = askingClient();
  await client.connect(left);
  return {
    close: () => client.close(),
    apply: async (confirm?: string) => {
      const result = await client.callTool({ name: "apply", arguments: confirm ? { confirm } : {} });
      return JSON.parse((result.content as Array<{ text: string }>)[0]!.text) as { preview_id: string };
    },
  };
}

const missingType = "registry_entities.graph_edges[0] left out (orchestration:route-2 -> agent:helper, ?) — edge type missing. Set edge_type.";

function partialGraph() {
  const target = { ...graph, orchestration_nodes: [node("route-1"), node("route-2")], graph_edges: [] };
  server.state.configs.set(tenant, { pkg: { ...samplePackage(), registry_entities: target }, version: 1 });
  write({ ...graph, orchestration_nodes: [node("route-1"), node("new")], graph_edges: [{ ...edge("route-2"), edge_type: "" }] });
}

const hint = /registry_entities.yaml:\d+.*Did you mean "helper"/;
for (const message of [missingType, skipped]) {
  const subject = message === skipped ? "a missing target" : "a missing type in a partial graph";
  const warning = message === skipped ? expect.stringMatching(hint) : message;
  function setup() {
    if (message === missingType) partialGraph();
    else write({ ...graph, graph_edges: [edge("route", "helpr")] });
    server.state.previewExtras = { left_out_edges: [message] };
  }

  it.each([false, true])(`reports ${subject} in text (automatic %s)`, async yolo => {
    setup();
    const preview = await run("apply");
    expect(preview.stdout).toContain(message);
    expect(preview.stdout).not.toMatch(/may skip|Check the slug/);
    if (message === skipped) expect(preview.stdout).toMatch(hint);
    else expect(preview.stdout).not.toContain("Did you mean");
    const id = /preview id: (pv_\S+)/.exec(preview.stdout)![1]!;
    const applied = yolo ? await run("apply", "--yolo") : await run("apply", "--confirm", id);
    expect(applied.code, applied.stdout).toBe(0);
    expect(applied.stdout).toContain(message);
    if (yolo && message === skipped) expect(applied.stdout).toMatch(hint);
    else expect(applied.stdout).not.toMatch(/registry_entities.yaml:|Did you mean/);
  });

  it.each(["JSON", "MCP"])(`reports ${subject} in %s with a saved preview`, async format => {
    setup();
    const mcp = format === "MCP" ? await mcpApply(false) : undefined;
    try {
      const apply = mcp?.apply ?? (async (confirm?: string) =>
        (await run("apply", "--json", ...(confirm ? ["--confirm", confirm] : []))).json<{ preview_id: string }>());
      const preview = await apply();
      expect(preview).toMatchObject({ warnings: [warning], notice_count: 0, left_out_edges: [message] });
      expect(await apply(preview.preview_id)).toMatchObject({ applied: true, warnings: [message], result: { left_out_edges: [message] } });
    } finally { await mcp?.close(); }
  });

  it.each(["JSON", "MCP"])(`reports ${subject} in %s on automatic import`, async format => {
    setup();
    const mcp = format === "MCP" ? await mcpApply(true) : undefined;
    try {
      const applied = mcp ? await mcp.apply() : (await run("apply", "--yolo", "--json")).json();
      expect(applied).toMatchObject({ applied: true, warnings: [warning], result: { left_out_edges: [message] } });
      expect(JSON.stringify(applied)).not.toContain("may skip");
    } finally { await mcp?.close(); }
  });
}

it.each([
  ["source endpoint not found.", false],
  ["edge type missing.", false],
  ["unknown reason.", false],
  ["target endpoint not found.", true],
] as const)("omits the target suggestion for %s (export denied %s)", async (reason, denied) => {
  denyExport = denied;
  write({ ...graph, graph_edges: [edge("route", "helpr")] });
  const message = skipped.replace(/target endpoint.*/, reason);
  server.state.previewExtras = { left_out_edges: [message] };
  for (const args of [[], ["--yolo"]]) {
    const result = await run("apply", ...args, "--json");
    expect(result.code, result.stdout).toBe(0);
    expect(result.stdout).toContain(message);
    expect(result.stdout).not.toContain("Did you mean");
  }
});

it("keeps local notices when a skipped connection does not identify a unique edge", async () => {
  write({ ...graph, graph_edges: [edge("route", "helpr")] });
  for (const warnings of [[skipped, skipped], [skipped.replace("[0]", "[1]")], [skipped.replace("helpr", "other")], ["A connection was left out."]]) {
    server.state.previewExtras = { left_out_edges: warnings };
    expect((await run("apply", "--json")).json()).toMatchObject({ warnings, notice_count: 1, notices: [{ suggestion: "helper" }] });
  }
});

it("reports an unavailable export without blocking or losing the preview id", async () => {
  write({ graph_edges: [edge("route", "helpr")] });
  denyExport = true;
  const result = await run("apply", "--json");
  expect(result.code, result.stdout).toBe(0);
  expect(result.json()).toMatchObject({ previewed: true, ready: true, preview_id: expect.any(String), notice_count: 2 });
  const text = (await run("apply")).stdout;
  expect(text).toMatch(/registry_entities.yaml:\d+.*pipeline.*helpr.*support.*could not check/i);
});

it.each(["project", "flag"])("does not reuse a complete node list across tenants selected by %s", async source => {
  write({ ...graph, graph_edges: [edge("answer")] });
  if (source === "project") switchTenant();
  const args = source === "flag" ? ["--tenant", other] : [];
  const expected = { valid: true, notice_count: 1, findings: [{ severity: "notice", message: expect.stringContaining("answer") }] };
  const offline = await run("validate", "--offline", "--strict", "--json", ...args);
  expect(offline.json()).toMatchObject(expected);
  expect(offline.code).toBe(0);
  expect(server.state.requests).toEqual([]);
  expect((await run("validate", "--strict", "--json", ...args)).json()).toMatchObject(expected);
  const preview = await run("apply", "--json", "--mode", "overwrite", ...args);
  expect(preview.json()).toMatchObject({ ready: true, notice_count: 0 });
  expect(exportsRead()[0]?.query.get("harness_id")).toBe(server.state.harnesses[1]!.id);
});

it("uses the selected tenant in MCP validation offline", async () => {
  write({ ...graph, graph_edges: [edge("answer")] });
  switchTenant();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer({
    stdout: { write: () => true }, stderr: { write: () => true }, stdin: Readable.from([]) as unknown as InStream,
    env: sb.env, cwd, now: () => new Date(), sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
  }, COMMANDS).connect(serverSide);
  const client = askingClient();
  await client.connect(clientSide);
  try {
    const result = await client.callTool({ name: "validate", arguments: { offline: true, strict: true } });
    const data = JSON.parse((result.content as Array<{ text: string }>)[0]!.text);
    expect(data).toMatchObject({ valid: true, notice_count: 1, findings: [{ severity: "notice" }] });
    expect(server.state.requests).toEqual([]);
  } finally { await client.close(); }
});

it("does not resolve an unknown tenant slug online during offline validation", async () => {
  write({ ...graph, graph_edges: [edge("answer")] });
  const result = await run("validate", "--offline", "--strict", "--tenant", "unknown", "--json");
  expect(server.state.requests).toEqual([]);
  expect(result.json()).toMatchObject({ valid: true, notice_count: 1 });
});

it("keeps a notice for an exported endpoint at risk from replacing its section", async () => {
  write({ graph_edges: [edge()], orchestration_nodes: [] });
  const preview = async (mode: string) => (await run("apply", "--mode", mode, "--json")).json();
  expect(await preview("overwrite")).toMatchObject({ notice_count: 0 });
  expect(await preview("replace")).toMatchObject({ ready: true, notice_count: 1, notices: [
    { severity: "notice", file, message: expect.stringMatching(/route.*support.*replace.*remove/i) },
  ] });
  write({ graph_edges: [edge()] });
  expect(await preview("replace")).toMatchObject({ notice_count: 0 });
});

it("orders truncated validation findings by severity", async () => {
  write({ ...graph, graph_edges: [edge("route", "helpr"), edge("unknown")],
    orchestration_nodes: [trigger("route", "missing"), graph.orchestration_nodes[1]] });
  const result = await run("validate", "--offline", "--strict", "--limit", "2", "--json");
  expect(result.code).toBe(3);
  expect(result.json()).toMatchObject({ notice_count: 1, more: 1, findings: [{ severity: "error" }, { severity: "warning" }] });
  expect((await run("validate", "--offline", "--strict", "--limit", "1")).stdout).toContain("error graph_trigger_invalid");
});

it("checks handoff targets when both agents have explicit solutions", async () => {
  const agent = { name: "Agent", llm_model: "gpt-4.1", llm_provider: "openai", parallel_tool_calls: false };
  const source = { ...agent, slug: "helper", harness_slug: "support", handoffs: [{ to_agent_slug: "other" }] };
  const target = { ...agent, slug: "other", harness_slug: "sales" };
  const agents = (...items: object[]) => writeFileSync(path.join(cwd, "package/agents.yaml"), stringify([source, ...items]));
  writeFileSync(path.join(cwd, "package/harnesses.yaml"), stringify(["support", "sales"].map(slug => ({ slug, name: slug }))));
  agents(target, { ...target, harness_slug: "support" });
  expect((await validate()).json()).toMatchObject({ findings: [] });
  for (const empty of [undefined, null, ""]) {
    const unscoped = { ...source, harness_slug: empty };
    const other = { ...target, harness_slug: empty };
    for (const pair of [[source, other], [unscoped, target]]) {
      writeFileSync(path.join(cwd, "package/agents.yaml"), stringify(pair));
      expect((await validate()).json()).toMatchObject({ findings: [
        { severity: "notice", message: expect.stringMatching(/helper.*other.*harness_slug/) },
      ] });
    }
    writeFileSync(path.join(cwd, "package/agents.yaml"), stringify([unscoped, other]));
    expect((await validate()).json()).toMatchObject({ findings: [] });
  }
  agents(target);
  expect((await validate()).json()).toMatchObject({ error_count: 1, findings: [
    { code: "package_reference_missing", message: expect.stringMatching(/helper.*other.*support/), line: expect.any(Number) },
  ] });
});

it.each([null, undefined])("rejects duplicate agents with an empty and a %s solution", async harness_slug => {
  const agent = { name: "Agent", slug: "helper", llm_model: "gpt-4.1", llm_provider: "openai", parallel_tool_calls: false };
  writeFileSync(path.join(cwd, "package/agents.yaml"), stringify([{ ...agent, harness_slug: "" }, { ...agent, harness_slug }]));
  expect((await validate()).json()).toMatchObject({ error_count: 1, findings: [{ message: expect.stringMatching(/Two agents/) }] });
});

it("honors a shorter HTTP timeout for the advisory export", async () => {
  write({ graph_edges: [edge()] });
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const fetch = vi.spyOn(globalThis, "fetch");
  try {
    const result = await cli(sb, ["apply", "--json"], { cwd, env: { CAVELON_HTTP_TIMEOUT_MS: "1700" } });
    expect(result.code, result.stdout).toBe(0);
    const signal = fetch.mock.calls.find(([url]) => String(url).includes("/agent-graph/export"))?.[1]?.signal;
    expect(signal).toBeDefined();
    const index = timeout.mock.results.findIndex(r => r.value === signal);
    expect(timeout.mock.calls[index]?.[0]).toBe(1700);
  } finally {
    fetch.mockRestore();
    timeout.mockRestore();
  }
});

it.each([false, true])("confirms a pulled graph without repeating the graph check (added comment: %s)", async comment => {
  server.editConfig(tenant, pkg => { pkg.registry_entities = { ...graph, graph_edges: [edge("absent")] }; });
  expect((await run("pull")).code).toBe(0);
  server.state.requests.length = 0;
  const preview = await run("apply", "--json");
  expect(preview.json()).toMatchObject({ notice_count: 1 });
  expect(exportsRead()).toHaveLength(1);
  if (comment) writeFileSync(path.join(cwd, file), "# comment\n", { flag: "a" });
  const result = await run("apply", "--confirm", preview.json<{ preview_id: string }>().preview_id, "--json");
  expect(result.code, result.stdout).toBe(0);
  expect(exportsRead()).toHaveLength(comment ? 2 : 1);
});

it.each(["0.5.0", "verified files", "verified files and nodes"])("keeps local edits protected with %s state", async state => {
  const pull = path.join(cwd, ".cavelon", "pull.json");
  const files = path.join(cwd, ".cavelon", "pulled-files.json");
  const read = (name: string) => readFileSync(name, "utf8");
  const record = JSON.parse(read(pull));
  const saved = JSON.parse(read(files));
  expect(saved.digests[file]).toMatchObject({ source: "pull", sha256: expect.any(String) });
  write({ ...graph, graph_edges: [edge("unknown")] });
  const edited = read(path.join(cwd, file));
  const complete = state === "verified files and nodes";
  if (!complete) {
    delete record.node_inventory_digest;
    writeFileSync(pull, JSON.stringify(record));
  }
  if (state === "0.5.0") {
    // Older kits could record even the local edit as a bare digest.
    saved.digests = await fileDigests(cwd, Object.keys(saved.digests));
    writeFileSync(files, JSON.stringify(saved));
  }
  const before = [read(files), read(pull)];
  expect((await validate()).json()).toMatchObject({ findings: [{ severity: complete ? "warning" : "notice" }] });
  expect((await run("apply", "--json")).json()).toMatchObject({ ready: true, notice_count: 1 });
  const result = await run("pull", "--json");
  expect(result.code, result.stdout).toBe(4);
  expect(result.json()).toMatchObject({ error: { code: "uncommitted_changes", details: { files: [file] } } });
  expect([read(files), read(pull)]).toEqual(before);
  expect(read(path.join(cwd, file))).toBe(edited);
});
