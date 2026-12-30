import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { COMMANDS } from "../src/commands/index.js";
import type { InStream } from "../src/io.js";
import { createMcpServer } from "../src/mcp.js";
import { checkPackage, formatLevelProblem } from "../src/package-check.js";
import { queryProblems } from "../src/database-queries.js";
import { parseJson, stringifyJson } from "../src/integer-json.js";
import { possibleRounding } from "../src/integer-rounding.js";
import { fileDigest, rememberFiles } from "../src/local-state.js";
import { askingClient, cli, login, printedArgs, sandbox, type Sandbox } from "./helpers.js";
import { CONTRACTS, FIXTURES, startFakeServer, type FakeServer } from "./fake-server.js";

const exact = "1234567890123456789";
const rounded = "1234567890123456800";
const marker = "71717171";
let sb: Sandbox;
let server: FakeServer;
let requests: string[];
let tenant: string;
let exportFailure: number | undefined;
const schema = JSON.parse(readFileSync(path.join(CONTRACTS, "meta-package-schema-v3.json"), "utf8"));
const file = (name: string) => path.join(sb.home, name);
const read = (name: string) => readFileSync(file(name), "utf8");
const run = (...args: string[]) => cli(sb, [...args, "--json"]);

beforeEach(async () => {
  sb = sandbox();
  server = await startFakeServer();
  exportFailure = undefined;
  tenant = server.addTenant("example");
  await login(sb, server.url, server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant }));
  await cli(sb, ["harness", "new", "support", "--name", "Support"]);
  expect((await run("init", "--instance", server.url, "--tenant", tenant, "--harness", "support")).code).toBe(0);
  server.editConfig(tenant, pkg => {
    (pkg.agents as any[])[0].max_output_tokens = 71717171;
    (pkg.test_suites as any[])[0].test_cases[0].metadata = { nested: [-71717171, 0, 0.5, exact] };
  });

  // Keep the fake server's ordinary JSON reader out of the precision assertions.
  requests = [];
  const original = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: Parameters<typeof fetch>[0], options?: RequestInit) => {
    const route = new URL(String(input)).pathname;
    if (route === "/api/v1/agent-graph/export") {
      if (exportFailure) return new Response('{"detail":"unavailable"}', { status: exportFailure });
      const response = await original(input, options);
      const json = (await response.text()).replaceAll(marker, exact).replaceAll("71717172", "1234567890123456790").replaceAll("71717173", rounded);
      return new Response(json, { headers: { "content-type": "application/json" } });
    }
    const importing = route.startsWith("/api/v1/agent-graph/import");
    if (importing || route === "/api/v1/confirmations") {
      const body = String(options?.body);
      if (importing) requests.push(body);
      return original(input, { ...options, body: body.replaceAll(":" + exact, ":" + marker).replaceAll("-" + exact, "-" + marker) });
    }
    return original(input, options);
  });
  const result = await run("pull");
  expect(result.code, result.stdout).toBe(0);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  sb.cleanup();
  await server.close();
});

const agents = "package/agents.yaml";
const suite = "tests/smoke.yaml";

it("keeps integers in package and test files through fmt, validation, preview, confirm and another pull", async () => {
  expect(read(agents)).toContain("max_output_tokens: " + exact);
  expect(read(suite)).toContain("-" + exact);
  for (const command of ["fmt", "validate"]) {
    const result = await run(command);
    expect(result.code, result.stdout).toBe(0);
  }
  expect.soft(read(agents)).toContain("max_output_tokens: " + exact);
  expect.soft(read(suite)).toContain("-" + exact);
  const preview = await run("apply");
  expect(preview.code, preview.stdout).toBe(0);
  const id = preview.json<{ preview_id: string }>().preview_id;
  expect.soft(read(".cavelon/previews/" + id + ".json")).toContain('"max_output_tokens": ' + exact);
  const applied = await run("apply", "--confirm", id);
  expect(applied.code, applied.stdout).toBe(0);
  expect(requests).toHaveLength(2);
  for (const body of requests) {
    expect.soft(body).toContain('"max_output_tokens":' + exact);
    expect.soft(body).toContain(`"nested":[-${exact},0,0.5,"${exact}"]`);
  }
  const pull = await run("pull");
  expect(pull.code, pull.stdout).toBe(0);
  expect(pull.stdout).toContain('"written":[]');
});

