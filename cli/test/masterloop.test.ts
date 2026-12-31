import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { searchIndex } from "../src/commands/docs.js";
import { COMMANDS } from "../src/commands/index.js";
import type { InStream } from "../src/io.js";
import { createMcpServer } from "../src/mcp.js";
import { startFakeServer, type FakeServer } from "./fake-server.js";
import { askingClient, cli, login, sandbox } from "./helpers.js";

const sb = sandbox();
let server: FakeServer;
const example = path.resolve(__dirname, "../../examples/masterloop");
const read = (file: string) => parse(readFileSync(path.join(example, file), "utf8"));
const registry = "package/registry_entities.yaml";
const requirements = "package/runtime_requirements.yaml";
const validate = (cwd: string, ...args: string[]) => cli(sb, ["validate", "--strict", "--json", "--instance", server.url, ...args], { cwd });
beforeAll(async () => {
  server = await startFakeServer();
  const tenant = server.addTenant("acme");
  await login(sb, server.url, server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant }));
  for (const slug of ["countdown-step", "countdown", "other-step"]) {
    const result = await cli(sb, ["harness", "new", slug]);
    expect(result.code, result.stdout + result.stderr).toBe(0);
  }
});
afterAll(async () => { sb.cleanup(); await server.close(); });
const id = (slug: string) => server.state.harnesses.find(h => h.slug === slug)!.id;

it("finds the node reference only where the instance lists it", async () => {
  const result = await cli(sb, ["docs", "search", "masterloop", "--json"]);
  expect(result.json()).toMatchObject({ items: [expect.objectContaining({ page: "reference/nodes-and-edges" })] });
  expect(searchIndex([{ page: "other", title: "Nodes", description: "", section: "Reference", url: "" }], "masterloop")).toEqual([]);
});

it.each(["parent", "iteration"])("validates the %s solution strictly online and from the cached schema", async folder => {
  const cwd = path.join(sb.home, folder);
  cpSync(path.join(example, folder), cwd, { recursive: true });
  for (const flags of [[], ["--offline"]]) {
    const result = await validate(cwd, ...flags);
    expect(result.code, result.stdout + result.stderr).toBe(0);
    expect(result.json()).toMatchObject({ valid: true, findings: [] });
  }
});

it("checks only the iteration binding and preserves local snapshots without portable requirements", async () => {
  const cwd = path.join(sb.home, "edited");
  cpSync(path.join(example, "parent"), cwd, { recursive: true });
  const graph = read(`parent/${registry}`);
  const loop = graph.orchestration_nodes.find((node: { node_type: string }) => node.node_type === "masterloop");
  const uuid = read("parent/env/test.yaml").runtime_bindings["harness-1"];
  async function check(value: string) {
    loop.config.iteration_harness_id = value;
    writeFileSync(path.join(cwd, registry), stringify(graph));
    return validate(cwd);
  }
  loop.config.goal = `Count steps for task ${uuid}`;
  expect((await check("{{runtime:harness-1}}")).code).toBe(0);
  for (const value of ["{{runtime:harness-2}}", uuid, "bad-ref", uuid.replaceAll("-", ""), `{${uuid}}`, " {{runtime:harness-1}}"]) {
    const result = await check(value);
    expect(result.code, result.stdout).toBe(3);
    expect(result.json()).toMatchObject({ findings: [expect.objectContaining({
      severity: "error", code: "masterloop_iteration_binding", file: registry,
      path: "registry_entities.orchestration_nodes[1].config.iteration_harness_id",
      message: expect.stringContaining("runtime_requirements"),
    })] });
  }
  rmSync(path.join(cwd, requirements));
  expect((await check("{{runtime:harness-1}}")).code).toBe(3);
  expect((await check("bad-ref")).code).toBe(3);
  const snapshot = await check(uuid);
  expect(snapshot.code, snapshot.stdout).toBe(0);
  expect(snapshot.json()).toMatchObject({ findings: [expect.objectContaining({ severity: "notice" })] });
  writeFileSync(path.join(cwd, requirements), "null\n");
  writeFileSync(path.join(cwd, "package/manifest.yaml"), stringify({ ...read("parent/package/manifest.yaml"), scope: "full_config" }));
  expect((await check(uuid)).code).toBe(0);
  writeFileSync(path.join(cwd, "cavelon.yaml"), "\nunmanaged: [/registry_entities/orchestration_nodes]\n", { flag: "a" });
  const unmanaged = await check("{{runtime:harness-2}}");
  expect(unmanaged.json()).toMatchObject({ error_count: 0, warnings: [expect.objectContaining({ code: "unmanaged_field_set" })] });
  expect(unmanaged.stdout).not.toContain("masterloop_iteration_binding");
});

