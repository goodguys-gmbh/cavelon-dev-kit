import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryProblems } from "../src/database-queries.js";
import { parseJson, stringifyJson } from "../src/integer-json.js";
import { possibleRounding } from "../src/integer-rounding.js";
import { fileDigest, rememberFiles } from "../src/local-state.js";
import { cli, login, sandbox, type Sandbox } from "./helpers.js";
import { startFakeServer, type FakeServer } from "./fake-server.js";

const exact = "1234567890123456789";
const rounded = "1234567890123456800";
const marker = "71717171";
let sb: Sandbox;
let server: FakeServer;
let requests: string[];
const file = (name: string) => path.join(sb.home, name);
const read = (name: string) => readFileSync(file(name), "utf8");
const run = (...args: string[]) => cli(sb, [...args, "--json"]);

beforeEach(async () => {
  sb = sandbox();
  server = await startFakeServer();
  const tenant = server.addTenant("example");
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
      const response = await original(input, options);
      return new Response((await response.text()).replaceAll(marker, exact), { headers: { "content-type": "application/json" } });
    }
    if (route.startsWith("/api/v1/agent-graph/import")) {
      const body = String(options?.body);
      requests.push(body);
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

it("matches reordered entries by name and ignores equal and unrelated values", () => {
  const local = parseJson(`{"items":[{"name":"b","id":-${rounded}},{"name":"a","id":1e21,"other":${rounded}}]}`);
  const exported = parseJson(`{"items":[{"name":"a","id":1000000000000000000000,"other":9007199254740993},{"name":"b","id":-${exact}}]}`);
  const disk = { package: {}, findings: [], empty: false, sources: { items: [{ file: "b.json" }, { file: "a.json" }] } };
  expect(possibleRounding(disk, local, exported)).toEqual([{ file: "b.json", path: "items[0].id" }]);
});