it("warns about a possible old rounding by file and field, and reserves confirmation for a person", async () => {
  writeFileSync(file(agents), read(agents).replace(exact, rounded));
  const preview = await run("apply");
  expect(preview.code, preview.stdout).toBe(0);
  expect.soft(preview.stdout).toContain(agents);
  expect.soft(preview.stdout).toContain("agents[0].max_output_tokens");
  expect.soft(preview.stdout).toMatch(/rounding/i);
  const id = preview.json<{ preview_id: string }>().preview_id;
  const unattended = await cli(sb, ["apply", "--confirm", id, "--json"], { env: { CI: "true" } });
  expect(unattended.code, unattended.stdout).toBe(4);
  expect(unattended.stdout).toContain("pull");
  expect(requests).toHaveLength(1);
  const personal = await cli(sb, ["apply", "--confirm", id], { tty: true });
  expect(personal.code, personal.stderr).toBe(0);
  expect(requests[1]).toContain('"max_output_tokens":' + rounded);
});

it("formats JSON test files without losing digits and detects edits between adjacent integers", async () => {
  const name = "tests/smoke.json";
  unlinkSync(file(suite));
  writeFileSync(file(name), `{"name":"Smoke","harness_slug":"support","test_cases":[{"name":"Case","metadata":{"id":${exact}},"steps":[{"user_message":"Hi"}]}]}`);
  const formatted = await run("fmt");
  expect(formatted.code, formatted.stdout).toBe(0);
  expect.soft(read(name)).toContain('"id": ' + exact);
  const preview = await run("apply");
  expect(preview.code, preview.stdout).toBe(0);
  const id = preview.json<{ preview_id: string }>().preview_id;
  writeFileSync(file(name), read(name).replace(exact, "1234567890123456790"));
  const stale = await run("apply", "--confirm", id);
  expect(stale.code, stale.stdout).toBe(4);
  expect(stale.stdout).toContain(name);
  expect(requests).toHaveLength(1);
});

it("stops automatic imports on a possible legacy rounding and clears it after a pull", async () => {
  writeFileSync(file(agents), read(agents).replace(exact, rounded));
  // Reproduce a file and byte digest written by a pull with the old reader.
  await rememberFiles(sb.home, "pull", { [agents]: (await fileDigest(file(agents)))! });
  const result = await run("apply", "--yolo");
  expect(result.code, result.stdout).toBe(4);
  expect(result.stdout).toContain(agents);
  expect(requests.every(body => !body.includes('"preview_id"'))).toBe(true);
  const pulled = await run("pull");
  expect(pulled.code, pulled.stdout).toBe(0);
  expect(read(agents)).toContain(exact);
  expect((await run("apply")).stdout).not.toContain("possible_rounding");
});

it("checks query parameter limits and enum values without rounding adjacent integers together", () => {
  const parameter = parseJson(`{"name":"n","description":"value","type":"integer",
    "minimum":1234567890123456790,"maximum":${exact},"enum":[1234567890123456790,${exact}]}`);
  const query = { parameters: [parameter] };
  expect(queryProblems(query, {}).map(p => p.code)).toEqual(["parameter_bounds_inverted"]);
});

it("checks the saved request of an older preview and never treats --allow-stale as a person's approval", async () => {
  writeFileSync(file(agents), read(agents).replace(exact, rounded));
  const preview = await run("apply");
  const id = preview.json<{ preview_id: string }>().preview_id;
  const name = ".cavelon/previews/" + id + ".json";
  const stored = parseJson(read(name)) as Record<string, unknown>;
  delete stored.possible_rounding;
  stored.person_reason = null;
  writeFileSync(file(name), stringifyJson(stored));
  writeFileSync(file(agents), read(agents).replace(rounded, exact));
  const result = await run("apply", "--confirm", id, "--allow-stale");
  expect(result.code, result.stdout).toBe(4);
  expect(result.stdout).toContain("possible_integer_rounding");
  expect(requests).toHaveLength(1);
});

it("finds moved values and ignores equal and unrelated integers", () => {
  const local = parseJson(`{"test_suites":[{"name":"b","id":-${rounded}},{"name":"a","id":1e21,"other":${rounded}}]}`);
  const exported = parseJson(`{"test_suites":[{"name":"a","id":1000000000000000000000,"other":9007199254740993},{"name":"b","id":-${exact}}]}`);
  const disk = { package: {}, findings: [], empty: false, sources: { test_suites: [{ file: "b.json" }, { file: "a.json" }] } };
  expect(possibleRounding(disk, local, exported)).toMatchObject([{ file: "b.json", path: "test_suites[0].id" }]);
});

