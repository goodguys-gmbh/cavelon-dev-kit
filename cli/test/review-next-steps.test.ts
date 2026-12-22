import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, expect, it } from "vitest";
import { COMMANDS } from "../src/commands/index.js";
import type { InStream } from "../src/io.js";
import { createMcpServer } from "../src/mcp.js";
import { startFakeServer, type FakeServer } from "./fake-server.js";
import { askingClient, cli, login, sandbox, type Sandbox } from "./helpers.js";

let fake: FakeServer;
let sb: Sandbox;
let tenant: string;
beforeAll(async () => {
  fake = await startFakeServer();
  sb = sandbox();
  sb.env.CAVELON_SHELL = "posix";
  tenant = fake.addTenant("review", "Review Team");
  const other = fake.addTenant("other", "Other Team");
  await login(sb, fake.url, fake.addToken({ kind: "pat", tenantIds: [tenant, other], defaultTenant: tenant }), ["--tenant", tenant]);
  for (const [slug, name] of [["review-one", "Review One"], ["review-two", "Review Two"]]) {
    expect((await cli(sb, ["harness", "new", slug!, "--name", name!])).code).toBe(0);
  }
});
afterAll(async () => { sb?.cleanup(); await fake?.close(); });

function project(folder: string, harness?: string) {
  const cwd = path.join(sb.home, folder);
  mkdirSync(cwd);
  const filename = path.join(cwd, "cavelon.yaml");
  const contents = `instance: ${fake.url}\ntenant: review\n${harness ? `harness: ${harness}\n` : ""}`;
  writeFileSync(filename, contents);
  return { cwd, filename, contents };
}

async function connect() {
  const server = createMcpServer({
    stdout: { write: () => true }, stderr: { write: () => true },
    stdin: Readable.from([]) as unknown as InStream, env: sb.env, cwd: sb.home,
    now: () => new Date(), sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
  }, COMMANDS);
  const client = askingClient({ person: "cannot ask" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide); await client.connect(clientSide);
  return {
    close: () => client.close(),
    async call(name: string, args: Record<string, unknown>) {
      const result = await client.callTool({ name, arguments: args });
      return JSON.parse((result.content as Array<{ text: string }>)[0]!.text);
    },
  };
}

it("resolves repeated init selections without rewriting the existing project", async () => {
  const unbound = project("unbound project");
  const bound = project("bound project", "review-one");
  const unboundResult = await cli(sb, ["init", "--harness", "Review One", "--json"], { cwd: unbound.cwd });
  expect(unboundResult.code).toBe(0);
  expect(unboundResult.json()).toMatchObject({ next: expect.arrayContaining([expect.stringContaining("cavelon pull --harness review-one")]) });
  const harnessId = fake.state.harnesses.find(row => row.tenant_id === tenant && row.slug === "review-one")!.id;
  expect((await cli(sb, ["init", "--harness", harnessId, "--tenant", tenant], { cwd: bound.cwd })).code).toBe(0);
  const mismatch = await cli(sb, ["init", "--harness", "review-two", "--json"], { cwd: bound.cwd });
  expect(mismatch.code).toBe(4);
  expect(mismatch.json()).toMatchObject({ error: { message: expect.stringMatching(/review-one.*review-two/) } });
  expect((await cli(sb, ["init", "--tenant", "Other Team"], { cwd: bound.cwd })).code).toBe(4);
  const mcp = await connect();
  try {
    expect(await mcp.call("init", { harness: "Review One", solution_dir: "unbound project" })).toMatchObject({
      next: expect.arrayContaining([expect.stringMatching(/pull .*"harness":"review-one".*"solution_dir":"unbound project"/)]),
    });
    expect(await mcp.call("init", { harness: "review-two", solution_dir: "bound project" })).toMatchObject({ error: { exit_code: 4 } });
    expect(await mcp.call("init", { tenant: "other", solution_dir: "bound project" })).toMatchObject({ error: { exit_code: 4 } });
  } finally { await mcp.close(); }
  for (const { filename, contents } of [unbound, bound]) expect(readFileSync(filename, "utf8")).toBe(contents);
});

it("renders a clear preview and one runnable handoff without changing confirmation data", async () => {
  const { cwd } = project("profile project with spaces");
  const args = ["kb-order", "profile", "create", "previewable", "--access", "tenant"];
  const preview = await cli(sb, args, { cwd });
  expect(preview.code).toBe(0);
  expect(preview.stdout.split("\n")[0]).toMatch(/preview.*nothing was (saved|changed)/i);
  expect(preview.stdout).toContain("Template knowledge base: would be created.");
  const json = (await cli(sb, [...args, "--json"], { cwd })).json();
  expect(json).toMatchObject({ sent: false, changed: false, next_command: "cavelon kb-order profile create previewable --access tenant --confirm" });
  expect(preview.stdout.split("\n")).toContain(json.next_command);
  const mcp = await connect();
  try {
    const shown = await mcp.call("kb_order_profile_create", { slug: "previewable", access: "tenant", solution_dir: "profile project with spaces" });
    expect(shown).toMatchObject({ needs_person: "terminal", sent: false, person_command: expect.stringContaining(" && cavelon kb-order profile create") });
    expect(shown.next_command).toBeUndefined();
    expect(shown.confirm).toContain("the person runs it in their own terminal");
    expect(shown.person_command).toMatch(/^cd -- '.*profile project with spaces' && /);
    if (process.platform !== "win32") {
      const syntax = spawnSync("bash", ["-n"], { input: shown.person_command + "\n", encoding: "utf8" });
      expect(syntax.status, syntax.stderr).toBe(0);
    }
  } finally { await mcp.close(); }
  const done = await cli(sb, [...args, "--confirm"], { cwd });
  expect(done.code).toBe(0);
  expect(done.stdout.split("\n")[0]).toMatch(/^Created KB order profile/);
});
