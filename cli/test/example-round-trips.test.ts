import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { COMMANDS } from "../src/commands/index.js";
import type { InStream } from "../src/io.js";
import { createMcpServer } from "../src/mcp.js";
import { startFakeServer, type FakeServer } from "./fake-server.js";
import { askingClient, cli, login, sandbox, type Sandbox } from "./helpers.js";

// These tests check the data passed between commands. The fake never executes
// an agent, grades a response or decides whether a solution is ready.
let server: FakeServer;
let tenant: string;
let sb: Sandbox;
const faq = "support-faq";
const expense = "expense-approval";
const dir = (slug: string) => path.join(sb.home, slug);
const read = (slug: string, file: string) => parse(readFileSync(path.join(dir(slug), file), "utf8"));

beforeEach(async () => {
  sb = sandbox();
  server = await startFakeServer();
  tenant = server.addTenant("acme");
  const other = server.addTenant("other");
  await login(sb, server.url, server.addToken({ kind: "pat", tenantIds: [tenant, other], defaultTenant: tenant, mayActivate: true }));
});
afterEach(async () => { sb.cleanup(); await server.close(); });

async function run(folder: string, ...args: string[]) {
  const result = await cli(sb, [...args, "--json"], { cwd: dir(folder) });
  expect(result.code, result.stdout + result.stderr).toBe(0);
  return result.json<Record<string, any>>();
}

async function apply(folder: string) {
  const preview = await run(folder, "apply", "--env", "test");
  expect(preview.preview_id).toBeTruthy();
  const receipt = await run(folder, "apply", "--env", "test", "--confirm", preview.preview_id);
  const names = read(folder, "package/agents.yaml").map((agent: { slug: string }) => agent.slug);
  expect(receipt.result.imported_agents).toEqual(names.sort());
}

async function install(slug: string) {
  cpSync(path.resolve("../examples", slug), dir(slug), { recursive: true });
  const project = read(slug, "cavelon.yaml");
  writeFileSync(path.join(dir(slug), "cavelon.yaml"), stringify({ ...project, instance: server.url }));
  const harness = await run(slug, "harness", "new", slug, "--name", read(slug, "package/harnesses.yaml")[0].name);
  await apply(slug);
  return harness.id as string;
}

async function checkRun(slug: string, id: string, file: string) {
  const suite = read(slug, file);
  const cases = suite.test_cases as Array<{ name: string; steps: Array<{ evaluate?: boolean; step_order?: number }> }>;
  const steps = cases.flatMap(c => c.steps.map(step => ({
    case: c.name, step: step.step_order ?? 1, status: step.evaluate === false ? "not_evaluated" : "pass",
  })));
  const listed = await run(slug, "api", "list_suites", "harness_id=" + id);
  expect(listed).toMatchObject([{ name: suite.name, harness_id: id, case_count: cases.length }]);
  const result = await run(slug, "test", "run", "--suite", suite.name, "--wait");
  expect(result.runs).toMatchObject([{ suite: suite.name, summary: { total_steps: steps.length, passed: steps.filter(s => s.status === "pass").length } }]);
  const trace = await run(slug, "trace", result.runs[0].run_id, "--kind", "test");
  expect(trace.results.items).toMatchObject(steps);
  return result.runs[0].run_id as string;
}

it("uses the imported FAQ knowledge base, suite and case names through upload, run and trace", async () => {
  const id = await install(faq);
  const kb = read(faq, "package/knowledge_bases.yaml")[0];
  const upload = await run(faq, "kb", "upload", "seeds/faq", "--kb", kb.name, "--wait");
  expect(upload.kb.name).toBe(kb.name);
  expect(upload.documents.map((d: { filename: string }) => d.filename).sort()).toEqual(readdirSync(path.join(dir(faq), "seeds/faq")).sort());
  const runId = await checkRun(faq, id, "tests/smoke.yaml");
  const suite = read(faq, "tests/smoke.yaml");
  suite.test_cases[0].name = "Updated question";
  suite.test_cases.push({ name: "Additional question", sort_order: 4, steps: [{ step_order: 9, user_message: "Are you open on Sundays?" }] });
  writeFileSync(path.join(dir(faq), "tests/smoke.yaml"), stringify(suite));
  await apply(faq);
  const secondId = await checkRun(faq, id, "tests/smoke.yaml");
  expect(secondId).not.toBe(runId);
  const earlier = await run(faq, "trace", runId, "--kind", "test");
  expect(earlier.results.items).toHaveLength(4);
  expect(earlier.results.items[0].case).toBe("Updated question");
  const later = await run(faq, "trace", secondId, "--kind", "test");
  expect(later.results.items).toHaveLength(5);
  expect(later.results.items[4]).toMatchObject({ case: "Additional question", step: 9 });

  suite.test_cases.splice(3, 1);
  suite.test_cases[0].steps[0].step_order = 9;
  writeFileSync(path.join(dir(faq), "tests/smoke.yaml"), stringify(suite));
  await apply(faq);
  for (const [id, previous] of [[runId, earlier], [secondId, later]] as const) {
    const trace = await run(faq, "trace", id, "--kind", "test");
    expect(trace.results.items).toEqual(previous.results.items.filter((_: unknown, i: number) => i !== 0 && i !== 3));
  }
});