it("checks duplicate names in free test metadata before a CI import", async () => {
  server.editConfig(tenant, pkg => {
    (pkg.test_suites as any[])[0].test_cases[0].metadata = {
      rows: [{ name: "line", id: 71717171 }, { name: "line", id: -71717171 }],
    };
  });
  expect((await run("pull")).code).toBe(0);
  writeFileSync(file(suite), read(suite).replaceAll(exact, rounded));
  const preview = await run("apply");
  const { preview_id, possible_rounding } = preview.json<any>();
  expect.soft(possible_rounding).toMatchObject([0, 1].map(i => ({ file: suite, path: "test_suites[1].test_cases[0].metadata.rows[" + i + "].id" })));
  const result = await cli(sb, ["apply", "--confirm", preview_id, "--json"], { env: { CI: "true" } });
  expect(result.code, result.stdout).toBe(4);
  expect(requests).toHaveLength(1);
});

it("checks repeated numbers across collections, free lists and protected fields", () => {
  const local = { test_suites: ["a", "a"].map(name => ({ name, count: BigInt(rounded) })),
    config: { demo_payload: [{ name: "first", id: BigInt(rounded) }, { name: "second", id: -9007199254740992n }] }, password: BigInt(rounded) };
  const remote = parseJson('{"test_suites":[{"name":"a","count":1234567890123456789},{"name":"a","count":1234567890123456789}],"config":{"demo_payload":[{"name":"second","id":1234567890123456789},{"name":"first","id":-9007199254740993}]},"password":1234567890123456789}');
  const disk = { package: {}, findings: [], empty: false, sources: {} };
  const findings = possibleRounding(disk, local, remote);
  expect(findings.map(f => f.path).sort()).toEqual(["config.demo_payload[0].id", "config.demo_payload[1].id", "password", "test_suites[0].count", "test_suites[1].count"]);
  expect(stringifyJson(findings)).not.toContain(exact);
});

async function mcpApply(id: string | undefined, env: string | undefined, approve: boolean) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const mcp = createMcpServer({
    cwd: sb.home, env: sb.env, stdin: Readable.from([]) as unknown as InStream, stdout: { write: () => true }, stderr: { write: () => true },
    now: () => new Date(), sleep: async () => {},
  }, COMMANDS);
  await mcp.connect(b);
  const client = askingClient({ person: approve ? "approves" : "cannot ask" });
  await client.connect(a);
  try {
    const result = await client.callTool({ name: "apply", arguments: { ...(id && { confirm: id }), ...(env && { env }) } });
    return { text: (result.content as Array<{ text: string }>)[0]!.text, asked: client.asked, failed: result.isError };
  } finally { await client.close(); await mcp.close(); }
}

for (const target of ["existing", "unavailable", "new", "other tenant"]) {
  it.each(["terminal", "yolo", "CI", "MCP"])("protects " + target + " imports via %s", async via => {
    const env = target === "other tenant" ? "prod" : undefined;
    const args = env ? ["--env", env] : [];
    if (env) {
      const other = server.addTenant("other");
      await login(sb, server.url, server.addToken({ kind: "pat", tenantIds: [tenant, other], defaultTenant: tenant }));
      writeFileSync(file("env/prod.yaml"), "tenant: " + other + "\n");
      expect((await cli(sb, ["harness", "new", "support", "--tenant", other])).code).toBe(0);
      server.editConfig(other, pkg => { (pkg.agents as any[])[0].max_output_tokens = 71717171; });
    }
    if (target === "new") server.editConfig(tenant, pkg => { pkg.agents = []; });
    if (target === "unavailable") exportFailure = via === "CI" ? 403 : 503;
    writeFileSync(file(agents), read(agents).replace(exact, rounded));
    const guarded = target !== "new";
    const preview = await run("apply", ...args, ...(via === "yolo" ? ["--yolo"] : []));
    if (env) {
      expect.soft(preview.stdout).not.toContain("cavelon pull");
      expect.soft(preview.stdout).not.toContain(exact);
      expect.soft(preview.stdout).toMatch(/separate empty folder/i);
      expect.soft(preview.stdout).toContain("agents[0].max_output_tokens");
    }
    if (target === "unavailable") expect.soft(preview.stdout).toMatch(/could not compare/i);
    if (via === "yolo") {
      expect(preview.code, preview.stdout).toBe(guarded ? 4 : 0);
    } else {
      expect(preview.code, preview.stdout).toBe(0);
      const id = preview.json<{ preview_id: string }>().preview_id;
      if (via === "MCP") {
        if (guarded) {
          expect((await mcpApply(id, env, false)).text).toContain('"exit_code":4');
          expect(requests).toHaveLength(1);
        }
        const done = await mcpApply(id, env, true);
        expect(done.failed, done.text).toBeFalsy();
        if (guarded) expect(done.asked.join()).toMatch(target === "unavailable" ? /could not compare/i : /max_output_tokens/);
      } else {
        const personal = via === "terminal";
        const done = await cli(sb, ["apply", ...args, "--confirm", id], personal ? { tty: true } : { env: { CI: "true" } });
        expect(done.code, done.stderr).toBe(!personal && guarded ? 4 : 0);
        if (env) expect(done.stderr).not.toContain("cavelon pull");
      }
    }
    expect(requests.filter(body => body.includes('"preview_id"'))).toHaveLength(guarded && ["CI", "yolo"].includes(via) ? 0 : 1);
  });
}

