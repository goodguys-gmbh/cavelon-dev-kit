import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { COMMANDS } from "../src/commands/index.js";
import { PROFILE_STEPS, readingSummary } from "../src/commands/kb-orders.js";
import type { InStream } from "../src/io.js";
import { createMcpServer } from "../src/mcp.js";
import { CavelonError, ExitCode } from "../src/errors.js";
import { kbOrderRefusal } from "../src/kb-order-support.js";
import { kbOrderState, seedKbOrder } from "./fake-kb-orders.js";
import { startFakeServer, type FakeServer } from "./fake-server.js";
import { askingClient, cli, login, sandbox, type Sandbox } from "./helpers.js";

/**
 * The read-only `kb-order` commands against the fake instance: what each
 * shows, the snapshot file it may write in the solution folder, and how an
 * older instance and a narrower credential are told apart from a fault.
 */

type J = Record<string, any>;

let server: FakeServer;
let sb: Sandbox;
let tenant: string;
let admin: string;
let tenants = 0;

const PROFILES = "/api/v1/knowledge-bases/order-profiles";
const PERMISSIONS = ["harnesses.manage", "knowledge_bases.manage", "knowledge_bases.view", "settings.manage", "settings.view"];

beforeAll(async () => {
  server = await startFakeServer();
});
afterAll(() => server.close());

// Each test gets a tenant and a sandbox of its own, logged in with an administrator's token.
beforeEach(async () => {
  server.state.kbOrders = kbOrderState();
  server.state.serveOpenapi = true;
  tenant = server.addTenant(`kb-order-cmd-${++tenants}`);
  admin = server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant, permissions: PERMISSIONS });
  sb?.cleanup();
  sb = sandbox();
  sb.env.CAVELON_CONTRACT_TTL_SECONDS = "0";
  await login(sb, server.url, admin);
  server.state.requests.length = 0;
});