it("pulls two distinct imports in one tenant via CLI and MCP and counts preparation steps separately", async () => {
  await install(faq);
  const id = await install(expense);
  for (const slug of [faq, expense]) {
    const folder = "pull-" + slug;
    mkdirSync(dir(folder));
    await run(folder, "init", "--tenant", "acme", "--harness", slug);
  }
  server.state.exportFillsDefaults = true;
  await run("pull-" + faq, "pull");
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = askingClient({ person: "approves" });
  await createMcpServer({
    stdout: { write: () => true }, stderr: { write: () => true }, stdin: Readable.from([]) as unknown as InStream,
    env: sb.env, cwd: sb.home, now: () => new Date(), sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
  }, COMMANDS).connect(serverSide);
  await client.connect(clientSide);
  try {
    const result = await client.callTool({ name: "pull", arguments: { solution_dir: "pull-" + expense } });
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
  } finally { await client.close(); }
  for (const slug of [faq, expense]) {
    const files = readdirSync(path.join(dir(slug), "tests")).sort();
    expect(readdirSync(path.join(dir("pull-" + slug), "tests")).filter(name => name !== ".gitkeep").sort()).toEqual(files);
    for (const file of files) {
      const expected = read(slug, "tests/" + file);
      type Case = { name: string; sort_order?: number };
      expected.test_cases.sort((a: Case, b: Case) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name, "en"));
      const actual = read("pull-" + slug, "tests/" + file);
      expect(actual.test_cases).toHaveLength(expected.test_cases.length);
      expect(actual).toMatchObject(expected);
    }
    for (const file of ["harnesses", "agents", "knowledge_bases"]) {
      const section = "package/" + file + ".yaml";
      expect(read("pull-" + slug, section)).toMatchObject(read(slug, section));
    }
  }
  await checkRun(expense, id, "tests/acceptance.yaml");
  const other = "other-tenant";
  mkdirSync(dir(other));
  await run(other, "init", "--tenant", "other", "--harness", faq);
  await run(other, "pull");
  expect(read(other, "package/harnesses.yaml")[0].slug).toBe(faq);
  expect(read(other, "package/agents.yaml")[0].harness_slug).toBe(faq);
  expect(read(other, "package/agents.yaml")[0].slug).not.toBe(read(faq, "package/agents.yaml")[0].slug);
  expect(await run(other, "api", "list_suites")).toEqual([]);
});

it("restores the selected published node as a new version while retaining the other solution", async () => {
  const id = await install(expense);
  await install(faq);
  await run(expense, "activate", "--harness", expense, "--confirm");
  const publication = () => run(expense, "harness", "publication", expense);
  const first = await publication();
  expect(first).toMatchObject({ published_version: 1, has_draft: false });
  const file = "package/registry_entities.yaml";
  const graph = read(expense, file);
  const original = graph.orchestration_nodes[0].config.demo_message;
  graph.orchestration_nodes[0].config.demo_message = "Updated opening question";
  writeFileSync(path.join(dir(expense), file), stringify(graph));
  await apply(expense);
  expect(await publication()).toMatchObject({ published_version: first.published_version, has_draft: true });
  server.editConfig(tenant, pkg => { pkg.tenant_settings = { inject_current_datetime: true }; }, id);
  await run(expense, "publish", "--harness", expense, "--confirm");
  const second = await publication();
  expect(second).toMatchObject({ published_version: first.published_version + 1, has_draft: false });
  await run(expense, "pull", "--force");
  expect(read(expense, file).orchestration_nodes[0].config.demo_message).toBe("Updated opening question");
  const rollback = ["harness", "rollback", "--harness", expense];
  const preview = await run(expense, ...rollback);
  expect(preview.rollback_snapshot.version).toBe(first.published_version);
  await run(expense, ...rollback, "--snapshot", preview.rollback_snapshot.id, "--confirm");
  expect(await publication()).toMatchObject({ published_version: second.published_version + 1, has_draft: false });
  await run(expense, "pull", "--include-tenant-wide", "--force");
  expect(read(expense, file).orchestration_nodes[0].config.demo_message).toBe(original);
  expect(read(expense, "package/tenant_settings.yaml")).toMatchObject({ inject_current_datetime: true });
  await run(faq, "pull", "--force");
  expect(read(faq, "package/harnesses.yaml")[0].slug).toBe(faq);
});
