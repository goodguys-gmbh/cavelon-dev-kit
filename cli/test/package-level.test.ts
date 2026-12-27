import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { ExitCode } from "../src/errors.js";
import { formatLevelProblem, requiredPackageLevel } from "../src/package-check.js";
import { CONTRACTS, startFakeServer, type FakeServer } from "./fake-server.js";
import { cli, login, sandbox, type Sandbox } from "./helpers.js";

const route = "/api/v1/agent-graph/export";
const preview = "/api/v1/agent-graph/import/preview";
const schemaRoute = "/api/v1/meta/package-schema";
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

function useFullConfig() {
  const file = path.join(sb.home, "cavelon.yaml");
  const project = parse(readFileSync(file, "utf8"));
  delete project.harness;
  writeFileSync(file, stringify(project));
}

function target(level?: number) {
  // The target has its own contract cache even when the fake serves both roles at one URL.
  sb.env.CAVELON_CACHE_DIR = path.join(sb.home, "target-cache");
  const contracts = structuredClone(capabilities.contracts);
  if (level === undefined) delete contracts.package_versions.format_level;
  else contracts.package_versions.format_level = level;
  server.state.capsPatch = { contracts };
  server.state.packageSchemaEdit = (schema) => {
    const legacy = schema as typeof schema & { "x-format-level"?: number; $defs: Record<string, { properties: Record<string, unknown> }> };
    if ((level ?? 0) < 7) {
      legacy.$defs.PackageModelRegistryEntry!.properties.reasoning_config = {
        anyOf: [{ type: "object", additionalProperties: true }, { type: "null" }], default: null,
      };
    }
    if ((level ?? 0) < 6) {
      const defs = legacy.$defs;
      const tool = defs.PackageTool as { properties: Record<string, unknown>; allOf: Array<{ then?: { properties?: { webhook_config?: unknown } } }> };
      tool.allOf = tool.allOf.filter(branch => !branch.then?.properties?.webhook_config);
      delete defs.NodeConfig_output!.properties.client_certificate;
      for (const [name, def] of Object.entries(defs)) {
        const container = name === "NodeConfig_output" ? def.properties.delivery : name.startsWith("TriggerConfig_") ? def.properties.output : undefined;
        const fields = (container as { properties?: Record<string, unknown> } | undefined)?.properties;
        if (fields) delete fields.client_certificate;
      }
    }
    if ((level ?? 0) < 5) {
      delete legacy.$defs.DiscoveryHistory;
      delete legacy.$defs.PackageSourceURL!.properties.discovery_context;
    }
    if ((level ?? 0) >= 12) {
      legacy.$defs.PackageKbOrderProfile!.properties.prefix_plain_numbers = { type: ["boolean", "null"] };
    }
    if (level === undefined) {
      delete legacy["x-format-level"];
      delete legacy.$defs.PackageManifest!.properties.format_level;
      delete legacy.$defs.PackageManifest!.properties.left_out;
    } else Object.assign(schema, { "x-format-level": level });
  };
}