it.each([undefined, 403])("requires a fresh preview if the old one omitted the warning (export %s)", async status => {
  writeFileSync(file(agents), read(agents).replace(exact, rounded));
  const { preview_id } = (await run("apply")).json<any>();
  const name = ".cavelon/previews/" + preview_id + ".json";
  const stored = parseJson(read(name)) as Record<string, unknown>;
  delete stored.possible_rounding;
  stored.person_reason = null;
  writeFileSync(file(name), stringifyJson(stored));
  exportFailure = status;
  const result = await cli(sb, ["apply", "--confirm", preview_id], { tty: true });
  expect(result.code, result.stderr).toBe(4);
  expect(result.stderr).toMatch(/preview again|new preview/i);
  expect(requests).toHaveLength(1);
});

it("refuses a new field found on confirmation even if the previous comparison succeeded", async () => {
  writeFileSync(file(agents), read(agents).replace(exact, rounded));
  server.editConfig(tenant, pkg => { (pkg.agents as any[])[0].max_output_tokens = 1; });
  const { preview_id } = (await run("apply")).json<any>();
  server.editConfig(tenant, pkg => { (pkg.agents as any[])[0].max_output_tokens = 71717171; });
  const result = await cli(sb, ["apply", "--confirm", preview_id], { tty: true });
  expect(result.code).toBe(4);
  expect(result.stderr).toContain("max_output_tokens");
  expect(requests).toHaveLength(1);
});

it("allows automatic imports without rounding candidates when the export is down", async () => {
  exportFailure = 503;
  const result = await run("apply", "--yolo");
  expect(result.code, result.stdout).toBe(0);
  expect(requests).toHaveLength(2);
});

it("refuses duplicate converted YAML keys before fmt and keeps adjacent large keys", async () => {
  const source = "name: Smoke\ntest_cases:\n  - name: Example\n    metadata:\n      versions: {1: FIRST_VALUE, 1.0: SECOND_VALUE}\n";
  writeFileSync(file(suite), source);
  const bad = await run("fmt");
  expect.soft(bad.code, bad.stdout).toBe(3);
  expect.soft(read(suite)).toBe(source);
  writeFileSync(file(suite), source.replace("{1:", "{9007199254740992:").replace("1.0:", "9007199254740993:"));
  expect((await run("fmt")).code).toBe(0);
  expect(read(suite)).toMatch(/9007199254740992.*FIRST_VALUE/s);
  expect(read(suite)).toMatch(/9007199254740993.*SECOND_VALUE/s);
});

it("reports the exact wait time and clamps it in validation and preview", async () => {
  const seconds = "9223372036854775807";
  writeFileSync(file("package/harnesses.yaml"), "- slug: support\n  name: Support\n  settings:\n    attached_documents:\n      wait_seconds: " + seconds + "\n");
  for (const command of [["validate", "--offline"], ["apply"]]) {
    const result = await run(...command);
    expect.soft(result.code, result.stdout).toBe(0);
    expect.soft(result.stdout).toContain(seconds);
    expect.soft(result.stdout).toContain("120 seconds");
  }
});

