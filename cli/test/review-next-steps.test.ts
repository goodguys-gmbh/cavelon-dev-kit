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
let other: string;
beforeAll(async () => {
  fake = await startFakeServer();
  sb = sandbox();
  sb.env.CAVELON_SHELL = "posix";
  tenant = fake.addTenant("review", "Review Team");
  other = fake.addTenant("other", "Other Team");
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

function bashInvocation(command: string, cwd: string): { args: string[]; cwd: string } {
  const probe = `cavelon() { node -e 'process.stdout.write(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(1) }))' -- "$@"; }; `;
  const shell = spawnSync("bash", ["-c", probe + command], { cwd, encoding: "utf8" });
  expect(shell.status, shell.stderr).toBe(0);
  return JSON.parse(shell.stdout);
}

async function connect(cwd = sb.home, person: "approves" | "cannot ask" = "cannot ask") {
  const server = createMcpServer({
    stdout: { write: () => true }, stderr: { write: () => true },
    stdin: Readable.from([]) as unknown as InStream, env: sb.env, cwd,
    now: () => new Date(), sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
  }, COMMANDS);
  const client = askingClient({ person });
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
  expect(json).toMatchObject({
    sent: false, changed: false,
    confirm: "cavelon kb-order profile create previewable --access tenant --confirm",
    next_command: expect.stringContaining("cavelon kb-order profile create"),
  });
  expect(preview.stdout.split("\n")).toContain(String(json.next_command).replace(" --json ", " "));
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

it("reports MCP formatting scope without offering a tokenless write", async () => {
  const { cwd } = project("formatting project", "review-one");
  expect((await cli(sb, ["pull"], { cwd })).code).toBe(0);
  const agents = path.join(cwd, "package", "agents.yaml");
  const original = "- {slug: helper, name: Helper, llm_model: gpt-4.1, llm_provider: openai, system_prompt: Hi}\n";
  writeFileSync(agents, original);
  const mcp = await connect(cwd);
  try {
    const shown = await mcp.call("fmt", { check: true });
    expect(shown).toMatchObject({
      changed: expect.arrayContaining(["package/agents.yaml"]),
      written: [],
      confirmation_hint: "Running cavelon fmt in this project folder formats all package files.",
    });
    expect(shown).not.toHaveProperty("next_command");
    expect(readFileSync(agents, "utf8")).toBe(original);
  } finally { await mcp.close(); }
});

it("replays the MCP default folder's change from a second project without touching its tenant", async () => {
  const { cwd } = project("primary folder with spaces");
  const second = project("second folder");
  writeFileSync(second.filename, `instance: ${fake.url}\ntenant: other\n`);
  for (const root of [cwd, second.cwd]) expect((await cli(sb, ["variables", "set", "release_label", "first"], { cwd: root })).code).toBe(0);
  const mcp = await connect(cwd);
  try {
    const shown = await mcp.call("variables_set", { name: "release_label", value: "--draft" });
    expect(shown.person_command).toMatch(/^cd -- /);
    expect(shown.person_command).toContain(tenant);
    // Inspect the exact argv and working directory produced by Bash without any external CLI.
    if (process.platform !== "win32") {
      const invocation = bashInvocation(shown.person_command, second.cwd);
      expect((await cli(sb, invocation.args, { cwd: invocation.cwd })).code).toBe(0);
      const primary = await cli(sb, ["variables", "get", "release_label", "--json"], { cwd });
      const otherValue = await cli(sb, ["variables", "get", "release_label", "--json"], { cwd: second.cwd });
      expect(primary.json()).toMatchObject({ value: "--draft" });
      expect(otherValue.json()).toMatchObject({ value: "first" });
      expect((await cli(sb, ["variables", "delete", "release_label", "--confirm"], { cwd })).code).toBe(0);
      expect((await cli(sb, invocation.args, { cwd: invocation.cwd })).code).toBe(4);
    }
  } finally { await mcp.close(); }
});

it("keeps literal values separate from the MCP confirmation argument", async () => {
  expect((await cli(sb, ["variables", "set", "placeholder_value", "before"])).code).toBe(0);
  const mcp = await connect(sb.home, "approves");
  try {
    const value = "<confirm_token of its preview>";
    const shown = await mcp.call("variables_set", { name: "placeholder_value", value });
    const args = JSON.parse(shown.next_command.slice("variables_set ".length));
    expect(args).toMatchObject({ value, confirm: shown.confirm_token });
  } finally { await mcp.close(); }
  const withoutDialog = await connect();
  try {
    const shown = await withoutDialog.call("variables_set", { name: "placeholder_value", value: "--token" });
    expect(shown).not.toHaveProperty("person_command");
    expect(shown.confirmation_hint).toContain("reserved by the CLI");
  } finally { await withoutDialog.close(); }
});

it("accepts the token displayed by the agent shell's API preview", async () => {
  const { cwd } = project("API shell confirmation");
  const args = ["api", "create_harness", "--body", '{"slug":"from-shell-confirm","name":"From shell confirm"}', "--json"];
  const options = { cwd, env: { CAVELON_AGENT: "1" } };
  const shown = (await cli(sb, args, options)).json<{ confirm: string; confirm_token: string; next_command: string }>();
  const token = shown.confirm.match(/--confirm ([0-9a-f]{12})/)?.[1];
  expect(token).toMatch(/^[0-9a-f]{12}$/);
  const confirmed = await cli(sb, [...args, "--confirm", token!], options);
  expect(confirmed.code, confirmed.stdout).toBe(0);
  expect(token).toBe(shown.confirm_token);
  expect(shown.next_command).toContain(`--confirm ${token}`);
});

it.each(["approves", "cannot ask"] as const)("accepts the preview's displayed MCP token when the client %s", async (person) => {
  const { cwd } = project(`MCP confirm ${person}`);
  const mcp = await connect(cwd, person);
  try {
    const api = { operation: "create_harness", body: JSON.stringify({ slug: "from-mcp-token", name: "From MCP token" }) };
    const variable = { name: "confirm_display", value: "after" };
    const [tool, args] = person === "approves" ? ["variables_set", variable] as const : ["api", api] as const;
    if (person === "approves") expect((await cli(sb, ["variables", "set", variable.name, "before"], { cwd })).code).toBe(0);
    const shown = await mcp.call(tool, args);
    const token = shown.confirm.match(/confirm: "([0-9a-f]{12})"/)?.[1];
    expect(token).toMatch(/^[0-9a-f]{12}$/);
    const saved = await mcp.call(tool, { ...args, confirm: token });
    expect(saved).toMatchObject(person === "approves" ? { changed: true } : { slug: "from-mcp-token" });
    expect(token).toBe(shown.confirm_token);
    expect(JSON.parse(shown.next_command.slice(tool.length + 1)).confirm).toBe(token);
  } finally { await mcp.close(); }
});

it("requires a fresh stdin source and distinguishes accidental EOF from an explicit empty value", async () => {
  await cli(sb, ["variables", "set", "stdin_value", "before"]);
  const args = ["variables", "set", "stdin_value", "--stdin", "--json"];
  const preview = (await cli(sb, args, { env: { CAVELON_AGENT: "1" }, stdin: "after\n" })).json();
  expect(preview).not.toHaveProperty("person_command");
  expect(preview).not.toHaveProperty("next_command");
  expect(preview.confirm).toBe("cavelon variables set stdin_value --stdin --confirm (the person runs it in their own terminal: a coding agent cannot confirm this change)");
  for (const flags of [[], ["--confirm"]]) expect((await cli(sb, [...args, ...flags], { stdin: "" })).code).toBe(2);
  expect((await cli(sb, ["variables", "set", "stdin_value", "", "--confirm"])).code).toBe(0);
  expect((await cli(sb, ["variables", "get", "stdin_value", "--json"])).json()).toMatchObject({ value: "" });
});

it("names the person, the original variable value and the flag needed to confirm streamed input", async () => {
  await cli(sb, ["variables", "set", "manual_input", "before"]);
  const args = ["variables", "set", "manual_input", "--stdin", "--json"];
  const preview = (await cli(sb, args, { env: { CAVELON_AGENT: "1" }, stdin: "after\n" })).json();
  expect(preview.confirmation_hint).toMatch(/the person.*own terminal.*same variable value.*--confirm/i);
  const confirmed = await cli(sb, [...args, "--confirm"], { stdin: "after\n" });
  expect(confirmed.json()).toMatchObject({ changed: true, value: "after" });
});

it("preserves API output options and withholds an executable command for streamed input", async () => {
  const { cwd } = project("API project with spaces");
  const bodyFile = path.join(cwd, "body's form.json");
  const original = '{"slug":"from-preview","name":"From Preview"}';
  writeFileSync(bodyFile, original);
  const args = ["api", "create_harness", "--body", "@body's form.json", "--output", "receipt with spaces.json", "--limit", "3", "--json"];
  const options = { cwd, env: { CAVELON_AGENT: "1" } };
  const shown = (await cli(sb, args, options)).json();
  expect(shown.next_command).toContain("--output");
  expect(shown.next_command).toContain("--limit");
  if (process.platform !== "win32") {
    const replay = bashInvocation(String(shown.next_command), sb.home);
    writeFileSync(bodyFile, '{"slug":"different","name":"Different"}');
    expect((await cli(sb, replay.args, { ...options, cwd: replay.cwd })).code).toBe(4);
    writeFileSync(bodyFile, original);
    expect((await cli(sb, replay.args, { ...options, cwd: replay.cwd })).code).toBe(0);
    expect(JSON.parse(readFileSync(path.join(cwd, "receipt with spaces.json"), "utf8"))).toMatchObject({ slug: "from-preview" });
  }
  const streamed = (await cli(sb, ["api", "create_harness", "--body", "-", "--json"], { ...options, stdin: '{"slug":"from-stream","name":"From Stream"}' })).json();
  expect(streamed).not.toHaveProperty("next_command");
  expect(streamed.confirm).toMatch(/^cavelon api create_harness --body - --confirm [0-9a-f]{12}$/);
  expect(streamed.confirmation_hint).toMatch(/same JSON request body.*standard input.*--confirm <token>/i);
});

it("withholds shell handoffs with percent expansion in cmd.exe", async () => {
  await cli(sb, ["variables", "set", "percent_value", "before"]);
  const args = ["variables", "set", "percent_value", "winter's \"quarter\" %SEASON%", "--json"];
  const cmd = await cli(sb, args, { env: { CAVELON_AGENT: "1", CAVELON_SHELL: "cmd" } });
  expect(cmd.json()).not.toHaveProperty("person_command");
  expect(cmd.json().confirmation_hint).toContain("PowerShell");
  const ps = await cli(sb, args, { env: { CAVELON_AGENT: "1", CAVELON_SHELL: "powershell" } });
  expect(ps.json().person_command).toContain("winter''s");
  expect(ps.json().person_command).toContain("%SEASON%");
});

it("withholds cmd.exe handoffs for exclamation marks in either the value or the working folder", async () => {
  await cli(sb, ["variables", "set", "bang_value", "before"]);
  const { cwd } = project("folder!NAME!");
  const env = { CAVELON_AGENT: "1", CAVELON_SHELL: "cmd" };
  for (const [value, folder] of [["value !NAME!", sb.home], ["ordinary", cwd]] as const) {
    const args = ["variables", "set", "bang_value", value];
    const json = (await cli(sb, [...args, "--json"], { cwd: folder, env })).json();
    expect(json).not.toHaveProperty("person_command");
    expect(json).not.toHaveProperty("next_command");
    expect(json.confirmation_hint).toContain("PowerShell");
    expect((await cli(sb, args, { cwd: folder, env })).stdout).not.toContain("cavelon variables set");
    const ps = await cli(sb, [...args, "--json"], { cwd: folder, env: { ...env, CAVELON_SHELL: "powershell" } });
    expect(ps.json().person_command).toContain("!NAME!");
  }
});

it("keeps an existing project unbound when initializing from a single-solution export", async () => {
  const original = project("snapshot project");
  const input = JSON.stringify({ manifest: { package_version: "v3", source_tenant_id: tenant }, harnesses: [{ slug: "review-one", name: "Review One" }] });
  writeFileSync(path.join(original.cwd, "package.json"), input);
  const imported = await cli(sb, ["init", "--from", "package.json", "--json"], { cwd: original.cwd });
  expect(imported.code, imported.stdout).toBe(0);
  expect(readFileSync(original.filename, "utf8")).toBe(original.contents);
  expect(imported.json().next).toEqual(expect.arrayContaining([expect.stringMatching(/bind.*review-one/i)]));
  const filename = path.join(original.cwd, "cavelon.yaml");
  writeFileSync(filename, `instance: ${fake.url}\n`);
  const selection = await cli(sb, ["init", "--tenant", other, "--json"], { cwd: original.cwd });
  expect(selection.json().next).toEqual(expect.arrayContaining([expect.stringMatching(/no .*tenant binding/i)]));
  const mcp = await connect(original.cwd);
  try {
    expect(await mcp.call("init", { tenant: other })).toMatchObject({ next: expect.arrayContaining([expect.stringMatching(/no .*tenant binding/i)]) });
  } finally { await mcp.close(); }
});
