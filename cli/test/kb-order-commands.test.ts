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

const guideOperation = "previewPreparedCollectionResearchGuide";
const guideDraft = {
  settings: { replacement: "Check originals" },
  bindings: [
    { key: "lookup_index", overrides: { description_addition: "Check dates." } },
    { key: "read_document", overrides: { description_replacement: "Read originals." } },
    { key: "web_search", overrides: { description_addition: "Check official sites." } },
  ],
};
const standard = { lookup_index: "Standard text for lookup_index.", read_document: "Standard text for read_document." };
const effective = { lookup_index: standard.lookup_index + "\n\nCheck dates.", read_document: "Read originals." };
const oldWarning = expect.stringContaining("Binding additions and replacements are not included");

const PROFILES = "/api/v1/knowledge-bases/order-profiles";
const PERMISSIONS = ["agents.view", "harnesses.manage", "knowledge_bases.manage", "knowledge_bases.view", "settings.manage", "settings.view"];
const readingGap = "ON 1.pdf (incomplete, model timeout)";
const preparationFindings = [
  { kind: "reading_incomplete", summary: "Read 2 of 4 sections. Model request timed out in sections 1, 2." },
  { kind: "reading_list_cut", summary: "Additional entries could be missing. Model request for more entries timed out in section 2." },
  { kind: "summary_incomplete", summary: "The collection summary is waiting to be built" },
  { kind: "search_chunks_lost", summary: "Some reading search pointers could not be built" },
];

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