it("compares numeric settings and preserves digits in format and environment errors", async () => {
  const pkg = { agents: [{ research_guide: { small_pages: BigInt(exact), medium_pages: 100 } }],
    registry_entities: { orchestration_nodes: [{ config: { max_concurrency: BigInt(exact) } }] } };
  const findings = checkPackage({ package: pkg, sources: {}, findings: [], empty: false }, { schema,
    limits: { published: true, byKey: new Map(), values: [{ key: "orchestration_max_branch_concurrency", value: 8 } as any] } });
  expect.soft(findings.map(f => f.message).join()).toContain("max_concurrency " + exact);
  expect.soft(findings.map(f => f.message).join()).toContain("medium_pages must exceed");
  expect.soft(formatLevelProblem({ manifest: { format_level: BigInt(exact) } }, 12)).toContain(exact);
  writeFileSync(file("env/test.yaml"), "runtime_bindings:\n  input: " + exact + "\n");
  expect.soft((await run("apply", "--env", "test")).stdout).toContain(exact);
});

it("protects a rounded file with a matching unverified 0.5.0 digest outside git", async () => {
  const source = "- slug: helper\n  max_output_tokens: " + rounded + "\n";
  writeFileSync(file(agents), source);
  const state = readFileSync(path.join(FIXTURES, "pulled-files-0.5.0.json"), "utf8");
  expect(state).toContain(await fileDigest(file(agents)));
  writeFileSync(file(".cavelon/pulled-files.json"), state);
  const result = await run("pull");
  expect(result.code, result.stdout).toBe(4);
  expect(read(agents)).toBe(source);
});

it.each(["json", "yaml"])("keeps integer digits in init --from %s", async extension => {
  const name = "export." + extension;
  const raw = readFileSync(path.join(FIXTURES, "support-package.json"), "utf8").replace('"temperature": 0.2', '"max_output_tokens": ' + exact);
  writeFileSync(file(name), raw);
  const init = await run("init", "--from", name, "--force");
  expect(init.code, init.stdout).toBe(0);
  expect(read(agents)).toContain("max_output_tokens: " + exact);
});

it("warns about large negative pointer overrides on schemas without a minimum", () => {
  const older = structuredClone(schema);
  delete older.$defs.PackageToolBinding.properties.config_overrides.properties.max_pointer_results.minimum;
  const pkg = { tool_bindings: [{ tool_slug: "search_documents", config_overrides: { max_pointer_results: -BigInt(exact) } }] };
  const findings = checkPackage({ package: pkg, sources: {}, findings: [], empty: false }, { schema: older });
  expect(findings.map(f => f.message).join()).toContain("negative max_pointer_results");
});

it("also refuses an aliased key that would overwrite a converted numeric key", async () => {
  const source = "name: Smoke\ntest_cases:\n  - name: Example\n    metadata:\n      id: &k 1\n      versions: {1.0: FIRST_VALUE, *k : SECOND_VALUE}\n";
  writeFileSync(file(suite), source);
  const result = await run("fmt");
  expect(result.code, result.stdout).toBe(3);
  expect(read(suite)).toBe(source);
});

it("requires a fresh preview when a comparison becomes possible and reveals a match", async () => {
  writeFileSync(file(agents), read(agents).replace(exact, rounded));
  exportFailure = 503;
  const preview = await run("apply");
  const { preview_id } = preview.json<{ preview_id: string }>();
  exportFailure = undefined;
  const result = await cli(sb, ["apply", "--confirm", preview_id], { tty: true });
  expect(result.code, result.stderr).toBe(4);
  expect(result.stderr).toContain(agents);
  expect(result.stderr).not.toContain(exact);
  expect(requests).toHaveLength(1);
});

it("never recommends a plain pull for another solution or a tenant-wide section", async () => {
  writeFileSync(file(agents), read(agents).replace(exact, rounded));
  expect((await cli(sb, ["harness", "new", "another"])).code).toBe(0);
  const target = server.state.harnesses.find(h => h.slug === "another")!;
  server.editConfig(tenant, pkg => { (pkg.agents as any[])[0].max_output_tokens = 71717171; }, target.id);
  const other = await run("apply", "--harness", "another");
  expect(other.stdout).toContain("possible_rounding");
  expect(other.stdout).not.toContain("cavelon pull");
  const shared = await run("apply", "--include-tenant-wide");
  expect(shared.stdout).toContain("cavelon pull --include-tenant-wide");
});

