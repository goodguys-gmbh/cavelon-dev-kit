import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { ExitCode } from "../src/errors.js";
import { CONTRACTS, startFakeServer, type FakeServer } from "./fake-server.js";
import { cli, login, sandbox, type Sandbox } from "./helpers.js";

const route = "/api/v1/agent-graph/export";
const preview = "/api/v1/agent-graph/import/preview";
const capabilities = JSON.parse(readFileSync(path.join(CONTRACTS, "meta-capabilities.json"), "utf8"));
let server: FakeServer;
let sb: Sandbox;
let tenant: string;
const manifestFile = () => path.join(sb.home, "package", "manifest.yaml");
const manifest = () => parse(readFileSync(manifestFile(), "utf8"));

beforeEach(async () => {
  server = await startFakeServer();
  tenant = server.addTenant("acme", "Acme");
  sb = sandbox();
  await login(sb, server.url, server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant }));
  expect((await cli(sb, ["harness", "new", "support", "--name", "Support"])).code).toBe(0);
  expect((await cli(sb, ["init", "--instance", server.url, "--tenant", tenant, "--harness", "support"])).code).toBe(0);
});
afterEach(async () => {
  sb.cleanup();
  await server.close();
});

function target(level?: number) {
  // The target has its own contract cache even when the fake serves both roles at one URL.
  sb.env.CAVELON_CACHE_DIR = path.join(sb.home, "target-cache");
  const contracts = structuredClone(capabilities.contracts);
  if (level === undefined) delete contracts.package_versions.format_level;
  else contracts.package_versions.format_level = level;
  server.state.capsPatch = { contracts };
  server.state.packageSchemaEdit = (schema) => {
    if (level === undefined) {
      const legacy = schema as typeof schema & { "x-format-level"?: number; $defs: { PackageManifest: { properties: Record<string, unknown> } } };
      delete legacy["x-format-level"];
      delete legacy.$defs.PackageManifest.properties.format_level;
      delete legacy.$defs.PackageManifest.properties.left_out;
    } else Object.assign(schema, { "x-format-level": level });
  };
}

it("sends an explicit export level (including zero) and leaves the full export at the source's default", async () => {
  for (const invalid of ["", "-1", "1.5"]) {
    expect((await cli(sb, ["pull", `--format-level=${invalid}`])).code).toBe(ExitCode.usage);
  }
  expect(server.state.requests.some(r => r.path === route)).toBe(false);
  for (const level of [undefined, 0, 1, 2, 3]) {
    const args = level === undefined ? [] : ["--format-level", String(level)];
    const result = await cli(sb, ["pull", "--json", ...args]);
    expect(result.code, result.stdout).toBe(0);
    expect(result.json().left_out).toEqual([]);
    expect(server.state.requests.filter((r) => r.path === route).at(-1)?.query.get("format_level")).toBe(level === undefined ? null : String(level));
  }
  const ceiling = capabilities.contracts.package_versions.format_level;
  const refused = await cli(sb, ["pull", "--format-level", String(ceiling + 1), "--json"]);
  expect(refused.code).toBe(ExitCode.validation);
  expect(refused.json().error).toMatchObject({ status: 422, message: expect.stringContaining(`query.format_level: Input should be less than or equal to ${ceiling}`) });
});

it("updates just the manifest on a new level or omission and advances the export time on removals", async () => {
  const sentence = "A trigger's filing targets are the source workspace's knowledge base ids alone; in another workspace, set them again after the import.";
  server.editConfig(tenant, (pkg) => Object.assign(pkg.manifest as object, { format_level: 3 }));
  expect((await cli(sb, ["pull"])).code).toBe(0);
  expect(manifest().format_level).toBe(3);
  server.editConfig(tenant, (pkg) => Object.assign(pkg.manifest as object, { format_level: 2 }));
  expect((await cli(sb, ["pull", "--json"])).json().files).toMatchObject({ written: ["package/manifest.yaml"] });
  expect(manifest().format_level).toBe(2);
  server.editConfig(tenant, (pkg) => {
    delete (pkg.manifest as Record<string, unknown>).format_level;
    Object.assign(pkg.manifest as object, { left_out: [sentence] });
  });
  const result = await cli(sb, ["pull", "--format-level", "0", "--json"]);
  expect(result.json()).toMatchObject({ left_out: [sentence], files: { written: ["package/manifest.yaml"] } });
  expect(manifest().left_out).toEqual([sentence]);
  expect(manifest()).not.toHaveProperty("format_level");
  const stable = readFileSync(manifestFile(), "utf8");
  const same = await cli(sb, ["pull", "--format-level", "0"]);
  expect(same.stdout).toContain(sentence);
  expect(readFileSync(manifestFile(), "utf8")).toBe(stable);
  server.editConfig(tenant, (pkg) => delete (pkg.manifest as Record<string, unknown>).left_out);
  expect((await cli(sb, ["pull", "--json"])).json()).toMatchObject({ left_out: [], files: { written: ["package/manifest.yaml"] } });
  expect(manifest()).not.toHaveProperty("left_out");

  const time = manifest().exported_at;
  server.editConfig(tenant, (pkg) => delete pkg.guardrails);
  const removed = await cli(sb, ["pull", "--json"]);
  expect(removed.json().files).toMatchObject({ removed: ["package/guardrails.yaml"], written: ["package/manifest.yaml"] });
  expect(manifest().exported_at).not.toBe(time);
});