function finding(overrides: J = {}) {
  const now = "2026-12-17T10:00:00Z";
  return {
    id: crypto.randomUUID(), kind: "reading_incomplete", category: "confirmed_loss", document_id: "doc-1",
    lifecycle: "active", judgement: "unjudged", short_place: "Page 1", updated_at: now, ...overrides,
  };
}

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
    for (const output of [text, await cli(sb, ["kb-order", "profiles", "--brief"])]) {
      for (const line of output.stdout.split("\n")) expect(line.length, line).toBeLessThanOrEqual(80);
    }
    expect(text.stdout).toMatch(/^#\s+SLUG\s+NAME\s+USABLE\s+ACCESS\s+VERSION/m);
    expect(text.stdout.match(/^1\s+contracts\b/gm)).toHaveLength(3);
    expect(text.stdout.match(/^2\s+legacy\b/gm)).toHaveLength(3);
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
    for (const line of running.stdout.split("\n")) expect(line.length, line).toBeLessThanOrEqual(80);
    expect(running.stdout.match(/^1\s+AZ-2\b/gm)).toHaveLength(2);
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

  it("explains both by-reference order refusal causes and checks the reference first", async () => {
    const code = "order_resource_disabled";
    const result = await cli(sb, ["explain", code, "--json"]);
    expect(result.code).toBe(0);
    expect(result.json()).toMatchObject({
      code,
      message: expect.stringMatching(/reference.*or.*tenant/i),
      hint: expect.stringMatching(/check.*reference.*then.*tenant/i),
    });

    const message = "The reference is unknown to this tenant or the knowledge-base order resource is not enabled for this tenant.";
    const unknown = new CavelonError(ExitCode.failure, { code: "unknown_knowledge_base", status: 404, message });
    const disabled = new CavelonError(ExitCode.failure, { code: unknown.code, status: 404, message, details: { reason_code: code } });
    const primary = new CavelonError(ExitCode.failure, { code, status: 404, message });
    expect(kbOrderRefusal("order.by-ref", unknown)).toBe(unknown);
    expect(kbOrderRefusal("order.by-ref", disabled)).toMatchObject({ hint: expect.stringMatching(/check.*reference.*then.*tenant/i) });
    expect(kbOrderRefusal("order.by-ref", primary)).toMatchObject({ hint: expect.stringMatching(/check.*reference.*then.*tenant/i) });
  });

  it("explains collection_profile_current with the published findings guidance", async () => {
    const code = "collection_profile_current";
    const result = await cli(sb, ["explain", code, "--json"]);
    expect(result.code, result.stdout).toBe(0);
    expect(result.json()).toMatchObject({
      code,
      kind: "api",
      hint: "For a profile change, preview collections prepared with an earlier profile. If you selected findings, refresh the findings list and check the selection for failed reading sections, list windows still open after a timeout, or reading and summaries stopped by the monthly ingestion budget.",
    });
    server.state.kbOrders.release = "2026.12.8";
    expect((await cli(sb, ["explain", code, "--json"])).json()).toMatchObject({
      code,
      hint: expect.stringMatching(/failed reading sections or list windows still open after a timeout\.$/),
    });
  });

  it("explains the ingestion budget code for both an API refusal and an order preparation gap", async () => {
    const args = ["explain", "ingestion_budget_exceeded"];
    const result = await cli(sb, [...args, "--json"]);
    expect(result.code).toBe(0);
    expect(result.json()).toMatchObject({
      code: "INGESTION_BUDGET_EXCEEDED",
      hint: "Wait until the budget resets (Retry-After), or ask for a larger plan.",
      kit_hint: expect.stringMatching(/preparation_hold.*reset.*reprepare-findings/i),
    });
    const plain = await cli(sb, args);
    expect(plain.stdout).toContain("Retry-After");
    expect(plain.stdout).toContain("reprepare-findings");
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

  it("shows by-reference preparation holds as information, including zero and future codes", async () => {
    await profile("court");
    server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
    const { order, collection } = seed({ externalRef: "AZ-1", profileSlug: "court" });
    const args = ["kb-order", "status", "AZ-1"];
    for (const [code, affected_documents, label] of [
      ["ingestion_budget_exceeded", 2, "2 affected documents"],
      ["ingestion_budget_exceeded", 0, "no documents identified"],
      ["future_preparation_code", 1, "1 affected document"],
    ] as const) {
      collection.preparationHold = { code, affected_documents };
      const human = await cli(sb, args);
      expect(human.code, human.stderr).toBe(0);
      expect(human.stdout).toMatch(/State:\s+completed/);
      expect(human.stdout).toMatch(/Chat ready:\s+true/);
      expect(human.stdout).toMatch(new RegExp(`Preparation hold: +${code}.*${label}.*kb-order findings AZ-1`));
      expect((await cli(sb, [...args, "--json"])).json()).toMatchObject({ preparation_hold: collection.preparationHold });
    }
    expect((await cli(sb, ["kb-order", "order", order.id])).stdout).not.toContain("Preparation hold");
    server.state.kbOrders.release = "2026.12.8";
    expect((await cli(sb, args)).stdout).not.toContain("Preparation hold");
    expect((await cli(sb, [...args, "--json"])).json()).not.toHaveProperty("preparation_hold");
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

describe("profile collections and preparations", () => {
  it("describes preparation scope and stopped runs in the findings command help", async () => {
    const help = await cli(sb, ["kb-order", "reprepare-findings", "--help"]);
    expect(help.stdout).toContain("the preview shows no work plan");
    expect(help.stdout).toContain("matching open reading gaps");
    expect(help.stdout).toContain("unselected groups and the collection, costing extra model calls");
    expect(help.stdout).toContain("If a selected group or collection hit the budget, the run can also retry other budget-stopped groups and the collection.");
    expect(help.stdout).toContain("when resuming a stopped run, preparation can cover the whole collection");
    expect(help.stdout).toContain("stopped reading repair");
    expect(help.stdout).not.toMatch(/preparation of the whole collection|prepare or resume the whole collection/i);
  });

  beforeEach(async () => {
    await profile("court");
    server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
    server.state.requests.length = 0;
  });

  it("distinguishes preview rights from profile rights and confines the draft", async () => {
    const env = { CAVELON_URL: server.url, CAVELON_TOKEN: server.addToken({ kind: "key", tenantIds: [tenant], scopes: ["knowledge_bases.order"] }) };
    const file = path.join(sb.home, "guide.yaml");
    const args = ["kb-order", "guide-preview", crypto.randomUUID(), "guide.yaml", "--json"];
    writeFileSync(file, "settings: {}\nbindings: []\n");
    expect((await cli(sb, args, { env })).json()).toMatchObject({ error: { status: 403, hint: expect.stringContaining("agents.view") } });
    env.CAVELON_TOKEN = server.addToken({ kind: "pat", tenantIds: [tenant], permissions: ["agents.view"] });
    expect((await cli(sb, args, { env })).json()).toMatchObject({ profile: null, profiles: [] });
    writeFileSync(file, "settings: {}\nbindings: []\nprofile: court\n");
    expect((await cli(sb, args, { env })).json()).toMatchObject({ error: { status: 404, hint: expect.stringContaining("settings.manage") } });
    args[3] = "../guide.yaml";
    expect((await cli(sb, args)).json()).toMatchObject({ error: { code: "path_outside_solution" } });
  });

  it("separates standard and effective wording and sends only marked previews as reads", async () => {
    const id = crypto.randomUUID();
    const file = "guide.json";
    const body = JSON.stringify(guideDraft);
    writeFileSync(path.join(sb.home, file), body);
    const preview = ["kb-order", "guide-preview", id, file];
    const api = ["api", guideOperation, "agent_id=" + id, "--body", body, "--json"];
    const agent = { env: { CLAUDECODE: "1" } };
    const result = await cli(sb, preview);
    expect(result.stdout).toContain("Standard tool descriptions");
    expect(result.stdout).toContain(standard.read_document);
    expect(result.stdout).toContain("Effective tool descriptions");
    expect(result.stdout).toContain(effective.read_document);
    for (const args of [[...preview, "--json"], api]) {
      const data = (await cli(sb, args, agent)).json<J>();
      expect(data.descriptions).toEqual(standard);
      expect(data.effective_descriptions).toEqual(effective);
      expect(data).not.toHaveProperty("warnings");
    }
    server.state.kbOrders.release = "bfa7c7ada";
    server.state.requests.length = 0;
    expect((await cli(sb, api, agent)).json()).toMatchObject({ sent: false, needs_person: "terminal" });
    expect((await cli(sb, [...preview, "--json"], agent)).json()).toMatchObject({ error: { code: "operation_for_a_person" } });
    expect(sent("POST", "/api/v1/agents/")).toHaveLength(0);
    const old = (await cli(sb, api)).json<J>();
    expect(old).toMatchObject({ descriptions: standard, warnings: [oldWarning] });
    expect(old).not.toHaveProperty("effective_descriptions");
    // A backport can mark the POST before publishing the richer result.
    server.state.openapiEdit = doc => { doc.paths["/api/v1/agents/{agent_id}/research-guide/preview"].post["x-cavelon-read-only"] = true; };
    try {
      expect((await cli(sb, preview)).stderr).toContain("Binding additions and replacements are not included");
      expect((await cli(sb, [...preview, "--json"])).json()).toMatchObject({ descriptions: standard, warnings: [oldWarning] });
    } finally {
      server.state.openapiEdit = null;
    }
  });

  it("previews the supplied draft, passes the empty card selector and retains an off-page card", async () => {
    const { collection } = seed({ externalRef: "AZ-1", profileSlug: "court" });
    collection.notReadCompletely = [readingGap];
    seed({ externalRef: "AZ-2", profileSlug: "court" });
    const args = ["kb-order", "collections", "court", "--limit", "1", "--card-for"];
    const initial = await cli(sb, [...args, "", "--json"]);
    expect(initial.json()).toMatchObject({ card: { external_ref: "AZ-2", size: "small" } });
    expect((await cli(sb, [...args, "AZ-1", "--json"])).json()).toMatchObject({
      card: { external_ref: "AZ-1", documents: 2, not_read_completely: [readingGap] }, collections: [{ external_ref: "AZ-2" }],
    });
    expect((await cli(sb, [...args, "AZ-1"])).stdout).toContain(readingGap);
    expect((await cli(sb, [...args, "missing"])).stdout).toContain("No collection card returned");
    const id = crypto.randomUUID();
    writeFileSync(path.join(sb.home, "guide.yaml"), "settings: {addition: Check the original}\nbindings: [{key: lookup_index}]\nprofile: court\n");
    const preview = ["kb-order", "guide-preview", id, "guide.yaml"];
    expect((await cli(sb, preview)).stdout).toContain("Orient. Check the original");
    server.state.kbOrders.release = "d3172d898";
    server.state.requests.length = 0;
    for (const command of [preview, [...args, "AZ-1"]]) {
      expect((await cli(sb, [...command, "--json"])).json()).toMatchObject({ error: { code: "operation_unavailable", details: { sent: false } } });
    }
    expect(sent("GET", PROFILES + "/court/collections")).toHaveLength(0);
    expect(sent("POST", "/api/v1/agents/" + id + "/research-guide/preview")).toHaveLength(0);
    expect((await cli(sb, args.slice(0, -1))).code).toBe(0);
  });

  it("keeps totals across local pages and distinguishes open losses from all open findings", async () => {
    seed({ externalRef: "AZ-1", profileSlug: "court" });
    const { collection } = seed({ externalRef: "AZ-2", profileSlug: "court" });
    collection.pages = 12;
    collection.changedSteps = ["reading", "indexes"];
    collection.findings = ["confirmed_loss", "evidence_check"].map((category) => ({ lifecycle: "active", category, judgement: "unjudged" }));
    const profiles = await cli(sb, ["kb-order", "profiles", "--brief"]);
    expect(profiles.stdout).toMatch(/EARLIER\s+FIRST_CHANGED_STEPS\s+OPEN_FINDINGS/);
    expect(profiles.stdout).toMatch(/1\s+reading 1\s+1/);
    const args = ["kb-order", "collections", "court", "--limit", "1"];
    const first = await cli(sb, args);
    expect(first.stdout).toContain(collection.knowledgeBaseId);
    expect(first.stdout).toMatch(/2\s+12\s+older\s+1\s+open 2/);
    expect(first.stdout).toContain("kb-order reprepare court");
    expect(first.stdout).toContain("More: cavelon kb-order collections court --limit 1 --cursor 1");
    expect(first.stdout).not.toContain("AZ-1");
    expect((await cli(sb, [...args, "--cursor", "1", "--json"])).json()).toMatchObject({
      collection_count: 2, documents_total: 4, open_findings: 1, collections: [{ external_ref: "AZ-1" }], next_cursor: null,
    });
    expect(sent("GET", PROFILES + "/court/collections").every((r) => !r.query?.size)).toBe(true);
  });

  it("shows step counts, stops and batch reasons even when the pin matches", async () => {
    const { collection } = seed({ externalRef: "AZ-1", profileSlug: "court" });
    collection.changedSteps = [];
    collection.progress = {
      id: crypto.randomUUID(), status: "stopped", started_at: "2026-12-01T10:00:00Z", first_step: "convert", step: "reading",
      completed_documents_by_step: { convert: 2, reading: 1 }, documents: 2,
      reason: { code: "superseded_by_source_order", message: "New order", count: 0, documents: [] },
    };
    const other = seed({ externalRef: "AZ-2", profileSlug: "court" }).collection;
    other.changedSteps = ["search", "reading"];
    other.batch = {
      id: crypto.randomUUID(), status: "refused",
      reason: { code: "preparation_original_unverifiable", message: "Check originals", count: 2, documents: [] },
    };
    const args = ["kb-order", "preparations", "court"];
    const list = await cli(sb, args);
    expect(list.stdout).toContain("Changed steps: search, reading");
    expect(list.stdout).toContain(`Batch ${other.batch.id} refused`);
    expect(list.stdout).toContain("preparation_original_unverifiable (2 affected documents) Check originals");
    expect((await cli(sb, [...args, "--limit", "1", "--json"])).json()).toMatchObject({
      total: 2, items: [{ external_ref: "AZ-1", progress: { status: "stopped" } }], next_cursor: "1",
    });
    const one = await cli(sb, ["kb-order", "preparation", "AZ-1"]);
    for (const result of [one, list]) {
      expect(result.stdout).toContain("stopped");
      expect(result.stdout).toContain("superseded_by_source_order");
      expect(result.stdout).toContain("convert 2/2, reading 1/2");
      expect(result.stdout).toMatch(/automatically.*older instances.*manual resume/i);
    }
    expect(one.stdout).toMatch(/Changed steps:\s+none/);
    expect(one.stdout).toContain("Pinned.");
    collection.changedSteps = ["search", "reading"];
    collection.progress.status = "running";
    collection.progress.reason = null;
    const running = await cli(sb, ["kb-order", "preparation", "AZ-1"]);
    expect(running.stdout).toContain("preparing: re-preparation is in progress");
    expect(running.stdout).toMatch(/First changed step:\s+search/);
    expect(running.stdout).toMatch(/Changed steps:\s+search, reading/);
    expect(sent("POST", PROFILES)).toHaveLength(0);
  });

  it("passes the affected document cursor to the server and retains refusal details", async () => {
    const { collection } = seed({ externalRef: "AZ-1", profileSlug: "court" });
    const documents = [crypto.randomUUID(), crypto.randomUUID()].sort().map((id, i) => ({ id, name: `file ${i}` }));
    collection.blocker = { code: "preparation_original_unverifiable", documents };
    const args = ["kb-order", "affected-documents", "court", collection.knowledgeBaseId, "--limit", "1", "--json"];
    expect((await cli(sb, args)).json()).toMatchObject({ count: 2, documents: [documents[0]], next_cursor: documents[0]!.id });
    expect((await cli(sb, [...args, "--cursor", documents[0]!.id])).json()).toMatchObject({ count: 2, documents: [documents[1]], next_cursor: null });
    collection.blocker = { code: "source_order_running", documents: [] };
    expect((await cli(sb, args)).json()).toMatchObject({ error: { code: "source_order_running", details: { reason: { code: "source_order_running" } } } });
  });

  it("prints reading timeouts and independent summary and search findings without interpreting their text", async () => {
    const { collection } = seed({ externalRef: "AZ-1", profileSlug: "court" });
    collection.findings = preparationFindings.map(row => finding(row));
    const args = ["kb-order", "findings", "AZ-1"];
    const human = await cli(sb, args);
    const page = (await cli(sb, [...args, "--json"])).json<J>();
    for (const row of preparationFindings) {
      expect(human.stdout).toContain(row.kind);
      expect(human.stdout).toContain(row.summary);
      expect(page.findings).toContainEqual(expect.objectContaining(row));
    }
    for (const row of collection.findings.slice(2)) {
      const filtered = [...args, "--kind", row.kind, "--json"];
      expect((await cli(sb, filtered)).json()).toMatchObject({ total: 1, findings: [{ lifecycle: "active", summary: row.summary }] });
      row.lifecycle = "closed";
      expect((await cli(sb, filtered)).json()).toMatchObject({ total: 0 });
      expect((await cli(sb, [...filtered, "--state", "closed"])).json()).toMatchObject({
        total: 1, findings: [{ lifecycle: "closed", summary: row.summary }],
      });
    }
  });

  it("points to JSON for long summaries and tolerates findings without one", async () => {
    const { collection } = seed({ externalRef: "AZ-1", profileSlug: "court" });
    const summary = "A".repeat(200);
    collection.findings = [finding({ summary }), finding()];
    const args = ["kb-order", "findings", "AZ-1"];
    const human = await cli(sb, args);
    expect(human.stdout).toContain("--json for full summaries");
    expect(human.stdout).not.toContain(summary);
    expect((await cli(sb, [...args, "--json"])).json<J>().findings).toContainEqual(expect.objectContaining({ summary }));
  });

  it("shows a published finding reason without interpreting the summary", async () => {
    const { collection } = seed({ externalRef: "AZ-1", profileSlug: "court" });
    const summary = "A".repeat(200);
    const args = ["kb-order", "findings", "AZ-1"];
    collection.findings = [finding({ summary })];
    expect((await cli(sb, args)).stdout).not.toContain("REASON_CODE");
    const detail = { reason_code: "ingestion_budget_exceeded" };
    collection.findings[0]!.detail = detail;
    const human = await cli(sb, args);
    expect(human.stdout).toContain("REASON_CODE");
    expect(human.stdout).toContain(detail.reason_code);
    expect((await cli(sb, [...args, "--json"])).json()).toMatchObject({ findings: [{ summary, detail }] });
  });

  it("keeps collection counts separate from matches and open losses in both reads", async () => {
    const { collection } = seed({ externalRef: "AZ-1", profileSlug: "court" });
    const first = finding({ judgement: "acknowledged" });
    collection.findings = [first, finding({ kind: "page_map_missing", category: "evidence_check" }),
      finding({ document_id: "doc-2", judgement: "harmless" }), finding({ lifecycle: "closed" })];
    const args = ["kb-order", "findings", "AZ-1"];
    const page = (await cli(sb, [...args, "--json"])).json<J>();
    expect(page).toMatchObject({ total: 3, counts: { open: 2, acknowledged: 1, evidence_check: 1, harmless: 1, closed: 1 } });
    expect(page.findings).toContainEqual({ ...first, state: "acknowledged", counts_as_open: true });
    const query = sent("GET", "/api/v1/knowledge-bases/by-ref/AZ-1/findings")[0]!.query!;
    expect(Object.fromEntries(query)).toEqual({ state: "active", limit: "100" });
    const one = await cli(sb, [...args, "--state", "open", "--kind", first.kind, "--document", "doc-1"]);
    for (const value of [first.id, first.updated_at, "Page 1", "active", "acknowledged", "confirmed_loss", "reading_incomplete",
      "counts.open includes evidence_check", "kb-order judge AZ-1", "kb-order reprepare-findings AZ-1", "open 2"]) expect(one.stdout).toContain(value);
    expect(one.stdout).toMatch(/Total matching:\s+1/);
    expect.soft(one.stdout).toContain("The server sets the scope at acceptance.");
    expect(one.stdout).not.toMatch(/the preview shows no work plan|matching open reading gaps|This can spend tenant model budget/);
    const prep = await cli(sb, ["kb-order", "preparation", "AZ-1", "--include", "findings"]);
    expect(prep.stdout).toMatch(/Collection open_findings:\s+1/);
    expect(prep.stdout).toMatch(/Collection findings:\s+open 2, .*evidence_check 1/);
    expect(prep.stdout).toContain("kb-order judge AZ-1");
    expect(prep.stdout).toContain("collection.findings.open includes evidence_check");
    expect(prep.stdout).toMatch(/OPEN_FINDINGS\ndoc-1 .* 1\ndoc-2 .* 0\n/);
    expect(sent("POST", "/api/v1/knowledge-bases/")).toHaveLength(0);
  });

  it("passes opaque cursors through and keeps the filters in the continuation", async () => {
    const { collection } = seed({ externalRef: "AZ-1", profileSlug: "court" });
    collection.findings = [finding(), finding(), finding({ document_id: "doc-2" })];
    const args = ["kb-order", "findings", "AZ-1", "--state", "all", "--kind", "reading_incomplete", "--document", "doc-1", "--limit", "1"];
    const page = (await cli(sb, [...args, "--json"])).json<J>();
    expect(page).toMatchObject({ total: 2, counts: { open: 3 }, next_cursor: expect.any(String) });
    expect((await cli(sb, args)).stdout).toContain(`More: cavelon ${args.join(" ")} --cursor ${page.next_cursor}`);
    const next = (await cli(sb, [...args, "--cursor", page.next_cursor, "--json"])).json<J>();
    expect(next).toMatchObject({ total: 2, next_cursor: null });
    expect(next.findings[0].id).not.toBe(page.findings[0].id);
    expect((await cli(sb, [...args, "--cursor", "bad", "--json"])).json()).toMatchObject({
      error: { status: 400, details: { reason_code: "finding_cursor_invalid" }, hint: expect.stringContaining("next_cursor") },
    });
  });

  it("checks the live enums before reading and explains a server filter refusal", async () => {
    seed({ externalRef: "AZ-1", profileSlug: "court" });
    const args = ["kb-order", "findings", "AZ-1", "--json"];
    try {
      server.state.openapiEdit = (doc) => {
        delete doc.components.schemas.CollectionFindingOut.properties.kind.enum;
      };
      expect((await cli(sb, args)).json()).toMatchObject({
        error: { code: "operation_unavailable", hint: expect.stringContaining("kb-order preparation AZ-1") },
      });
      server.state.openapiEdit = (doc) => {
        delete doc.components.schemas.CollectionFindingOut.properties.kind.enum;
        delete doc.paths["/api/v1/knowledge-bases/by-ref/{external_ref}/preparation"];
      };
      expect((await cli(sb, args)).json()).toMatchObject({
        error: { code: "operation_unavailable", hint: expect.stringContaining("does not publish preparation information") },
      });
      server.state.openapiEdit = (doc) => {
        const fields = doc.components.schemas.CollectionFindingOut.properties;
        fields.kind.enum = ["new_kind"];
        fields.state.enum = ["unjudged"];
      };
      for (const filter of [["--state", "acknowledged"], ["--kind", "reading_incomplete"]]) {
        expect((await cli(sb, [...args, ...filter])).code).toBe(ExitCode.usage);
      }
      expect(sent("GET", "/api/v1/knowledge-bases/")).toHaveLength(0);
      expect((await cli(sb, [...args, "--kind", "new_kind"])).json()).toMatchObject({
        error: { status: 422, details: { reason_code: "finding_filter_invalid" }, hint: expect.stringContaining("state and kind") },
      });
      server.state.openapiEdit = (doc) => {
        const path = "/api/v1/knowledge-bases/by-ref/{external_ref}/findings";
        const params = doc.paths[path].get.parameters;
        params.find((p: J) => p.name === "state").schema.anyOf[0].enum = ["active"];
      };
      expect((await cli(sb, [...args, "--state", "all"])).code).toBe(ExitCode.usage);
    } finally {
      server.state.openapiEdit = null;
    }
  });

  it("respects reader visibility and explains missing access or disabled orders", async () => {
    const { collection } = seed({ externalRef: "AZ-1", profileSlug: "court" });
    const id = crypto.randomUUID();
    collection.findings = [finding({ stored_document_id: id }), finding({ stored_document_id: crypto.randomUUID() })];
    const read = async (token: string) => (await cli(sb, ["kb-order", "findings", "AZ-1", "--json"],
      { env: { CAVELON_URL: server.url, CAVELON_TOKEN: token } })).json();
    const pat = server.addToken({ kind: "pat", tenantIds: [tenant], permissions: ["knowledge_bases.view"], visibleFindingDocuments: [id] });
    const key = server.addToken({ kind: "key", tenantIds: [tenant], scopes: ["knowledge_bases.order"] });
    expect(await read(pat)).toMatchObject({ total: 1, counts: { open: 1 } });
    expect(await read(key)).toMatchObject({ total: 2, counts: { open: 2 } });
    expect(await read(server.addToken({ kind: "key", tenantIds: [tenant], scopes: ["knowledge_base"] }))).toMatchObject({
      error: { status: 403, hint: expect.stringContaining("knowledge_bases.view (API key scope knowledge_bases.order)") },
    });
    server.state.tenantFlags.set(tenant, new Map());
    expect(await read(key)).toMatchObject({ error: { status: 404, details: { reason_code: "order_resource_disabled" }, hint: expect.stringContaining("operator") } });
  });

  it("rejects invalid path segments, limits, cursors and unpublished evidence before the read", async () => {
    for (const args of [
      ["collections", ".."], ["preparations", "bad/slug"], ["collections", "court", "--cursor", "1e2"],
      ["preparations", "court", "--limit", "101"], ["affected-documents", "court", "."],
      ["affected-documents", "court", crypto.randomUUID(), "--cursor", "2"], ["preparation", ".."],
      ["preparation", "AZ-1", "--cursor", "x".repeat(121)],
      ["findings", ".."], ["findings", "AZ-1", "--limit", "501"], ["findings", "AZ-1", "--limit", "0"],
      ["findings", "AZ-1", "--document", "x".repeat(201)], ["findings", "AZ-1", "--cursor", "x".repeat(4097)],
    ]) expect((await cli(sb, ["kb-order", ...args])).code, args.join(" ")).toBe(ExitCode.usage);
    const bad = await cli(sb, ["kb-order", "preparation", "AZ-1", "--include", "documents", "--include", "bad", "--json"]);
    expect(bad.json()).toMatchObject({ error: { code: "operation_unavailable", details: { sent: false } } });
    expect(sent("GET", "/api/v1/knowledge-bases/")).toHaveLength(0);
  });

  it("declines the four M5 reads on M1 without suggesting a missing preparation route", async () => {
    server.state.kbOrders.release = "m1";
    for (const args of [["collections", "court"], ["preparations", "court"], ["affected-documents", "court", crypto.randomUUID()], ["findings", "AZ-1"]]) {
      const { error } = (await cli(sb, ["kb-order", ...args, "--json"])).json<J>();
      expect(error).toMatchObject({ code: "operation_unavailable", details: { sent: false } });
      expect(error.hint).toContain("does not publish preparation information by external reference through its API");
      expect(error.hint).not.toContain("kb-order preparation");
    }
    expect(sent("GET", "/api/v1/knowledge-bases/")).toHaveLength(0);
  });

  it("keeps the reference read on M4 and declines extra routes and findings before sending", async () => {
    server.state.kbOrders.release = "m4";
    seed({ externalRef: "AZ-1", profileSlug: "court" });
    for (const args of [["collections"], ["preparations"], ["affected-documents", crypto.randomUUID()]]) {
      const result = await cli(sb, ["kb-order", args[0]!, "court", ...args.slice(1), "--json"]);
      expect(result.json()).toMatchObject({ error: { code: "operation_unavailable", hint: expect.stringContaining("kb-order preparation <external-ref>") } });
    }
    const refused = await cli(sb, ["kb-order", "preparation", "AZ-1", "--include", "findings", "--json"]);
    expect((await cli(sb, ["kb-order", "findings", "AZ-1", "--json"])).json()).toMatchObject({
      error: { code: "operation_unavailable", hint: expect.stringContaining("kb-order preparation"), details: { sent: false } },
    });
    expect(refused.json()).toMatchObject({ error: { code: "operation_unavailable", message: expect.stringContaining("documents, indexes") } });
    expect(sent("GET", "/api/v1/knowledge-bases/")).toHaveLength(0);
    expect((await cli(sb, ["kb-order", "preparation", "AZ-1"])).stdout).toContain("Pin unknown.");
  });

  it("explains the required permission on 403 and distinguishes a disabled tenant", async () => {
    const reader = server.addToken({ kind: "key", tenantIds: [tenant], scopes: ["knowledge_bases.order"] });
    const env = { CAVELON_URL: server.url, CAVELON_TOKEN: reader };
    const result = await cli(sb, ["kb-order", "collections", "court", "--json"], { env });
    expect(result.json()).toMatchObject({ error: { status: 403, hint: expect.stringContaining("settings.manage (API key scope admin)") } });
    server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", false]]));
    const disabled = await cli(sb, ["kb-order", "preparation", "AZ-1", "--json"], { env });
    expect(disabled.json()).toMatchObject({ error: { status: 404, details: { reason_code: "order_resource_disabled" }, hint: expect.stringContaining("operator") } });
  });
});

describe("over MCP", () => {
  it("reports an incomplete order and shows stored-part details from findings", async () => {
    server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
    const ref = "AZ-1";
    const { order, collection } = seed({ externalRef: ref, profileSlug: "court", state: "incomplete" });
    Object.assign(order.items[1]!, { outcome: "failed", detail: "indexing stopped" });
    const part = crypto.randomUUID();
    const summary = "2 of 4 stored parts could not be indexed (conversion failed)";
    const lost = finding({
      document_id: "doc-2", kind: "item_unavailable", short_place: "2 of 4 stored parts",
      summary,
      counts: { parts_failed: 2, parts_total: 4 }, place: { stored_parts: [part] },
    });
    const metadata = finding({
      document_id: "doc-2", kind: "metadata_incomplete", short_place: `stored part ${part}`,
      counts: { failed: 1 }, place: { stored_part: part },
    });
    collection.findings = [lost, metadata];
    const mcp = createMcpServer({
      stdout: { write: () => true }, stderr: { write: () => true },
      stdin: Readable.from([]) as unknown as InStream, env: sb.env, cwd: sb.home,
      now: () => new Date(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    }, COMMANDS);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = askingClient();
    await mcp.connect(serverSide);
    await client.connect(clientSide);
    try {
      for (const [command, options, args] of [
        ["status", [ref], { external_ref: ref }],
        ["order", [order.id], { order: order.id }],
        ["findings", [ref], { external_ref: ref }],
      ] as const) {
        const words = ["kb-order", command, ...options];
        const plain = await cli(sb, words);
        const json = await cli(sb, [...words, "--json"]);
        expect(plain.code, plain.stderr).toBe(0);
        expect(json.code, json.stdout).toBe(0);
        const mcpResult = await client.callTool({ name: `kb_order_${command}`, arguments: args });
        expect(mcpResult.isError).not.toBe(true);
        const data = json.json<J>();
        expect(JSON.parse((mcpResult.content as Array<{ text: string }>)[0]!.text)).toEqual(data);
        if (command === "findings") {
          expect(plain.stdout).toContain(summary);
          expect(plain.stdout).toContain(metadata.short_place);
          expect(data.findings).toEqual(expect.arrayContaining([expect.objectContaining(lost), expect.objectContaining(metadata)]));
        } else {
          expect(plain.stdout).toMatch(/State:\s+incomplete/);
          expect(plain.stdout).toContain("conversion_failed");
          expect(plain.stdout).not.toContain(lost.short_place);
          expect(command === "order" ? data.report : data).toMatchObject({
            state: "incomplete", chat_ready: true,
            failed_items: [{ ordnungsnummer: "2", document_id: "doc-2", reason: "conversion_failed", permanent: true }],
          });
        }
      }
    } finally { await client.close(); }
  });

  it("offers read-only tools whose hints name tools, and confines the snapshot to the solution folder", async () => {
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
        "kb_order_affected_documents",
        "kb_order_binding",
        "kb_order_collections",
        "kb_order_findings",
        "kb_order_guide_preview",
        "kb_order_order",
        "kb_order_orders",
        "kb_order_preparation",
        "kb_order_preparations",
        "kb_order_profiles",
        "kb_order_settings",
        "kb_order_status",
      ]);
      expect((await client.listTools()).tools.find(t => t.name === "kb_order_profile")?.annotations)
        .toMatchObject({ readOnlyHint: false, destructiveHint: true });
      for (const tool of tools) expect(tool.annotations, tool.name).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      const body = async (name: string, args: Record<string, unknown>) =>
        JSON.parse(((await client.callTool({ name, arguments: args })).content as Array<{ text: string }>)[0]!.text) as J;
      expect(await body("explain", { code: "order_resource_disabled" })).toMatchObject({
        message: expect.stringMatching(/reference.*or.*tenant/i),
        hint: expect.stringMatching(/check.*reference.*then.*tenant/i),
      });
      expect(await body("kb_order_profiles", {})).toMatchObject({ items: [{ slug: "court", access_mode: "tenant" }] });
      server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
      const { collection } = seed({ externalRef: "AZ-1", profileSlug: "court" });
      collection.preparationHold = { code: "ingestion_budget_exceeded", affected_documents: 0 };
      const status = () => body("kb_order_status", { external_ref: "AZ-1" });
      expect(await status()).toMatchObject({ preparation_hold: collection.preparationHold });
      collection.changedSteps = ["reading"];
      collection.notReadCompletely = [readingGap];
      const args = { slug: "court", knowledge_base_id: collection.knowledgeBaseId };
      expect(await body("kb_order_collections", { slug: "court" })).toMatchObject({ collections: [{ profile_comparison: "older" }] });
      expect(await body("kb_order_collections", { slug: "court", card_for: "AZ-1" })).toMatchObject({
        card: { documents: 2, not_read_completely: [readingGap] },
      });
      writeFileSync(path.join(sb.home, "guide.json"), JSON.stringify(guideDraft));
      const guide = { agent_id: crypto.randomUUID(), file: "guide.json" };
      const api = { operation: guideOperation, params: ["agent_id=" + guide.agent_id], body: JSON.stringify(guideDraft) };
      for (const result of [await body("kb_order_guide_preview", guide), await body("api", api)]) {
        expect(result).toMatchObject({ profile: "court", guide: "Check originals", descriptions: standard });
        expect(result.effective_descriptions).toEqual(effective);
      }
      expect(client.asked).toEqual([]);
      server.state.kbOrders.release = "bfa7c7ada";
      expect(await status()).not.toHaveProperty("preparation_hold");
      server.state.requests.length = 0;
      expect(await body("kb_order_guide_preview", guide)).toMatchObject({ error: { code: "operation_for_a_person" } });
      const gate = await body("api", api);
      expect(gate).toMatchObject({ sent: false, needs_person: "client" });
      expect(sent("POST", "/api/v1/agents/")).toHaveLength(0);
      const old = await body("api", { ...api, confirm: gate.confirm_token });
      expect(client.asked).toHaveLength(1);
      expect(old).toMatchObject({ descriptions: standard, warnings: [oldWarning] });
      expect(old).not.toHaveProperty("effective_descriptions");
      server.state.kbOrders.release = "d3172d898";
      expect(await body("kb_order_guide_preview", guide)).toMatchObject({ error: { code: "operation_unavailable" } });
      expect(await body("kb_order_collections", { slug: "court", card_for: "" })).toMatchObject({ error: { code: "operation_unavailable" } });
      server.state.kbOrders.release = "main";
      expect(await body("kb_order_preparations", { slug: "court" })).toMatchObject({ items: [{ changed_steps: ["reading"] }] });
      expect(await body("kb_order_affected_documents", args)).toMatchObject({ count: 0, documents: [] });
      const ref = { external_ref: "AZ-1", include: ["findings"] };
      expect(await body("kb_order_preparation", ref)).toMatchObject({ collection: { findings: { open: 0 } } });
      collection.findings = [finding(), finding(), finding({ judgement: "harmless" })];
      const filters = { external_ref: "AZ-1", state: "open", kind: "reading_incomplete", document: "doc-1", limit: "1" };
      const page = await body("kb_order_findings", filters);
      expect(page).toMatchObject({ total: 2, counts: { open: 2, harmless: 1 }, next_cursor: expect.any(String) });
      expect(await body("kb_order_findings", { ...filters, cursor: page.next_cursor })).toMatchObject({ total: 2, next_cursor: null });
      collection.findings = preparationFindings.map((row, i) => finding({ ...row, lifecycle: i < 2 ? "active" : "closed" }));
      for (const [i, row] of preparationFindings.entries()) {
        const lifecycle = i < 2 ? "active" : "closed";
        expect(await body("kb_order_findings", { external_ref: "AZ-1", kind: row.kind, state: lifecycle })).toMatchObject({
          total: 1, findings: [{ ...row, lifecycle }],
        });
      }
      server.state.kbOrders.release = "m4";
      expect(await body("kb_order_findings", filters)).toMatchObject({
        error: { code: "operation_unavailable", hint: expect.stringContaining("kb_order_preparation") },
      });
      expect(await body("kb_order_collections", { slug: "court" })).toMatchObject({
        error: { code: "operation_unavailable", hint: expect.stringContaining("kb_order_preparation") },
      });
      expect(await body("kb_order_preparation", ref)).toMatchObject({ error: { code: "operation_unavailable" } });
      expect(await body("kb_order_preparation", { external_ref: "AZ-1" })).toMatchObject({ external_ref: "AZ-1" });
      server.state.kbOrders.release = "m1";
      for (const [name, params] of [
        ["kb_order_collections", { slug: "court" }], ["kb_order_preparations", { slug: "court" }],
        ["kb_order_affected_documents", args], ["kb_order_findings", filters],
      ] as const) {
        const { error } = await body(name, params);
        expect(error).toMatchObject({ code: "operation_unavailable", details: { sent: false } });
        expect(error.hint).toContain("does not publish preparation information");
        expect(error.hint).not.toMatch(/kb[_-]order[ _]preparation/);
      }
      expect((await body("kb_order_profile", { slug: "missing" })).error.hint).toMatch(/kb_order_profiles/);
      expect((await body("kb_order_profile", { slug: "court", output: "../court.yaml" })).error).toMatchObject({ code: "path_outside_solution" });
    } finally {
      await client.close();
    }
  });
});