it.each(["renamed", "reordered", "type changed"])("guards a %s test case without disclosing any target value", async change => {
  server.editConfig(tenant, pkg => {
    const cases = (pkg.test_suites as any[])[0].test_cases;
    cases[0].metadata = { accessToken: 71717171, clientSecret: 71717171, "auth.id": 71717171 };
    cases.push({ ...cases[0], name: "Other", metadata: {} });
  });
  expect((await run("pull")).code).toBe(0);
  const local = read(suite).replaceAll(exact, rounded);
  const changed = change === "renamed" ? local.replace("Opening hours", "Weekdays")
    : change === "type changed" ? local.replace("name: Opening hours", "name: Opening hours\n    type: dialog")
    : local.replace(/( {2}- name: Opening hours[\s\S]*?)( {2}- name: Other[\s\S]*)/, "$2$1");
  expect(changed).not.toBe(local);
  writeFileSync(file(suite), changed);
  const preview = await run("apply");
  const { preview_id, possible_rounding } = preview.json<any>();
  expect.soft(possible_rounding).toHaveLength(3);
  expect.soft(preview.stdout + preview.stderr).not.toContain(exact);
  expect.soft(preview.stdout).toContain("metadata.accessToken");
  const conflict = await cli(sb, ["apply", "--confirm", preview_id, "--json"], { env: { CI: "true" } });
  expect.soft(conflict.code).toBe(4);
  expect.soft(conflict.stdout + conflict.stderr).not.toContain(exact);
  const automatic = await run("apply", "--yolo");
  expect.soft(automatic.code).toBe(4);
  expect.soft(automatic.stdout + automatic.stderr).not.toContain(exact);
  expect(requests.filter(body => body.includes('"preview_id"'))).toHaveLength(0);
  const confirmed = await mcpApply(preview_id, undefined, true);
  expect(confirmed.failed, confirmed.text).toBeFalsy();
  expect(confirmed.asked.join()).toContain("metadata.clientSecret");
  expect(confirmed.asked.join() + confirmed.text).not.toContain(exact);
});

it("warns only when the exact integer occurs fewer times, even if both forms exist on the target", () => {
  const values = [BigInt(rounded), BigInt(exact)];
  const disk = { package: {}, findings: [], empty: false, sources: {} };
  expect(possibleRounding(disk, { a: BigInt(rounded) }, values)).toEqual([{ path: "a" }]);
  expect(possibleRounding(disk, [...values, BigInt(rounded)], values)).toEqual([]);
  const hits = possibleRounding(disk, { a: BigInt(rounded), b: BigInt(rounded) }, values);
  expect(hits).toEqual([{ path: "a" }, { path: "b" }]);
});