it.each([undefined, 1, 2])("rejects a level-3 export before unknown fields on a target at %s", async (level) => {
  server.editConfig(tenant, (pkg) => Object.assign(pkg.manifest as object, { format_level: 3 }));
  expect((await cli(sb, ["pull"])).code).toBe(0);
  target(level);
  if (level === 1) server.state.packageSchemaEdit = schema => delete (schema as { "x-format-level"?: number })["x-format-level"];
  writeFileSync(path.join(sb.home, "package", "future_section.yaml"), "[]\n");
  for (const cmd of ["validate", "apply"]) {
    const result = await cli(sb, [cmd, "--json"]);
    expect(result.code, result.stdout).toBe(ExitCode.validation);
    expect(result.json().findings).toEqual([expect.objectContaining({
      code: "package_schema_invalid", file: "package/manifest.yaml",
      message: expect.stringContaining(`format level 3. This instance reads up to level ${level ?? 0}`),
    })]);
    expect(result.stdout).toContain(`pull --format-level ${level ?? 0}`);
  }
  expect(server.state.requests.some(r => r.path === preview)).toBe(false);
});

it("validates hand-written skill pins without a marker and every compatible declared level", async () => {
  expect((await cli(sb, ["pull"])).code).toBe(0);
  const skills = path.join(sb.home, "package", "skills.yaml");
  const entries = parse(readFileSync(skills, "utf8"));
  entries[0].tool_assignments[0].config_overrides = { knowledge_base_names: ["Handbook"] };
  writeFileSync(skills, stringify(entries));
  for (const level of [undefined, 0, 1, 2, 3]) {
    if (level !== undefined) writeFileSync(manifestFile(), stringify({ ...manifest(), format_level: level }));
    const result = await cli(sb, ["validate", "--offline", "--json"]);
    expect(result.code, result.stdout).toBe(0);
  }
  expect(server.state.requests.some(r => r.path === preview)).toBe(false);
});

it("keeps a legacy export native and refuses an explicit ceiling that the export cannot take", async () => {
  target();
  server.state.openapiEdit = doc => {
    const op = doc.paths[route].get;
    op.parameters = op.parameters.filter((p: { name: string }) => p.name !== "format_level");
  };
  const plain = await cli(sb, ["pull", "--json"]);
  expect(plain.code, plain.stdout).toBe(0);
  expect(plain.json().left_out).toEqual([]);
  expect(manifest()).not.toHaveProperty("format_level");
  const refused = await cli(sb, ["pull", "--format-level", "0", "--json"]);
  expect(refused.json().error).toMatchObject({ code: "operation_unavailable" });
  expect(server.state.requests.filter(r => r.path === route).map(r => r.query.get("format_level"))).toEqual([null]);
});

it("refuses an unverified export parameter when OpenAPI cannot be read", async () => {
  sb.env.CAVELON_CACHE_DIR = path.join(sb.home, "unavailable-cache");
  server.state.serveOpenapi = false;
  const refused = await cli(sb, ["pull", "--format-level", "0", "--json"]);
  expect(refused.json().error).toMatchObject({ code: "operation_unavailable", message: expect.stringContaining("Could not verify") });
  expect(server.state.requests.some(r => r.path === route)).toBe(false);
});

it.each([undefined, 2])("uses schema metadata when capabilities fail without treating the failure as level zero (schema %s)", async level => {
  server.editConfig(tenant, (pkg) => Object.assign(pkg.manifest as object, { format_level: 3 }));
  expect((await cli(sb, ["pull"])).code).toBe(0);
  target(level);
  server.state.failures.push({ method: "GET", path: /^\/api\/v1\/meta\/capabilities$/, status: 503 });
  const result = await cli(sb, ["validate", "--json"]);
  const message = level === undefined ? "supported level is unknown" : "reads up to level 2";
  expect(result.json().findings).toEqual(expect.arrayContaining([expect.objectContaining({ message: expect.stringContaining(message) })]));
  expect(result.code).toBe(level === undefined ? 0 : ExitCode.validation);
});

it("prints the first useful schema error when the preview refuses a level the target advertised", async () => {
  server.editConfig(tenant, (pkg) => Object.assign(pkg.manifest as object, { format_level: 3 }));
  expect((await cli(sb, ["pull"])).code).toBe(0);
  const message = "This package needs package format level 3; this instance reads up to level 2. Update this instance, or have the package exported again for it.";
  server.state.failures.push({
    method: "POST", path: /^\/api\/v1\/agent-graph\/import\/preview$/, status: 422,
    detail: { error: "package_schema_invalid", message: "Package failed schema validation.", errors: [null, { msg: " " }, { msg: message }, { msg: "Another error." }] },
  });
  const result = await cli(sb, ["apply", "--json"]);
  expect(result.code).toBe(ExitCode.validation);
  expect(result.json().error).toMatchObject({ code: "package_schema_invalid", status: 422, message: expect.stringContaining(message) });
});