it.each([
  "unmanaged: [/registry_entities/orchestration_nodes]",
  "managed_kinds:\n  /registry_entities/orchestration_nodes: [router]",
])("checks package binding conditions on the nodes sent with %s", async selection => {
  const cwd = path.join(sb.home, selection.split(":")[0]!);
  cpSync(path.join(example, "parent"), cwd, { recursive: true });
  const graph = read(`parent/${registry}`);
  graph.graph_edges = [];
  graph.orchestration_nodes[1].config.sandbox_binding = { mode: "inherit" };
  graph.orchestration_nodes[1].config.completion_policy = { kind: "runner_validation", validation_profile_id: "checks-v1" };
  writeFileSync(path.join(cwd, registry), stringify(graph));
  const env = read("parent/env/test.yaml");
  env.runtime_bindings["harness-1"] = id("countdown-step");
  writeFileSync(path.join(cwd, "env/test.yaml"), stringify(env));
  const check = (command: string) => cli(sb, [command, ...(command === "apply" ? ["--env", "test"] : []), "--instance", server.url, "--json"], { cwd });
  for (const command of ["validate", "apply"]) {
    const invalid = await check(command);
    expect(invalid.code, invalid.stdout).toBe(3);
    expect(invalid.json()).toMatchObject({ findings: expect.arrayContaining([
      expect.objectContaining({ file: requirements, line: expect.any(Number), message: expect.stringContaining("sandbox") }),
    ]) });
  }
  writeFileSync(path.join(cwd, "cavelon.yaml"), `\n${selection}\n`, { flag: "a" });
  for (const command of ["validate", "apply"]) {
    const valid = await check(command);
    expect(valid.code, valid.stdout).toBe(0);
  }
  const sent = server.state.requests.filter(r => r.path.endsWith("/agent-graph/import/preview")).at(-1)!.body;
  expect(sent).not.toHaveProperty("package.registry_entities.orchestration_nodes");
});

it("requires a Sandbox declaration for inherited portable bindings and matches each token to its own key", async () => {
  const cwd = path.join(sb.home, "bindings");
  cpSync(path.join(example, "parent"), cwd, { recursive: true });
  const graph = read(`parent/${registry}`);
  const config = graph.orchestration_nodes[1].config;
  config.completion_policy = { kind: "runner_validation", validation_profile_id: "checks-v1" };
  async function check(binding: unknown) {
    config.sandbox_binding = binding;
    writeFileSync(path.join(cwd, registry), stringify(graph));
    return validate(cwd);
  }
  expect((await check({ mode: "inherit" })).code).toBe(3);
  const items = read(`parent/${requirements}`).items;
  items.push({
    key: "sandbox-1", kind: "sandbox", label: "Worker", profile_id: "python-v1",
    runner_group: "runner-1", validation_profile_ids: ["checks-v1"],
  });
  writeFileSync(path.join(cwd, requirements), stringify({ items }));
  for (const mode of ["fixed", "runtime"]) {
    const binding = (key: string) => mode === "fixed" ? { mode, sandbox_id: key } : { mode, input_path: "$.sandbox", allowed_sandbox_ids: [key] };
    const unknown = await check(binding("{{runtime:sandbox-2}}"));
    expect(unknown.code).toBe(3);
    expect(unknown.json()).toMatchObject({ findings: [expect.objectContaining({ code: "masterloop_sandbox_binding" })] });
    const valid = await check(binding("{{runtime:sandbox-1}}"));
    expect(valid.code, valid.stdout).toBe(0);
  }
  expect((await check({ mode: "inherit" })).code).toBe(0);
});