it.each(["deleted field", "deleted file", "unmanaged nodes", "empty shared section", "negative", "two IDs", "unchanged"])(
  "checks exact counts when the target also contains the rounded value (%s)", async scenario => {
    const shared = scenario === "empty shared section" ? ["--include-tenant-wide"] : [];
    const registry = "package/registry_entities.yaml";
    const negative = scenario === "negative";
    const both = scenario === "two IDs";
    server.editConfig(tenant, pkg => {
      const metadata: Record<string, number> = { order_id: negative ? -71717171 : 71717171 };
      if (scenario === "deleted file" || scenario === "unmanaged nodes") {
        pkg.registry_entities = { orchestration_nodes: [
          { slug: "review", node_type: "approval", harness_slug: "support", config: { edit_schema: { previous: 71717173 } } },
        ] };
      } else if (shared.length) pkg.tenant_settings = { previous: 71717173 };
      else metadata.previous = negative ? -71717173 : 71717173;
      if (both) metadata.second_id = 71717172;
      (pkg.test_suites as any[])[0].test_cases[0].metadata = metadata;
    });
    const pulled = await run("pull", ...shared);
    expect(pulled.code, pulled.stdout).toBe(0);
    const source = read(suite);
    expect(source).toContain("order_id: " + (negative ? "-" : "") + exact);
    if (scenario === "unchanged") {
      expect(source).toContain("previous: " + rounded);
      const preview = await run("apply");
      expect(preview.stdout).not.toContain("possible_rounding");
      const done = await run("apply", "--confirm", preview.json<any>().preview_id);
      expect(done.code, done.stdout).toBe(0);
      expect(requests[1]).toContain('"order_id":' + exact);
      expect(requests[1]).toContain('"previous":' + rounded);
      expect((await run("pull")).stdout).toContain('"written":[]');
      return;
    }
    if (scenario === "deleted file" || scenario === "unmanaged nodes") {
      expect(read(registry)).toContain(rounded);
      if (scenario === "deleted file") unlinkSync(file(registry));
      else writeFileSync(file("cavelon.yaml"), "\nunmanaged: [/registry_entities/orchestration_nodes]\n", { flag: "a" });
    } else if (shared.length) {
      expect(read("package/tenant_settings.yaml")).toContain(rounded);
      writeFileSync(file("package/tenant_settings.yaml"), "{}\n");
    }
    // A previous kit rounded order_id. A separate edit removes the other copy.
    const changed = source.replace(/^ *previous: .*\n/m, "").replace(both ? "1234567890123456790" : exact, rounded);
    writeFileSync(file(suite), changed);
    const preview = await run("apply", ...shared);
    expect(preview.code, preview.stdout).toBe(0);
    const { preview_id, possible_rounding } = preview.json<any>();
    expect.soft(possible_rounding).toMatchObject([{ file: suite, path: expect.stringContaining(both ? "second_id" : "order_id") }]);
    const refused = await cli(sb, ["apply", "--confirm", preview_id, "--json"], { env: { CI: "true" } });
    expect.soft(refused.code).toBe(4);
    expect.soft(requests).toHaveLength(1);
    expect.soft((await run("apply", ...shared, "--yolo")).code).toBe(4);
    expect.soft((await mcpApply(preview_id, undefined, false)).text).toContain('"exit_code":4');
    expect(requests.filter(body => body.includes('"preview_id"'))).toHaveLength(0);
    const done = await mcpApply(preview_id, undefined, true);
    expect(done.failed, done.text).toBeFalsy();
    expect(done.asked.join()).toContain(both ? "second_id" : "order_id");
    expect(requests.filter(body => body.includes('"preview_id"'))).toHaveLength(1);
    expect(requests.at(-1)).toContain((both ? '"second_id":' : '"order_id":') + (negative ? "-" : "") + rounded);
  },
);

it.each(["unmanaged nodes", "omitted registry file"])("leaves %s intact across two unattended overwrite imports", async scenario => {
  const registry = "package/registry_entities.yaml";
  const unmanaged = scenario === "unmanaged nodes";
  if (unmanaged) writeFileSync(file("cavelon.yaml"), "\nunmanaged: [/registry_entities/orchestration_nodes]\n", { flag: "a" });
  const nodes = [{ slug: "review", node_type: "approval", harness_slug: "support", config: {
    allow_edit: true, edit_schema: { type: "integer", default: 71717171 },
  } }];
  server.editConfig(tenant, pkg => {
    pkg.registry_entities = { orchestration_nodes: nodes, triggers: [{ slug: "callback", trigger_type: "webhook", config: {} }] };
    (pkg.test_suites as any[])[0].test_cases[0].metadata = { order_id: 71717173 };
  });
  for (let i = 0; i < 2; i++) {
    const pull = await run("pull");
    expect(pull.code, pull.stdout).toBe(0);
    expect(read(suite)).toContain("order_id: " + rounded);
    if (unmanaged) {
      expect(read(registry)).not.toContain("orchestration_nodes");
      expect(read(registry)).toContain("triggers");
    } else {
      expect(read(registry)).toContain("default: " + exact);
      unlinkSync(file(registry));
    }
    const preview = await run("apply");
    expect(preview.code, preview.stdout).toBe(0);
    expect.soft(preview.stdout).not.toContain("possible_rounding");
    const result = await cli(sb, ["apply", "--confirm", preview.json<any>().preview_id, "--json"], { env: { CI: "true" } });
    expect(result.code, result.stdout).toBe(0);
    expect(result.stdout).not.toContain("possible_rounding");
    expect(requests.at(-1)).not.toContain('"orchestration_nodes"');
    if (unmanaged) expect(requests.at(-1)).toContain('"triggers"');
    else expect(requests.at(-1)).not.toContain('"registry_entities"');
    expect(requests.at(-1)).toContain('"order_id":' + rounded);
    expect(server.state.configs.get(tenant)!.pkg.registry_entities).toMatchObject({ orchestration_nodes: nodes });
  }
  expect(requests.filter(body => body.includes('"preview_id"'))).toHaveLength(2);
  const replace = await run("apply", "--mode", "replace");
  expect(replace.json<any>().possible_rounding).toMatchObject([{ file: suite, path: expect.stringContaining("order_id") }]);
  const refusal = await cli(sb, ["apply", "--confirm", replace.json<any>().preview_id, "--json"], { env: { CI: "true" } });
  expect(refusal.code).toBe(4);
  expect(requests.filter(body => body.includes('"preview_id"'))).toHaveLength(2);
});