it("sends an explicit export level (including zero) and leaves the full export at the source's default", async () => {
  for (const invalid of ["", "-1", "1.5"]) {
    expect((await cli(sb, ["pull", `--format-level=${invalid}`])).code).toBe(ExitCode.usage);
  }
  expect(server.state.requests.some(r => r.path === route)).toBe(false);
  for (const level of [undefined, 0, 1, 2, 3, 4, 5]) {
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
  for (const level of [undefined, 0, 1, 2, 3, 4, 5]) {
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

it.each([
  { command: "validate", before: 2, after: 4 }, { command: "apply", before: 2, after: 4 },
  { command: "validate", before: 4, after: undefined }, { command: "apply", before: 4, after: undefined },
])("$command rechecks a release transition from level $before to $after", async ({ command, before, after }) => {
  target(before);
  server.state.capsPatch.instance = { version: "v1.0.0" };
  server.editConfig(tenant, pkg => Object.assign(pkg.manifest as object, { format_level: 4 }));
  expect((await cli(sb, ["pull"])).code).toBe(0);
  target(after);
  server.state.capsPatch.instance = { version: "v2.0.0" };
  sb.env.CAVELON_CONTRACT_TTL_SECONDS = "0";
  server.state.requests.length = 0;
  expect((await cli(sb, ["validate", "--offline"])).code).toBe(before === 4 ? 0 : ExitCode.validation);
  expect(server.state.requests).toHaveLength(0);
  const result = await cli(sb, [command, "--json"]);
  expect.soft(result.code, result.stdout).toBe(after === 4 ? 0 : ExitCode.validation);
  if (command === "validate") expect.soft(result.json().schema).toMatchObject({ instance_version: "v2.0.0" });
  expect(server.state.requests.some(r => r.path === preview)).toBe(command === "apply" && after === 4);
});

it.each([2, undefined])("rechecks the ceiling after a capabilities outage (%s failing reads) before sending a marked package", async remaining => {
  server.editConfig(tenant, pkg => Object.assign(pkg.manifest as object, { format_level: 4 }));
  expect((await cli(sb, ["pull"])).code).toBe(0);
  target();
  server.state.failures.push({ method: "GET", path: /^\/api\/v1\/meta\/capabilities$/, status: 503, remaining });
  const result = await cli(sb, ["apply", "--json"]);
  expect.soft(result.stdout).toContain(remaining ? "reads up to level 0" : "supported level is unknown");
  expect.soft(result.code).toBe(ExitCode.validation);
  expect(server.state.requests.some(r => r.path.startsWith("/api/v1/agent-graph/import"))).toBe(false);
});

it("keeps a native retry scoped to the requested harness and tenant-wide sections", async () => {
  useFullConfig();
  target();
  server.state.openapiEdit = doc => {
    const op = doc.paths[route].get;
    op.parameters = op.parameters.filter((p: { name: string }) => p.name !== "format_level");
  };
  const failed = await cli(sb, ["pull", "--harness", "support", "--include-tenant-wide", "--format-level", "0", "--json"]);
  const hint = failed.json<{ error: { hint: string } }>().error.hint;
  const retry = hint.match(/`cavelon (.*?)`/)![1]!.split(" ");
  expect((await cli(sb, retry)).code).toBe(0);
  const query = server.state.requests.filter(r => r.path === route).at(-1)!.query;
  expect(Object.fromEntries(query)).toMatchObject({ scope: "agent_graph", harness_id: expect.any(String), include_tenant_wide: "true" });
});

it("validates and previews a level-4 Approval step with an edit schema", async () => {
  server.editConfig(tenant, pkg => {
    Object.assign(pkg.manifest as object, { format_level: 4 });
    pkg.registry_entities = { orchestration_nodes: [{ slug: "review", node_type: "approval", harness_slug: "support", config: { allow_edit: true, edit_schema: { type: "object" } } }] };
  });
  expect((await cli(sb, ["pull"])).code).toBe(0);
  for (const command of ["validate", "apply"]) {
    const result = await cli(sb, [command, "--json"]);
    expect.soft(result.code, result.stdout).toBe(0);
  }
  expect(server.state.requests.find(r => r.path === preview)?.body).toMatchObject({ package: { manifest: { format_level: 4 }, registry_entities: { orchestration_nodes: [{ config: { edit_schema: { type: "object" } } }] } } });
});

it("reports the requested export level and a scoped retry for a 422", async () => {
  // Level 4 exporters still offer a lower ceiling for a query outside their range.
  target(4);
  server.state.openapiEdit = doc => {
    const parameter = doc.paths[route].get.parameters.find((p: { name: string }) => p.name === "format_level");
    parameter.schema.anyOf[0].maximum = 4;
  };
  const result = await cli(sb, ["pull", "--format-level", "5", "--harness", "support", "--include-tenant-wide", "--json"]);
  expect(result.json().error).toMatchObject({
    status: 422, message: expect.stringMatching(/level 5/),
    hint: expect.stringContaining("--format-level 4"),
  });
  const hint = result.json<{ error: { hint: string } }>().error.hint;
  expect(hint).toContain("--harness support");
  expect(hint).toContain("--include-tenant-wide");
});

it("checks the stored preview's level again when confirming after a release rollback", async () => {
  target(4);
  server.state.capsPatch.instance = { version: "v2.0.0" };
  server.editConfig(tenant, pkg => Object.assign(pkg.manifest as object, { format_level: 4 }));
  expect((await cli(sb, ["pull"])).code).toBe(0);
  const previewed = await cli(sb, ["apply", "--json"]);
  const { preview_id } = previewed.json<{ preview_id: string }>();
  expect(preview_id, previewed.stdout).toBeTruthy();
  target();
  server.state.capsPatch.instance = { version: "v1.0.0" };
  sb.env.CAVELON_CONTRACT_TTL_SECONDS = "0";
  const confirmed = await cli(sb, ["apply", "--confirm", preview_id, "--json"]);
  expect(confirmed.stdout).toContain("reads up to level 0");
  expect(confirmed.code).toBe(ExitCode.validation);
  expect(server.state.requests.some(r => r.path === "/api/v1/agent-graph/import")).toBe(false);
});

it("does not use a stale released schema's ceiling during a metadata outage", async () => {
  target(4);
  server.state.capsPatch.instance = { version: "v2.0.0" };
  server.editConfig(tenant, pkg => Object.assign(pkg.manifest as object, { format_level: 4 }));
  expect((await cli(sb, ["pull"])).code).toBe(0);
  sb.env.CAVELON_CONTRACT_TTL_SECONDS = "0";
  server.state.failures.push({ method: "GET", path: /^\/api\/v1\/meta\/(capabilities|package-schema)$/, status: 503 });
  const result = await cli(sb, ["apply", "--json"]);
  expect(result.code, result.stdout).toBe(ExitCode.validation);
  expect(result.stdout).toContain("supported level is unknown");
  expect(server.state.requests.some(r => r.path === preview)).toBe(false);
});

it("honors a legacy ceiling that recovers after reading an unversioned schema", async () => {
  server.editConfig(tenant, pkg => Object.assign(pkg.manifest as object, { format_level: 4 }));
  expect((await cli(sb, ["pull"])).code).toBe(0);
  target();
  server.state.packageSchemaEdit = schema => Object.assign(schema, { "x-format-level": 4 });
  server.state.failures.push({ method: "GET", path: /^\/api\/v1\/meta\/capabilities$/, status: 503, remaining: 3 });
  const result = await cli(sb, ["apply", "--json"]);
  expect(result.stdout).toContain("reads up to level 0");
  expect(result.code).toBe(ExitCode.validation);
  expect(server.state.requests.some(r => r.path === preview)).toBe(false);
});

it("caches a legacy schema for offline validation when capabilities returns 404", async () => {
  target();
  server.state.failures.push({ method: "GET", path: /^\/api\/v1\/meta\/capabilities$/, status: 404 });
  expect((await cli(sb, ["pull"])).code).toBe(0);
  expect((await cli(sb, ["validate"])).code).toBe(0);
  server.state.requests.length = 0;
  const offline = await cli(sb, ["validate", "--offline", "--json"]);
  expect.soft(offline.code, offline.stdout).toBe(0);
  expect(server.state.requests).toHaveLength(0);
  writeFileSync(manifestFile(), stringify({ ...manifest(), format_level: 4 }));
  const marked = await cli(sb, ["validate", "--json"]);
  expect(marked.code, marked.stdout).toBe(ExitCode.validation);
  expect(marked.stdout).toContain("reads up to level 0");
});

it("keeps the tenant's cached branch limit for strict validation during a capabilities outage", async () => {
  target();
  server.state.capsPatch.instance = { version: "v1.0.0" };
  expect((await cli(sb, ["pull"])).code).toBe(0);
  writeFileSync(path.join(sb.home, "package", "registry_entities.yaml"), stringify({
    orchestration_nodes: [{ slug: "review", node_type: "for_each_item", harness_slug: "support", config: { source: "$.sections", mode: "map", max_concurrency: 12 } }],
  }));
  expect((await cli(sb, ["validate", "--strict"])).code).toBe(ExitCode.validation);
  sb.env.CAVELON_CONTRACT_TTL_SECONDS = "0";
  server.state.failures.push({ method: "GET", path: /^\/api\/v1\/meta\/capabilities$/, status: 503 });
  const result = await cli(sb, ["validate", "--strict", "--json"]);
  expect(result.code, result.stdout).toBe(ExitCode.validation);
  expect(result.stdout).toContain("branch_width_capped");
  expect(result.stderr).toMatch(/capabilities cached at \d{4}-/);
});

it.each([
  { action: "preview", version: "v1.0.0" },
  { action: "confirm", version: "v1.0.0" },
  { action: "confirm", version: "v2.0.0" },
])("protects a level-4 KB merge key at $action after a rollback to $version within the default TTL", async ({ action, version }) => {
  target(4);
  server.state.capsPatch.instance = { version: "v2.0.0" };
  server.editConfig(tenant, pkg => {
    Object.assign(pkg.manifest as object, { format_level: 4 });
    Object.assign((pkg.knowledge_bases as object[])[0]!, { metadata_schema: {
      document_types: { invoice: { columns: [{ name: "items", type: "json", role: "hidden", items: { type: "object", properties: { sku: { type: "string" } } }, merge_key: ["sku"] }] } },
    } });
  });
  expect((await cli(sb, ["pull"])).code).toBe(0);
  const original = await cli(sb, ["apply", "--json"]);
  const { preview_id } = original.json<{ preview_id: string }>();
  expect(preview_id, original.stdout).toBeTruthy();
  target();
  server.state.capsPatch.instance = { version };
  server.state.requests.length = 0;
  const result = await cli(sb, ["apply", ...(action === "confirm" ? ["--confirm", preview_id] : []), "--json"]);
  expect.soft(result.code, result.stdout).toBe(ExitCode.validation);
  expect.soft(result.stdout).toContain("reads up to level 0");
  expect(server.state.requests.some(r => r.path.startsWith("/api/v1/agent-graph/import"))).toBe(false);
});

it("keeps the web source's discovery history from export through confirmed import", async () => {
  useFullConfig();
  const url = "https://example.test/guides.pdf";
  const history = {
    mode: "index_page", review_decision: "pending", pdf_hint: true, external: false,
    scope: "main", index_url: "https://example.test/", final_index_url: "https://example.test/index",
  };
  const web_sources = [{
    knowledge_base_name: "Handbook", source_type: "index_page", status: "active", config: { urls: [history.index_url] },
    source_urls: [{ url, discovery_context: history, priority: 0.5, active: false, status: "discovered", consecutive_failures: 0, needs_review: false }],
  }];
  server.editConfig(tenant, pkg => {
    Object.assign(pkg.manifest as object, { format_level: 5 });
    pkg.web_sources = web_sources;
  });
  const result = await cli(sb, ["pull", "--format-level", "5"]);
  expect(result.code, result.stderr).toBe(0);
  expect(server.state.requests.find(r => r.path === route)?.query.get("scope")).toBe("full_config");
  expect(manifest().format_level).toBe(5);
  expect(parse(readFileSync(path.join(sb.home, "package", "web_sources.yaml"), "utf8"))).toEqual(web_sources);
  expect((await cli(sb, ["validate", "--json"])).code).toBe(0);
  const draft = await cli(sb, ["apply", "--json"]);
  expect(draft.code, draft.stdout).toBe(0);
  const { preview_id } = draft.json<{ preview_id: string }>();
  const applied = await cli(sb, ["apply", "--confirm", preview_id, "--json"]);
  expect(applied.code, applied.stdout).toBe(0);
  const writes = server.state.requests.filter(r => r.path.startsWith("/api/v1/agent-graph/import"));
  expect(writes.map(r => r.path)).toEqual([preview, "/api/v1/agent-graph/import"]);
  for (const write of writes) expect(write.body).toMatchObject({ package: { manifest: { format_level: 5 }, web_sources } });

  target(4);
  server.state.requests.length = 0;
  for (const command of ["validate", "apply"]) {
    const mismatch = await cli(sb, [command, "--json"]);
    expect(mismatch.code).toBe(ExitCode.validation);
    expect(mismatch.stdout).toContain("Upgrade the target to read level 5");
    expect(mismatch.stdout).not.toContain("--format-level 4");
  }
  expect(server.state.requests.some(r => r.path.startsWith("/api/v1/agent-graph/import"))).toBe(false);
});

it.each([
  { marker: undefined, ceiling: 4 }, { marker: 4, ceiling: undefined },
])("checks index-page rows with marker $marker on a target at $ceiling before validating or writing", async ({ marker, ceiling }) => {
  useFullConfig();
  server.editConfig(tenant, pkg => {
    pkg.web_sources = [{
      knowledge_base_name: "Handbook", source_type: "index_page", status: "active", config: {},
      source_urls: [{ url: "https://example.test/index", active: true, status: "discovered", priority: 0.5, consecutive_failures: 0, needs_review: false }],
    }];
    if (marker !== undefined) {
      Object.assign(pkg.manifest as object, { format_level: marker });
      pkg.registry_entities = { orchestration_nodes: [{ slug: "review", node_type: "approval", harness_slug: "support", config: { allow_edit: true, edit_schema: { type: "object" } } }] };
    }
  });
  const pulled = await cli(sb, ["pull", "--json"]);
  expect(pulled.code, pulled.stdout).toBe(0);
  expect(manifest().format_level).toBe(marker);
  const draft = await cli(sb, ["apply", "--json"]);
  expect(draft.code, draft.stdout).toBe(0);
  const { preview_id } = draft.json<{ preview_id: string }>();
  target(ceiling);
  server.state.requests.length = 0;
  // Refuse all writes on the old fake target, even if a guard regresses.
  server.state.failures.push({ method: "POST", path: /^\/api\/v1\/agent-graph\/import/, status: 501 });
  for (const args of [["validate"], ["apply"], ["apply", "--confirm", preview_id]]) {
    const result = await cli(sb, [...args, "--json"]);
    expect.soft(result.code, result.stdout).toBe(ExitCode.validation);
    expect.soft(result.stdout).toContain("Upgrade the target to read level 5");
    expect.soft(result.stdout).toContain("local review");
    expect.soft(result.stdout).not.toContain("--format-level");
  }
  expect(server.state.requests.some(r => r.path.startsWith("/api/v1/agent-graph/import"))).toBe(false);
});

it.each([{}, { format_level: 4 }])("requires level 5 for descriptive history with manifest %o and offers a source re-export", async declaration => {
  useFullConfig();
  server.editConfig(tenant, pkg => {
    Object.assign(pkg.manifest as object, declaration);
    pkg.web_sources = [{ knowledge_base_name: "Handbook", source_type: "url_list",
      source_urls: [{ url: "https://example.test/guide", discovery_context: { title: "First observation" } }] }];
  });
  expect((await cli(sb, ["pull"])).code).toBe(0);
  const draft = await cli(sb, ["apply", "--json"]);
  expect(draft.code, draft.stdout).toBe(0);
  target(4);
  server.state.requests.length = 0;
  for (const args of [["validate"], ["apply"], ["apply", "--confirm", draft.json<{ preview_id: string }>().preview_id]]) {
    const refused = await cli(sb, [...args, "--json"]);
    expect(refused.code, refused.stdout).toBe(ExitCode.validation);
    for (const part of ["format level 5", "pull --format-level 4", "discovery history", "manifest.left_out"]) expect(refused.stdout).toContain(part);
    expect(refused.stdout).not.toContain("local review");
  }
  expect(server.state.requests.some(r => r.path.startsWith("/api/v1/agent-graph/import"))).toBe(false);
});

it("allows legacy transfers with an ordinary URL row or an empty index-page source", async () => {
  expect(requiredPackageLevel({ web_sources: [{ source_type: "url_list", source_urls: [{ discovery_context: {} }] }] })).toBe(0);
  useFullConfig();
  target();
  server.editConfig(tenant, pkg => {
    pkg.web_sources = [
      { knowledge_base_name: "Handbook", source_type: "index_page", source_urls: [] },
      { knowledge_base_name: "Handbook", source_type: "url_list", source_urls: [{ url: "https://example.test/" }] },
    ];
  });
  expect((await cli(sb, ["pull"])).code).toBe(0);
  expect((await cli(sb, ["validate"])).code).toBe(0);
  const draft = await cli(sb, ["apply", "--json"]);
  expect(draft.code, draft.stdout).toBe(0);
  expect((await cli(sb, ["apply", "--confirm", draft.json<{ preview_id: string }>().preview_id])).code).toBe(0);
});

const certName = "partner_register";
const callback = { callback_url: "https://partner.example/callback", client_certificate: certName };
const certificateTools = ["webhook", "mcp_server"].map(tool_type => ({
  slug: `test-${tool_type}`, name: tool_type, tool_type, scope: "tenant_local",
  webhook_config: { client_certificate: certName, url: "https://partner.example", ...(tool_type === "mcp_server" && { transport: "sse" }) },
}));
const certificateRegistry = {
  triggers: [{ slug: "callback", trigger_type: "webhook", config: { output: callback } }],
  orchestration_nodes: [
    { slug: "nested", node_type: "output", config: { mode: "webhook_callback", client_certificate: "shadowed", delivery: callback } },
    { slug: "flat", node_type: "output", config: { mode: "webhook_callback", ...callback } },
  ],
};

function modelEntry(config: Record<string, unknown>) {
  return { model_id: "example", display_name: "Example", provider: "openai",
    reasoning_config: { levels: ["low", "high"], default_level: "low", ...config } };
}

it("counts held legacy marker values using the exporter's transport rule", () => {
  const pkg = (marker: unknown) => ({ model_registry: [modelEntry({ default_when_unset: marker, param_format: "reasoning_bool" })] });
  for (const held of [true, "false", 1, ["legacy"], { old: false }]) expect(requiredPackageLevel(pkg(held))).toBe(7);
  for (const empty of [false, null, undefined, "", 0, [], {}]) expect(requiredPackageLevel(pkg(empty))).toBe(0);
});

it.each(["openai_effort", "reasoning_bool"])("previews and confirms a scoped level-6 update with a retained %s marker", async param_format => {
  const entry = modelEntry({ default_when_unset: true, param_format });
  server.editConfig(tenant, pkg => { pkg.model_registry = [entry]; });
  expect((await cli(sb, ["pull", "--include-tenant-wide"])).code).toBe(0);
  expect((await cli(sb, ["pull"])).code).toBe(0);
  const registry = path.join(sb.home, "package", "model_registry.yaml");
  expect(parse(readFileSync(registry, "utf8"))).toEqual([entry]);
  expect(manifest().format_level).toBeUndefined();
  const inclusiveDraft = await cli(sb, ["apply", "--include-tenant-wide", "--json"]);
  expect(inclusiveDraft.code, inclusiveDraft.stdout).toBe(0);
  target(6);
  // The receiving instance has a permissive schema and no held-reasoning diagnostic.
  server.state.openapiEdit = doc => { delete doc.components.schemas.ModelResponse.properties.reasoning_invalid; };
  const invalid = await cli(sb, ["validate", "--json"]);
  expect(invalid.code, invalid.stdout).toBe(ExitCode.validation);
  expect(invalid.stdout).toContain("format level 7");
  const refusedConfirm = await cli(sb, ["apply", "--confirm", inclusiveDraft.json<{ preview_id: string }>().preview_id, "--json"]);
  expect(refusedConfirm.code, refusedConfirm.stdout).toBe(ExitCode.validation);
  expect(refusedConfirm.stdout).toContain("format level 7");
  expect(server.state.requests.some(r => r.path === "/api/v1/agent-graph/import")).toBe(false);
  const existing = modelEntry({ default_when_unset: false });
  server.editConfig(tenant, pkg => { pkg.model_registry = [existing]; });

  server.state.requests.length = 0;
  const draft = await cli(sb, ["apply", "--json"]);
  expect(draft.code, draft.stdout).toBe(0);
  expect(server.state.requests.some(r => r.path === schemaRoute)).toBe(true);
  const result = draft.json<{ preview_id: string; tenant_wide: unknown }>();
  expect(result.tenant_wide).toMatchObject({ applied: false, would_import: [], left_out: expect.arrayContaining(["model_registry"]) });
  server.state.requests.length = 0;
  const done = await cli(sb, ["apply", "--confirm", result.preview_id, "--json"]);
  expect(done.code, done.stdout).toBe(0);
  expect(server.state.requests.some(r => r.path === schemaRoute)).toBe(true);
  expect(server.state.configs.get(tenant)!.pkg.model_registry).toEqual([existing]);
  expect(parse(readFileSync(registry, "utf8"))).toEqual([entry]);

  server.state.requests.length = 0;
  const inclusive = await cli(sb, ["apply", "--include-tenant-wide", "--json"]);
  expect(inclusive.code, inclusive.stdout).toBe(ExitCode.validation);
  expect(inclusive.stdout).toContain("format level 7");
  for (const change of [{ format_level: 7 }, { scope: "full_config" }]) {
    server.state.requests.length = 0;
    const original = manifest();
    writeFileSync(manifestFile(), stringify({ ...original, ...change }));
    const refused = await cli(sb, ["apply", "--json"]);
    expect(refused.code, refused.stdout).toBe(ExitCode.validation);
    expect(refused.stdout).toContain("format level 7");
    expect(refused.stdout.includes("whole tenant")).toBe(change.scope === "full_config");
    expect(server.state.requests.some(r => r.path.startsWith("/api/v1/agent-graph/import"))).toBe(false);
    writeFileSync(manifestFile(), stringify(original));
  }
});

for (const boundary of ["preview", "confirm"]) {
  it.each(["missing registry marker", "changed registry scope", "no scope markers", "missing schema", "schema read denied"])(`rechecks cached registry scope on ${boundary}: %s`, async change => {
    target(6);
    expect((await cli(sb, ["pull"])).code).toBe(0);
    writeFileSync(path.join(sb.home, "package", "model_registry.yaml"), stringify([modelEntry({ default_when_unset: true })]));
    const draft = await cli(sb, ["apply", "--json"]);
    expect(draft.code, draft.stdout).toBe(0);
    const args = boundary === "confirm" ? ["--confirm", draft.json<{ preview_id: string }>().preview_id] : [];
    const before = structuredClone(server.state.configs.get(tenant));
    const levelSixSchema = server.state.packageSchemaEdit;
    if (change === "missing schema") server.state.servePackageSchema = false;
    else if (change === "schema read denied") server.state.failures.push({ method: "GET", path: /^\/api\/v1\/meta\/package-schema$/, status: 403 });
    else server.state.packageSchemaEdit = schema => {
      levelSixSchema?.(schema);
      const registry = schema.properties.model_registry as Record<string, unknown>;
      if (change === "changed registry scope") registry["x-cavelon-scope"] = "solution";
      else if (change === "missing registry marker") delete registry["x-cavelon-scope"];
      else {
        for (const section of Object.values(schema.properties)) delete (section as Record<string, unknown>)["x-cavelon-scope"];
      }
    };

    server.state.requests.length = 0;
    const refused = await cli(sb, ["apply", ...args, "--json"]);
    expect(refused.code, refused.stdout).toBe(ExitCode.validation);
    expect(refused.stdout).toContain("format level 7");
    expect(server.state.requests.some(r => r.path === schemaRoute)).toBe(true);
    expect(server.state.requests.some(r => r.path.startsWith("/api/v1/agent-graph/import"))).toBe(false);
    expect(server.state.configs.get(tenant)).toEqual(before);
  });
}

it("keeps the schema cached when the target supports the whole package", async () => {
  target(7);
  expect((await cli(sb, ["pull"])).code).toBe(0);
  writeFileSync(path.join(sb.home, "package", "model_registry.yaml"), stringify([modelEntry({ default_when_unset: true })]));
  server.state.requests.length = 0;
  const draft = await cli(sb, ["apply", "--json"]);
  expect(draft.code, draft.stdout).toBe(0);
  const done = await cli(sb, ["apply", "--confirm", draft.json<{ preview_id: string }>().preview_id, "--json"]);
  expect(done.code, done.stdout).toBe(0);
  expect(server.state.requests.some(r => r.path === schemaRoute)).toBe(false);
});

it("rechecks whether an older target will import the retained registry before sending a saved preview", async () => {
  expect((await cli(sb, ["pull"])).code).toBe(0);
  writeFileSync(path.join(sb.home, "package", "model_registry.yaml"), stringify([modelEntry({ default_when_unset: true })]));
  target(6);
  const draft = await cli(sb, ["apply", "--json"]);
  expect(draft.code, draft.stdout).toBe(0);
  server.state.tenantWideFlag = false;
  server.state.requests.length = 0;
  for (const args of [["apply", "--confirm", draft.json<{ preview_id: string }>().preview_id], ["apply"]]) {
    const refused = await cli(sb, [...args, "--json"]);
    expect(refused.code, refused.stdout).toBe(ExitCode.validation);
    expect(refused.stdout).toContain("format level 7");
  }
  expect(server.state.requests.some(r => r.path.startsWith("/api/v1/agent-graph/import"))).toBe(false);
});

it("honors a saved preview that explicitly includes the registry when the target later reads level 6", async () => {
  expect((await cli(sb, ["pull"])).code).toBe(0);
  writeFileSync(path.join(sb.home, "package", "model_registry.yaml"), stringify([modelEntry({ default_when_unset: true })]));
  server.state.previewExtras = { tenant_wide: { sections: ["model_registry"], would_import: ["model_registry"] } };
  const draft = await cli(sb, ["apply", "--json"]);
  expect(draft.code, draft.stdout).toBe(0);
  expect(draft.json().tenant_wide).toMatchObject({ would_import: ["model_registry"] });
  target(6);
  const refused = await cli(sb, ["apply", "--confirm", draft.json<{ preview_id: string }>().preview_id, "--json"]);
  expect(refused.code, refused.stdout).toBe(ExitCode.validation);
  expect(refused.stdout).toContain("format level 7");
  expect(server.state.requests.some(r => r.path === "/api/v1/agent-graph/import")).toBe(false);
});

it.each([
  { ceiling: 5, minimum: 6, section: { tools: certificateTools }, reason: "client certificate authentication" },
  { ceiling: 4, minimum: 5, section: { web_sources: [{ knowledge_base_name: "Handbook", source_type: "index_page",
    source_urls: [{ url: "https://example.test/guide.pdf", discovery_context: { mode: "index_page", review_decision: "pending" } }] }] }, reason: "local review" },
])("distinguishes native level 7 from the minimum export level $minimum before projection", async ({ ceiling, minimum, section, reason }) => {
  useFullConfig();
  server.editConfig(tenant, pkg => {
    Object.assign(pkg, section, { model_registry: [modelEntry({ default_when_unset: true })] });
    Object.assign(pkg.manifest as object, { format_level: 7 });
  });
  expect((await cli(sb, ["pull"])).code).toBe(0);
  target(ceiling);
  for (const command of ["validate", "apply"]) {
    const refused = await cli(sb, [command, "--json"]);
    expect(refused.code, refused.stdout).toBe(ExitCode.validation);
    for (const message of ["needs package format level 7", `Upgrade the target to read level ${minimum}.`, reason,
      `level-${minimum} export`, "default_when_unset is left out", "manifest.left_out"]) expect(refused.stdout).toContain(message);
    expect(refused.stdout).not.toContain(`pull --format-level ${ceiling}`);
  }
  expect(server.state.requests.some(r => r.path === preview)).toBe(false);
});

it.each([{}, { format_level: 6 }])("checks a reasoning default against the target even with manifest %o", async declaration => {
  useFullConfig();
  const entry = modelEntry({ default_when_unset: true });
  server.editConfig(tenant, pkg => {
    Object.assign(pkg.manifest as object, declaration);
    pkg.model_registry = [entry];
  });
  expect((await cli(sb, ["pull"])).code).toBe(0);
  const draft = await cli(sb, ["apply", "--json"]);
  expect(draft.code, draft.stdout).toBe(0);
  expect(server.state.requests.find(r => r.path === preview)?.body).toMatchObject({ package: { model_registry: [entry] } });

  target(6);
  server.state.requests.length = 0;
  for (const args of [["validate"], ["apply"], ["apply", "--confirm", draft.json<{ preview_id: string }>().preview_id]]) {
    const result = await cli(sb, [...args, "--json"]);
    expect(result.code, result.stdout).toBe(ExitCode.validation);
    expect(result.stdout).toContain("format level 7");
    expect(result.stdout).toContain("pull --format-level 6");
    expect(result.stdout).toContain("manifest.left_out");
  }
  expect(server.state.requests.some(r => r.path.startsWith("/api/v1/agent-graph/import"))).toBe(false);
});

it("keeps the exporter's level-6 loss and certificate while omission and false remain compatible", async () => {
  useFullConfig();
  const tools = [certificateTools[0]!];
  const loss = "An agent that states no reasoning level is sent none, and the provider decides; give such agents a level after the import.";
  server.editConfig(tenant, pkg => {
    Object.assign(pkg.manifest as object, { format_level: 7 });
    Object.assign(pkg, { tools, model_registry: [modelEntry({ default_when_unset: true, param_format: "openai_effort" })] });
  });
  const native = await cli(sb, ["pull", "--json"]);
  expect(native.code, native.stdout).toBe(0);
  expect(manifest().format_level).toBe(7);
  const registry = path.join(sb.home, "package", "model_registry.yaml");
  expect(parse(readFileSync(registry, "utf8"))[0].reasoning_config.default_when_unset).toBe(true);

  // The source exporter performs the projection. The kit writes and reports its response.
  server.editConfig(tenant, pkg => {
    Object.assign(pkg.manifest as object, { format_level: 6, left_out: [loss] });
    pkg.model_registry = [modelEntry({}), { ...modelEntry({ default_when_unset: false, param_format: "reasoning_bool" }), model_id: "unmarked" }];
  });
  const downlevel = await cli(sb, ["pull", "--format-level", "6", "--json"]);
  expect(downlevel.json().left_out).toEqual([loss]);
  expect(manifest()).toMatchObject({ format_level: 6, left_out: [loss] });
  expect(parse(readFileSync(registry, "utf8"))[0].reasoning_config).not.toHaveProperty("default_when_unset");
  expect((await cli(sb, ["pull", "--format-level", "6"])).stdout).toContain(loss);
  target(6);
  const accepted = await cli(sb, ["apply", "--json"]);
  expect(accepted.code, accepted.stdout).toBe(0);
  expect(server.state.requests.find(r => r.path === preview)?.body).toMatchObject({ package: { tools, manifest: { format_level: 6 } } });
  target(5);
  const refused = await cli(sb, ["apply", "--json"]);
  expect(refused.code).toBe(ExitCode.validation);
  expect(refused.stdout).toContain("cannot preserve client certificate authentication");
});

it("validates the served reasoning schema and locates a server-side marker refusal in the registry file", async () => {
  // An older target has no path for an unchanged legacy value through the preview.
  server.state.openapiEdit = doc => { delete doc.components.schemas.ModelResponse.properties.reasoning_invalid; };
  useFullConfig();
  expect((await cli(sb, ["pull"])).code).toBe(0);
  const registry = path.join(sb.home, "package", "model_registry.yaml");
  for (const config of [{ default_when_unset: "true" }, { default_when_unset: true, param_format: "reasoning_bool" }]) {
    writeFileSync(registry, stringify([modelEntry(config)]));
    const invalid = await cli(sb, ["validate", "--offline", "--json"]);
    expect(invalid.code, invalid.stdout).toBe(ExitCode.validation);
    const field = config.param_format ? "param_format" : "default_when_unset";
    expect(invalid.json().findings).toContainEqual(expect.objectContaining({
      severity: "error", file: "package/model_registry.yaml", path: `model_registry[0].reasoning_config.${field}`,
    }));
    expect((await cli(sb, ["apply"])).code).toBe(ExitCode.validation);
  }
  expect(server.state.requests.some(r => r.path === preview)).toBe(false);
  // An older schema may leave the config open even when the preview checks it.
  writeFileSync(registry, stringify([modelEntry({ default_when_unset: 0 })]));
  target(6);
  const detail = { code: "config_invalid", path: "model_registry[0].reasoning_config.default_when_unset",
    message: "Model 'example': reasoning_config.default_when_unset must be true or false." };
  server.state.previewBlockers = [detail.message];
  server.state.previewExtras = { blocker_details: [detail] };
  const blocked = await cli(sb, ["apply", "--json"]);
  expect(blocked.code).toBe(ExitCode.validation);
  expect(blocked.json().blocker_details).toMatchObject([{ ...detail, file: "package/model_registry.yaml" }]);
});

it("lets the current preview decide whether an invalid mapping is already held", async () => {
  useFullConfig();
  expect((await cli(sb, ["pull"])).code).toBe(0);
  const file = path.join(sb.home, "package", "model_registry.yaml");
  const entry = { ...modelEntry({}), reasoning_config: { levels: ["low"] } };
  writeFileSync(file, stringify([entry]));
  const invalid = await cli(sb, ["validate", "--offline", "--json"]);
  expect(invalid.code).toBe(ExitCode.validation);
  expect(invalid.stdout).toContain('missing required field');
  const detail = { code: "config_invalid", path: "model_registry[0].reasoning_config", message: "Model 'example': default_level is required." };
  server.state.previewBlockers = [detail.message];
  server.state.previewExtras = { blocker_details: [detail] };
  const blocked = await cli(sb, ["apply", "--json"]);
  expect(blocked.code).toBe(ExitCode.validation);
  expect(blocked.json().blocker_details).toMatchObject([{ ...detail, file: "package/model_registry.yaml" }]);
  server.state.previewBlockers = [];
  server.state.previewExtras = { warnings: [detail.message] };
  const held = await cli(sb, ["apply", "--json"]);
  expect(held.code, held.stdout).toBe(0);
  expect(held.json().warnings).toContain(detail.message);
  const confirmed = await cli(sb, ["apply", "--confirm", held.json<{ preview_id: string }>().preview_id, "--json"]);
  expect(confirmed.code, confirmed.stdout).toBe(0);
  expect(server.state.requests.find(r => r.path === "/api/v1/agent-graph/import")?.body).toMatchObject({ package: { model_registry: [entry] } });
});

const numericDay = { name: "ends", type: "integer", role: "numeric" };
const isoDay = { name: "starts", type: "date", role: "numeric" };
const register = (columns: object[], retrieval_config: object) => ({ name: "Register",
  metadata_schema: { document_types: { entry: { columns } } }, retrieval_config });
const nativeRegister = register([{ ...numericDay, date_format: "yyyymmdd" }, isoDay], {
  validity: { from_field: "starts", until_field: "ends", undated: "exclude" }, recency: { date_column: "ends", weight: 0.2, half_life_days: 30 },
});

it("scopes mixed-package downgrade guidance using the current schema and receiving operation", async () => {
  server.editConfig(tenant, pkg => Object.assign(pkg, {
    knowledge_bases: [nativeRegister], model_registry: [modelEntry({ default_when_unset: true })],
  }));
  expect((await cli(sb, ["pull", "--include-tenant-wide"])).code).toBe(0);
  const draft = await cli(sb, ["apply", "--json"]);
  expect(draft.code, draft.stdout).toBe(0);
  expect(draft.json().tenant_wide).toMatchObject({ left_out: expect.arrayContaining(["model_registry"]) });
  target(6);
  const schema = server.state.packageSchemaEdit;
  server.state.requests.length = 0;
  for (const scope of ["verified", "missing scope", "missing opt-in"]) {
    server.state.packageSchemaEdit = doc => {
      schema?.(doc);
      if (scope === "missing scope") delete (doc.properties.model_registry as Record<string, unknown>)["x-cavelon-scope"];
    };
    server.state.tenantWideFlag = scope !== "missing opt-in";
    for (const args of [[], ["--confirm", draft.json<{ preview_id: string }>().preview_id]]) {
      const refused = await cli(sb, ["apply", ...args, "--json"]);
      expect(refused.code, refused.stdout).toBe(ExitCode.validation);
      for (const part of ["format level 8", "pull --format-level 6", "date_format"]) expect(refused.stdout).toContain(part);
      expect(refused.stdout.includes("default_when_unset is left out")).toBe(scope !== "verified");
      expect(refused.stdout).toContain(scope === "verified" ? "source solution folder" : "whole tenant");
    }
  }
  expect(server.state.requests.some(r => r.path.startsWith("/api/v1/agent-graph/import"))).toBe(false);
});

it.each([{}, { format_level: 7 }])("checks level 8 on validate, preview and confirm even with manifest %o", async declaration => {
  useFullConfig();
  server.editConfig(tenant, pkg => {
    Object.assign(pkg.manifest as object, declaration);
    Object.assign(pkg, { knowledge_bases: [nativeRegister], tools: certificateTools, model_registry: [modelEntry({ default_when_unset: true })] });
  });
  expect((await cli(sb, ["pull", "--format-level", "8"])).code).toBe(0);
  const draft = await cli(sb, ["apply", "--json"]);
  expect(draft.code, draft.stdout).toBe(0);
  target(7);
  server.state.requests.length = 0;
  for (const args of [["validate"], ["apply"], ["apply", "--confirm", draft.json<{ preview_id: string }>().preview_id]]) {
    const refused = await cli(sb, [...args, "--json"]);
    expect(refused.code, refused.stdout).toBe(ExitCode.validation);
    expect(refused.stdout).toContain("needs package format level 8");
    expect(refused.stdout).toContain("pull --format-level 7");
    expect(refused.stdout).toContain("validity boundary");
    expect(refused.stdout).not.toContain("default_when_unset is left out");
  }
  target(4);
  const refused = await cli(sb, ["apply", "--json"]);
  for (const text of ["Upgrade the target to read level 6", "default_when_unset is left out", "date_format", "manifest.left_out"]) expect(refused.stdout).toContain(text);
  expect(server.state.requests.some(r => r.path.startsWith("/api/v1/agent-graph/import"))).toBe(false);
});

it("writes the exporter's level-7 projection with its ISO boundary, numeric column and loss", async () => {
  useFullConfig();
  const projected = register([numericDay, isoDay], { validity: { from_field: "starts", undated: "exclude" } });
  const structured = { name: "Table", structured_config: { schema_snapshot: { columns: [{ ...numericDay, date_format: "yyyymmdd" }] } } };
  const loss = "A metadata column that holds a day as the number YYYYMMDD is a plain number. A validity boundary or recency weighting that reads it as a date is left out. Set the policy again after updating the instance.";
  server.editConfig(tenant, pkg => {
    Object.assign(pkg.manifest as object, { format_level: 8 });
    Object.assign(pkg, { knowledge_bases: [nativeRegister, structured], model_registry: [modelEntry({ default_when_unset: true })] });
  });
  expect((await cli(sb, ["pull"])).code).toBe(0);
  expect(manifest().format_level).toBe(8);
  // The fake serves the source export at the requested level. The kit writes the projection verbatim.
  server.editConfig(tenant, pkg => {
    Object.assign(pkg.manifest as object, { format_level: 7, left_out: [loss] });
    pkg.knowledge_bases = [projected, structured];
  });
  const pulled = await cli(sb, ["pull", "--format-level", "7", "--json"]);
  expect(pulled.json().left_out).toEqual([loss]);
  expect(manifest()).toMatchObject({ format_level: 7, left_out: [loss] });
  target(7);
  expect((await cli(sb, ["validate"])).code).toBe(0);
  const draft = await cli(sb, ["apply", "--json"]);
  expect(draft.code, draft.stdout).toBe(0);
  expect(server.state.requests.find(r => r.path === preview)?.body).toMatchObject({ package: { knowledge_bases: [projected, structured] } });
});

it("checks outbound identities in each published slot and preserves the preview's grouped Admin step", async () => {
  useFullConfig();
  server.editConfig(tenant, pkg => Object.assign(pkg, { tools: certificateTools, registry_entities: certificateRegistry }));
  expect((await cli(sb, ["pull", "--format-level", "6"])).code).toBe(0);
  const missing = await cli(sb, ["validate", "--strict", "--json"]);
  const findings = missing.json<{ findings: { code: string; path: string; message: string }[] }>().findings.filter(f => f.code === "client_certificate_not_found");
  expect(missing.code).toBe(ExitCode.validation);
  const references = [
    "tools[0].webhook_config.client_certificate", "tools[1].webhook_config.client_certificate",
    "registry_entities.triggers[0].config.output.client_certificate", "registry_entities.orchestration_nodes[0].config.delivery.client_certificate",
    "registry_entities.orchestration_nodes[1].config.client_certificate",
  ];
  expect(findings.map(f => f.path).sort()).toEqual([...references].sort());
  expect(findings.every(f => f.message.includes(certName) && f.message.includes("Client certificates"))).toBe(true);
  const offline = await cli(sb, ["validate", "--offline", "--json"]);
  expect(offline.json().skipped).toContainEqual(expect.objectContaining({ kind: "client_certificates" }));
  const need = { name: certName, references, admin_path: "/settings/client-certificates", message: "Add the identity and allowed hosts in Admin." };
  server.state.previewExtras = { ready: false, target_needs: { client_certificates: [need] } };
  const draft = await cli(sb, ["apply", "--json"]);
  expect(draft.code).toBe(ExitCode.validation);
  expect(draft.json().target_needs).toEqual({ client_certificates: [need] });
  const text = (await cli(sb, ["apply"])).stdout;
  expect(text).toContain(need.admin_path);
  expect(text).toContain("referenced by: " + references.join(", "));

  server.state.clientCertificates.set(tenant, [{ name: certName, allowed_hosts: ["partner.example"], expires_at: "2030-01-31T00:00:00Z",
    subject: "Example", issuer: "Example", serial_number: "01", sha256_fingerprint: "01".repeat(32) }]);
  const listed = await cli(sb, ["client-certificates", "list", "--json"], { now: () => new Date("2030-01-01T00:00:00Z") });
  expect(listed.json().warnings).toContainEqual(expect.stringContaining("expires on 2030-01-31"));
  const valid = await cli(sb, ["validate", "--json"]);
  expect(valid.stdout).not.toContain("client_certificate_not_found");

  server.state.previewExtras = {};
  const accepted = await cli(sb, ["apply", "--json"]);
  expect(accepted.code, accepted.stdout).toBe(0);
  const id = accepted.json<{ preview_id: string }>().preview_id;
  target(5);
  server.state.requests.length = 0;
  for (const args of [["validate"], ["apply"], ["apply", "--confirm", id]]) {
    const refused = await cli(sb, [...args, "--json"]);
    expect(refused.code, refused.stdout).toBe(ExitCode.validation);
    expect(refused.stdout).toContain("Upgrade the target to read level 6");
    expect(refused.stdout).not.toContain("--format-level 5");
  }
  expect(server.state.requests.some(r => r.path.startsWith("/api/v1/agent-graph/import"))).toBe(false);
});

it("reports unknown metadata when the certificate operations are absent", async () => {
  server.state.openapiEdit = doc => {
    delete doc.paths["/api/v1/client-certificates"];
    delete doc.paths["/api/v1/client-certificates/{name}"];
  };
  useFullConfig();
  server.editConfig(tenant, pkg => Object.assign(pkg, { tools: certificateTools }));
  target(6);
  expect((await cli(sb, ["pull"])).code).toBe(0);
  for (const args of [["list"], ["get", certName]]) {
    const result = await cli(sb, ["client-certificates", ...args, "--json"]);
    expect(result.json().error).toMatchObject({ code: "operation_unavailable" });
  }
  const result = await cli(sb, ["validate", "--json"]);
  expect(result.json().skipped).toContainEqual(expect.objectContaining({ kind: "client_certificates" }));
  expect(result.json().findings).not.toContainEqual(expect.objectContaining({ code: "client_certificate_not_found" }));
  expect(server.state.requests.some(r => r.path.startsWith("/api/v1/client-certificates"))).toBe(false);
});

it.each([
  ["These link targets require local review on import.", 5],
  ["A lower level would lose client certificate authentication.", 6],
] as const)("preserves an unsafe downlevel export refusal: %s", async (message, level) => {
  const detail = `${message} Export at package format level ${level} or later.`;
  server.state.failures.push({ method: "GET", path: /^\/api\/v1\/agent-graph\/export$/, status: 422, detail });
  const result = await cli(sb, ["pull", "--format-level", "4", "--json"]);
  expect(result.code).toBe(ExitCode.validation);
  expect(result.json().error).toMatchObject({
    code: "validation_failed", status: 422, message: expect.stringContaining(detail),
    hint: expect.stringContaining(`Upgrade the target to an instance that reads package format level ${level}`),
  });
  expect(result.stdout).not.toContain("--format-level");
  expect(server.state.requests.filter(r => r.path === route)).toHaveLength(1);
});

it.each(["config.urls", "source_urls"])("locates both duplicate web targets in %s", async section => {
  const first = `web_sources[0].${section}[0]`;
  const duplicate = `web_sources[0].${section}[1]`;
  const message = `Rebind the duplicate URL targets at ${first} and ${duplicate} before importing.`;
  const url = "https://example.test/guide?token={{secret:REDACTED_ON_EXPORT}}";
  expect((await cli(sb, ["pull"])).code).toBe(0);
  // An authored package can contain colliding targets in either list.
  writeFileSync(path.join(sb.home, "package", "web_sources.yaml"), stringify([{
    knowledge_base_name: "Handbook", source_type: "url_list",
    config: { urls: section === "config.urls" ? [url, url] : [url] },
    source_urls: section === "source_urls" ? [{ url }, { url }] : [{ url }],
  }]));
  server.state.previewBlockers = [message];
  // Older previews return only the sentence, which still names both entries.
  expect((await cli(sb, ["apply"])).stdout).toContain(message);
  const detail = { code: "duplicate_web_source_target", path: duplicate, message, hint: "Rebind the listed package entries to distinct destination URLs, or remove the duplicate." };
  server.state.previewExtras = { blocker_details: [detail] };
  const refused = await cli(sb, ["apply", "--json"]);
  expect(refused.code).toBe(ExitCode.validation);
  expect(refused.json().blocker_details).toMatchObject([{ ...detail, file: "package/web_sources.yaml" }]);
  const text = await cli(sb, ["apply"]);
  expect(text.stdout).toContain(detail.code);
  expect(text.stdout).toContain(message);
});

it("validates optional discovery labels and sends them from a locally authored package", async () => {
  useFullConfig();
  expect((await cli(sb, ["pull"])).code).toBe(0);
  const index = "https://example.test/guides";
  const pdf = "https://example.test/guides.pdf";
  const web_sources = [{
    knowledge_base_name: "Handbook", source_type: "index_page", config: { urls: [index] },
    source_urls: [{ url: pdf, discovery_context: {
      mode: "index_page", title: "Guides", anchor_text: "PDF guide", linked_pdf_urls: [pdf],
      approved_by: "own_site", review_decision: "approved",
    } }],
  }];
  writeFileSync(path.join(sb.home, "package", "web_sources.yaml"), stringify(web_sources));
  expect((await cli(sb, ["validate"])).code).toBe(0);
  const draft = await cli(sb, ["apply", "--json"]);
  expect(draft.code, draft.stdout).toBe(0);
  expect(server.state.requests.find(r => r.path === preview)?.body).toMatchObject({ package: { web_sources } });
});

it("keeps the source level, validates guide defaults and transports the draft unchanged", async () => {
  const file = path.join(sb.home, "package", "agents.yaml");
  const agents = () => parse(readFileSync(file, "utf8"));
  const guide = { enabled: true, document_label: "chapter", small_pages: 50, addition: "Check quotations." };
  const binding = { tool_slug: "lookup_index", config_overrides: { collection_label: "manual", description_replacement: "Find a chapter." } };
  server.editConfig(tenant, pkg => {
    Object.assign(pkg.manifest as object, { format_level: 10 });
  });
  expect((await cli(sb, ["pull"])).code).toBe(0);
  expect(manifest().format_level).toBe(10);
  expect(requiredPackageLevel({ agents: agents() })).toBe(0);
  server.editConfig(tenant, pkg => {
    Object.assign(pkg.manifest as object, { format_level: 11 });
    Object.assign((pkg.agents as object[])[0]!, { research_guide: guide, tool_assignments: [binding] });
  });
  expect((await cli(sb, ["pull"])).code).toBe(0);
  expect(manifest().format_level).toBe(11);
  expect((await cli(sb, ["fmt"])).code).toBe(0);
  expect(agents()[0]).toMatchObject({ research_guide: guide, tool_assignments: [binding] });
  const result = await cli(sb, ["validate", "--json"]);
  expect(result.code, result.stdout).toBe(0);
  expect(result.json().findings).toContainEqual(expect.objectContaining({ code: "tool_description_replaced", severity: "warning" }));
  const review = await cli(sb, ["apply", "--json"]);
  expect(review.code, review.stdout).toBe(0);
  const stored = JSON.parse(readFileSync(path.join(sb.home, ".cavelon", "previews", review.json<{ preview_id: string }>().preview_id + ".json"), "utf8"));
  expect(stored.request.package.agents[0]).toMatchObject({ research_guide: guide, tool_assignments: [binding] });

  const cwd = path.join(sb.home, "from-draft");
  mkdirSync(cwd);
  writeFileSync(path.join(cwd, "guide.json"), JSON.stringify(stored.request.package));
  const init = await cli(sb, ["init", "--instance", server.url, "--tenant", tenant, "--from", "guide.json"], { cwd });
  expect(init.code, init.stderr).toBe(0);
  expect(parse(readFileSync(path.join(cwd, "package", "agents.yaml"), "utf8"))[0]).toMatchObject({ research_guide: guide, tool_assignments: [binding] });
  const rows = agents();
  rows[0].research_guide = { enabled: "yes", medium_pages: 300, document_label: "x".repeat(65), addition: "x".repeat(8001) };
  rows[0].tool_assignments[0].config_overrides.description_addition = "x".repeat(4001);
  writeFileSync(file, stringify(rows));
  const invalid = await cli(sb, ["validate", "--json"]);
  expect(invalid.code).toBe(ExitCode.validation);
  for (const message of ["must be boolean", "must exceed small_pages", "64", "8000", "4000"]) expect(invalid.stdout).toContain(message);
});

it.each(["d3172d898", "238f049ae", "m5", "m4"] as const)("blocks marked and unmarked guide imports on %s", async release => {
  server.state.kbOrders.release = release;
  sb.env.CAVELON_CONTRACT_TTL_SECONDS = "0";
  expect((await cli(sb, ["pull"])).code).toBe(0);
  expect((await cli(sb, ["validate"])).code).toBe(0);
  const file = path.join(sb.home, "package", "agents.yaml");
  const rows = parse(readFileSync(file, "utf8"));
  for (const patch of [{}, { research_guide: null }, { research_guide: {} }, { tool_assignments: [{ tool_slug: "lookup_index", config_overrides: { description_addition: "Check dates." } }] }]) {
    writeFileSync(manifestFile(), stringify({ ...manifest(), format_level: Object.keys(patch).length ? 1 : 11 }));
    writeFileSync(file, stringify([{ ...rows[0], ...patch }]));
    expect((await cli(sb, ["validate", "--json"])).stdout).toContain("needs package format level 11");
    const result = await cli(sb, ["apply", "--json"]);
    expect(result.stdout).toContain("needs package format level 11");
    expect(result.json()).toMatchObject({ previewed: false });
  }
  expect(server.state.requests.some(r => r.path === preview)).toBe(false);
});

it("counts a present guide key but ignores empty description edits on a level-10 package", () => {
  const pkg = { manifest: { format_level: 10 } };
  const binding = { tool_slug: "lookup_index", config_overrides: { description_addition: "", description_replacement: "" } };
  expect(requiredPackageLevel({ ...pkg, agents: [{ tool_assignments: [binding] }] })).toBe(10);
  for (const research_guide of [null, {}]) {
    expect(requiredPackageLevel({ ...pkg, agents: [{ research_guide }] })).toBe(11);
  }
});

it("requires level 12 only for an explicit off setting or a declared marker", () => {
  const pkg = (prefix_plain_numbers: unknown, format_level?: number) => ({
    manifest: { format_level },
    kb_orders: { profiles: { forms: { prefix_plain_numbers } } },
  });
  for (const value of [true, undefined, null, 0, "false"]) expect(requiredPackageLevel(pkg(value))).toBe(0);
  expect(requiredPackageLevel(pkg(false))).toBe(12);
  expect(requiredPackageLevel(pkg(false, 11))).toBe(12);
  expect(requiredPackageLevel(pkg(false, 13))).toBe(13);
  expect(requiredPackageLevel(pkg(true, 12))).toBe(12);
  expect(formatLevelProblem(pkg(true, 12), 11)).not.toContain('"ON "');
  expect(formatLevelProblem(pkg(false, 11), 12)).toBeUndefined();
  const message = formatLevelProblem({ ...pkg(false, 11), agents: [{ research_guide: {} }] }, 10);
  expect(message).toContain("needs package format level 12");
  expect(message).toContain("omits the agent guide");
  expect(message).toContain('writes "ON "');
  expect(message).toContain("manifest.left_out");
});

it("checks an explicit level-12 marker before a solution import can leave KB orders out", async () => {
  expect((await cli(sb, ["pull"])).code).toBe(0);
  const profiles = { forms: { template_knowledge_base: "Forms", prefix_plain_numbers: false } };
  writeFileSync(path.join(sb.home, "package", "kb_orders.yaml"), stringify({ profiles }));
  const original = manifest();
  writeFileSync(manifestFile(), stringify({ ...original, format_level: 12 }));
  target(11);
  for (const args of [[], ["--include-tenant-wide"]]) {
    const refused = await cli(sb, ["apply", "--json", ...args]);
    expect(refused.code, refused.stdout).toBe(ExitCode.validation);
    expect(refused.stdout).toContain("needs package format level 12");
  }
  expect(server.state.requests.some(r => r.path === preview)).toBe(false);
  writeFileSync(manifestFile(), stringify({ ...original, format_level: 11 }));
  expect((await cli(sb, ["validate", "--json"])).code).toBe(ExitCode.validation);
  for (const args of [[], ["--include-tenant-wide"]]) {
    const review = await cli(sb, ["apply", "--json", ...args]);
    expect(review.code, review.stdout).toBe(0);
    expect(server.state.requests.filter(r => r.path === preview).at(-1)?.body).toMatchObject({ package: { kb_orders: { profiles } } });
  }
  useFullConfig();
  const refused = await cli(sb, ["apply", "--json"]);
  expect(refused.code, refused.stdout).toBe(ExitCode.validation);
  expect(refused.stdout).toContain("needs package format level 12");
});

it("preserves true, false and absent number prefixes through pull, validation and promotion", async () => {
  const profiles = {
    forms: { template_knowledge_base: "Handbook", prefix_plain_numbers: false },
    letters: { template_knowledge_base: "Handbook", prefix_plain_numbers: true },
    other: { template_knowledge_base: "Handbook" },
  };
  target(12);
  useFullConfig();
  server.editConfig(tenant, pkg => {
    pkg.kb_orders = { profiles };
    Object.assign(pkg.manifest as object, { format_level: 12 });
  });
  const pulled = await cli(sb, ["pull", "--json"]);
  expect(pulled.code, pulled.stdout).toBe(0);
  const file = path.join(sb.home, "package", "kb_orders.yaml");
  expect(parse(readFileSync(file, "utf8"))).toEqual({ profiles });
  expect((await cli(sb, ["validate", "--json"])).code).toBe(0);

  const destination = server.addTenant("production", "Production");
  await login(sb, server.url, server.addToken({ kind: "pat", tenantIds: [tenant, destination], defaultTenant: tenant }));
  mkdirSync(path.join(sb.home, "env"), { recursive: true });
  writeFileSync(path.join(sb.home, "env", "prod.yaml"), stringify({ tenant: destination }));
  const review = await cli(sb, ["apply", "--env", "prod", "--json"]);
  expect(review.code, review.stdout).toBe(0);
  const id = review.json<{ preview_id: string }>().preview_id;
  const done = await cli(sb, ["apply", "--env", "prod", "--confirm", id, "--json"]);
  expect(done.code, done.stdout).toBe(0);
  for (const route of [preview, "/api/v1/agent-graph/import"]) {
    const request = server.state.requests.filter(r => r.path === route).at(-1);
    expect(request?.body).toMatchObject({ package: { kb_orders: { profiles } } });
    expect((request?.body as { package: { kb_orders: { profiles: unknown } } }).package.kb_orders.profiles).toEqual(profiles);
  }
  expect(parse(readFileSync(file, "utf8"))).toEqual({ profiles });
});

it("counts prepared overrides across binding owners and leaves unrelated tool wording alone", () => {
  const config_overrides = { description_replacement: "Locate entries." };
  const binding = { tool_slug: "lookup_index", config_overrides };
  for (const pkg of [
    { tool_bindings: [binding] }, { skills: [{ tool_assignments: [binding] }] },
    { realtime_config: { tool_assignments: [binding] } },
    { registry_entities: { orchestration_nodes: [{ node_type: "tool_call", config: binding }] } },
    { tools: [{ slug: "alias", tool_type: "builtin", builtin_key: "lookup_index", default_config: config_overrides }] },
    { agents: [{ research_guide: { enabled: false } }] }, { agents: [{ research_guide: null }] },
  ]) expect(requiredPackageLevel(pkg)).toBe(11);
  expect(requiredPackageLevel({ tools: [{ slug: "lookup_index", tool_type: "webhook" }], tool_bindings: [binding] })).toBe(0);
  expect(requiredPackageLevel({ tool_bindings: [{ tool_slug: "lookup_index", config_overrides: { document_label: "chapter" } }] })).toBe(0);
});

it("checks guide content again when the target rolls back between preview and import", async () => {
  server.editConfig(tenant, pkg => Object.assign((pkg.agents as object[])[0]!, { research_guide: { enabled: true } }));
  expect((await cli(sb, ["pull"])).code).toBe(0);
  const review = await cli(sb, ["apply", "--json"]);
  expect(review.code, review.stdout).toBe(0);
  server.state.kbOrders.release = "d3172d898";
  const refused = await cli(sb, ["apply", "--confirm", review.json<{ preview_id: string }>().preview_id, "--json"]);
  expect(refused.stdout).toContain("needs package format level 11");
  expect(server.state.requests.some(r => r.path === "/api/v1/agent-graph/import")).toBe(false);
});