it("checks exact iteration keys even when the previous schema shows only the resolved UUID", async () => {
  const cwd = path.join(sb.home, "previous");
  cpSync(path.join(example, "parent"), cwd, { recursive: true });
  server.state.kbOrders.release = "2026.12.10";
  const env = { CAVELON_CACHE_DIR: path.join(sb.home, "previous-cache") };
  const check = () => cli(sb, ["validate", "--strict", "--json", "--instance", server.url], { cwd, env });
  try {
    expect((await check()).code).toBe(0);
    const graph = read(`parent/${registry}`);
    graph.orchestration_nodes[1].config.iteration_harness_id = "{{runtime:harness-2}}";
    writeFileSync(path.join(cwd, registry), stringify(graph));
    expect((await check()).json()).toMatchObject({
      valid: false, findings: [expect.objectContaining({ code: "masterloop_iteration_binding" })],
    });
  } finally { server.state.kbOrders.release = "main"; }
});

it("keeps a legacy snapshot valid when the schema predates portable requirements", async () => {
  const cwd = path.join(sb.home, "legacy");
  cpSync(path.join(example, "parent"), cwd, { recursive: true });
  rmSync(path.join(cwd, requirements));
  const graph = read(`parent/${registry}`);
  graph.orchestration_nodes[1].config.iteration_harness_id = read("parent/env/test.yaml").runtime_bindings["harness-1"];
  writeFileSync(path.join(cwd, registry), stringify(graph));
  server.state.packageSchemaEdit = schema => { delete schema.properties.runtime_requirements; };
  try {
    const result = await cli(sb, ["validate", "--strict", "--json", "--instance", server.url], {
      cwd, env: { CAVELON_CACHE_DIR: path.join(sb.home, "legacy-cache") },
    });
    expect(result.code, result.stdout).toBe(0);
    expect(result.json()).toMatchObject({ findings: [] });
  } finally { server.state.packageSchemaEdit = null; }
});

it("sends the iteration ID only in the environment bindings of the parent's preview", async () => {
  const copy = path.join(sb.home, "preview");
  cpSync(example, copy, { recursive: true });
  const env = read("parent/env/test.yaml");
  env.runtime_bindings["harness-1"] = id("countdown-step");
  writeFileSync(path.join(copy, "parent/env/test.yaml"), stringify(env));
  for (const folder of ["iteration", "parent"]) {
    const result = await cli(sb, ["apply", "--env", "test", "--instance", server.url, "--json"], { cwd: path.join(copy, folder) });
    expect(result.code, result.stdout + result.stderr).toBe(0);
    const sent = server.state.requests.filter(r => r.path.endsWith("/agent-graph/import/preview")).at(-1)!.body as Record<string, any>;
    expect(sent.package.agents ?? []).toEqual([]);
    if (folder === "iteration") {
      expect(sent.harness_id).toBe(id("countdown-step"));
      expect(sent.runtime_bindings).toBeUndefined();
    } else {
      expect(sent).toMatchObject({ harness_id: id("countdown"), runtime_bindings: env.runtime_bindings });
      expect(JSON.stringify(sent.package)).not.toContain(id("countdown-step"));
      expect(sent.package.registry_entities.orchestration_nodes[1].config.iteration_harness_id).toBe("{{runtime:harness-1}}");
      expect(sent.package.test_suites[0].name).toBe("Countdown");
    }
  }
});