it.each(["terminal", "agent", "outage", "MCP"])("runs the printed %s confirmation as given in a personal terminal", async origin => {
  writeFileSync(file(agents), read(agents).replace(exact, rounded));
  if (origin === "outage") exportFailure = 503;
  const preview = origin === "MCP" ? JSON.parse((await mcpApply(undefined, undefined, false)).text)
    : (await cli(sb, ["apply", "--json"], { env: origin === "agent" ? { CAVELON_AGENT: "1" } : {} })).json<any>();
  const command = origin === "MCP" || origin === "agent" ? preview.person_command : preview.next_command;
  expect(command).toContain("cavelon apply");
  expect.soft(command).not.toContain("--json");
  const refused = await run("apply", "--confirm", preview.preview_id);
  expect(refused.code).toBe(4);
  expect.soft(refused.json<any>().error.hint).toContain(command);
  expect.soft(refused.stdout).not.toContain(exact);
  const done = await cli(sb, printedArgs(command), { tty: true });
  expect(done.code, done.stderr).toBe(0);
  expect(requests).toHaveLength(2);
});

it.each([undefined, "prod"])("drops only the rounding prompt when the target recovers (env %s)", async env => {
  writeFileSync(file(agents), read(agents).replace(exact, "9007199254740992"));
  exportFailure = 503;
  const { preview_id } = (await run("apply", ...(env ? ["--env", env] : []))).json<any>();
  exportFailure = undefined;
  const done = await mcpApply(preview_id, env, true);
  expect(done.failed, done.text).toBeFalsy();
  expect(done.asked).toHaveLength(env ? 1 : 0);
  expect(done.asked.join()).not.toContain("rounded");
  expect(requests).toHaveLength(2);
});

it("lets the server reject a real target change with the same visible warning", async () => {
  writeFileSync(file(agents), read(agents).replace(exact, rounded));
  const { preview_id } = (await run("apply")).json<any>();
  // A different integer rounds to the same local digits. The warning still names the same field.
  server.editConfig(tenant, pkg => { (pkg.agents as any[])[0].max_output_tokens = 71717172; });
  const result = await cli(sb, ["apply", "--confirm", preview_id], { tty: true });
  expect(result.code, result.stderr).toBe(4);
  expect(result.stderr).toContain("target changed");
  expect(result.stderr).not.toContain("1234567890123456790");
  expect(requests).toHaveLength(2);
});

it("reveals only the path and type of an invalid wait object", async () => {
  writeFileSync(file("package/harnesses.yaml"), "- slug: support\n  name: Support\n  settings:\n    attached_documents:\n      wait_seconds:\n        headers:\n          Authorization: private-test-value\n");
  for (const command of [["validate", "--offline"], ["apply"]]) {
    const result = await run(...command);
    expect(result.code, result.stdout).toBe(0);
    expect.soft(result.stdout).toContain("wait_seconds");
    expect.soft(result.stdout).toContain("object");
    expect.soft(result.stdout + result.stderr).not.toMatch(/Authorization|private-test-value/);
  }
});


it("counts only tenant-wide sections that will be imported", async () => {
  writeFileSync(file(agents), read(agents).replace(exact, rounded));
  server.editConfig(tenant, pkg => {
    (pkg.agents as any[])[0].max_output_tokens = 1;
    pkg.tenant_settings = { test_id: 71717171 };
  });
  writeFileSync(file("package/tenant_settings.yaml"), "{}\n");
  expect((await run("apply")).stdout).not.toContain("possible_rounding");
  const shared = await run("apply", "--include-tenant-wide");
  expect(shared.stdout).toContain("possible_rounding");
  server.state.tenantWideLists = true;
  server.state.tenantWideKept = ["tenant_settings"];
  expect((await run("apply", "--include-tenant-wide")).stdout).not.toContain("possible_rounding");
});