async function call(method: string, p: string, body?: unknown): Promise<J> {
  const response = await fetch(`${server.url}${p}`, {
    method,
    headers: { Authorization: `Bearer ${admin}`, "X-Tenant-Id": tenant, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = (await response.json()) as J;
  expect(response.status, JSON.stringify(data)).toBeLessThan(300);
  return data;
}

/** A profile as an administrator leaves it: created, and with reading on where asked. */
async function profile(slug: string, options: { reading?: boolean; access?: J } = {}): Promise<J> {
  const created = await call("POST", PROFILES, { slug, name: `Profile ${slug}`, access: options.access ?? { mode: "tenant" } });
  if (!options.reading) return created;
  const document = structuredClone(created.profile);
  document.reading = { ...document.reading, enabled: true, model: "gpt-test", instruction: "Read every page.\nThen list the parties." };
  document.metadata.columns = [{ name: "court", type: "string" }];
  return call("PUT", `${PROFILES}/${slug}/document`, { version: created.version, profile: document });
}

const sent = (method: string, prefix: string) => server.state.requests.filter((r) => r.method === method && r.path.startsWith(prefix));
const seed = (init: { externalRef: string; profileSlug: string; [field: string]: unknown }) =>
  seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, ...init });

describe("kb-order profiles", () => {
  it("lists each profile with its access mode, whether it was chosen, and its version", async () => {
    const chosen = await profile("contracts");
    seed({ externalRef: "AZ-1", profileSlug: "contracts" });
    // A profile the tenant PATCH wrote without an access choice reads as not chosen.
    const template = { id: crypto.randomUUID(), tenant_id: tenant, name: "Legacy" };
    server.state.kbs.push(template);
    await call("PATCH", `/api/v1/tenants/${tenant}`, { settings: { kb_orders: { profiles: { contracts: (await settingsEntry("contracts")), legacy: { template: template.id } } } } });
    const result = await cli(sb, ["kb-order", "profiles", "--json"]);
    expect(result.code, result.stderr).toBe(0);
    const items = result.json<{ items: J[] }>().items;
    expect(items).toEqual([
      expect.objectContaining({ slug: "contracts", name: "Profile contracts", usable: true, access_mode: "tenant", access_mode_chosen: true, version: chosen.version, collection_count: 1 }),
      expect.objectContaining({ slug: "legacy", name: "Legacy", usable: true, access_mode: "tenant", access_mode_chosen: false, collection_count: 0 }),
    ]);
    expect(sent("GET", PROFILES).map((r) => [r.path, r.query?.get("include")])).toEqual([[PROFILES, "version"]]);
    const text = await cli(sb, ["kb-order", "profiles"]);
    expect(text.stdout).toMatch(/^SLUG\s+NAME\s+USABLE\s+ACCESS\s+VERSION/m);
    expect(text.stdout).toMatch(/legacy\s+Legacy\s+yes\s+tenant \(not chosen\)/);
    expect(text.stdout).toContain(chosen.version.slice(0, 12));
    expect(text.stdout).toContain("Read one: cavelon kb-order profile <slug>");
  });

  it("sends one request with --brief", async () => {
    await profile("contracts");
    const result = await cli(sb, ["kb-order", "profiles", "--brief", "--json"]);
    expect(result.json<{ items: J[]; documents_read: boolean }>()).toMatchObject({ documents_read: false, items: [{ slug: "contracts", access_mode: "tenant", version: null }] });
    expect(sent("GET", PROFILES).map((r) => r.path)).toEqual([PROFILES]);
    expect(sent("GET", PROFILES)[0]?.query?.has("include")).toBe(false);
  });

  it.each(["m4", "m3"] as const)("lists profiles with the knowledge_base API key scope on %s", async (release) => {
    server.state.kbOrders.release = release;
    const saved = await profile("contracts");
    const key = server.addToken({ kind: "key", tenantIds: [tenant], scopes: ["knowledge_base"] });
    const result = await cli(sb, ["kb-order", "profiles", "--json"], { env: { CAVELON_URL: server.url, CAVELON_TOKEN: key } });
    expect(result.code, result.stderr).toBe(0);
    if (release === "m4") {
      expect(result.json<{ items: J[] }>().items).toEqual([expect.objectContaining({ slug: "contracts", access_mode: "tenant", version: saved.version })]);
      expect(sent("GET", `${PROFILES}/`)).toEqual([]);
    } else {
      expect(result.json<{ items: J[] }>().items).toEqual([expect.objectContaining({ slug: "contracts", access_mode: null, version: null })]);
      expect(result.stderr).toMatch(/needs settings\.manage \(an API key: the admin scope\)/);
    }
  });

  it("retains document-backed listing on M3", async () => {
    server.state.kbOrders.release = "m3";
    const chosen = await profile("contracts");
    const result = await cli(sb, ["kb-order", "profiles", "--json"]);
    expect(result.json()).toMatchObject({
      documents_read: true,
      items: [{ access_mode: "tenant", access_mode_chosen: true, version: chosen.version, template_storage: "managed" }],
    });
    expect(sent("GET", PROFILES).map((r) => r.path)).toEqual([PROFILES, `${PROFILES}/contracts/document`]);
    expect(sent("GET", PROFILES)[0]?.query?.has("include")).toBe(false);
  });

  it("lists without documents on an instance that cannot read one", async () => {
    await profile("contracts");
    server.state.kbOrders.release = "m0";
    const result = await cli(sb, ["kb-order", "profiles", "--json"]);
    expect(result.code, result.stderr).toBe(0);
    expect(result.json<{ items: J[] }>().items).toEqual([expect.objectContaining({ slug: "contracts", access_mode: null })]);
    expect(result.stderr).toMatch(/does not offer reading a profile's document/);
    expect(sent("GET", `${PROFILES}/`)).toEqual([]);
  });
});

/** The settings entry the instance keeps for a profile, so a PATCH can keep it. */
async function settingsEntry(slug: string): Promise<J> {
  return (await call("GET", `/api/v1/tenants/${tenant}`)).settings.kb_orders.profiles[slug];
}

describe("kb-order profile", () => {
  it("shows the nine steps in the profile page's order, then use and the save guidance", async () => {
    await profile("court", { reading: true });
    const result = await cli(sb, ["kb-order", "profile", "court"]);
    expect(result.code, result.stderr).toBe(0);
    const steps = result.stdout.split("\n").filter((line) => /^\s?\d\. /.test(line));
    expect(steps.map((line) => line.replace(/:.*/, "").trim())).toEqual(PROFILE_STEPS.map((s) => `${s.step}. ${s.title}`));
    expect(result.stdout).toMatch(/ 6\. Read: on; model gpt-test; managed harness; instruction: Read every page\.; lists:|6\. Read: on; model gpt-test; managed harness; instruction: Read every page\./);
    expect(result.stdout).toMatch(/ 5\. Metadata: off \(no_extractor_harness\); columns: court/);
    expect(result.stdout).toMatch(/ 7\. Verify quotes: checks the quotes Read produces; nothing to set/);
    expect(result.stdout).toMatch(/ 8\. Condense: off/);
    expect(result.stdout).toMatch(/ 9\. Indexes: no indexes, merging off/);
    expect(result.stdout).toMatch(/ 3\. Redact personal data: mode=off/);
    expect(result.stdout).toMatch(/^Use\n {4}Chat: .*\n {4}Access: tenant\n/m);
    expect(result.stdout).toContain("Reading that starts after the save can use the new settings");
  });

  it("returns the document, its version and limits with --json", async () => {
    const saved = await profile("court", { reading: true });
    const result = await cli(sb, ["kb-order", "profile", "court", "--json"]);
    expect(result.json()).toEqual({ slug: "court", version: saved.version, profile: saved.profile, limits: saved.limits, note: expect.stringContaining("Previously completed reading keeps its results") });
  });

  it("writes a YAML or JSON snapshot in the solution folder and replaces only its own", async () => {
    const saved = await profile("court");
    writeFileSync(path.join(sb.home, "cavelon.yaml"), `instance: ${server.url}\n`);
    const yaml = await cli(sb, ["kb-order", "profile", "court", "--output", "kb-orders/court.yaml", "--json"]);
    expect(yaml.code, yaml.stderr).toBe(0);
    expect(yaml.json()).toMatchObject({ written: "kb-orders/court.yaml", version: saved.version });
    const content = readFileSync(path.join(sb.home, "kb-orders/court.yaml"), "utf8");
    expect(content.split("\n")[0]).toMatch(/^# cavelon:generated: snapshot of KB order profile court at version [0-9a-f]{64}, read .* Not read by apply\./);
    expect(parse(content)).toMatchObject({ slug: "court", version: saved.version, profile: { slug: "court" }, limits: { template_storage: "managed" } });
    // Its own snapshot is replaced; a person's file is not.
    expect((await cli(sb, ["kb-order", "profile", "court", "--output", "kb-orders/court.yaml"])).code).toBe(0);
    const json = await cli(sb, ["kb-order", "profile", "court", "--output", "court.json"]);
    expect(json.code, json.stderr).toBe(0);
    expect(JSON.parse(readFileSync(path.join(sb.home, "court.json"), "utf8"))).toMatchObject({ snapshot: expect.stringContaining("cavelon:generated"), version: saved.version });
    writeFileSync(path.join(sb.home, "mine.yaml"), "notes: mine\n");
    const refused = await cli(sb, ["kb-order", "profile", "court", "--output", "mine.yaml", "--json"]);
    expect(refused.code).toBe(ExitCode.usage);
    expect(refused.json()).toMatchObject({ error: { code: "output_exists" } });
    expect(readFileSync(path.join(sb.home, "mine.yaml"), "utf8")).toBe("notes: mine\n");
  });

  it("refuses an output outside the solution folder or of another format, before reading", async () => {
    await profile("court");
    mkdirSync(path.join(sb.home, "solution"));
    writeFileSync(path.join(sb.home, "solution", "cavelon.yaml"), `instance: ${server.url}\n`);
    const outside = await cli(sb, ["kb-order", "profile", "court", "--output", "../court.yaml", "--json"], { cwd: path.join(sb.home, "solution") });
    expect(outside.json()).toMatchObject({ error: { code: "path_outside_solution" } });
    const format = await cli(sb, ["kb-order", "profile", "court", "--output", "court.txt", "--json"]);
    expect(format.json()).toMatchObject({ error: { code: "usage" } });
    expect(sent("GET", `${PROFILES}/`)).toEqual([]);
  });

  it.each([
    ["m4", 404, ExitCode.failure, "kb_order_profile_not_found"],
    ["m3", 422, ExitCode.validation, "kb_order_profile_unknown"],
  ] as const)("explains a missing profile slug on %s", async (release, status, exit, reason) => {
    server.state.kbOrders.release = release;
    const result = await cli(sb, ["kb-order", "profile", "missing", "--json"]);
    expect(result.code).toBe(exit);
    expect(result.json()).toMatchObject({
      error: {
        code: "profile_unknown",
        status,
        hint: 'No KB order profile "missing" in this tenant: `cavelon kb-order profiles` lists the tenant\'s order profiles.',
        details: { reason_code: reason, slug: "missing" },
      },
    });
  });

  it("refuses on an instance without the document route, sending nothing", async () => {
    server.state.kbOrders.release = "m0";
    const result = await cli(sb, ["kb-order", "profile", "court", "--json"]);
    expect(result.code).toBe(ExitCode.failure);
    expect(result.json()).toMatchObject({ error: { code: "operation_unavailable", details: { operation: "profile.read", sent: false } } });
    expect(sent("GET", `${PROFILES}/`)).toEqual([]);
  });
});

describe("profile_unknown by reason", () => {
  const refusal = (reason?: string) =>
    new CavelonError(ExitCode.validation, { code: "profile_unknown", message: "m", status: 422, details: reason ? { reason_code: reason } : undefined });

  it("follows the instance's reason_code where it sends one, and the route where not", () => {
    expect(kbOrderRefusal("orders.list", refusal("kb_order_profile_unknown"))).toMatchObject({ hint: expect.stringMatching(/lists the tenant's order profiles/) });
    const other = refusal("suite_run_profile_unknown");
    expect(kbOrderRefusal("profile.read", other)).toBe(other);
    const plain = refusal();
    expect(kbOrderRefusal("orders.list", plain)).toBe(plain);
    expect(kbOrderRefusal("profile.read", plain, { slug: ["x"] })).toMatchObject({ details: { reason_code: "kb_order_profile_unknown", slug: "x" } });
  });
});

describe("orders", () => {
  it("lists orders newest first, filtered and paged", async () => {
    await profile("court");
    seed({ externalRef: "AZ-1", profileSlug: "court", createdAt: "2026-12-01T10:00:00.000Z" });
    seed({ externalRef: "AZ-2", profileSlug: "court", state: "in_progress", items: 3, createdAt: "2026-12-02T10:00:00.000Z" });
    seed({ externalRef: "AZ-3", profileSlug: "court", createdAt: "2026-12-03T10:00:00.000Z" });
    const all = await cli(sb, ["kb-order", "orders", "--json"]);
    expect(all.json<{ items: J[] }>().items.map((o) => o.external_ref)).toEqual(["AZ-3", "AZ-2", "AZ-1"]);
    const running = await cli(sb, ["kb-order", "orders", "--state", "in_progress"]);
    expect(running.stdout).toMatch(/AZ-2\s+in_progress\s+1\/3\s+0\s+court/);
    expect(running.stdout).not.toContain("AZ-1");
    const page = await cli(sb, ["kb-order", "orders", "--limit", "1", "--json"]);
    const first = page.json<{ items: J[]; has_more: boolean; next_cursor: string }>();
    expect(first).toMatchObject({ has_more: true, items: [{ external_ref: "AZ-3" }] });
    const second = await cli(sb, ["kb-order", "orders", "--limit", "1", "--cursor", first.next_cursor, "--json"]);
    expect(second.json<{ items: J[] }>().items.map((o) => o.external_ref)).toEqual(["AZ-2"]);
    expect((await cli(sb, ["kb-order", "orders", "--limit", "1"])).stdout).toMatch(/More: cavelon kb-order orders --cursor /);
    const byRef = await cli(sb, ["kb-order", "orders", "--ref", "AZ-1", "--json"]);
    expect(byRef.json<{ items: J[] }>().items.map((o) => o.external_ref)).toEqual(["AZ-1"]);
  });

  it("reads one order with its items and, with --manifest, what it sent without the retrieval token", async () => {
    await profile("court");
    const { order } = seed({ externalRef: "AZ-9", profileSlug: "court", delivered: true });
    const result = await cli(sb, ["kb-order", "order", order.id, "--manifest", "--json"]);
    expect(result.code, result.stderr).toBe(0);
    const data = result.json<J>();
    expect(data).toMatchObject({ order: { order_id: order.id, state: "completed" }, items: [{ ordnungsnummer: "1" }, { ordnungsnummer: "2" }], manifest: { source: "delivered", item_count: 2 } });
    expect(data.manifest.manifest.retrieval.token).toBe("[redacted]");
    expect(JSON.stringify(data)).not.toContain("source-token");
    const text = await cli(sb, ["kb-order", "order", order.id, "--manifest"]);
    expect(text.stdout).toMatch(/State:\s+completed/);
    expect(text.stdout).toMatch(/Manifest \(delivered, 2 items/);
    expect(text.stdout).not.toContain("source-token");
  });

  it("reads the latest report by external reference, and says when the feature is off", async () => {
    await profile("court");
    seed({ externalRef: "AZ-5", profileSlug: "court" });
    const off = await cli(sb, ["kb-order", "status", "AZ-5", "--json"]);
    expect(off.code).toBe(ExitCode.failure);
    expect(off.json()).toMatchObject({ error: { code: "unknown_knowledge_base", status: 404, hint: expect.stringMatching(/KNOWLEDGE_BASE_ORDERS/) } });
    server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
    const result = await cli(sb, ["kb-order", "status", "AZ-5", "--json"]);
    expect(result.json()).toMatchObject({ external_ref: "AZ-5", state: "completed", chat_ready: true, reading_summary: null });
    expect((await cli(sb, ["kb-order", "status", "AZ-5"])).stdout).toMatch(/Reading:\s+no item reported yet/);
    for (const [scope, status] of [["knowledge_bases.order", 0], ["knowledge_base", ExitCode.unauthorized]] as const) {
      const key = server.addToken({ kind: "key", tenantIds: [tenant], scopes: [scope] });
      const result = await cli(sb, ["kb-order", "status", "AZ-5", "--json"], { env: { CAVELON_URL: server.url, CAVELON_TOKEN: key } });
      expect(result.code, result.stdout).toBe(status);
    }
  });

  it("counts each item's reading state and missing summaries", () => {
    const report = {
      completeness: {
        items: [
          { document_id: "a", reading: { state: "complete", summary: true } },
          { document_id: "b", reading: { state: "complete", summary: false } },
          { document_id: "c", reading: { state: "pending", summary: false } },
          { document_id: "d", reading: null },
        ],
      },
    };
    expect(readingSummary(report)).toEqual({ reported: 3, states: { complete: 2, pending: 1 }, summary_missing: 1 });
    expect(readingSummary({ completeness: { items: [{ document_id: "a" }] } })).toBeNull();
  });
});

describe("hidden managed objects", () => {
  it("finds a profile's hidden template by name and says it changes through the profile", async () => {
    await profile("court");
    const kb = await cli(sb, ["kb", "documents", "--kb", "Profile court", "--json"]);
    expect(kb.code).toBe(ExitCode.failure);
    expect(kb.json()).toMatchObject({
      error: { code: "kb_not_found", message: expect.stringMatching(/template of KB order profile court/), hint: expect.stringContaining("`cavelon kb-order profile court`"), details: { order_profile: "court" } },
    });
    const binding = await cli(sb, ["kb-order", "binding", "Profile court", "--json"]);
    expect(binding.code, binding.stderr).toBe(0);
    expect(binding.json()).toMatchObject({ ordered: false, template_for: ["court"] });
    expect((await cli(sb, ["kb-order", "binding", "Profile court"])).stdout).toContain("change it through the profile (cavelon kb-order profile court)");
  });

  it("reads an ordered collection's binding by id", async () => {
    await profile("court");
    const { collection } = seed({ externalRef: "AZ-7", profileSlug: "court" });
    const result = await cli(sb, ["kb-order", "binding", collection.knowledgeBaseId, "--json"]);
    expect(result.json()).toMatchObject({ knowledge_base_id: collection.knowledgeBaseId, ordered: true, external_ref: "AZ-7", profile_slug: "court", state: "completed" });
  });

  it("says in harness list's help that managed step harnesses are not listed", async () => {
    expect((await cli(sb, ["harness", "list", "--help"])).stdout).toMatch(/step harnesses a KB order profile manages are not listed/);
  });

  it("shows a managed harness owner in details and uses both managed-resource reason codes", async () => {
    const saved = await profile("court", { reading: true });
    const harnessId = saved.profile.reading.harness_id as string;
    const slug = server.state.harnesses.find((h) => h.id === harnessId)!.slug;
    for (const [operation, param] of [["get_harness", `harness_id=${harnessId}`], ["get_harness_by_slug", `slug=${slug}`]]) {
      expect((await cli(sb, ["api", operation!, param!, "--json"])).json()).toMatchObject({ managed_by_profile_slug: "court" });
    }
    const profiles = await call("GET", PROFILES) as unknown as J[];
    const kbId = profiles[0]!.knowledge_base_id as string;
    for (const [operation, param, reason] of [
      ["update_harness", `harness_id=${harnessId}`, "kb_order_managed_harness"],
      ["update_knowledge_base", `kb_id=${kbId}`, "kb_order_managed_template"],
    ] as const) {
      const error = await cli(sb, ["api", operation, param, "--body", '{"name":"Edited"}', "--json"]);
      expect(error.code, error.stdout).toBe(ExitCode.conflict);
      expect(error.json()).toMatchObject({
        error: {
          hint: expect.stringContaining('belongs to KB order profile "court"'),
          details: { reason_code: reason, profile_slug: "court" },
        },
      });
    }
  });
});

describe("over MCP", () => {
  it("offers eight read-only tools whose hints name tools, and confines the snapshot to the solution folder", async () => {
    await profile("court");
    const mcp = createMcpServer(
      {
        stdout: { write: () => true },
        stderr: { write: () => true },
        stdin: Readable.from([]) as unknown as InStream,
        env: sb.env,
        cwd: sb.home,
        now: () => new Date(),
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      },
      COMMANDS,
    );
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = askingClient();
    await mcp.connect(serverSide);
    await client.connect(clientSide);
    try {
      const tools = (await client.listTools()).tools.filter((t) => t.name.startsWith("kb_order_") && t.annotations?.readOnlyHint);
      expect(tools.map((t) => t.name).sort()).toEqual([
        "kb_order_binding",
        "kb_order_order",
        "kb_order_orders",
        "kb_order_preparation",
        "kb_order_profile",
        "kb_order_profiles",
        "kb_order_settings",
        "kb_order_status",
      ]);
      for (const tool of tools) expect(tool.annotations, tool.name).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      const body = async (name: string, args: Record<string, unknown>) =>
        JSON.parse(((await client.callTool({ name, arguments: args })).content as Array<{ text: string }>)[0]!.text) as J;
      expect(await body("kb_order_profiles", {})).toMatchObject({ items: [{ slug: "court", access_mode: "tenant" }] });
      expect((await body("kb_order_profile", { slug: "missing" })).error.hint).toMatch(/kb_order_profiles/);
      expect((await body("kb_order_profile", { slug: "court", output: "../court.yaml" })).error).toMatchObject({ code: "path_outside_solution" });
    } finally {
      await client.close();
    }
  });
});