it("shows the instance's resolved iteration before confirmation even for a different compatible draft", async () => {
  const cwd = path.join(sb.home, "resolved");
  cpSync(path.join(example, "parent"), cwd, { recursive: true });
  const intended = id("countdown-step");
  const other = id("other-step");
  const harness = "countdown";
  writeFileSync(path.join(cwd, "env/test.yaml"), stringify({ harness, runtime_bindings: { "harness-1": intended } }));
  const preview = (...args: string[]) => cli(sb, ["apply", "--env", "test", "--instance", server.url, ...args], { cwd });
  const budget = { node_slug: "countdown", harness_slug: harness, limits: { max_iterations: 2 } };
  try {
    // Keep the requested binding fixed so echoing it cannot pass for server evidence.
    for (const resolved of [intended, other]) {
      server.state.previewExtras = { loop_budgets: [{ ...budget, iteration_harness_id: resolved }] };
      expect((await preview("--json")).json()).toMatchObject({
        ready: true, target: { tenant: { slug: "acme" } }, harness: { slug: harness },
        loop_budgets: [{ node_slug: "countdown", iteration_harness_id: resolved }], next_command: expect.stringContaining("--confirm"),
      });
      const { stdout } = await preview();
      expect(stdout).toContain(`solution ${harness}`);
      expect(stdout).toContain("acme");
      expect(stdout).toMatch(new RegExp(`loop countdown: +iteration ${resolved}.*max_iterations 2`));
      expect(stdout.indexOf(resolved)).toBeLessThan(stdout.indexOf("--confirm"));
      if (resolved === other) expect(stdout).not.toContain(intended);
    }
    for (const rows of [[budget], [{ ...budget, iteration_harness_id: null }], []]) {
      server.state.previewExtras = { loop_budgets: rows };
      const { stdout } = await preview();
      expect(stdout).toMatch(/loop countdown: +iteration ID not reported/);
      expect(stdout).not.toContain(intended);
    }
  } finally { server.state.previewExtras = {}; }
});

it("matches a tenant preview without a solution name only to a unique loop", async () => {
  const cwd = path.join(sb.home, "portable");
  cpSync(path.join(example, "parent"), cwd, { recursive: true });
  const project = read("parent/cavelon.yaml");
  delete project.harness;
  writeFileSync(path.join(cwd, "cavelon.yaml"), stringify(project));
  writeFileSync(path.join(cwd, "env/test.yaml"), stringify({ runtime_bindings: { "harness-1": id("countdown-step") } }));
  const preview = async () => {
    const result = await cli(sb, ["apply", "--env", "test", "--instance", server.url], { cwd });
    expect(result.code, result.stderr).toBe(0);
    return result.stdout;
  };
  const binding = { node_slug: "countdown", iteration_harness_id: id("countdown-step") };
  try {
    server.state.previewExtras = { loop_budgets: [binding] };
    const unique = await preview();
    expect(unique).toContain(`loop countdown (countdown): iteration ${binding.iteration_harness_id}`);
    expect(unique).not.toContain("iteration ID not reported");
    const graph = read("parent/" + registry);
    graph.orchestration_nodes.push({ ...graph.orchestration_nodes[1], harness_slug: "other-step" });
    writeFileSync(path.join(cwd, registry), stringify(graph));
    const ambiguous = await preview();
    expect(ambiguous).toContain("ambiguous");
    expect(ambiguous).not.toContain(`(countdown): iteration ${binding.iteration_harness_id}`);
    server.state.previewExtras = { loop_budgets: [{ ...binding, harness_slug: "other-step" }] };
    expect(await preview()).toContain(`loop countdown (other-step): iteration ${binding.iteration_harness_id}`);
  } finally { server.state.previewExtras = {}; }
});

it("reports the undeclared key in the selected MCP solution and offers the same docs hit", async () => {
  const cwd = path.join(sb.home, "mcp");
  cpSync(example, cwd, { recursive: true });
  for (const folder of ["parent", "iteration"]) {
    const file = path.join(cwd, folder, "cavelon.yaml");
    writeFileSync(file, stringify({ ...read(`${folder}/cavelon.yaml`), instance: server.url }));
  }
  rmSync(path.join(cwd, "parent", requirements));
  const io = { cwd, env: sb.env, stdout: { write: () => true }, stderr: { write: () => true },
    stdin: Readable.from([]) as unknown as InStream, now: () => new Date(), sleep: async () => {} };
  const [left, right] = InMemoryTransport.createLinkedPair();
  await createMcpServer(io, COMMANDS).connect(right);
  const client = askingClient();
  await client.connect(left);
  try {
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      return JSON.parse((result.content as Array<{ text: string }>)[0]!.text);
    };
    expect(await call("validate", { solution_dir: "parent", strict: true })).toMatchObject({
      valid: false, exit_code: 3, findings: [expect.objectContaining({ code: "masterloop_iteration_binding" })],
    });
    expect(await call("validate", { solution_dir: "iteration", strict: true })).toMatchObject({ valid: true });
    expect(await call("docs_search", { solution_dir: "iteration", query: ["masterloop"] })).toMatchObject({
      items: [expect.objectContaining({ page: "reference/nodes-and-edges" })],
    });
    cpSync(path.join(example, "parent", requirements), path.join(cwd, "parent", requirements));
    const binding = { node_slug: "countdown", iteration_harness_id: id("other-step") };
    const edge = "registry_entities.graph_edges[1] left out (agent:x -> agent:y, ?) — edge type missing. Set edge_type.";
    server.state.previewExtras = { loop_budgets: [binding], left_out_edges: [edge] };
    const preview = await call("apply", { solution_dir: "parent", env: "test" });
    expect(preview).toMatchObject({
      ready: true, harness: { slug: "countdown" }, loop_budgets: [binding], warnings: expect.arrayContaining([edge]),
    });
    expect(await call("apply", { solution_dir: "parent", env: "test", confirm: preview.preview_id })).toMatchObject({
      applied: true, warnings: expect.arrayContaining([edge]), result: { left_out_edges: [edge] },
    });
  } finally { server.state.previewExtras = {}; await client.close(); }
});

// The fake serves the package schema. It does not execute the graph, bind a real
// iteration, validate its snapshot, or prove that a worker delivered the result.
it("pairs a bounded, agent-free countdown with the exact continuation checked by its trigger case", () => {
  const parent = read(`parent/${registry}`);
  const child = read(`iteration/${registry}`);
  const config = parent.orchestration_nodes[1].config;
  expect(config.iteration_harness_id).toBe("{{runtime:harness-1}}");
  expect(read(`parent/${requirements}`).items).toEqual([{ key: "harness-1", kind: "harness", label: "Countdown step" }]);
  expect(child.orchestration_nodes.map((n: { node_type: string }) => n.node_type)).toEqual(["transform", "router", "output", "output"]);
  expect(child.orchestration_nodes[0].config.mapping.steps_left).toEqual({ op: "subtract", left: "$.trigger_payload.task_input.steps_left", right: 1 });
  expect(config.sandbox_binding).toBeNull();
  expect(config.initial_input).toEqual({ steps_left: 2 });
  const budget = { max_iterations: 2, max_model_requests: 0, max_input_tokens: 0, max_output_tokens: 0 };
  expect(config.limits).toMatchObject(budget);
  expect(config.completion_policy).toEqual({ kind: "structured_contract", checks: [{ path: "$.next_input.steps_left", operator: "eq", expected: 0 }] });
  expect(child.graph_edges).toMatchObject([
    { from_node_ref: { slug: "decrement" }, to_node_ref: { slug: "route" }, config: { payload_mode: "structured_json" } },
    { from_node_ref: { slug: "route" }, to_node_ref: { slug: "finish" }, config: { condition: { source: "previous_output", path: "$.steps_left", operator: "equals", value: 0 } } },
    { from_node_ref: { slug: "route" }, to_node_ref: { slug: "again" }, config: { default: true } },
  ]);
  const literal = (value: unknown) => ({ op: "literal", value });
  for (const [slug, outcome] of [["again", "continue"], ["finish", "done"]]) {
    const node = child.orchestration_nodes.find((n: { slug: string }) => n.slug === slug);
    expect(node.config).toEqual({ mode: "log_only", result_source: "json_mapping", mapping: {
      version: literal("loop.continuation.v1"), outcome: literal(outcome), progress_summary: literal(expect.any(String)),
      progress_key: literal(slug), next_input: { steps_left: "$.previous_output.steps_left" },
      pending_operation_ids: literal([]), result_refs: literal([]), checkpoint_ref: literal(null),
      validation_operation_id: literal(null), resume_after: literal(null), blocked_reason: literal(null),
    } });
  }
  const test = read("parent/tests/countdown.yaml").test_cases[0];
  expect(test).toMatchObject({ type: "trigger", trigger: {
    trigger_slug: parent.triggers[0].slug, loop: { ...budget, state: "completed", min_iterations: 2 },
    output: [{ json_path: "$.ok", equals: true }, { json_path: "$.continuation.outcome", equals: "done" },
      { json_path: "$.continuation.next_input.steps_left", equals: 0 }],
  } });
});
