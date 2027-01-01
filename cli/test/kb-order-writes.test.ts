import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { COMMANDS } from "../src/commands/index.js";
import { renamesFrom } from "../src/commands/kb-order-writes.js";
import type { InStream } from "../src/io.js";
import { createMcpServer } from "../src/mcp.js";
import { codedBody, kbOrderProfileSchema, kbOrderState, reasonFor, seedKbOrder } from "./fake-kb-orders.js";
import { CONTRACTS, startFakeServer, type FakeServer } from "./fake-server.js";
import { changeCommand } from "./change-command.js";
import { askingClient, cli, login, sandbox, type Sandbox } from "./helpers.js";

/**
 * The changing `kb-order` commands against the fake instance: each previews
 * (with the instance's dry_run where it offers it), changes only when
 * confirmed, and on an older instance never sends what it does not know.
 */

type J = Record<string, any>;

let server: FakeServer;
let unavailablePath: string | undefined;
// The catalog has the general 503 hint. The findings-specific message is published in the guide.
const guide = readFileSync(path.join(CONTRACTS, "docs/reference__kb-management-api.md"), "utf8");
const unavailableMessage = /service_unavailable` and the message\s+“([^”]+)”/.exec(guide)![1]!;
let acceptFindingPreparation: (() => J) | undefined;
let beforePreparationRead: (() => void) | undefined;
let refuseNewStep = false;
let duringSave: (() => void) | undefined;
let sb: Sandbox;
let tenant: string;
let admin: string;
let tenants = 0;

const PROFILES = "/api/v1/knowledge-bases/order-profiles";
const SETTINGS = "/api/v1/knowledge-bases/order-settings";
const ORDERS = "/api/v1/knowledge-bases/orders";
const PERMISSIONS = ["harnesses.manage", "knowledge_bases.manage", "knowledge_bases.view", "settings.manage", "settings.view"];
const AGENT_QUOTA_MESSAGE = "This tenant has reached its agent quota (1 of 1 in use; adding the step 'reading' requires 1 more agent). Raise the tenant limit before adding the step.";

beforeAll(async () => {
  server = await startFakeServer(request => {
    if (request.path === unavailablePath) {
      const { code, http_status } = kbOrderProfileSchema("main")["x-reason-codes"].service_unavailable;
      const message = unavailableMessage;
      return { status: http_status[0], body: { ...codedBody(code, message), error: { code, message, reason_code: code } } };
    }
    if (request.method === "PUT" && request.path === `${PROFILES}/court/document`) duringSave?.();
    if (request.method === "GET" && request.path === PROFILES + "/court/preparations") beforePreparationRead?.();
    if (acceptFindingPreparation && request.method === "POST" && request.path === findingsPath + "/judge") {
      return { status: 202, body: acceptFindingPreparation() };
    }
    if (refuseNewStep && request.method === "PUT" && request.path === `${PROFILES}/court/document` &&
        (request.body as J)?.profile?.reading?.enabled === true) {
      const code = "tenant_capacity_exhausted";
      const message = AGENT_QUOTA_MESSAGE;
      return { status: 409, body: { error: { code, message, reason_code: code } } };
    }
  });
});
afterAll(() => server.close());

beforeEach(async () => {
  unavailablePath = undefined;
  acceptFindingPreparation = undefined;
  beforePreparationRead = undefined;
  refuseNewStep = false;
  duringSave = undefined;
  server.state.kbOrders = kbOrderState();
  server.state.catalogWithout = [];
  server.state.catalogCodes = [];
  server.state.serveOpenapi = true;
  server.state.interruptions = [];
  server.state.openapiEdit = null;
  tenant = server.addTenant(`kb-order-write-${++tenants}`);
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

async function profile(slug: string, options: { columns?: boolean; access?: J } = {}): Promise<J> {
  const created = await call("POST", PROFILES, { slug, name: `Profile ${slug}`, access: options.access ?? { mode: "tenant" } });
  if (!options.columns) return created;
  const document = structuredClone(created.profile);
  document.metadata.columns = [{ name: "court", type: "string" }];
  return call("PUT", `${PROFILES}/${slug}/document`, { version: created.version, profile: document });
}

const sent = (method: string, prefix: string) => server.state.requests.filter((r) => r.method === method && r.path.startsWith(prefix));
const dryRuns = () => server.state.requests.filter((r) => r.query?.get("dry_run") === "true");
const run = async (args: string[], env?: Record<string, string>) => cli(sb, [...args, "--json"], env ? { env: { ...sb.env, ...env } } : undefined);

/** A snapshot written by `kb-order profile --output`, edited as a person would, keeping the kit's marker line. */
async function snapshot(slug: string, edit: (doc: J) => void): Promise<string> {
  const file = `kb-orders/${slug}.yaml`;
  mkdirSync(path.join(sb.home, "kb-orders"), { recursive: true });
  const written = await cli(sb, ["kb-order", "profile", slug, "--output", file]);
  expect(written.code, written.stderr).toBe(0);
  const full = path.join(sb.home, file);
  const content = readFileSync(full, "utf8");
  const marker = content.split("\n")[0]!;
  const doc = parse(content) as J;
  edit(doc);
  writeFileSync(full, `${marker}\n${stringify(doc)}`);
  return file;
}

async function listExample(release: "main" | "m5" | "m4") {
  server.state.kbOrders.release = release;
  await profile("court");
  server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
  const { collection } = seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, externalRef: "AZ-1", profileSlug: "court" });
  if (release !== "m4") collection.changedSteps = [];
  const empty = { entries: 0, verified_entries: 0, unverified_entries: 0, latest_entry_at: null };
  collection.indexLists = [
    { name: "dates", defined_in_schema: true, ...empty,
      ...(release === "main" && { source: "record", source_reason: "list_not_selected", counts_source: "reading_index" }) },
    { name: "missing", defined_in_schema: false, ...empty, ...(release === "main" && { counts_source: "reading_index" }) },
  ];
  const file = await snapshot("court", doc => {
    const reading = doc.profile.reading;
    Object.assign(reading, { enabled: true, model: "gpt-test", instruction: "Read dates.", lists_read: ["dates"] });
    reading.lists.push({ ...reading.lists[0], name: "dates", catch_all: false, reading_only: false });
  });
  return { file, collection };
}

it.each(["main", "m5", "m4"] as const)("shows only published producers, warnings and index count sources on %s", async release => {
  const { file } = await listExample(release);
  const read = await cli(sb, ["kb-order", "profile", "court"]);
  const create = await cli(sb, ["kb-order", "profile", "create", "new", "--access", "tenant"]);
  const save = ["kb-order", "profile", "save", "court", file];
  const preview = await cli(sb, save);
  const indexes = await cli(sb, ["kb-order", "preparation", "AZ-1", "--include", "indexes"]);
  for (const result of [read, create, preview, indexes]) expect(result.code, result.stderr).toBe(0);
  expect(preview.stdout).toContain("Preparation steps changed: reading");
  expect(indexes.stdout).toContain("dates");
  if (release === "main") {
    for (const result of [read, create]) expect(result.stdout).toContain("List key_statements: none (reading_disabled)");
    expect(preview.stdout).toContain("List key_statements: none (list_not_selected)");
    expect(preview.stdout).toContain("List dates: reading");
    expect(preview.stdout).not.toContain("reading_disabled");
    for (const result of [read, create, preview]) {
      expect(result.stdout).toContain("Profile warning: profile_list_without_producer: key_statements: This list has no step that fills it.");
    }
    expect(indexes.stdout).toMatch(/dates\s+record\s+list_not_selected\s+reading_index\s+0/);
    expect(indexes.stdout).toMatch(/missing\s+reading_index\s+0/);
    const json = (await run(save)).json<J>();
    expect(json).not.toHaveProperty("limits");
    expect(json.warnings).toHaveLength(1);
    expect(sent("PUT", PROFILES).at(-1)!.body).not.toHaveProperty("limits");
  } else {
    for (const result of [read, create, preview]) expect(result.stdout).not.toMatch(/List key_statements:|List dates:|Profile warning:/);
    expect(indexes.stdout).not.toMatch(/SOURCE|reading_index/);
  }
});

async function pointerSnapshot() {
  const created = await profile("court");
  Object.assign(created.profile.reading, { enabled: true, model: "gpt-test", instruction: "Read dates." });
  await call("PUT", `${PROFILES}/court/document`, { version: created.version, profile: created.profile });
  return snapshot("court", doc => { doc.profile.reading.search_pointers = true; });
}

it("rejects a non-boolean pointer switch against the instance profile schema", async () => {
  await profile("court");
  const file = await snapshot("court", doc => { doc.profile.reading.search_pointers = "true"; });
  const result = await run(["kb-order", "profile", "save", "court", file]);
  expect(result.json()).toMatchObject({ error: { code: "profile_schema_invalid",
    message: expect.stringContaining("profile.reading.search_pointers: must be boolean") } });
  expect(sent("PUT", PROFILES)).toHaveLength(0);
});

it("previews and saves the local reading pointer switch as an index change", async () => {
  const file = await pointerSnapshot();
  server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
  const { collection } = seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, externalRef: "PTR", profileSlug: "court" });
  collection.changedSteps = [];
  const read = ["kb-order", "profile", "court"];
  expect((await cli(sb, read)).stdout).toContain("reading.search_pointers=false");
  const save = ["kb-order", "profile", "save", "court", file];
  const preview = await cli(sb, save);
  expect(preview.stdout).toContain("reading.search_pointers=true");
  expect(preview.stdout).toContain("retained reading");
  const saved = await run([...save, "--confirm"]);
  expect(saved.json()).toMatchObject({ sent: true, search_pointers: { previous: false, requested: true, packaged: false },
    impact: { changed_steps: ["indexes"] } });
  expect((await run(read)).json<J>().profile.reading.search_pointers).toBe(true);
  // The fake restores a cloned state after a dry run.
  const pinned = server.state.kbOrders.collections.find(c => c.externalRef === "PTR")!;
  expect(pinned.changedSteps).toEqual(["indexes"]);
  pinned.progress = { id: "run", status: "stopped", step: "indexes", first_step: "indexes", documents: 2,
    search_pointers: { complete: false, kinds: { document: { enumerated: 2, stored: 1, failed: 1, left_out: {} } } } };
  const report = await cli(sb, ["kb-order", "preparation", "PTR"]);
  expect(report.stdout, report.stderr).toContain("Reading pointers: incomplete, document 1/2 stored, 1 failed");
  await snapshot("court", doc => { delete doc.profile.reading.search_pointers; });
  expect((await run(save)).json()).toMatchObject({ changed_parts: [], impact: { changed_steps: [] } });
  await snapshot("court", doc => { doc.profile.reading.search_pointers = false; });
  expect((await run([...save, "--confirm"])).json()).toMatchObject({ impact: { changed_steps: ["indexes"] } });
  expect((await run(read)).json<J>().profile.reading).not.toHaveProperty("search_pointers");
});

it.each(["238f049ae", "m5", "m4", "m2"] as const)("refuses reading pointers before sending a save on %s", async release => {
  server.state.kbOrders.release = release;
  const file = await pointerSnapshot();
  server.state.requests.length = 0;
  const preview = await run(["kb-order", "profile", "save", "court", file]);
  expect(preview.json()).toMatchObject({ error: { code: "profile_schema_invalid", message: expect.stringContaining("does not publish reading.search_pointers") } });
  expect(sent("PUT", PROFILES)).toHaveLength(0);
});

describe("kb-order profile create", () => {
  const copy = ["kb-order", "profile", "create", "manuals", "--access", "tenant", "--copy-of", "source"];

  it("previews with the instance's dry_run, then creates once with an Idempotency-Key", async () => {
    const preview = await run(["kb-order", "profile", "create", "manuals", "--access", "tenant"]);
    expect(preview.code, preview.stderr).toBe(0);
    expect(preview.json()).toMatchObject({ slug: "manuals", changed: false, sent: false, preview: "instance", next_command: changeCommand("kb-order profile create manuals --access tenant") });
    expect(dryRuns().map((r) => [r.method, r.path])).toEqual([["POST", PROFILES]]);
    expect(server.state.kbOrders.profiles.size).toBe(0);
    const text = await cli(sb, ["kb-order", "profile", "create", "manuals", "--access", "tenant"]);
    expect(text.stdout).toContain("It starts with the catch-all reading list key_statements");
    expect(text.stdout).toMatch(/Nothing was changed\. Create it with: [^\n]+cavelon kb-order profile create manuals --access tenant[^\n]*--confirm [0-9a-f]{12}/);

    server.state.requests.length = 0;
    const created = await run(["kb-order", "profile", "create", "manuals", "--access", "tenant", "--confirm"]);
    expect(created.code, created.stderr).toBe(0);
    expect(created.json()).toMatchObject({ slug: "manuals", created: true, replayed: false, changed: true, idempotency_key: expect.any(String) });
    const posts = sent("POST", PROFILES);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.headers["idempotency-key"]).toBe(created.json<J>().idempotency_key);
    expect(posts[0]!.body).toEqual({ slug: "manuals", name: "manuals", access: { mode: "tenant" } });
    expect(created.json<J>().profile.condensing.enabled).toBe(false);
  });

  it("reads the source once and keeps the preview version and key through confirmation and replay", async () => {
    const { version } = await profile("source");
    server.state.requests.length = 0;
    const preview = (await run(copy)).json<J>();
    const key = preview.idempotency_key;
    expect(preview).toMatchObject({ copy_of_version: version, idempotency_key: expect.any(String) });
    expect(preview.next_command).toContain("--copy-of source");
    expect(preview.next_command).toContain(`--copy-of-version ${version} --idempotency-key ${key}`);
    const args = [...copy, "--copy-of-version", version, "--idempotency-key", key, "--confirm"];
    expect((await run(args)).json()).toMatchObject({ created: true, copy_of_version: version, idempotency_key: key });
    const source = [...server.state.kbOrders.profiles.values()].find((item) => item.slug === "source")!;
    source.body.condensing = { levels: true };
    expect((await run(args)).json()).toMatchObject({ changed: false, replayed: true, copy_of_version: version, idempotency_key: key });
    expect(sent("GET", `${PROFILES}/source/document`)).toHaveLength(1);
    const posts = sent("POST", PROFILES);
    expect(posts.map((r) => r.query?.get("dry_run") === "true")).toEqual([true, true, false, true, false]);
    for (const post of posts) {
      expect(post.body).toMatchObject({ copy_of: "source", copy_of_version: version });
      expect(post.headers["idempotency-key"]).toBe(key);
    }
  });

  it("returns both retry arguments after a lost create response", async () => {
    const { version } = await profile("source");
    server.state.interruptions = [{ method: "POST", path: /\/order-profiles$/, mode: "cut", skip: 1 }];
    const lost = await run([...copy, "--confirm"]);
    expect(lost.code, lost.stderr).toBe(8);
    const { hint, details } = lost.json<J>().error;
    expect(details).toMatchObject({ copy_of_version: version, idempotency_key: expect.any(String) });
    expect(hint).toContain(`--idempotency-key ${details.idempotency_key} --copy-of-version ${version}`);
    server.state.interruptions = [];
    const replay = await run([...copy, "--idempotency-key", details.idempotency_key, "--copy-of-version", version, "--confirm"]);
    expect(replay.json()).toMatchObject({ changed: false, replayed: true });
  });

  it("rejects orphaned and blank versions locally and sends a requested version unchanged", async () => {
    await profile("source");
    server.state.requests.length = 0;
    expect((await run([...copy.slice(0, -2), "--copy-of-version", "old", "--confirm"])).code).toBe(2);
    expect((await run([...copy, "--copy-of-version", " "])).code).toBe(2);
    expect(sent("POST", PROFILES)).toHaveLength(0);
    for (const flags of [[], ["--confirm"]]) {
      const stale = await run([...copy, "--copy-of-version", "old", ...flags]);
      expect(stale.code).toBe(4);
      expect(stale.json<J>().error).toMatchObject({
        status: 409, code: "profile_conflict", details: { reason_code: "profile_copy_source_version_conflict" },
        message: expect.stringContaining("source profile has changed"), hint: expect.stringContaining("new copy preview"),
      });
    }
    expect(sent("GET", `${PROFILES}/source/document`)).toHaveLength(0);
    expect(sent("POST", PROFILES)).toEqual(dryRuns());
    expect(dryRuns().map((r) => r.body)).toEqual(Array(2).fill(expect.objectContaining({ copy_of_version: "old" })));
    expect(server.state.kbOrders.profiles.size).toBe(1);
  });

  it("uses the profile schema's copy reason when OpenAPI is unavailable", async () => {
    const { version } = await profile("source");
    server.state.serveOpenapi = false;
    expect((await run(copy)).json()).toMatchObject({ copy_of_version: version });
    expect(sent("GET", `${PROFILES}/schema`)).toHaveLength(1);
    expect(dryRuns()[0]!.body).toMatchObject({ copy_of_version: version });
  });

  it("warns on M4 and never downgrades an explicit version", async () => {
    server.state.kbOrders.release = "m4";
    const { version } = await profile("source");
    server.state.requests.length = 0;
    const refused = await run([...copy, "--copy-of-version", version, "--confirm"]);
    expect(refused.json<J>().error).toMatchObject({ code: "operation_unavailable", details: { field: "copy_of_version", sent: false } });
    expect(sent("POST", PROFILES)).toHaveLength(0);
    const preview = await cli(sb, copy);
    expect(preview.stderr).toContain("does not check the source profile version");
    const created = (await run([...copy, "--confirm"])).json<J>();
    expect(created).toMatchObject({ created: true, warnings: expect.arrayContaining([expect.stringContaining("does not check the source profile version")]) });
    for (const post of sent("POST", PROFILES)) expect(post.body).not.toHaveProperty("copy_of_version");
  });

  it.each(["m4", "m5"] as const)("checks for upper summaries again on confirmation on %s", async (release) => {
    server.state.kbOrders.release = release;
    await profile("source");
    const key = "0b0e8d8e-6b39-4d1c-9a4b-6c1f3a2f9e10";
    const args = [...copy, "--idempotency-key", key];
    const source = () => [...server.state.kbOrders.profiles.values()].find((item) => item.slug === "source")!;
    expect((await run(args)).json()).toMatchObject({ preview: "instance", changed: false });

    source().body.condensing = { levels: true };
    server.state.requests.length = 0;
    for (const flags of [[], ["--confirm"]]) {
      const result = await run([...args, ...flags]);
      expect(result.code, result.stderr).toBe(2);
      expect(result.json<J>().error).toMatchObject({ message: expect.stringContaining("group and collection summaries enabled") });
    }
    expect(sent("POST", PROFILES)).toEqual(dryRuns());

    source().body.condensing.levels = false;
    const created = await run([...args, "--confirm"]);
    expect(created.code, created.stderr).toBe(0);
    expect(created.json()).toMatchObject({ created: true, profile: { condensing: { levels: false } } });

    source().body.condensing.levels = true;
    const version = created.json<J>().copy_of_version;
    const replay = await run([...args, ...(version ? ["--copy-of-version", version] : []), "--confirm"]);
    expect(replay.code, replay.stderr).toBe(0);
    expect(replay.json()).toMatchObject({ changed: false, replayed: true });
  });

  it("returns the earlier result for a repeated Idempotency-Key and creates nothing again", async () => {
    const key = "0b0e8d8e-6b39-4d1c-9a4b-6c1f3a2f9e10";
    const args = ["kb-order", "profile", "create", "manuals", "--access", "groups", "--groups", "judges,clerks", "--idempotency-key", key, "--confirm"];
    expect((await run(args)).json()).toMatchObject({ created: true, idempotency_key: key });
    const again = await run(args);
    expect(again.code, again.stderr).toBe(0);
    expect(again.json()).toMatchObject({ created: false, replayed: true, changed: false });
    const preview = await cli(sb, args.slice(0, -1));
    expect(preview.stdout).toContain("This Idempotency-Key created it before");
  });

  it("needs a chosen access before anything is sent", async () => {
    for (const args of [[], ["--access", "everyone"], ["--access", "groups"], ["--access", "tenant", "--groups", "a"]]) {
      const result = await run(["kb-order", "profile", "create", "manuals", ...args]);
      expect(result.code, args.join(" ")).toBe(2);
    }
    expect((await run(["kb-order", "profile", "create", "-bad", "--access", "tenant"])).code).toBe(2);
    expect(server.state.requests.filter((r) => r.path.startsWith(PROFILES))).toEqual([]);
  });

  it("on an instance without dry_run previews locally and never sends dry_run", async () => {
    server.state.kbOrders.release = "m2";
    const preview = await run(["kb-order", "profile", "create", "manuals", "--access", "tenant"]);
    expect(preview.code, preview.stderr).toBe(0);
    expect(preview.json()).toMatchObject({ preview: "local", plan: null, sent: false });
    expect(server.state.requests.filter((r) => r.path.startsWith(PROFILES))).toEqual([]);
    const created = await run(["kb-order", "profile", "create", "manuals", "--access", "tenant", "--confirm"]);
    expect(created.code, created.stderr).toBe(0);
    expect(created.json<J>().idempotency_key).toBeUndefined();
    expect(sent("POST", PROFILES)[0]!.headers["idempotency-key"]).toBeUndefined();
    expect(dryRuns()).toEqual([]);
  });
});

describe("kb-order profile save", () => {
  it.skipIf(process.platform === "win32")("reads a YAML profile behind a JSON link as YAML", async () => {
    await profile("court");
    const file = await snapshot("court", doc => { doc.profile.fetch.max_file_mb = 11; });
    symlinkSync(file, path.join(sb.home, "draft.json"));
    const saved = await run(["kb-order", "profile", "save", "court", "draft.json", "--confirm"]);
    expect(saved.code, saved.stdout).toBe(0);
    expect(readFileSync(path.join(sb.home, file), "utf8")).toMatch(/^# cavelon:/);
  });

  it.skipIf(process.platform === "win32")("uses the profile link target's format for reading and updating snapshots", async () => {
    await profile("court");
    const target = path.join(sb.home, "court.json");
    expect((await run(["kb-order", "profile", "court", "--output", "court.json"])).code).toBe(0);
    const doc = JSON.parse(readFileSync(target, "utf8"));
    doc.profile.fetch.max_file_mb = 11;
    writeFileSync(target, JSON.stringify(doc));
    symlinkSync("court.json", path.join(sb.home, "draft.yaml"));
    const save = ["kb-order", "profile", "save", "court"];
    const saved = await run([...save, "draft.yaml", "--confirm"]);
    expect(saved.json()).toMatchObject({ sent: true, file_updated: true });
    expect(JSON.parse(readFileSync(target, "utf8")).version).toBe(saved.json<J>().version);
    for (const file of ["court.json", "draft.yaml"]) expect((await run([...save, file])).code).toBe(0);
  });

  for (const change of ["yaml", "json", "delete", "redirect"]) {
    it.skipIf(change === "redirect" && process.platform === "win32")(`preserves a concurrent snapshot change (${change}) after saving the profile`, async () => {
      const before = await profile("court");
      const file = change === "json" ? "court.json" : "court.yaml";
      const full = path.join(sb.home, file);
      expect((await run(["kb-order", "profile", "court", "--output", file])).code).toBe(0);
      const original = readFileSync(full, "utf8");
      const doc = parse(original) as J;
      doc.profile.fetch.max_file_mb = 11;
      const edited = change === "json" ? JSON.stringify(doc) : `${original.split("\n")[0]}\n${stringify(doc)}`;
      writeFileSync(full, edited);
      const next = change === "json" ? edited.replace('"max_file_mb":11', '"max_file_mb":13') : `${edited}# Local note\n`;
      duringSave = () => {
        if (change === "delete") rmSync(full);
        else if (change === "redirect") {
          writeFileSync(full + ".copy", edited);
          rmSync(full);
          symlinkSync(full + ".copy", full);
        } else writeFileSync(full, next);
      };
      const result = await run(["kb-order", "profile", "save", "court", file, "--confirm"]);
      expect(result.code, result.stdout).toBe(0);
      const saved = await call("GET", `${PROFILES}/court/document`);
      expect(saved.profile.fetch.max_file_mb).toBe(11);
      expect(saved.version).not.toBe(before.version);
      expect(result.json()).toMatchObject({ version: saved.version, sent: true, file_updated: false, file_conflict: true });
      if (change === "delete") expect(existsSync(full)).toBe(false);
      else expect(readFileSync(full, "utf8")).toBe(change === "redirect" ? edited : next);
    });
  }

  it.each([false, true])("preserves an agent quota refusal with confirm=%s", async confirm => {
    await profile("court");
    const file = await snapshot("court", doc => {
      Object.assign(doc.profile.reading, { enabled: true, model: "gpt-test", instruction: "Read key statements." });
    });
    const localPath = path.join(sb.home, file);
    const original = readFileSync(localPath, "utf8");
    refuseNewStep = true;
    const result = await run(["kb-order", "profile", "save", "court", file, ...(confirm ? ["--confirm"] : [])]);

    expect(result.code, result.stdout).toBe(4);
    expect(result.json<J>().error).toMatchObject({
      code: "tenant_capacity_exhausted", message: `PUT ${PROFILES}/court/document: ${AGENT_QUOTA_MESSAGE}`,
    });
    expect(result.stdout).not.toMatch(/reload|fresh snapshot/i);
    expect(sent("PUT", `${PROFILES}/court/document`).map(r => r.query.get("dry_run"))).toEqual([confirm ? null : "true"]);
    expect(readFileSync(localPath, "utf8")).toBe(original);
    expect((await call("GET", `${PROFILES}/court/document`)).profile.reading.enabled).toBe(false);
  });

  it("checks the file, previews the impact, saves with the version and updates the kit's snapshot", async () => {
    const before = await profile("court", { columns: true });
    const file = await snapshot("court", (doc) => {
      doc.profile.metadata.columns[0].name = "court_name";
    });
    const preview = await run(["kb-order", "profile", "save", "court", file, "--rename", "court=court_name"]);
    expect(preview.code, preview.stderr).toBe(0);
    expect(preview.json()).toMatchObject({ version: before.version, checked: "schema", preview: "instance", renames: { columns: { court: "court_name" } }, changed_parts: ["metadata"] });
    expect(dryRuns().map((r) => r.method)).toEqual(["PUT"]);
    expect(server.state.requests.some((r) => r.method === "GET" && r.path === `${PROFILES}/schema`)).toBe(true);

    const saved = await run(["kb-order", "profile", "save", "court", file, "--rename", "court=court_name", "--confirm"]);
    expect(saved.code, saved.stderr).toBe(0);
    const out = saved.json<J>();
    expect(out).toMatchObject({ previous_version: before.version, changed: true, file_updated: true });
    expect(sent("PUT", PROFILES).at(-1)!.body).toMatchObject({ version: before.version, renames: { columns: { court: "court_name" } } });
    const snapshotText = readFileSync(path.join(sb.home, file), "utf8");
    const header = snapshotText.split("\n")[0];
    expect(header).toContain("collection.changed_steps (even [])");
    expect(header).toContain("Unpinned collections cannot be re-prepared in place");
    const rewritten = parse(snapshotText) as J;
    expect(rewritten.version).toBe(out.version);
    expect(rewritten.profile.metadata.columns[0].name).toBe("court_name");
  });

  it("checks pins per sampled open order, including an empty changed_steps list, and ignores other profiles and finished orders", async () => {
    await profile("court");
    const file = await snapshot("court", () => {});
    server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
    for (const [externalRef, profileSlug, state] of [
      ["AZ-accepted", "court", "accepted"],
      ["AZ-running", "court", "in_progress"],
      ["AZ-finished", "court", "completed"],
      ["other-running", "other", "in_progress"],
    ] as const) {
      const { collection } = seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, externalRef, profileSlug, state });
      if (state === "accepted") collection.changedSteps = [];
    }

    const preview = await run(["kb-order", "profile", "save", "court", file]);
    expect(preview.code, preview.stderr).toBe(0);
    expect(preview.json()).toMatchObject({
      sent: false,
      warnings: [
        expect.stringContaining("AZ-accepted). Pinned. Saving leaves running and pending preparation unchanged."),
        expect.stringContaining("AZ-running). Unpinned. Wait for reading to finish"),
        expect.stringContaining("Reading that starts after the save can use the new settings"),
      ],
    });
    expect(sent("GET", ORDERS).map((r) => r.query.get("state")).sort()).toEqual(["accepted", "in_progress"]);
    expect(sent("GET", "/api/v1/knowledge-bases/by-ref/").map((r) => r.query.get("limit"))).toEqual(["1", "1"]);
    expect(sent("PUT", PROFILES).every((r) => r.query.get("dry_run") === "true")).toBe(true);
  });

  it("suggests re-preparation for an older pin even when the save compares equal", async () => {
    await profile("court");
    const file = await snapshot("court", () => {});
    server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
    const { collection } = seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, externalRef: "AZ-1", profileSlug: "court", state: "accepted" });
    collection.changedSteps = ["convert"];
    collection.profileComparison = "older";
    const preview = await cli(sb, ["kb-order", "profile", "save", "court", file]);
    expect(preview.stdout).toContain("The pin differs from the current profile. Preview a start or resume with `cavelon kb-order reprepare");
    expect(preview.stdout).toContain("No differences in the steps compared by the save. Collection pins can still differ.");
    expect(preview.stdout).toContain(`Older collections: 1 (${collection.knowledgeBaseId}). The preview compares pins`);
    server.state.kbOrders.collections[0]!.profileComparison = "stopped";
    const stopped = await run(["kb-order", "profile", "save", "court", file]);
    expect(stopped.json<J>().warnings[0]).toContain("kb-order reprepare");
  });

  it.each([true, false])("keeps both cases when the contract lacks pins or preparation is unavailable (enabled %s)", async (enabled) => {
    if (enabled) server.state.kbOrders.release = "m4";
    await profile("court");
    const file = await snapshot("court", () => {});
    server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", enabled]]));
    seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, externalRef: "AZ-1", profileSlug: "court", state: "accepted" });
    const preview = await run(["kb-order", "profile", "save", "court", file]);
    const warnings = preview.json<J>().warnings;
    expect(warnings[0]).toContain("Pin unknown. Wait for reading to finish");
    expect(warnings[1]).toContain("collection.changed_steps (even [])");
    expect(warnings[1]).toContain("new reference with the current profile");
  });

  it("keeps the open order warning without recommending preparation on M1", async () => {
    await profile("court");
    server.state.kbOrders.release = "m1";
    const file = await snapshot("court", () => {});
    expect(readFileSync(path.join(sb.home, file), "utf8")).not.toContain("kb-order preparation");
    seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, externalRef: "AZ-1", profileSlug: "court", state: "accepted" });
    const preview = await run(["kb-order", "profile", "save", "court", file]);
    expect(preview.json()).toMatchObject({
      preview: "local", sent: false,
      warnings: [expect.stringContaining("AZ-1). Pin unknown."), expect.stringContaining("does not publish preparation information")],
    });
    expect(preview.stdout).not.toContain("kb-order preparation");
    expect(sent("GET", "/api/v1/knowledge-bases/by-ref/")).toHaveLength(0);
    expect(sent("PUT", PROFILES)).toHaveLength(0);
  });

  it("keeps the preparation guidance when the credential cannot read orders", async () => {
    await profile("court");
    const file = await snapshot("court", () => {});
    const settingsOnly = server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant, permissions: ["settings.manage"] });
    await login(sb, server.url, settingsOnly);

    const preview = await run(["kb-order", "profile", "save", "court", file]);
    expect(preview.code, preview.stderr).toBe(0);
    expect(preview.json()).toMatchObject({
      sent: false,
      warnings: [expect.stringContaining("If you cannot verify the pin, wait for reading to finish")],
    });
  });

  it("refuses a file read before the profile changed, and sends nothing", async () => {
    await profile("court");
    const file = await snapshot("court", (doc) => {
      doc.profile.reading.instruction = "Mine.";
    });
    const now = await call("GET", `${PROFILES}/court/document`);
    await call("PUT", `${PROFILES}/court/document`, { version: now.version, profile: { ...now.profile, retrieval: { ...now.profile.retrieval } }, renames: {} }).catch(() => undefined);
    const doc = await call("GET", `${PROFILES}/court/document`);
    doc.profile.metadata.columns = [{ name: "other", type: "string" }];
    await call("PUT", `${PROFILES}/court/document`, { version: doc.version, profile: doc.profile });
    server.state.requests.length = 0;
    const result = await run(["kb-order", "profile", "save", "court", file, "--confirm"]);
    expect(result.code).toBe(4);
    expect(result.json<J>().error).toMatchObject({ code: "profile_conflict", hint: expect.stringContaining("cavelon kb-order profile court --output") });
    expect(sent("PUT", PROFILES)).toEqual([]);
  });

  it("refuses a file the instance's schema rejects before sending (exit 3)", async () => {
    await profile("court");
    const file = await snapshot("court", (doc) => {
      doc.profile.reading.surprise = true;
    });
    const result = await run(["kb-order", "profile", "save", "court", file]);
    expect(result.code).toBe(3);
    expect(result.json<J>().error).toMatchObject({ code: "profile_schema_invalid", details: { sent: false } });
    expect(result.json<J>().error.message).toContain("reading");
    expect(sent("PUT", PROFILES)).toEqual([]);
  });

  it("resolves the answering solution's slug and refuses a slug it cannot find", async () => {
    await profile("court");
    const harness = await call("POST", "/api/v1/harnesses", { slug: "court-chat", name: "Court chat" });
    server.state.harnesses.find((h) => h.id === harness.id)!.status = "active";
    const file = await snapshot("court", (doc) => {
      doc.profile.use.chat.harness_id = "court-chat";
    });
    const preview = await run(["kb-order", "profile", "save", "court", file]);
    expect(preview.code, preview.stdout).toBe(0);
    expect((dryRuns().at(-1)!.body as J).profile.use.chat.harness_id).toBe(harness.id);
    const missing = await snapshot("court", (doc) => {
      doc.profile.use.chat.harness_id = "nobody";
    });
    const refused = await run(["kb-order", "profile", "save", "court", missing]);
    expect(refused.code).not.toBe(0);
    expect(refused.json<J>().error.message).toContain("managed step harnesses cannot answer");
  });

  it("keeps a file the kit did not write and refuses one outside the solution folder", async () => {
    const created = await profile("court");
    writeFileSync(path.join(sb.home, "mine.json"), JSON.stringify({ version: created.version, profile: created.profile }));
    const saved = await run(["kb-order", "profile", "save", "court", "mine.json", "--confirm"]);
    expect(saved.code, saved.stderr).toBe(0);
    expect(saved.json()).toMatchObject({ file_updated: false });
    expect(JSON.parse(readFileSync(path.join(sb.home, "mine.json"), "utf8")).version).toBe(created.version);
    expect((await run(["kb-order", "profile", "save", "court", "../court.yaml"])).json<J>().error.code).toBe("path_outside_solution");
  });

  it("names renames by what the stored profile has", () => {
    const stored = { metadata: { columns: [{ name: "az" }, { name: "both" }] }, reading: { lists: [{ name: "parties" }, { name: "both" }] } };
    expect(renamesFrom(["az=aktenzeichen", "parties=people", "parties.role=part", "lists:both=b2"], stored)).toEqual({
      columns: { az: "aktenzeichen" },
      lists: { parties: "people", both: "b2" },
      fields: { parties: { role: "part" } },
    });
    expect(() => renamesFrom(["both=x"], stored)).toThrow(/is a column and a list/);
    expect(() => renamesFrom(["missing=x"], stored)).toThrow(/no column or list "missing"/);
    expect(() => renamesFrom(["=x"], stored)).toThrow(/old=new/);
    expect(renamesFrom([], stored)).toBeUndefined();
  });
});

describe("kb-order profile remove", () => {
  it("previews with both versions and removes only when confirmed", async () => {
    const created = await profile("old");
    const preview = await run(["kb-order", "profile", "remove", "old"]);
    expect(preview.code, preview.stderr).toBe(0);
    const deletes = sent("DELETE", PROFILES);
    expect(deletes).toHaveLength(1);
    expect(deletes[0]!.query.get("dry_run")).toBe("true");
    expect(deletes[0]!.query.get("profile_version")).toBe(created.version);
    expect(deletes[0]!.query.get("kb_orders_version")).toEqual(expect.any(String));
    expect(preview.json()).toMatchObject({ slug: "old", preview: "instance", sent: false });
    const removed = await run(["kb-order", "profile", "remove", "old", "--confirm"]);
    expect(removed.code, removed.stderr).toBe(0);
    expect(removed.json()).toMatchObject({ removed: "old", changed: true });
  });

  it("explains a profile in use", async () => {
    await profile("court");
    server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
    seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, externalRef: "AZ-1", profileSlug: "court" });
    const result = await run(["kb-order", "profile", "remove", "court"]);
    expect(result.code).toBe(4);
    expect(result.json<J>().error).toMatchObject({ code: "profile_in_use", hint: expect.stringMatching(/empty manifest.*conversations/i) });
  });

  it("on an instance without dry_run previews locally", async () => {
    await profile("old");
    server.state.kbOrders.release = "m2";
    const preview = await run(["kb-order", "profile", "remove", "old"]);
    expect(preview.code, preview.stderr).toBe(0);
    expect(preview.json()).toMatchObject({ preview: "local" });
    expect(sent("DELETE", PROFILES)).toEqual([]);
    expect((await run(["kb-order", "profile", "remove", "old", "--confirm"])).code).toBe(0);
    expect(dryRuns()).toEqual([]);
  });

  it("warns about a matching open order when removal can only preview locally", async () => {
    await profile("court");
    server.state.kbOrders.release = "m2";
    seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, externalRef: "AZ-1", profileSlug: "court", state: "in_progress" });

    const preview = await run(["kb-order", "profile", "remove", "court"]);
    expect(preview.code, preview.stderr).toBe(0);
    expect(preview.json()).toMatchObject({
      preview: "local", sent: false,
      warnings: [expect.stringContaining("Open orders use this profile (AZ-1)"), expect.stringContaining("does not publish preparation information")],
    });
    expect(sent("DELETE", PROFILES)).toEqual([]);
  });
});

describe("kb-order profile propagate-schema", () => {
  it("excludes pinned collections without claiming that their schemas match", async () => {
    await profile("court", { columns: true });
    const { collection } = seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, externalRef: "AZ-1", profileSlug: "court" });
    collection.changedSteps = ["metadata"];
    const result = await cli(sb, ["kb-order", "profile", "propagate-schema", "court"]);
    expect(result.stdout).toContain("0 unpinned collection(s). Pinned collections are excluded.");
  });

  it("says when there is nothing to copy, and copies only when confirmed", async () => {
    await profile("court", { columns: true });
    expect((await run(["kb-order", "profile", "propagate-schema", "court"])).json()).toMatchObject({ changed: false, sent: false });
    seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, externalRef: "AZ-1", profileSlug: "court" });
    const preview = await run(["kb-order", "profile", "propagate-schema", "court"]);
    expect(preview.json()).toMatchObject({ changed: false, plan: { dry_run: true, corpora: [{ external_ref: "AZ-1", changed: true }] } });
    const done = await run(["kb-order", "profile", "propagate-schema", "court", "--confirm"]);
    expect(done.json()).toMatchObject({ applied: 1, changed: true });
    expect(sent("POST", `${PROFILES}/court/propagate-schema`).map((r) => r.body)).toEqual([{ dry_run: true }, { dry_run: true }, { dry_run: true }, { dry_run: false }]);
  });
});

describe("kb-order settings", () => {
  it("uses both template entry shapes and compares settings fields after saving", async () => {
    server.state.kbOrders.release = "2026.12.8";
    await profile("legacy");
    const stored = server.state.kbOrders.settings.get(tenant)!.kb_orders;
    const template = stored.profiles.legacy.template;
    stored.profiles.legacy = template;
    server.state.kbOrders.release = "main";

    const added = await call("PATCH", `/api/v1/tenants/${tenant}`, { settings: {
      kb_orders: { profiles: { legacy: template, materials: template } },
    } });
    const entries = { legacy: template, materials: { template, prefix_plain_numbers: false } };
    expect(added.settings.kb_orders.profiles).toEqual(entries);
    for (const [slug, value] of [["legacy", true], ["materials", false]] as const) {
      expect((await run(["kb-order", "profile", slug])).json()).toMatchObject({ profile: { fetch: { prefix_plain_numbers: value } } });
    }
    const args = ["kb-order", "settings", "set", "--default-profile", "materials"];
    expect((await run(args)).json()).toMatchObject({ plan: { changed_settings: ["default_profile"] } });
    expect((await run([...args, "--confirm"])).json()).toMatchObject({ settings: { default_profile: "materials" }, changed: true });
    expect((await run(args)).json()).toMatchObject({ changed: false, sent: false });
    expect((await call("GET", `/api/v1/tenants/${tenant}`)).settings.kb_orders.profiles).toEqual(entries);
  });

  it("shows the settings with whether each callback has a secret, never the secret", async () => {
    await call("PATCH", SETTINGS, { kb_orders_version: (await call("GET", SETTINGS)).kb_orders_version, settings: { callback_targets: { dms: "https://dms.example.com/cb" } } });
    const shown = await cli(sb, ["kb-order", "settings", "show"]);
    expect(shown.code, shown.stderr).toBe(0);
    expect(shown.stdout).toContain("dms=https://dms.example.com/cb (no signing secret: a person sets it in the Admin)");
    expect(shown.stdout).toMatch(/Sign-in gate:\s+off/);
  });

  it("changes only what is named, sends the version, and resolves the default answer's slug", async () => {
    const harness = await call("POST", "/api/v1/harnesses", { slug: "court-chat", name: "Court chat" });
    const args = ["kb-order", "settings", "set", "--retrieval-source", "dms=https://dms.example.com/files/", "--callback-target", "dms=https://dms.example.com/cb", "--default-answer", "court-chat"];
    const preview = await run(args);
    expect(preview.code, preview.stderr).toBe(0);
    const request = preview.json<J>().request;
    expect(request).toEqual({
      kb_orders_version: expect.any(String),
      settings: { retrieval_sources: { dms: "https://dms.example.com/files/" }, callback_targets: { dms: "https://dms.example.com/cb" }, default_answer_harness: harness.id },
    });
    expect(preview.json()).toMatchObject({ preview: "instance", plan: { changed_settings: ["retrieval_sources", "callback_targets", "default_answer_harness"] } });
    const text = await cli(sb, args);
    expect(text.stdout).toContain("Callback target dms has no signing secret yet: a person sets it in the Admin");
    const saved = await run([...args, "--confirm"]);
    expect(saved.code, saved.stderr).toBe(0);
    expect(saved.json()).toMatchObject({ settings: { default_answer_harness: harness.id }, changed: true });
    expect((await run(args)).json()).toMatchObject({ changed: false, sent: false });
  });

  it("refuses a stale version with a clear conflict", async () => {
    const args = ["kb-order", "settings", "set", "--default-profile", "none"];
    await profile("court");
    await call("PATCH", SETTINGS, { kb_orders_version: (await call("GET", SETTINGS)).kb_orders_version, settings: { default_profile: "court" } });
    const preview = await run(args);
    expect(preview.code, preview.stderr).toBe(0);
    await call("PATCH", SETTINGS, { kb_orders_version: (await call("GET", SETTINGS)).kb_orders_version, settings: { retrieval_sources: { a: "https://a.example.com/" } } });
    expect((await run([...args, "--confirm"])).code).toBe(0);
  });

  it("on an instance without the order settings route shows them from the tenant and refuses to change them", async () => {
    server.state.kbOrders.release = "m2";
    const shown = await cli(sb, ["kb-order", "settings", "show"]);
    expect(shown.code, shown.stderr).toBe(0);
    expect(shown.stderr).toContain("read from the tenant's settings");
    const set = await run(["kb-order", "settings", "set", "--default-profile", "none"]);
    expect(set.code).toBe(1);
    expect(set.json<J>().error).toMatchObject({ code: "operation_unavailable", hint: expect.stringContaining("Admin") });
    expect(set.json<J>().error.message).toContain("order_settings");
    expect(server.state.requests.filter((r) => r.method === "PATCH")).toEqual([]);
  });

  it("never takes a secret on the command line", async () => {
    const result = await run(["kb-order", "settings", "set", "--callback-secret", "dms=hunter2"]);
    expect(result.code).toBe(2);
    expect(server.state.requests.filter((r) => r.method === "PATCH")).toEqual([]);
  });
});

describe("kb-order gate", () => {
  it.each(["m4", "m3"] as const)("switches with the access of every chosen profile in one write on %s", async (release) => {
    server.state.kbOrders.release = release;
    await profile("court", { access: { mode: "tenant" } });
    const preview = await run(["kb-order", "gate", "set", "external_refs"]);
    expect(preview.code, preview.stderr).toBe(0);
    expect(preview.json<J>().request).toEqual({
      kb_orders_version: expect.any(String),
      settings: { chat_external_ref_claim: "external_refs" },
      profile_access: { court: { mode: "source_system" } },
    });
    expect(preview.json()).toMatchObject({ plan: { profile_access: ["court"] } });
    const on = await run(["kb-order", "gate", "set", "external_refs", "--confirm"]);
    expect(on.code, on.stderr).toBe(0);
    expect(on.json()).toMatchObject({ settings: { chat_external_ref_claim: "external_refs" } });
    expect(server.state.requests.filter((r) => r.method === "PATCH")).toHaveLength(2);

    const off = await run(["kb-order", "gate", "off"]);
    expect(off.code).toBe(2);
    expect(off.json<J>().error.message).toContain("court");
    const named = await run(["kb-order", "gate", "off", "--profile", "court=groups:judges", "--confirm"]);
    expect(named.code, named.stderr).toBe(0);
    expect(server.state.requests.filter((r) => r.method === "PATCH").at(-1)!.body).toMatchObject({
      settings: { chat_external_ref_claim: null },
      profile_access: { court: { mode: "groups", groups: ["judges"] } },
    });
    expect((await run(["kb-order", "gate", "off"])).json()).toMatchObject({ changed: false, sent: false });
    const documents = sent("GET", `${PROFILES}/court/document`);
    expect(documents).toHaveLength(release === "m4" ? 0 : 4);
    expect(sent("GET", PROFILES).every((r) => !r.query?.has("include"))).toBe(true);
  });

  it("is refused on an instance without the order settings route", async () => {
    server.state.kbOrders.release = "m2";
    const result = await run(["kb-order", "gate", "set", "external_refs"]);
    expect(result.json<J>().error).toMatchObject({ code: "operation_unavailable" });
  });
});

describe("kb-order preparation", () => {
  it("reads one page of documents with the collection's summary", async () => {
    await profile("court");
    server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
    seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, externalRef: "AZ-1", profileSlug: "court", items: 3 });
    const first = await cli(sb, ["kb-order", "preparation", "AZ-1", "--limit", "2"]);
    expect(first.code, first.stderr).toBe(0);
    expect(first.stdout).toMatch(/Profile:\s+court/);
    expect(first.stdout).toMatch(/doc-1\s+done 3\/3/);
    expect(first.stdout).toContain("More: cavelon kb-order preparation AZ-1 --cursor doc-2");
    const rest = await run(["kb-order", "preparation", "AZ-1", "--cursor", "doc-2"]);
    expect(rest.json<J>().documents.map((d: J) => d.document_id)).toEqual(["doc-3"]);
    expect((await run(["kb-order", "preparation", "AZ-1", "--limit", "501"])).code).toBe(2);
  });

  it("is refused on an instance without the route", async () => {
    server.state.kbOrders.release = "m2";
    expect((await run(["kb-order", "preparation", "AZ-1"])).json<J>().error).toMatchObject({ code: "operation_unavailable" });
  });

  it.each(["m4", "m3"] as const)("requests detailed evidence only when explicitly selected on %s", async (release) => {
    server.state.kbOrders.release = release;
    await profile("court");
    server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
    seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, externalRef: "AZ-1", profileSlug: "court", items: 2 });
    const scope = server.addToken({ kind: "key", tenantIds: [tenant], scopes: ["knowledge_bases.order"] });
    const env = { CAVELON_URL: server.url, CAVELON_TOKEN: scope };
    const route = "/api/v1/knowledge-bases/by-ref/AZ-1/preparation";
    const standard = await run(["kb-order", "preparation", "AZ-1"], env);
    expect(standard.code, standard.stdout).toBe(0);
    expect(standard.json<J>().documents[0]).not.toHaveProperty("details");
    expect(standard.json<J>().collection).not.toHaveProperty("index_details");
    expect(sent("GET", route)[0]?.query?.has("include")).toBe(false);
    const details = await run(["kb-order", "preparation", "AZ-1", "--include", "documents", "--include", "indexes", "--limit", "1"], env);
    if (release === "m4") {
      expect(details.code, details.stdout).toBe(0);
      expect(sent("GET", route)[1]?.query?.getAll("include")).toEqual(["documents", "indexes"]);
      expect(details.json()).toMatchObject({
        collection: { index_details: { lists: [], registers: [] } },
        documents: [{ details: { reading: { sections_total: 3 } } }],
        next_cursor: "doc-1",
      });
    } else {
      expect(details.json()).toMatchObject({ error: { code: "operation_unavailable", details: { sent: false } } });
      expect(sent("GET", route)).toHaveLength(1);
    }
  });

  it("reports preparation results recorded under an older profile", async () => {
    await profile("court");
    server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
    const { collection } = seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, externalRef: "AZ-1", profileSlug: "court" });
    collection.profileComparison = "older";

    const result = await cli(sb, ["kb-order", "preparation", "AZ-1"]);
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toContain("older: differs from the current profile. This alone does not prove mixed results");
  });
});

async function staleCollection() {
  await profile("court");
  server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
  const { collection } = seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, externalRef: "AZ-1", profileSlug: "court" });
  collection.changedSteps = ["privacy"];
  collection.pages = 9;
  return collection;
}

async function selectedFindings() {
  const collection = await staleCollection();
  const findings = Array.from({ length: 2 }, (_, index) => ({
    id: crypto.randomUUID(), kind: "reading_incomplete", category: "confirmed_loss", document_id: "doc-1",
    lifecycle: "active", judgement: "unjudged", short_place: "Page 1", updated_at: `2026-12-17T10:00:0${index}Z`,
  }));
  collection.findings = findings;
  const ids = findings.map(f => f.id);
  const versions = Object.fromEntries(findings.map(f => [f.id, f.updated_at]));
  const flags = ids.flatMap(id => ["--finding-id", id]);
  const judge = ["kb-order", "judge", "AZ-1", "acknowledged", ...flags];
  return { collection, findings, ids, versions, judge, prepare: ["kb-order", "reprepare-findings", "AZ-1", ...flags] };
}

const findingsPath = "/api/v1/knowledge-bases/by-ref/AZ-1/findings";
const judgements = () => sent("POST", findingsPath + "/judge");
const reprepareFindingsEffect =
  "The server sets the scope of preparation without judgement at acceptance, and the preview shows no work plan. " +
  "On a current profile, targeted reading repair retries only matching open reading gaps from the selection. " +
  "Where supported, a new run can retry reading and summaries stopped by the monthly ingestion budget. " +
  "For a budget stop, first raise the budget or wait for its reset, then explicitly prepare again. " +
  "With a changed profile or when resuming a stopped run, preparation can cover the whole collection, including newly added documents. " +
  "This can spend tenant model budget.";

describe("kb-order judge and reprepare-findings", () => {
  it("warns about unchecked findings even on an empty page and keeps older responses unchanged", async () => {
    const collection = await staleCollection();
    const args = ["kb-order", "findings", "AZ-1"];
    for (const release of ["2026.12.10", "main"] as const) {
      server.state.kbOrders.release = release;
      expect((await cli(sb, args)).stdout).toContain("No matching findings on this page.");
      expect((await run(args)).json()).not.toHaveProperty("warnings");
    }
    collection.uncheckedSince = "2026-12-29T11:00:00Z";
    const result = await cli(sb, args);
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/last known.*incomplete.*2026-12-29T11:00:00Z.*automatically/i);
    expect(result.stdout).not.toContain("No matching findings on this page.");
  });

  it("explains a findings check refusal on every affected read", async () => {
    await staleCollection();
    for (const [path, ...args] of [
      [findingsPath, "findings", "AZ-1"], [findingsPath.replace("findings", "preparation"), "preparation", "AZ-1"],
      [PROFILES, "profiles"], [PROFILES + "/court/collections", "collections", "court"],
    ]) {
      unavailablePath = path;
      const reply = await cli(sb, ["kb-order", ...args]);
      expect(reply.code).toBe(8);
      expect(reply.stderr).toContain(unavailableMessage);
      expect(reply.stderr).toMatch(/completeness is unknown.*keep.*results.*wait briefly.*same request/i);
    }
  });

  it("reports a refused judgement without retrying or claiming success", async () => {
    const { judge } = await selectedFindings();
    const preview = (await run(judge)).json<J>();
    unavailablePath = findingsPath + "/judge";
    const refused = await run([...judge, "--confirm", preview.confirm_token]);
    expect(refused.code).toBe(8);
    expect(refused.json()).toMatchObject({ error: {
      code: "service_unavailable", status: 503, message: expect.stringContaining(unavailableMessage), details: { reason_code: "service_unavailable" },
      hint: expect.stringMatching(/no judgement.*no preparation.*same request/i),
    } });
    expect(judgements()).toHaveLength(1);
  });

  it("keeps a generic preparation 503 separate from a findings refusal", async () => {
    await staleCollection();
    server.state.failures = [{ method: "GET", path: /\/preparation$/, status: 503, code: "service_unavailable", remaining: 1 }];
    const result = await run(["kb-order", "preparation", "AZ-1"]);
    expect(result.code).toBe(8);
    expect(result.stdout).not.toContain("Completeness is unknown");
  });

  it("does not infer a refused judgement from a longer 503 message", async () => {
    const { judge } = await selectedFindings();
    const preview = (await run(judge)).json<J>();
    server.state.failures = [{ method: "POST", path: /\/findings\/judge$/, status: 503,
      code: "service_unavailable", detail: `Earlier error. ${unavailableMessage}`, remaining: 1 }];
    const result = await run([...judge, "--confirm", preview.confirm_token]);
    expect(result.code).toBe(8);
    expect(result.json<J>().error.message).toContain("Earlier error.");
    expect(result.stdout).not.toContain("No judgement was applied");
  });

  it("shows budget evidence without binding it into approval, and follows a stopped 202", async () => {
    const { collection, prepare, ids, versions } = await selectedFindings();
    collection.changedSteps = [];
    const preview = (await run(prepare)).json<J>();
    expect(preview.findings[0]).not.toHaveProperty("reason_code");
    const summary = "Document summary stopped at the monthly ingestion budget.";
    const reason = "ingestion_budget_exceeded";
    const detail = { reason_code: reason };
    Object.assign(collection.findings![0]!, { kind: "summary_incomplete", summary, detail });
    Object.assign(collection.findings![1]!, { detail });
    const json = (await run(prepare)).json<J>();
    const human = await cli(sb, prepare);
    expect.soft(human.stdout).toContain(summary);
    expect.soft(human.stdout).toContain(reason);
    expect.soft(json.findings[0]).toMatchObject({ summary, reason_code: reason });
    // Missing both the stored document ID and the summary level, so scope is uncertain.
    expect(json.effect).toContain("unselected groups");
    expect(json.confirm_token).toBe(preview.confirm_token);
    expect(judgements()).toHaveLength(0);

    const id = crypto.randomUUID();
    acceptFindingPreparation = () => {
      collection.progress = { id, status: "stopped", step: "condensing", reason: { code: "reading_incomplete", message: "Check the step." } };
      return { external_ref: "AZ-1", knowledge_base_id: collection.knowledgeBaseId, operation_id: id, counts: {}, findings: [] };
    };
    const confirmed = await run([...prepare, "--confirm", preview.confirm_token, "--wait"]);
    expect(confirmed.code, confirmed.stdout).toBe(5);
    expect(confirmed.json()).toMatchObject({
      operation_id: id, sent: true, progress: { reason: { code: "reading_incomplete" } },
      next: expect.stringMatching(/kb-order status AZ-1.*kb-order findings AZ-1/),
    });
    expect(judgements().map(r => r.body)).toEqual([{ action: "prepare_again", finding_ids: ids, expected_updated_at: versions }]);
  });

  it("announces the saved judgement before the counters", async () => {
    const { judge } = await selectedFindings();
    const preview = (await run(judge)).json<J>();
    const written = await cli(sb, [...judge, "--confirm", preview.confirm_token]);
    expect(written.code, written.stdout + written.stderr).toBe(0);
    expect(written.stdout.split("\n")[0]).toMatch(/^Saved the judgement/);
  });

  it.each(["main", "m5"] as const)("binds the judgement to the exact visible versions, action and note on %s", async release => {
    server.state.kbOrders.release = release;
    const { collection, findings, ids, versions, judge, prepare } = await selectedFindings();
    const args = [...judge, "--note", "  Reviewed  "];
    const preview = (await run(args)).json<J>();
    expect(preview).toMatchObject({ sent: false, expected_updated_at: versions, note: "Reviewed", confirm_token: expect.any(String) });
    expect((await run([...args, "--confirm"])).code).toBe(2);
    const confirm = ["--confirm", preview.confirm_token];
    for (const other of [prepare, judge, args.map(v => v === "acknowledged" ? "harmless" : v)]) {
      expect((await run([...other, ...confirm])).code).toBe(4);
    }
    findings[0]!.updated_at = "2026-12-17T11:00:00Z";
    const fresh = await run([...args, ...confirm]);
    expect(fresh.json()).toMatchObject({ token_mismatch: true, sent: false });
    expect(judgements()).toHaveLength(0);
    const current = fresh.json<J>();
    const result = (await run([...args, "--confirm", current.confirm_token])).json<J>();
    expect(result).toMatchObject({ sent: true, counts: { acknowledged: 2, open: 2 } });
    expect(result).not.toHaveProperty("operation_id");
    expect(judgements().map(r => r.body)).toEqual([{
      action: "acknowledged", finding_ids: ids, expected_updated_at: current.expected_updated_at, note: "Reviewed",
    }]);
    expect(collection.progress).toBeUndefined();
  });

  it.each(["main", "m5"] as const)("follows only the returned ID or hands off the legacy status read on %s", async release => {
    server.state.kbOrders.release = release;
    const { collection, prepare, versions, ids } = await selectedFindings();
    const preview = (await run(prepare)).json<J>();
    expect(preview).toMatchObject({ effect: reprepareFindingsEffect, sent: false });
    expect(judgements()).toHaveLength(0);
    const result = await run([...prepare, "--confirm", preview.confirm_token, "--wait", "--timeout", "1s"]);
    expect(judgements().map(r => r.body)).toEqual([{ action: "prepare_again", finding_ids: ids, expected_updated_at: versions }]);
    expect(collection.findings?.every(f => f.judgement === "unjudged")).toBe(true);
    expect(collection.progress?.status).toBe("running");
    if (release === "main") {
      expect(result.code).toBe(6);
      expect(result.json()).toMatchObject({ operation_id: collection.progress?.id, progress: { id: collection.progress?.id }, timed_out: true });
    } else {
      expect(result.code).toBe(5);
      expect(result.json()).toMatchObject({ sent: true, next: expect.stringContaining("kb-order preparations court") });
      expect(result.json()).not.toHaveProperty("operation_id");
      expect(sent("GET", PROFILES + "/court/preparations")).toHaveLength(0);
    }
  });

  it("checks bounds, Unicode notes, publication and active versions before posting", async () => {
    const { judge, prepare, findings } = await selectedFindings();
    const action = judge.slice(0, 4);
    for (const args of [action, [...judge, "--finding-id", findings[0]!.id], [...action, "--finding-id", "invalid"],
      judge.map(v => v === "acknowledged" ? "prepare_again" : v), [...judge, "--note", "a".repeat(1001)],
      [...action, ...Array.from({ length: 501 }, () => ["--finding-id", crypto.randomUUID()]).flat()]]) {
      expect((await run(args)).code).toBe(2);
    }
    expect((await run([...judge, "--note", "  " + "🦊".repeat(1000) + "  "])).code).toBe(0);
    server.state.openapiEdit = doc => {
      const fields = doc.components.schemas.JudgeCollectionFindingsIn.properties;
      fields.action.enum = ["acknowledged"];
      fields.finding_ids.minItems = fields.finding_ids.maxItems = 2;
      fields.note["x-max-trimmed-length"] = 3;
    };
    for (const args of [judge.slice(0, 6), [...judge, "--note", "long"], judge.map(v => v === "acknowledged" ? "harmless" : v)]) {
      expect((await run(args)).code).toBe(2);
    }
    expect((await run(prepare)).json()).toMatchObject({ error: { code: "operation_unavailable", hint: expect.stringContaining("kb-order reprepare ") } });
    server.state.openapiEdit = doc => { delete doc.components.schemas.JudgeCollectionFindingsIn.properties.action.enum; };
    expect((await run(prepare)).json()).toMatchObject({ error: { code: "operation_unavailable" } });
    server.state.openapiEdit = doc => { delete doc.components.schemas.JudgeCollectionFindingsIn.properties.expected_updated_at; };
    expect((await run(judge)).json()).toMatchObject({ error: { code: "operation_unavailable" } });
    server.state.openapiEdit = null;
    findings[0]!.lifecycle = "closed";
    expect((await run(judge)).json()).toMatchObject({ error: { code: "finding_closed" } });
    findings[0]!.lifecycle = "active";
    findings[0]!.updated_at = "";
    expect((await run(judge)).code).toBe(4);
    expect(judgements()).toHaveLength(0);
  });

  it("keeps a partial instance read-only and refuses both writes on M4", async () => {
    const { judge, prepare } = await selectedFindings();
    server.state.openapiEdit = doc => { delete doc.paths["/api/v1/knowledge-bases/by-ref/{external_ref}/findings/judge"]; };
    const read = await cli(sb, ["kb-order", "findings", "AZ-1"]);
    expect(read.stdout).toContain("Use Admin");
    expect(read.stdout).not.toContain("kb-order judge");
    for (const release of ["main", "m4"] as const) {
      server.state.kbOrders.release = release;
      for (const args of [judge, prepare]) expect((await run(args)).json()).toMatchObject({ error: { code: "operation_unavailable" } });
    }
    expect(judgements()).toHaveLength(0);
  });

  it("reads across pages without approving hidden or unselected IDs", async () => {
    const { collection, findings, versions, judge } = await selectedFindings();
    findings[1]!.document_id = "doc-3";
    collection.findings = [...findings, ...Array.from({ length: 499 }, () => ({
      ...findings[0]!, id: crypto.randomUUID(), document_id: "doc-2",
    }))];
    const preview = (await run(judge)).json<J>();
    expect(preview.expected_updated_at).toEqual(versions);
    expect(sent("GET", findingsPath)).toHaveLength(2);
    expect((await run([...judge, "--finding-id", crypto.randomUUID()])).json()).toMatchObject({
      error: { code: "finding_not_found", details: { sent: false } },
    });
    expect(judgements()).toHaveLength(0);
  });

  it("explains the extra permission for judgement", async () => {
    const { judge } = await selectedFindings();
    const reader = server.addToken({ kind: "key", tenantIds: [tenant], scopes: ["knowledge_bases.order"] });
    const env = { CAVELON_URL: server.url, CAVELON_TOKEN: reader };
    const preview = (await run(judge, env)).json<J>();
    expect((await run([...judge, "--confirm", preview.confirm_token], env)).json()).toMatchObject({
      error: { status: 403, hint: expect.stringContaining("settings.manage (API key scope admin)") },
    });
  });
});

describe("kb-order reprepare", () => {
  const starts = () => sent("POST", PROFILES + "/court/preparations").filter(r => (r.body as J).confirmation);

  it.each([
    ["main", /automatically.*new run ID/i],
    ["2026.12.10", /preview a manual resume/i],
    ["", /automatically.*older instances.*manual resume/i],
  ] as const)("follows a source interruption using the published advice '%s'", async (release, advice) => {
    const c = await staleCollection();
    const args = ["kb-order", "reprepare", "court", c.knowledgeBaseId];
    const preview = (await run(args)).json<J>();
    beforePreparationRead = () => Object.assign(c.progress!, {
      status: "stopped", reason: release ? reasonFor("superseded_by_source_order", [], release) : { code: "superseded_by_source_order", count: 0 },
    });
    const accepted = await run([...args, "--confirm", preview.confirm_token, "--wait"]);
    expect(accepted.code).toBe(5);
    expect(accepted.json()).toMatchObject({ preparation_note: expect.stringMatching(advice), next: expect.stringContaining("kb-order preparation AZ-1") });
    for (const command of [["preparations", "court"], ["preparation", "AZ-1"]]) {
      const output = (await cli(sb, ["kb-order", ...command])).stdout;
      expect(output).toMatch(advice);
      expect(output).not.toContain("superseded_by_source_order undefined");
      if (release === "main") expect(output).not.toMatch(/resume|kb-order reprepare|--operation-id/i);
      if (release === "2026.12.10") expect(output).not.toMatch(/automatically|new run ID/);
    }
  });

  it("points to the collection if a later run is already visible at the first poll", async () => {
    const c = await staleCollection();
    const args = ["kb-order", "reprepare", "court", c.knowledgeBaseId];
    const preview = (await run(args)).json<J>();
    const newer = crypto.randomUUID();
    beforePreparationRead = () => Object.assign(c.progress!, { id: newer, status: "completed" });
    const accepted = await run([...args, "--confirm", preview.confirm_token, "--wait", "--timeout", "1s"]);
    expect(accepted.code).toBe(5);
    expect(accepted.json()).toMatchObject({
      operation_id: expect.not.stringMatching(newer), progress: null, timed_out: false,
      next: expect.stringContaining("kb-order preparation AZ-1"),
    });
  });

  it("accepts the token shown in a person's terminal and in an agent's handoff", async () => {
    const c = await staleCollection();
    const args = ["kb-order", "reprepare", "court", c.knowledgeBaseId, "--tenant", `kb-order-write-${tenants}`];
    const human = (await run(args)).json<J>();
    const token = human.confirm.match(/--confirm ([0-9a-f]{12})/)?.[1];
    expect(token).toMatch(/^[0-9a-f]{12}$/);
    const handoff = (await cli(sb, [...args, "--json"], { env: { CAVELON_AGENT: "1" } })).json<J>();
    expect(handoff.confirm).toContain(`--confirm ${token}`);
    expect(handoff.person_command).toContain(`--confirm ${token}`);
    expect(human.next_command).toContain(`--confirm ${token}`);
    const accepted = await run([...args, "--confirm", token]);
    expect(accepted.code, accepted.stdout).toBe(0);
    expect(token).toBe(human.confirm_token);
    expect(starts()).toHaveLength(1);
  });

  it.each(["main", "m5"] as const)("previews and follows the exact accepted ID on %s and resumes a stop with a new key", async release => {
    server.state.kbOrders.release = release;
    const c = await staleCollection();
    const args = ["kb-order", "reprepare", "court", c.knowledgeBaseId];
    const preview = (await run(args)).json<J>();
    expect(preview).toMatchObject({ sent: false, plan: { first_step: "convert", cost: { documents: 2, pages: 9 } } });
    expect((await run([...args, "--wait", "--timeout", "1h"])).code).toBe(0);
    expect((await run([...args, "--wait", "--timeout", "3601s"])).code).toBe(2);
    for (const command of [preview.confirm, preview.next_command]) {
      expect(command).toContain(`--idempotency-key ${preview.idempotency_key}`);
      expect(command).toContain(`--confirm ${preview.confirm_token}`);
    }
    expect((await run([...args, "--confirm"])).code).toBe(2);
    expect((await cli(sb, [...args, "--help"])).stdout).not.toContain("the flag alone confirms");
    expect(starts()).toHaveLength(0);
    const confirmed = [...args, "--confirm", preview.confirm_token];
    const accepted = await run([...confirmed, "--wait", "--timeout", "1s"]);
    expect(accepted.json()).toMatchObject({
      timed_out: true, operation_id: c.progress?.id, progress: { status: "running", completed_documents_by_step: { convert: 0 } },
      next: expect.stringContaining(`kb-order preparations court --operation-id ${c.progress?.id}`),
    });
    expect(accepted.code).toBe(6);
    expect(starts()[0]!.headers["idempotency-key"]).toBe(preview.idempotency_key);
    expect((await run(confirmed)).json()).toMatchObject({ sent: false, plan: { refusal: { code: "collection_preparation_running" } } });
    expect(starts()).toHaveLength(1);
    const first = c.progress!.id;
    Object.assign(c.progress!, { status: "stopped", reason: { code: "preparation_failed", message: "Check the step.", count: 0 } });
    c.changedSteps = [];
    const resume = (await run(args)).json<J>();
    expect(resume).toMatchObject({ resume: true, plan: { target: preview.plan.target, progress: { reason: { code: "preparation_failed" } } } });
    expect(resume.idempotency_key).not.toBe(preview.idempotency_key);
    expect((await run(confirmed)).code).toBe(4);
    expect((await run([...args, "--confirm", resume.confirm_token])).json()).toMatchObject({ resume: true, progress: { status: "running" } });
    expect(c.progress!.id).not.toBe(first);
    const status = ["kb-order", "preparations", "court", "--operation-id"];
    expect((await run([...status, first])).json()).toMatchObject({ items: [], next: expect.stringContaining("kb-order preparations court") });
    expect((await run([...status, c.progress!.id])).json()).toMatchObject({ items: [{ progress: { id: c.progress!.id } }] });
    expect(starts()).toHaveLength(2);
  });

  it("preserves the key on a lost 202 and shows the running preparation on retry", async () => {
    const c = await staleCollection();
    const args = ["kb-order", "reprepare", "court", c.knowledgeBaseId];
    const preview = (await run(args)).json<J>();
    const confirm = [...args, "--idempotency-key", preview.idempotency_key, "--confirm", preview.confirm_token];
    server.state.interruptions = [{ method: "POST", path: /\/preparations$/, mode: "cut", skip: 2 }];
    const lost = await run(confirm);
    expect(lost.json<J>().error.details.idempotency_key).toBe(preview.idempotency_key);
    server.state.interruptions = [];
    expect((await run(confirm)).json()).toMatchObject({ sent: false, plan: { progress: { id: c.progress?.id, status: "running" } } });
    expect(starts()).toHaveLength(1);
  });

  it("binds the scope, profile version and key, and never starts a batch", async () => {
    const c = await staleCollection();
    const args = ["kb-order", "reprepare", "court", c.knowledgeBaseId];
    for (const id of ["", "..", "all"]) expect((await run([...args.slice(0, 3), id])).code).toBe(2);
    const preview = (await run(args)).json<J>();
    const confirm = [...args, "--confirm", preview.confirm_token];
    c.pages = 10;
    expect((await run(confirm)).json()).toMatchObject({ token_mismatch: true });
    c.pages = 9;
    expect((await run([...confirm, "--idempotency-key", crypto.randomUUID()])).code).toBe(4);
    // A profile edit outside the step hashes leaves the server confirmation unchanged.
    [...server.state.kbOrders.profiles.values()][0]!.body.other.display_order++;
    expect((await run(confirm)).json()).toMatchObject({ token_mismatch: true });
    expect(starts()).toHaveLength(0);
    expect(sent("POST", PROFILES + "/court/preparations").every(r => (r.body as J).knowledge_base_id === c.knowledgeBaseId)).toBe(true);
  });

  it("refreshes once after a 409 and shows document blockers without offering confirmation", async () => {
    const c = await staleCollection();
    const args = ["kb-order", "reprepare", "court", c.knowledgeBaseId];
    const preview = (await run(args)).json<J>();
    server.state.kbOrders.idempotency.set(`${tenant}/preparation/${preview.idempotency_key}`, { digest: "different", status: 202, body: {} });
    const conflict = await run([...args, "--confirm", preview.confirm_token]);
    expect(conflict.json()).toMatchObject({ error: { status: 409, code: "idempotency_conflict", details: { current: { plan: { target: preview.plan.target } } } } });
    expect(starts()).toHaveLength(1);
    c.blocker = { code: "document_processing_failed", documents: [{ id: crypto.randomUUID(), name: "missing" }] };
    const blocked = (await run(args)).json<J>();
    expect(blocked).toMatchObject({ sent: false, next: expect.stringContaining("affected-documents"), plan: { refusal: { code: "document_processing_failed" } } });
    expect(blocked.confirm_token).toBeUndefined();
  });

  it.each([[400, "idempotency_key_invalid", "Idempotency-Key"], [422, "request_invalid", "request fields"]] as const)(
    "explains HTTP %s", async (status, code, hint) => {
      const c = await staleCollection();
      server.state.failures.push({ method: "POST", path: /\/preparations$/, status, code, remaining: 1 });
      expect((await run(["kb-order", "reprepare", "court", c.knowledgeBaseId])).json()).toMatchObject({
        error: { status, code, hint: expect.stringContaining(hint) },
      });
    },
  );

  it("explains refusals and withholds starts and suggestions on a partial contract or M4", async () => {
    const c = await staleCollection();
    const args = ["kb-order", "reprepare", "court", c.knowledgeBaseId];
    const reader = server.addToken({ kind: "key", tenantIds: [tenant], scopes: ["knowledge_bases.order"] });
    expect((await run(args, { CAVELON_URL: server.url, CAVELON_TOKEN: reader })).json()).toMatchObject({
      error: { status: 403, hint: expect.stringContaining("settings.manage (API key scope admin)") },
    });
    expect((await run([...args.slice(0, 3), crypto.randomUUID()])).json()).toMatchObject({ error: { status: 404, code: "ordered_collection_not_found" } });
    server.state.requests.length = 0;
    server.state.openapiEdit = doc => { delete doc.paths[PROFILES + "/{slug}/preparations"].get; };
    for (const release of ["main", "m4"] as const) {
      server.state.kbOrders.release = release;
      if (release === "m4") server.state.openapiEdit = null;
      expect((await run([...args, "--confirm", "a".repeat(12)])).json()).toMatchObject({ error: { code: "operation_unavailable" } });
      expect((await cli(sb, ["kb-order", "profiles"])).stdout).not.toContain("kb-order reprepare");
    }
    expect(sent("POST", PROFILES)).toHaveLength(0);
  });
});

function anotherCollection(ref = "AZ-2") {
  const { collection } = seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, externalRef: ref, profileSlug: "court" });
  collection.changedSteps = ["reading"];
  return collection;
}

describe("kb-order reprepare-batch and cancel-batch", () => {
  const base = ["kb-order", "reprepare-batch", "court"];
  const all = [...base, "--all"];
  const status = ["kb-order", "preparations", "court", "--batch-id"];
  const cancel = ["kb-order", "cancel-batch", "court"];
  const writes = () => sent("POST", PROFILES + "/court/preparations").filter(r => (r.body as J)?.confirmation || r.path.endsWith("/cancel"));

  it("uses the current run instead of a stored batch hint from before automatic continuation", async () => {
    const c = await staleCollection();
    const preview = (await run(all)).json<J>();
    const code = "superseded_by_source_order";
    beforePreparationRead = () => {
      Object.assign(c.batch!, { status: "stopped", reason: reasonFor(code, [], "2026.12.10") });
      c.progress = { id: crypto.randomUUID(), status: "stopped",
        reason: reasonFor(code) };
    };
    const result = await run([...all, "--confirm", preview.confirm_token, "--wait"]);
    expect(result.code).toBe(5);
    expect(result.json()).toMatchObject({ items: [{ preparation_note: expect.stringMatching(/automatically.*new run ID/) }] });
    const list = await cli(sb, [...status, c.batch!.id]);
    expect(list.stdout).toContain("new run ID");
    expect(list.stdout).not.toMatch(/resume/i);
  });

  it.each([0, 1, 2])("counts cancelled members when %i of two completed", async completed => {
    const members = [await staleCollection(), anotherCollection()];
    const preview = (await run(all)).json<J>();
    beforePreparationRead = () => members.forEach((member, i) => {
      member.batch!.status = i < completed ? "completed" : "cancelled";
    });
    const result = await run([...all, "--confirm", preview.confirm_token, "--wait", "--limit", "1"]);
    expect(result.code).toBe(completed ? 0 : 5);
    expect(result.json()).toMatchObject({ cancelled: 2 - completed, refused: 0, timed_out: false, total: 2 });
  });

  it.each(["main", "m5"] as const)("tracks the batch, preserves partial refusals and only cancels queued members on %s", async release => {
    server.state.kbOrders.release = release;
    const c = await staleCollection();
    const queued = anotherCollection();
    const blocked = anotherCollection("AZ-3");
    blocked.blocker = { code: "document_processing_failed", documents: [{ id: crypto.randomUUID(), name: "missing" }] };
    anotherCollection("AZ-4").changedSteps = [];
    const read = (await run(base)).json<J>();
    expect(read).toMatchObject({ sent: false, total: 3, blocked: 1, items: [
      { knowledge_base_id: c.knowledgeBaseId, target: expect.any(String), steps: expect.any(Array), cost: { pages: 9 } },
      { knowledge_base_id: queued.knowledgeBaseId }, { refusal: { code: "document_processing_failed", count: 1 } },
    ] });
    expect(read.confirm_token).toBeUndefined();
    const preview = (await run([...all, "--limit", "1"])).json<J>();
    expect(preview).toMatchObject({ next_cursor: "1", total: 3, sent: false });
    expect((await run([...base, "--confirm", preview.confirm_token])).code).toBe(2);
    expect((await run([...all, "--confirm"])).code).toBe(2);
    expect(writes()).toHaveLength(0);
    const started = await run([...all, "--confirm", preview.confirm_token]);
    const id = c.batch!.id;
    expect(started.code).toBe(0);
    expect(started.json()).toMatchObject({ batch_id: id, refused: 1, items: [
      { batch: { status: "queued" } }, { batch: { status: "queued" } }, { batch: { status: "refused", reason: { code: "document_processing_failed" } } },
    ], next: expect.stringContaining("cancel-batch") });
    expect(writes()[0]!.body).toEqual({ confirmation: expect.any(String) });
    expect(writes()[0]!.headers["idempotency-key"]).toBe(preview.idempotency_key);
    c.batch!.status = "running";
    const stop = [...cancel, id];
    const request = (await run(stop)).json<J>();
    expect(request.effect).toContain("Running steps continue");
    expect((await run([...stop, "--confirm", preview.confirm_token])).code).toBe(4);
    expect((await run([...cancel, crypto.randomUUID(), "--confirm", request.confirm_token])).code).toBe(4);
    expect(writes()).toHaveLength(1);
    expect((await run([...stop, "--confirm", request.confirm_token])).json()).toMatchObject({ cancelled: 1 });
    expect((await run([...stop, "--confirm", request.confirm_token])).json()).toMatchObject({ cancelled: 0, changed: false });
    expect(c.batch!.status).toBe("running");
    expect(queued.batch!.status).toBe("cancelled");
    Object.assign(c.batch!, { status: "stopped", reason: { code: "preparation_failed", message: "Failed.", count: 0 } });
    const check = await cli(sb, [...status, id]);
    expect(check.stdout).toContain("preparation_failed");
    expect(check.stdout).toContain("Review the stopped step");
    expect(check.stdout).not.toContain("cancel-batch");
    expect((await run([...status, crypto.randomUUID()])).json()).toMatchObject({ total: 0 });
  });

  it("binds selection, membership, scope, profile version and key across all pages", async () => {
    const first = await staleCollection();
    const one = [...base, "--knowledge-base-id", first.knowledgeBaseId];
    const before = (await run(all)).json<J>();
    const second = anotherCollection();
    expect((await run([...all, "--confirm", before.confirm_token])).code).toBe(4);
    expect((await run(one)).json()).toMatchObject({ sent: false, next: expect.stringContaining("kb-order reprepare court") });
    expect((await run([...one, "--all"])).code).toBe(2);
    expect((await run([...one, "--knowledge-base-id", first.knowledgeBaseId])).code).toBe(2);
    const ids = [...one, "--knowledge-base-id", second.knowledgeBaseId];
    const preview = (await run([...ids, "--limit", "1"])).json<J>();
    const confirm = [...ids, "--confirm", preview.confirm_token];
    expect((await run([...all, "--confirm", preview.confirm_token])).code).toBe(4);
    expect((await run([...confirm, "--idempotency-key", crypto.randomUUID()])).code).toBe(4);
    second.documents++;
    expect((await run(confirm)).code).toBe(4);
    second.documents--;
    const profileBody = [...server.state.kbOrders.profiles.values()][0]!.body;
    profileBody.other.display_order++;
    expect((await run(confirm)).code).toBe(4);
    profileBody.other.display_order--;
    expect(writes()).toHaveLength(0);
    const result = await run([...confirm, "--wait", "--timeout", "1s"]);
    expect(result.code).toBe(6);
    expect(result.json()).toMatchObject({
      timed_out: true, batch_id: first.batch!.id,
      next: expect.stringContaining(`kb-order preparations court --batch-id ${first.batch!.id}`),
    });
    expect(second.batch!.id).toBe(first.batch!.id);
  });

  it("withholds writes for empty or fully blocked selections and unsupported contracts", async () => {
    const c = await staleCollection();
    c.changedSteps = [];
    expect((await run(all)).json<J>().confirm_token).toBeUndefined();
    c.changedSteps = ["privacy"];
    c.blocker = { code: "document_processing_failed", documents: [] };
    expect((await run(all)).code).toBe(5);
    server.state.openapiEdit = doc => { delete doc.paths[PROFILES + "/{slug}/preparations/{batch_id}/cancel"]; };
    const batch = crypto.randomUUID();
    c.batch = { id: batch, status: "queued" };
    expect((await cli(sb, [...status, batch])).stdout).not.toContain("cancel-batch");
    expect((await run([...cancel, batch])).json()).toMatchObject({ error: { code: "operation_unavailable" } });
    server.state.openapiEdit = doc => { doc.components.schemas.RequestPreparation.required = ["knowledge_base_id"]; };
    expect((await run(all)).json()).toMatchObject({ error: { code: "operation_unavailable", hint: expect.stringContaining("kb-order reprepare court") } });
    server.state.openapiEdit = null;
    server.state.kbOrders.release = "m4";
    for (const args of [all, [...cancel, batch]]) {
      const result = (await run(args)).json<J>();
      expect(result.error.code).toBe("operation_unavailable");
      expect(result.error.hint).not.toContain("kb-order reprepare");
    }
    expect(writes()).toHaveLength(0);
  });

  it("retains the retry key after a lost acceptance and does not enqueue a second batch", async () => {
    const c = await staleCollection();
    const preview = (await run(all)).json<J>();
    const confirm = [...all, "--idempotency-key", preview.idempotency_key, "--confirm", preview.confirm_token];
    server.state.interruptions = [{ method: "POST", path: /\/preparations$/, mode: "cut", skip: 2 }];
    expect((await run(confirm)).json<J>().error.details.idempotency_key).toBe(preview.idempotency_key);
    server.state.interruptions = [];
    expect((await run(confirm)).json()).toMatchObject({ sent: false, items: [{ batch: { id: c.batch!.id } }] });
    expect(writes()).toHaveLength(1);
  });

  it("explains an unknown batch and missing permissions", async () => {
    await staleCollection();
    const stop = [...cancel, crypto.randomUUID()];
    const request = (await run(stop)).json<J>();
    const confirm = [...stop, "--confirm", request.confirm_token];
    expect((await run(confirm)).json()).toMatchObject({ error: { status: 404, code: "preparation_batch_not_found", hint: expect.stringContaining("batch UUID") } });
    const reader = server.addToken({ kind: "key", tenantIds: [tenant], defaultTenant: tenant, scopes: ["knowledge_bases.order"] });
    for (const args of [all, confirm]) {
      expect((await run(args, { CAVELON_URL: server.url, CAVELON_TOKEN: reader })).json()).toMatchObject({
        error: { status: 403, hint: expect.stringContaining("settings.manage (API key scope admin)") },
      });
    }
  });
});

describe("over MCP", () => {
  it.each(["acknowledged", "prepare_again"])("binds %s approval to the findings check across CLI and MCP", async action => {
    const { collection, ids, versions, judge, prepare } = await selectedFindings();
    const preparing = action === "prepare_again";
    const command = preparing ? prepare : judge;
    const tool = preparing ? "kb_order_reprepare_findings" : "kb_order_judge";
    const args = { external_ref: "AZ-1", finding_id: ids, ...(!preparing && { action }) };
    const { client, body } = await connect();
    try {
      const original = (await run(command)).json<J>().confirm_token;
      collection.uncheckedSince = null;
      expect((await body(tool, args)).confirm_token).toBe(original);
      const since = "2026-12-29T11:00:00Z";
      let token = original;
      for (const current of [since, null, since, "2026-12-29T12:00:00Z"]) {
        collection.uncheckedSince = current;
        const confirm = [...command, "--confirm", token];
        const text = await cli(sb, confirm);
        const json = await run(confirm);
        const mcp = await body(tool, { ...args, confirm: token });
        expect(text.code).toBe(4);
        expect(json.code).toBe(4);
        const fresh = json.json<J>();
        expect(fresh).toMatchObject({ token_mismatch: true, sent: false, unchecked_since: current });
        expect(mcp).toMatchObject({ exit_code: 4, token_mismatch: true, sent: false, confirm_token: fresh.confirm_token, unchecked_since: current });
        expect(text.stdout).toContain(`--confirm ${fresh.confirm_token}`);
        if (current) expect(text.stdout).toContain(current);
        else expect(text.stdout).not.toContain(since);
        expect(client.asked).toHaveLength(0);
        expect(judgements()).toHaveLength(0);
        token = fresh.confirm_token;
      }
      expect(await body(tool, { ...args, confirm: token })).toMatchObject({ sent: true });
      expect(client.asked[0]).toContain(collection.uncheckedSince);
      expect(judgements().map(request => request.body)).toEqual([{ action, finding_ids: ids, expected_updated_at: versions }]);
    } finally { await client.close(); }
  });

  it("shows unchecked findings on the list and both previews without changing the selected versions", async () => {
    const { collection, ids, versions, judge, prepare } = await selectedFindings();
    const since = "2026-12-29T11:00:00Z";
    collection.uncheckedSince = since;
    const { client, body } = await connect();
    try {
      for (const [tool, options, args] of [
        ["kb_order_findings", {}, ["kb-order", "findings", "AZ-1"]],
        ["kb_order_judge", { action: "acknowledged", finding_id: ids }, judge],
        ["kb_order_reprepare_findings", { finding_id: ids }, prepare],
      ] as const) {
        expect((await cli(sb, [...args])).stdout).toContain(since);
        const reply = await body(tool, { external_ref: "AZ-1", ...options });
        expect(reply).toMatchObject({ unchecked_since: since, warnings: [expect.stringContaining(since)] });
        if (tool !== "kb_order_findings") expect(reply.expected_updated_at).toEqual(versions);
      }
      unavailablePath = findingsPath;
      expect(await body("kb_order_findings", { external_ref: "AZ-1" })).toMatchObject({
        error: { status: 503, hint: expect.stringContaining("same request") },
      });
      expect(judgements()).toHaveLength(0);
    } finally { await client.close(); }
  });

  it("reports a saved profile and a concurrent snapshot conflict together", async () => {
    await profile("court");
    const file = await snapshot("court", doc => { doc.profile.fetch.max_file_mb = 11; });
    const { client, body } = await connect();
    try {
      const preview = await body("kb_order_profile_save", { slug: "court", file });
      duringSave = () => writeFileSync(path.join(sb.home, file), "# New draft\n");
      const result = await body("kb_order_profile_save", { slug: "court", file, confirm: preview.confirm_token });
      const saved = await call("GET", `${PROFILES}/court/document`);
      expect(result).toMatchObject({ sent: true, version: saved.version, file_updated: false, file_conflict: true });
      expect(readFileSync(path.join(sb.home, file), "utf8")).toBe("# New draft\n");
    } finally { await client.close(); }
  });

  async function connect(person: "approves" | "cannot ask" = "approves") {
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
      {},
      { yolo: true },
    );
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = askingClient({ person });
    await mcp.connect(serverSide);
    await client.connect(clientSide);
    const body = async (name: string, args: Record<string, unknown>) =>
      JSON.parse(((await client.callTool({ name, arguments: args })).content as Array<{ text: string }>)[0]!.text) as J;
    return { client, body };
  }

  it("keeps optional stored-part evidence in previews without changing the approved versions", async () => {
    const { collection, ids, judge, prepare } = await selectedFindings();
    const counts = { parts_failed: 2, parts_total: 4 };
    const place = { stored_parts: [crypto.randomUUID()] };
    const short_place = "2 of 4 stored parts";
    for (const command of [judge, prepare]) {
      const old = (await run(command)).json<J>();
      expect(old.findings[0]).not.toHaveProperty("place");
      expect(old.findings[0]).not.toHaveProperty("counts");
    }
    Object.assign(collection.findings![0]!, { kind: "item_unavailable", short_place, counts, place });
    const { client, body } = await connect();
    try {
      for (const [command, tool, args] of [
        [judge, "kb_order_judge", { external_ref: "AZ-1", action: "acknowledged", finding_id: ids }],
        [prepare, "kb_order_reprepare_findings", { external_ref: "AZ-1", finding_id: ids }],
      ] as const) {
        expect((await cli(sb, command)).stdout).toContain(short_place);
        const preview = (await run(command)).json<J>();
        expect.soft(preview.findings[0]).toMatchObject({ counts, place, short_place });
        expect(preview.findings[1]).not.toHaveProperty("place");
        expect(preview.findings[1]).not.toHaveProperty("counts");
        expect.soft((await body(tool, args)).findings[0]).toMatchObject({ counts, place, short_place });
        expect(preview.expected_updated_at).toEqual(Object.fromEntries(collection.findings!.map(row => [row.id, row.updated_at])));
      }
      expect(judgements()).toHaveLength(0);
    } finally { await client.close(); }
  });

  it.each(["group", "collection"])("keeps all %s summary and metadata causes in findings and both previews", async level => {
    const { findings, ids, judge, prepare } = await selectedFindings();
    const reasons = ["condense_failed", "evidence_check_incomplete", "output_cut_off"];
    const reason = "output_cut_off";
    const list = ["kb-order", "findings", "AZ-1"];
    const args = { external_ref: "AZ-1", finding_id: ids };
    const { client, body } = await connect();
    try {
      for (const command of [judge, prepare]) {
        const old = (await run(command)).json<J>();
        for (const key of ["reason_code", "reason", "reasons"]) expect(old.findings[0]).not.toHaveProperty(key);
      }
      Object.assign(findings[0]!, { kind: "summary_incomplete", detail: { level, reasons } });
      Object.assign(findings[1]!, { kind: "metadata_incomplete", detail: { reason } });
      for (const [command, tool, input] of [
        [list, "kb_order_findings", { external_ref: args.external_ref }],
        [judge, "kb_order_judge", { ...args, action: "acknowledged" }],
        [prepare, "kb_order_reprepare_findings", args],
      ] as const) {
        const text = await cli(sb, command);
        expect(text.code).toBe(0);
        if (command === judge) expect(text.stdout).not.toContain("unselected groups");
        for (const cause of reasons) expect.soft(text.stdout).toContain(cause);
        for (const id of ids) expect.soft(text.stdout.split("\n").find(line => line.startsWith(id))).toContain(reason);
        for (const result of [(await run(command)).json<J>(), await body(tool, input)]) {
          if (command === judge) expect(result.effect).not.toContain("unselected groups");
          const rows = result.findings as J[];
          for (const [id, evidence] of [[ids[0], { reasons }], [ids[1], { reason }]] as const) {
            const row = rows.find(f => f.id === id)!;
            expect.soft(command === list ? row.detail : row).toMatchObject(evidence);
            expect(row).not.toHaveProperty("reason_code");
          }
        }
      }
      Object.assign(findings[0]!, { detail: { reason_code: "ingestion_budget_exceeded", reasons } });
      expect((await run(prepare)).json<J>().findings[0]).toMatchObject({ reason_code: "ingestion_budget_exceeded", reasons });
      reasons.unshift("a".repeat(165));
      const clipped = await cli(sb, list);
      expect(clipped.stdout).toContain("ingestion_budget_exceeded");
      expect(clipped.stdout.match(/output_cut_off/g)).toHaveLength(2);
      expect(clipped.stdout).toContain("--json for all reasons");
      expect((await run(prepare)).json<J>().findings[0].reasons).toEqual(reasons);
    } finally { await client.close(); }
  });

  it("uses only validated detail fields in tables and preserves the raw findings over JSON and MCP", async () => {
    const { findings, prepare, judge } = await selectedFindings();
    const extra = { reason_code: "outer_code", reason: "outer_reason", reasons: "outer_reasons" };
    Object.assign(findings[0]!, extra, { detail: { reason_code: false, reason: {}, reasons: [null, 1, " "] } });
    const list = ["kb-order", "findings", "AZ-1"];
    const { client, body } = await connect();
    try {
      for (const command of [list, judge, prepare]) {
        const shown = await cli(sb, command);
        expect(shown.code).toBe(0);
        expect(shown.stdout).not.toMatch(/outer_|REASON/);
      }
      for (const result of [(await run(list)).json<J>(), await body("kb_order_findings", { external_ref: "AZ-1" })]) {
        expect(result.findings).toContainEqual(expect.objectContaining(extra));
      }
      const long = "x".repeat(220);
      const narrow = { env: { COLUMNS: "32" } };
      const baseline = (await cli(sb, list, narrow)).stdout.split("\n").find(line => line.startsWith(findings[0]!.id))!;
      for (const detail of [{ reason_code: long }, { reason: long }, { reasons: [long, "output_cut_off"] }]) {
        Object.assign(findings[0]!, { detail });
        for (const command of [list, judge, prepare]) {
          const shown = await cli(sb, command, narrow);
          expect(shown.stdout).toContain("--json for all reasons");
          expect(shown.stdout).not.toContain("x".repeat(60));
          expect(shown.stdout).not.toContain("outer_");
          if (command === list) expect(shown.stdout.split("\n")).toContain(baseline);
          if (detail.reasons) expect(shown.stdout).toContain("output_cut_off");
        }
      }
    } finally { await client.close(); }
  });

  it("keeps the existing no-instance refusal for output explanations", async () => {
    const fresh = sandbox();
    try {
      for (const code of ["profile_output_limit", "output_cut_off"]) {
        const result = await cli(fresh, ["explain", code, "--json"]);
        expect(result.code).toBe(2);
        expect(result.json()).toMatchObject({ error: { code: "no_instance" } });
      }
    } finally { fresh.cleanup(); }
  });

  it("explains output limits alongside the instance's advice, including older metadata guidance", async () => {
    const { client, body } = await connect();
    const paths = ["metadata.other.agent", "reading.other", "condensing.other", "merging.other"];
    const code = "output_cut_off";
    const published = {
      code, area: "knowledge_base", message: "The model reached its output limit during preparation.",
      hint: "Raise max_output_tokens for the affected step in the profile JSON or choose a model with more room, then retry preparation.",
      docs: "/docs/reference/api-endpoints#errors-and-retries",
    };
    try {
      expect((await run(["explain", code])).json()).toMatchObject({ hint: expect.stringContaining("extractor"), kit_hint: expect.stringContaining("reading.other.max_output_tokens") });
      server.state.catalogWithout = [code];
      for (const name of [code, "profile_output_limit"]) {
        const fallback = { code: name, hint: expect.stringContaining("custom"), kind: "platform_notice", explanation_source: "dev_kit", area: "knowledge_base" };
        expect((await run(["explain", name])).json()).toMatchObject(fallback);
        expect(await body("explain", { code: name })).toMatchObject(fallback);
        const plain = await cli(sb, ["explain", name]);
        expect(plain.stdout).toContain("platform notice (explained by the dev-kit)");
        expect(plain.stdout).not.toContain("raised by the CLI");
      }
      server.state.catalogCodes = [published];
      for (const name of [code, "profile_output_limit"]) {
        const text = await cli(sb, ["explain", name]);
        expect(text.code).toBe(0);
        for (const result of [(await run(["explain", name])).json<J>(), await body("explain", { code: name })]) {
          if (name === code) expect(result).toMatchObject({ kind: "api", message: published.message, hint: published.hint });
          const advice = name === code ? result.kit_hint : result.hint;
          for (const path of paths) {
            expect(advice).toContain(path + ".max_output_tokens");
            expect(text.stdout).toContain(path + ".max_output_tokens");
          }
          expect(advice).toContain("harness");
        }
      }
      expect((await run(["explain", "profile_readonly_field"])).json()).toMatchObject({ hint: expect.stringContaining("profile_output_limit") });
      server.state.catalogCodes.push({ ...published, code: "profile_output_limit", hint: "Check the profile warning." });
      expect(await body("explain", { code: "profile_output_limit" })).toMatchObject({
        hint: "Check the profile warning.", kit_hint: expect.stringContaining("condensing.other.max_output_tokens"),
      });
    } finally { await client.close(); }
  });

  it.each(["appears", "clears"])("accepts a reviewed save when the output warning %s", async change => {
    const { collection, findings } = await selectedFindings();
    const path = PROFILES + "/court/document";
    const { version, profile } = await call("GET", path);
    Object.assign(profile.reading, { enabled: true, model: "gpt-test", instruction: "Read.", other: { max_output_tokens: 4096 } });
    const old = await call("PUT", path, { version, profile });
    expect(old.limits).not.toHaveProperty("warnings");
    const oldSchema = await call("GET", PROFILES + "/schema");
    expect(oldSchema["x-warning-codes"]).not.toHaveProperty("profile_output_limit");
    server.state.kbOrders.outputLimits = "checked";
    const schema = await call("GET", PROFILES + "/schema");
    expect(schema["x-warning-codes"].profile_output_limit).toContain("Reasoning");
    expect(schema["x-schema-version"]).not.toBe(oldSchema["x-schema-version"]);
    expect((await call("GET", "/api/v1/meta/capabilities")).kb_order_profiles.schema_version).toBe(schema["x-schema-version"]);
    const read = ["kb-order", "profile", "court"];
    const warning = { reason_code: "profile_output_limit", columns: [], message: expect.stringContaining("4,096") };
    expect((await run(read)).json()).toMatchObject({ version: old.version, limits: { warnings: [warning] } });
    expect((await cli(sb, read)).stdout).toContain("Profile warning: profile_output_limit: The output limit");
    server.state.kbOrders.outputLimits = "unchecked";
    const { client, body } = await connect();
    try {
      const unchecked = await body("kb_order_profile", { slug: "court" });
      expect(unchecked.limits.warnings).toMatchObject([warning]);
      expect(unchecked.limits.warnings[0].message).toContain("Findings could not be checked. Completeness is uncertain.");
      const file = await snapshot("court", doc => { doc.profile.reading.other.max_output_tokens = 8192; });
      server.state.kbOrders.outputLimits = "checked";
      const observed = { ...warning, message: expect.stringContaining("A preparation reached its output limit") };
      const finding = { ...findings[0], detail: { reason_code: "output_cut_off" } };
      const harmless = { ...finding, judgement: "harmless" };
      collection.findings = change === "clears" ? [finding] : [harmless];
      const args = { slug: "court", file };
      const preview = await body("kb_order_profile_save", args);
      expect(preview).toMatchObject({ sent: false, preview: "instance" });
      if (change === "clears") expect(preview.profile_warnings).toMatchObject([observed]);
      else expect(preview).not.toHaveProperty("profile_warnings");
      // The dry run restores a private copy of the collections.
      server.state.kbOrders.collections[0]!.findings = change === "appears" ? [finding] : [harmless];
      const saved = await body("kb_order_profile_save", { ...args, confirm: preview.confirm_token });
      expect(saved).toMatchObject({ sent: true, changed: true });
      if (change === "appears") expect(saved.profile_warnings).toMatchObject([observed]);
      else expect(saved).not.toHaveProperty("profile_warnings");
      for (const request of sent("PUT", path).slice(-2)) expect(request.body).not.toHaveProperty("limits");
      expect((await call("GET", path)).profile.reading.other.max_output_tokens).toBe(8192);
      expect(judgements()).toHaveLength(0);
    } finally { await client.close(); }
  });

  it("explains an unread index source even on an instance that predates the warning", async () => {
    server.state.kbOrders.release = "2026.12.8";
    const code = "profile_index_list_not_read";
    const explanation = {
      code,
      kind: "cli",
      message: expect.stringContaining("does not read"),
      hint: expect.stringContaining("reading.lists_read"),
    };
    const result = await run(["explain", code]);
    expect(result.json()).toMatchObject(explanation);
    expect(result.code).toBe(0);
    const { client, body } = await connect();
    try {
      expect(await body("explain", { code })).toMatchObject(explanation);
    } finally {
      await client.close();
    }
  });

  it.each(["main", "2026.12.8"] as const)("reads, previews and saves reserved index and list names on %s", async release => {
    server.state.kbOrders.release = release;
    const codes = ["profile_index_name_reserved", "profile_list_field_reserved"];
    const hints = ["index or contradictions", "end of the warning"];
    const created = await profile("court");
    const document = created.profile;
    Object.assign(document.reading, { enabled: true, model: "gpt-test", instruction: "Read dates." });
    document.reading.lists.push({ name: "parts", type: "json", role: "hidden", items: {
      type: "object", properties: { label: { type: "string" }, quote_source: { type: "string" } },
    } });
    document.metadata.column_order.push("parts");
    document.indexes = [{ name: "index", sources: [{ list: "key_statements", title: "title" }] }];
    const stored = await call("PUT", `${PROFILES}/court/document`, { version: created.version, profile: document });
    const file = await snapshot("court", doc => { doc.profile.fetch.max_file_mb = 10; });
    const read = ["kb-order", "profile", "court"];
    const save = ["kb-order", "profile", "save", "court", file];
    const warnings = [
      expect.objectContaining({ reason_code: codes[0], columns: ["index"] }),
      expect.objectContaining({ reason_code: codes[1], columns: ["parts"], message: expect.stringContaining("Reserved here: quote_source.") }),
    ];
    const schema = await call("GET", PROFILES + "/schema");
    const { client, body } = await connect();
    try {
      for (const [i, code] of codes.entries()) {
        expect((await run(["explain", code])).json()).toMatchObject({ code, hint: expect.stringContaining(hints[i]!) });
        expect(await body("explain", { code })).toMatchObject({ code, hint: expect.stringContaining(hints[i]!) });
        expect(Object.hasOwn(schema["x-warning-codes"], code)).toBe(release === "main");
      }
      for (const command of [read, save, [...save, "--confirm"]]) {
        const output = await cli(sb, command);
        expect(output.code, output.stderr).toBe(0);
        for (const code of codes) expect(output.stdout.includes(code)).toBe(release === "main");
      }
      const current = await body("kb_order_profile", { slug: "court" });
      const preview = await body("kb_order_profile_save", { slug: "court", file });
      const saved = await body("kb_order_profile_save", { slug: "court", file, confirm: preview.confirm_token });
      expect(saved).toMatchObject({ sent: true });
      expect(current.version).not.toBe(stored.version);
      if (release === "main") {
        expect(current.limits.warnings).toEqual(expect.arrayContaining(warnings));
        expect(preview.profile_warnings).toEqual(expect.arrayContaining(warnings));
        expect(saved.profile_warnings).toEqual(expect.arrayContaining(warnings));
      } else {
        expect(current.limits.warnings ?? []).toEqual([]);
        expect(preview).not.toHaveProperty("profile_warnings");
        expect(saved).not.toHaveProperty("profile_warnings");
      }
    } finally { await client.close(); }
  });

  it("shows, copies and saves both prefix settings, and compares an omitted setting as unchanged", async () => {
    const create = ["kb-order", "profile", "create", "court", "--access", "tenant"];
    expect((await cli(sb, create)).stdout).toContain("fetch.prefix_plain_numbers=false");
    expect((await run([...create, "--confirm"])).json()).toMatchObject({ profile: { fetch: { prefix_plain_numbers: false } } });
    const read = ["kb-order", "profile", "court"];
    const file = await snapshot("court", () => {});
    const save = ["kb-order", "profile", "save", "court", file];
    const { client, body } = await connect();
    try {
      for (const value of [true, false]) {
        await snapshot("court", doc => { doc.profile.fetch.prefix_plain_numbers = value; });
        const preview = await body("kb_order_profile_save", { slug: "court", file });
        expect(preview).toMatchObject({ prefix_plain_numbers: value });
        expect(await body("kb_order_profile_save", { slug: "court", file, confirm: preview.confirm_token })).toMatchObject({ sent: true, prefix_plain_numbers: value });
        expect((await cli(sb, read)).stdout).toContain(`prefix_plain_numbers=${value}`);
        expect((await body("kb_order_profile", { slug: "court" })).profile.fetch.prefix_plain_numbers).toBe(value);
        expect(parse(readFileSync(path.join(sb.home, file), "utf8")).profile.fetch.prefix_plain_numbers).toBe(value);
        const copy = ["kb-order", "profile", "create", `copy-${value}`, "--access", "tenant", "--copy-of", "court"];
        expect((await cli(sb, copy)).stdout).toContain(`fetch.prefix_plain_numbers=${value}`);
        expect((await run([...copy, "--confirm"])).json()).toMatchObject({ profile: { fetch: { prefix_plain_numbers: value } } });
        await snapshot("court", doc => { delete doc.profile.fetch.prefix_plain_numbers; });
        expect((await run(save)).json()).toMatchObject({ changed_parts: [], prefix_plain_numbers: value });
        expect((await run([...save, "--confirm"])).json()).toMatchObject({ sent: true, changed: false, prefix_plain_numbers: value });
        expect(sent("PUT", PROFILES).at(-1)?.body).toMatchObject({ profile: { fetch: expect.not.objectContaining({ prefix_plain_numbers: expect.anything() }) } });
        expect(parse(readFileSync(path.join(sb.home, file), "utf8")).profile.fetch.prefix_plain_numbers).toBe(value);
      }
      for (const value of [null, "true", 1]) {
        await snapshot("court", doc => { doc.profile.fetch.prefix_plain_numbers = value; });
        expect((await run(save)).json()).toMatchObject({ error: { code: "profile_schema_invalid", message: expect.stringContaining("prefix_plain_numbers") } });
      }
    } finally { await client.close(); }
  });

  it("reports the unsupported profile setting before sending a save on an older instance", async () => {
    server.state.kbOrders.release = "2026.12.8";
    await profile("court");
    const file = await snapshot("court", doc => {
      expect(doc.profile.fetch).not.toHaveProperty("prefix_plain_numbers");
      doc.profile.fetch.prefix_plain_numbers = false;
    });
    const save = ["kb-order", "profile", "save", "court", file];
    const refused = await run(save);
    expect(refused.code).toBe(3);
    expect(refused.json()).toMatchObject({ error: { code: "profile_schema_invalid", message: expect.stringContaining("prefix_plain_numbers"), details: { sent: false } } });
    expect(sent("PUT", PROFILES)).toEqual([]);
  });

  it("keeps an older profile readable and passes through the new refusal on preview and confirmed save", async () => {
    server.state.kbOrders.release = "2026.12.8";
    const created = await profile("court");
    const document = created.profile;
    Object.assign(document.reading, { enabled: true, model: "gpt-test", instruction: "Read key statements." });
    document.indexes = [{ name: "statements", sources: [{ list: "key_statment", title: "title" }] }];
    const legacy = await call("PUT", `${PROFILES}/court/document`, { version: created.version, profile: document });
    const file = await snapshot("court", doc => { doc.profile.fetch.max_file_mb = 10; });
    const read = ["kb-order", "profile", "court"];
    const save = ["kb-order", "profile", "save", "court", file];
    const args = { slug: "court", file };
    const warning = {
      reason_code: "profile_index_list_not_read", columns: ["key_statment"],
      message: "An index names a list this profile does not read, so that list adds no rows to it.",
    };
    const refusal = {
      error: {
        code: "profile_invalid", status: 422, details: { reason_code: "profile_index_invalid" },
        message: expect.stringContaining("indexes[0].sources[0].list names 'key_statment', which is not a list this profile reads. Lists it reads: key_statements."),
        hint: expect.stringContaining("reading.lists_read"),
      },
    };
    const { client, body } = await connect();
    try {
      const oldSchema = await call("GET", PROFILES + "/schema");
      expect(oldSchema["x-warning-codes"]).not.toHaveProperty(warning.reason_code);
      expect((await run(read)).json<J>().limits.warnings ?? []).not.toContainEqual(warning);
      expect((await body("kb_order_profile", { slug: "court" })).limits.warnings ?? []).not.toContainEqual(warning);
      expect((await run(save)).json()).toMatchObject({ sent: false, preview: "instance" });
      const oldPreview = await body("kb_order_profile_save", args);
      expect(oldPreview).toMatchObject({ sent: false, preview: "instance", confirm_token: expect.any(String) });

      server.state.kbOrders.release = "8597";
      const newSchema = await call("GET", PROFILES + "/schema");
      expect(newSchema["x-schema-version"]).not.toBe(oldSchema["x-schema-version"]);
      expect(newSchema["x-warning-codes"][warning.reason_code]).toBe(warning.message);
      expect((await call("GET", "/api/v1/meta/capabilities")).kb_order_profiles.schema_version).toBe(newSchema["x-schema-version"]);
      const shown = await cli(sb, read);
      expect(shown.code).toBe(0);
      expect(shown.stdout).toContain(`Profile warning: ${warning.reason_code}: key_statment: ${warning.message}`);
      expect((await run(read)).json()).toMatchObject({ limits: { warnings: [warning] } });
      expect(await body("kb_order_profile", { slug: "court" })).toMatchObject({ limits: { warnings: [warning] } });

      server.state.requests.length = 0;
      for (const command of [save, [...save, "--confirm"]]) {
        const result = await run(command);
        expect(result.json()).toMatchObject(refusal);
        expect(result.code).toBe(3);
      }
      expect(await body("kb_order_profile_save", args)).toMatchObject(refusal);
      expect(await body("kb_order_profile_save", { ...args, confirm: oldPreview.confirm_token })).toMatchObject(refusal);
      expect(sent("PUT", PROFILES).map(r => r.query?.has("dry_run"))).toEqual([true, false, true, false]);
      expect((await run(read)).json()).toMatchObject({ version: legacy.version, profile: { fetch: legacy.profile.fetch } });

      await snapshot("court", doc => { doc.profile.indexes[0].sources[0].list = "key_statements"; });
      expect((await run([...save, "--confirm"])).json()).toMatchObject({ sent: true });
      expect((await body("kb_order_profile", { slug: "court" })).limits).not.toHaveProperty("warnings");
    } finally {
      await client.close();
    }
  });

  it.each(["current", "older", "document budget"] as const)("omits upper summary costs in text, JSON, MCP and the dialog for %s", async scenario => {
    const { collection, findings, ids, versions, prepare } = await selectedFindings();
    const comparison = scenario === "older" ? "older" : "current";
    findings[1]!.kind = "reading_list_cut";
    if (scenario === "document budget") {
      collection.budgetStoppedDocumentIds = findings.map(() => crypto.randomUUID());
      for (const [index, row] of findings.entries()) Object.assign(row, { kind: "summary_incomplete", stored_document_id: collection.budgetStoppedDocumentIds[index],
        detail: { reason: "budget", reason_code: "ingestion_budget_exceeded" } });
    }
    collection.findings!.push({ ...findings[0], id: crypto.randomUUID(), kind: "summary_incomplete", stored_document_id: null,
      detail: { level: "group", group_key: "B", reasons: ["budget"], reason_code: "ingestion_budget_exceeded" } });
    collection.profileComparison = comparison;
    if (comparison === "current") {
      collection.changedSteps = [];
      collection.repairableReadingIds = ids;
    }
    const { client, body } = await connect();
    const tool = "kb_order_reprepare_findings";
    const args = { external_ref: "AZ-1", finding_id: ids };
    try {
      server.state.requests.length = 0;
      const textPreview = await cli(sb, prepare);
      const jsonPreview = (await run(prepare)).json<J>();
      const mcpPreview = await body(tool, args);
      const prefix = `AZ-1 (${collection.knowledgeBaseId}). `;
      expect(textPreview.code).toBe(0);
      expect.soft(textPreview.stdout.split("\n")).toContain(prefix + reprepareFindingsEffect);
      for (const preview of [jsonPreview, mcpPreview]) {
        expect.soft(preview).toMatchObject({ effect: reprepareFindingsEffect, sent: false });
        expect(preview).not.toHaveProperty("profile_comparison");
        expect(preview.confirm_token).toBe(jsonPreview.confirm_token);
      }
      expect(client.asked).toHaveLength(0);
      expect(sent("POST", "")).toHaveLength(0);

      const confirm = jsonPreview.confirm_token;
      collection.profileComparison = comparison === "current" ? "older" : "current";
      expect((await run(prepare)).json()).toMatchObject({ confirm_token: confirm, sent: false });
      expect(sent("POST", "")).toHaveLength(0);
      collection.profileComparison = comparison;
      const expected = [{ action: "prepare_again", finding_ids: ids, expected_updated_at: versions }];
      const confirmedText = await cli(sb, [...prepare, "--confirm", confirm]);
      expect(confirmedText.code, confirmedText.stderr).toBe(0);
      expect(confirmedText.stdout).toMatch(/Accepted preparation .* without judgement\./);
      expect(judgements().map(r => r.body)).toEqual(expected);

      collection.progress = undefined;
      server.state.requests.length = 0;
      const confirmedJson = (await run([...prepare, "--confirm", confirm])).json<J>();
      expect(confirmedJson).toMatchObject({ sent: true, operation_id: expect.any(String) });
      expect(judgements().map(r => r.body)).toEqual(expected);

      collection.progress = undefined;
      server.state.requests.length = 0;
      const confirmedMcp = await body(tool, { ...args, confirm });
      expect(confirmedMcp).toMatchObject({ sent: true, operation_id: expect.any(String) });
      expect(judgements().map(r => r.body)).toEqual(expected);
      expect(client.asked).toHaveLength(1);
      expect.soft(client.asked[0]).toContain(prefix + reprepareFindingsEffect + " Selected versions: ");
    } finally {
      await client.close();
    }
  });

  it.each([
    ["group", "cut-off"], ["collection", "cut-off"], ["group", "budget"], ["collection", "budget"],
    ["group", "both causes"], ["collection", "with reading"],
  ] as const)("warns about extra model calls before confirming a current %s summary retry (%s)", async (level, scenario) => {
    const { collection, findings, ids } = await selectedFindings();
    collection.changedSteps = [];
    const group_key = level === "collection" ? "collection" : "A";
    const gap = { level, group_key };
    const other = { level: "group" as const, group_key: "B" };
    const cutOff = scenario === "cut-off" || scenario === "both causes";
    const budget = scenario !== "cut-off";
    if (cutOff) collection.cutOffSummaries = [gap, other];
    if (budget) collection.budgetStoppedSummaries = [gap, other];
    const reasons = [...(budget ? ["budget"] : []), ...(cutOff ? ["condense_failed", "output_cut_off"] : [])];
    for (const [index, target] of [gap, other].entries()) {
      Object.assign(findings[index]!, { kind: "summary_incomplete", stored_document_id: null,
        detail: { ...target, reasons, ...(budget && { reason_code: "ingestion_budget_exceeded" }) } });
    }
    const selected = [ids[0]!];
    if (scenario === "with reading") {
      const id = crypto.randomUUID();
      collection.findings!.push({ ...findings[0], id, kind: "reading_incomplete", stored_document_id: crypto.randomUUID(), detail: {} });
      collection.repairableReadingIds = [id];
      selected.unshift(id);
    }
    const command = ["kb-order", "reprepare-findings", "AZ-1", ...selected.flatMap(id => ["--finding-id", id])];
    const tool = "kb_order_reprepare_findings";
    const args = { external_ref: "AZ-1", finding_id: selected };
    const { client, body } = await connect();
    try {
      const warning = "unselected groups and the collection, costing extra model calls. " +
        "If a selected group or collection hit the budget, the run can also retry other budget-stopped groups and the collection.";
      expect((await cli(sb, command)).stdout).toContain(warning);
      const preview = (await run(command)).json<J>();
      expect(preview.effect).toContain(warning);
      expect(await body(tool, args)).toMatchObject({ effect: preview.effect, sent: false });
      expect(judgements()).toHaveLength(0);
      expect(await body(tool, { ...args, confirm: preview.confirm_token })).toMatchObject({ sent: true, operation_id: expect.any(String) });
      expect(client.asked[0]).toContain(warning);
      expect(judgements()[0]!.body).toMatchObject({ finding_ids: selected });
      expect(collection.progress).toMatchObject({ first_step: scenario === "with reading" ? "reading" : "condensing" });
      collection.progress = undefined;
      if (cutOff) collection.cutOffSummaries = [other];
      else collection.budgetStoppedSummaries = [other];
      const refused = await run([...command, "--confirm", preview.confirm_token]);
      expect(refused.code).toBe(4);
      expect(refused.json()).toMatchObject({ error: { code: "collection_profile_current", status: 409 } });
      expect(collection.progress).toBeUndefined();
    } finally { await client.close(); }
  });

  it("explains a current-profile refusal without repeating the request", async () => {
    const { collection, prepare, ids, versions } = await selectedFindings();
    server.state.kbOrders.release = "2026.12.8";
    collection.changedSteps = [];
    const preview = (await run(prepare)).json<J>();
    const args = [...prepare, "--confirm", preview.confirm_token];
    const expected = [{ action: "prepare_again", finding_ids: ids, expected_updated_at: versions }];
    const result = await cli(sb, args);
    expect(result.code).toBe(4);
    expect(result.stderr).toContain("The collection already uses this profile state.");
    expect(result.stderr).toContain("failed reading sections or list windows still open after a timeout.");
    expect(judgements().map(r => r.body)).toEqual(expected);

    server.state.requests.length = 0;
    const jsonResult = await run(args);
    expect(jsonResult.code).toBe(4);
    expect(jsonResult.json()).toMatchObject({ error: { code: "collection_profile_current", status: 409 } });
    expect(judgements().map(r => r.body)).toEqual(expected);
    expect(collection.progress).toBeUndefined();
  });

  it("keeps batch and finding confirmations identical across CLI, MCP and terminal handoffs", async () => {
    const { ids, prepare, judge } = await selectedFindings();
    const dialog = await connect();
    const terminal = await connect("cannot ask");
    try {
      for (const [command, tool, args] of [
        [["kb-order", "reprepare-batch", "court", "--all"], "kb_order_reprepare_batch", { slug: "court", all: true }],
        [prepare, "kb_order_reprepare_findings", { external_ref: "AZ-1", finding_id: ids }],
        [judge, "kb_order_judge", { external_ref: "AZ-1", action: "acknowledged", finding_id: ids }],
      ] as const) {
        const human = (await run([...command])).json<J>();
        const token = human.confirm_token;
        expect(token).toMatch(/^[0-9a-f]{12}$/);
        const client = await dialog.body(tool, args);
        expect(client.confirm_token).toBe(token);
        expect(client.confirm).toContain(token);
        expect(JSON.parse(client.next_command.slice(tool.length + 1)).confirm).toBe(token);
        const handoff = await terminal.body(tool, args);
        expect(handoff.needs_person).toBe("terminal");
        for (const text of [human.confirm, human.next_command, handoff.confirm, handoff.person_command]) {
          expect(text).toContain(`--confirm ${token}`);
        }
      }
      expect(judgements()).toHaveLength(0);
      expect(sent("POST", PROFILES + "/court/preparations").some(r => (r.body as J)?.confirmation)).toBe(false);
    } finally {
      await dialog.client.close();
      await terminal.client.close();
    }
  });

  it("passes the exact token from a client without a dialog to the person's terminal", async () => {
    const c = await staleCollection();
    const { client, body } = await connect("cannot ask");
    try {
      const args = { slug: "court", knowledge_base_id: c.knowledgeBaseId, tenant: `kb-order-write-${tenants}` };
      const shown = await body("kb_order_reprepare", args);
      expect(shown.needs_person).toBe("terminal");
      const token = shown.confirm.match(/--confirm ([0-9a-f]{12})/)?.[1];
      expect(token).toMatch(/^[0-9a-f]{12}$/);
      expect(shown.person_command).toContain(`--confirm ${token}`);
      expect(await body("kb_order_reprepare", { ...args, confirm: token })).toMatchObject({ error: { code: "confirm_needs_person" } });
      const accepted = await run(["kb-order", "reprepare", args.slug, args.knowledge_base_id, "--tenant", args.tenant, "--confirm", token]);
      expect(accepted.code, accepted.stdout).toBe(0);
    } finally { await client.close(); }
  });

  it.each(["main", "e4fd4f90c"] as const)("follows metadata without restarting it and explains actual stops on %s", async release => {
    server.state.kbOrders.release = release;
    const c = await staleCollection();
    c.changedSteps = ["metadata"];
    const args = ["kb-order", "reprepare", "court", c.knowledgeBaseId];
    const preview = (await run(args)).json<J>();
    const accepted = await run([...args, "--confirm", preview.confirm_token]);
    expect(accepted.code, accepted.stdout).toBe(0);
    expect(accepted.json()).toMatchObject({ preparation_note: expect.stringContaining("can continue automatically") });
    const id = c.progress!.id;
    const list = ["kb-order", "preparations", "court", "--operation-id", id];
    const running = await cli(sb, list);
    expect(running.stdout).toMatch(/45 minutes.*made progress or is waiting for capacity/);
    expect(running.stdout).not.toMatch(/failed|Preview a start/);
    const { client, body } = await connect();
    try {
      const status = () => body("kb_order_preparations", { slug: "court", operation_id: id });
      expect((await status()).items[0]).toMatchObject({ progress: { id, status: "running" }, preparation_note: expect.stringContaining("Keep following") });
      const report = await body("kb_order_preparation", { external_ref: "AZ-1" });
      expect(report.preparation_note).toContain("can continue automatically");
      if (release !== "main") {
        expect((await run(["explain", "time_limit"])).json()).toMatchObject({ error: { code: "code_unknown" } });
        Object.assign(c.progress!, { status: "stopped", reason: { code: "preparation_failed", message: "Check the step." } });
        expect((await status()).items[0]).not.toHaveProperty("preparation_note");
        return;
      }
      for (const [code, note, hint] of [
        ["time_limit", "saved progress", "Preview resume"],
        ["cleanup_incomplete", "cleanup storage", "cleanup storage"],
        ["acl_reconciliation_pending", "document permissions", "reconciliation"],
      ] as const) {
        const explanation = (await run(["explain", code])).json<J>();
        expect(explanation).toMatchObject({ code, area: "knowledge_base", hint: expect.stringContaining(hint) });
        Object.assign(c.progress!, { status: "stopped", reason: { code, message: `${explanation.message} ${explanation.hint}`, count: 0 } });
        const stopped = await cli(sb, list);
        expect(stopped.code).toBe(0);
        expect(stopped.stdout).toContain(hint);
        expect(stopped.stdout).not.toContain("continue automatically");
        expect((await status()).items[0]).toMatchObject({ progress: { id, status: "stopped", reason: { code } }, preparation_note: expect.stringContaining(note) });
      }
      expect((await run(args)).json()).toMatchObject({ resume: true, sent: false });
    } finally {
      await client.close();
    }
  });

  it.each(["main", "m5", "m4"] as const)("keeps raw list evidence and reports projected advice before approval on %s", async release => {
    const { file, collection } = await listExample(release);
    const { client, body } = await connect();
    try {
      const read = await body("kb_order_profile", { slug: "court" });
      const create = await body("kb_order_profile_create", { slug: "new", access: "tenant" });
      const indexes = await body("kb_order_preparation", { external_ref: "AZ-1", include: ["indexes"] });
      expect(indexes.collection.index_details.lists).toEqual(collection.indexLists);
      if (release === "m4") expect(indexes.collection).not.toHaveProperty("changed_steps");
      else expect(indexes.collection).toMatchObject({ changed_steps: [], first_changed_step: null });
      const preview = await body("kb_order_profile_save", { slug: "court", file });
      expect(preview).toMatchObject({ sent: false, impact: { changed_steps: ["reading"] },
        plan: { older_collections: release === "m4" ? [] : [collection.knowledgeBaseId] } });
      expect(preview.warnings).toContainEqual(expect.stringContaining("Pins can still differ"));
      for (const limits of [read.limits, create.result.limits]) {
        if (release === "main") {
          expect(limits).toMatchObject({
            list_sources: { key_statements: { source: "none", reason: "reading_disabled" } },
            warnings: [{ reason_code: "profile_list_without_producer", columns: ["key_statements"] }],
          });
        } else {
          expect(limits).not.toHaveProperty("list_sources");
          expect(limits).not.toHaveProperty("warnings");
        }
      }
      if (release === "main") {
        expect(preview.warnings).toContain("List dates: reading");
        expect(preview.warnings).toContain("List key_statements: none (list_not_selected)");
        expect(preview.warnings).toContainEqual(expect.stringContaining("profile_list_without_producer: key_statements"));
      } else expect(preview.warnings.join(" ")).not.toMatch(/List key_statements:|List dates:|Profile warning:/);
    } finally {
      await client.close();
    }
  });

  it.each(["main", "m5", "m4"] as const)("asks a person separately for each judgement and preparation from findings on %s", async release => {
    server.state.kbOrders.release = release;
    const { collection, ids } = await selectedFindings();
    const { client, body } = await connect();
    try {
      const selection = { external_ref: "AZ-1", finding_id: ids };
      for (const action of ["harmless", "unjudged", "prepare_again"]) {
        const tool = action === "prepare_again" ? "kb_order_reprepare_findings" : "kb_order_judge";
        const args = action === "prepare_again" ? selection : { ...selection, action };
        const preview = await body(tool, args);
        if (release === "m4") {
          expect(preview.error.code).toBe("operation_unavailable");
          expect(judgements()).toHaveLength(0);
          continue;
        }
        expect(preview).toMatchObject({ needs_person: "client", sent: false });
        const result = await body(tool, { ...args, confirm: preview.confirm_token });
        expect(client.asked.at(-1)).toContain(ids[0]);
        if (action === "prepare_again") {
          expect(client.asked.at(-1)).toContain(reprepareFindingsEffect);
          if (release === "main") expect(result.progress.id).toBe(collection.progress!.id);
          else expect(result.next).toContain("kb_order_preparations");
        } else {
          expect(result.findings[0].judgement).toBe(action);
          expect(collection.progress).toBeUndefined();
        }
      }
    } finally {
      await client.close();
    }
  });

  it.each(["finding_changed", "finding_closed", "finding_not_found"])("rereads conflicts without resending after %s", async reason => {
    const { findings, ids, collection } = await selectedFindings();
    const { client, body } = await connect();
    try {
      const args = { external_ref: "AZ-1", finding_id: ids, action: "acknowledged" };
      const preview = await body("kb_order_judge", args);
      client.setRequestHandler(ElicitRequestSchema, async () => {
        if (reason === "finding_changed") findings[0]!.updated_at = "2026-12-18T10:00:00Z";
        else if (reason === "finding_closed") findings[0]!.lifecycle = "closed";
        else collection.findings = [];
        return { action: "accept", content: { approve: true } };
      });
      const result = await body("kb_order_judge", { ...args, confirm: preview.confirm_token });
      expect(result.error.details.reason_code).toBe(reason);
      expect(judgements()).toHaveLength(1);
      if (reason === "finding_not_found") expect(result.error.hint).toContain("collection reference");
      else {
        expect(result.error.details.current.findings[0]).toMatchObject(findings[0]!);
        expect(result.error.hint).toContain("fresh preview");
        expect(sent("GET", findingsPath)).toHaveLength(3);
      }
    } finally {
      await client.close();
    }
  });

  it("checks all members again after the person answers the batch prompt", async () => {
    const c = await staleCollection();
    const { client, body } = await connect();
    try {
      const args = { slug: "court", all: true };
      const preview = await body("kb_order_reprepare_batch", args);
      client.setRequestHandler(ElicitRequestSchema, async () => {
        c.documents++;
        return { action: "accept", content: { approve: true } };
      });
      const result = await body("kb_order_reprepare_batch", { ...args, confirm: preview.confirm_token });
      expect(result.error).toMatchObject({ code: "preparation_profile_changed", details: { sent: false } });
      expect(c.batch).toBeUndefined();
    } finally {
      await client.close();
    }
  });

  it.each(["main", "m5", "m4"] as const)("separates batch and queue approvals even in YOLO mode on %s", async release => {
    server.state.kbOrders.release = release;
    const c = await staleCollection();
    const { client, body } = await connect();
    try {
      const start = (input: J) => body("kb_order_reprepare_batch", { slug: "court", ...input });
      const stop = (input: J) => body("kb_order_cancel_batch", { slug: "court", batch_id: c.batch?.id ?? crypto.randomUUID(), ...input });
      const preview = await start({ all: true });
      if (release === "m4") {
        expect(preview.error.code).toBe("operation_unavailable");
        expect((await stop({})).error.code).toBe("operation_unavailable");
        expect(sent("POST", PROFILES + "/court/preparations")).toHaveLength(0);
        return;
      }
      expect(await start({})).toMatchObject({ sent: false, total: 1 });
      expect(preview).toMatchObject({ needs_person: "client", sent: false });
      expect(await start({ knowledge_base_id: [c.knowledgeBaseId], confirm: preview.confirm_token })).toMatchObject({ token_mismatch: true });
      expect(client.asked).toHaveLength(0);
      const accepted = await start({ all: true, confirm: preview.confirm_token });
      expect(accepted).toMatchObject({ batch_id: c.batch!.id, next: expect.stringContaining("kb_order_cancel_batch") });
      expect(client.asked[0]).toContain(c.knowledgeBaseId);
      expect(client.asked[0]).toContain(preview.items[0].target);
      expect(await body("kb_order_preparations", { slug: "court", batch_id: c.batch!.id })).toMatchObject({ total: 1 });
      const cancel = await stop({});
      expect(cancel).toMatchObject({ needs_person: "client", sent: false });
      expect(await stop({ confirm: preview.confirm_token })).toMatchObject({ token_mismatch: true });
      expect(client.asked).toHaveLength(1);
      expect(await stop({ confirm: cancel.confirm_token })).toMatchObject({ cancelled: 1 });
      expect(client.asked).toHaveLength(2);
      expect(client.asked[1]).toContain("Running steps continue");
    } finally {
      await client.close();
    }
  });

  it.each(["main", "m5", "m4"] as const)("requires a person for one preparation over MCP on %s", async release => {
    server.state.kbOrders.release = release;
    const c = await staleCollection();
    const { client, body } = await connect();
    try {
      const prepare = (extra: J) => body("kb_order_reprepare", { slug: "court", knowledge_base_id: c.knowledgeBaseId, ...extra });
      const preview = await prepare({});
      if (release === "m4") {
        expect(preview.error.code).toBe("operation_unavailable");
        expect(sent("POST", PROFILES + "/court/preparations")).toHaveLength(0);
        return;
      }
      expect(preview).toMatchObject({ needs_person: "client", sent: false });
      c.documents++;
      expect(await prepare({ confirm: preview.confirm_token })).toMatchObject({ token_mismatch: true });
      expect(client.asked).toHaveLength(0);
      const fresh = await prepare({});
      expect(await prepare({ confirm: fresh.confirm_token })).toMatchObject({ sent: true, progress: { status: "running" } });
      expect(client.asked).toHaveLength(1);
      expect(client.asked[0]).toContain(c.knowledgeBaseId);
      expect(client.asked[0]).toContain(fresh.plan.target);
    } finally {
      await client.close();
    }
  });

  it("binds the source version and key to the person's confirmation even in YOLO mode", async () => {
    const { version } = await profile("source");
    const { client, body } = await connect();
    try {
      const create = (args: J) => body("kb_order_profile_create", { slug: "manuals", access: "tenant", copy_of: "source", ...args });
      const preview = await create({});
      expect(preview).toMatchObject({ copy_of_version: version, needs_person: "client", idempotency_key: expect.any(String) });
      const args = { copy_of_version: version, idempotency_key: preview.idempotency_key, confirm: preview.confirm_token };
      expect(preview.next_command).toContain(`"copy_of_version":"${version}"`);
      expect(preview.next_command).toContain(args.idempotency_key);
      expect(await create({ ...args, idempotency_key: "0b0e8d8e-6b39-4d1c-9a4b-6c1f3a2f9e10" })).toMatchObject({ token_mismatch: true });
      const source = () => [...server.state.kbOrders.profiles.values()].find((item) => item.slug === "source")!;
      source().body.metadata = { columns: [{ name: "court", type: "string" }] };
      expect(await create({ idempotency_key: args.idempotency_key, confirm: args.confirm })).toMatchObject({ token_mismatch: true });
      expect(client.asked).toHaveLength(0);
      expect(await create(args)).toMatchObject({
        error: { status: 409, details: { reason_code: "profile_copy_source_version_conflict" } },
      });
      expect(server.state.kbOrders.profiles.size).toBe(1);
      const fresh = await create({});
      expect(fresh.copy_of_version).not.toBe(version);
      const displayed = fresh.confirm.match(/"confirm":"([0-9a-f]{12})"/)?.[1];
      expect(displayed).toBe(fresh.confirm_token);
      const approved = { copy_of_version: fresh.copy_of_version, idempotency_key: fresh.idempotency_key, confirm: displayed };
      expect(await create(approved)).toMatchObject({ created: true, copy_of_version: fresh.copy_of_version });
      expect(client.asked[0]).toContain(version);
      expect(client.asked[1]).toContain(fresh.copy_of_version);
      source().body.condensing = { levels: true };
      expect(await create(approved)).toMatchObject({ replayed: true, changed: false });
    } finally {
      await client.close();
    }
  });

  it.each(["main", "238f049ae"] as const)("handles reading pointer previews over MCP on %s", async release => {
    server.state.kbOrders.release = release;
    const file = await pointerSnapshot();
    const { client, body } = await connect();
    try {
      const args = { slug: "court", file };
      const preview = await body("kb_order_profile_save", args);
      if (release !== "main") {
        expect(preview.error.message).toContain("does not publish reading.search_pointers");
        return;
      }
      expect(preview).toMatchObject({ search_pointers: { requested: true, packaged: false }, impact: { changed_steps: ["indexes"] } });
      expect(preview.warnings).toContainEqual(expect.stringContaining("retained reading"));
      expect(await body("kb_order_profile_save", { ...args, confirm: preview.confirm_token })).toMatchObject({ sent: true });
      expect((await body("kb_order_profile", { slug: "court" })).profile.reading.search_pointers).toBe(true);
    } finally {
      await client.close();
    }
  });

  it("warns before copying on M4 and refuses a required version over MCP", async () => {
    server.state.kbOrders.release = "m4";
    const { version } = await profile("source");
    const { client, body } = await connect();
    try {
      const args = { slug: "manuals", access: "tenant", copy_of: "source" };
      expect(await body("kb_order_profile_create", { ...args, copy_of_version: version })).toMatchObject({ error: { code: "operation_unavailable" } });
      const preview = await body("kb_order_profile_create", args);
      expect(preview.warnings).toContainEqual(expect.stringContaining("does not check the source profile version"));
      expect(await body("kb_order_profile_create", { ...args, confirm: preview.confirm_token })).toMatchObject({ created: true });
      expect(client.asked[0]).toContain("source version unchecked");
    } finally {
      await client.close();
    }
  });

  it("needs the person's yes for every kb_order tool that changes the instance, in YOLO mode too", async () => {
    const { client, body } = await connect();
    try {
      const tools = (await client.listTools()).tools.filter((t) => t.name.startsWith("kb_order_") && t.name !== "kb_order_profile" && !t.annotations?.readOnlyHint);
      expect(tools.map((t) => t.name).sort()).toEqual([
        "kb_order_cancel_batch",
        "kb_order_gate_off",
        "kb_order_gate_set",
        "kb_order_judge",
        "kb_order_profile_create",
        "kb_order_profile_propagate_schema",
        "kb_order_profile_remove",
        "kb_order_profile_save",
        "kb_order_reprepare",
        "kb_order_reprepare_batch",
        "kb_order_reprepare_findings",
        "kb_order_settings_set",
      ]);
      expect(tools.find((t) => t.name === "kb_order_profile_save")?.description).toContain("`kb_order_preparation`");
      expect(tools.find((t) => t.name === "kb_order_profile_save")?.description).toContain("collection.changed_steps (even [])");
      expect(tools.find((t) => t.name === "kb_order_profile_propagate_schema")?.description).toContain("Pinned collections are skipped.");
      const preview = await body("kb_order_profile_create", { slug: "manuals", access: "tenant" });
      expect(preview).toMatchObject({ changed: false, needs_person: "client", confirm_token: expect.any(String) });
      expect(server.state.kbOrders.profiles.size).toBe(0);
      const created = await body("kb_order_profile_create", { slug: "manuals", access: "tenant", confirm: preview.confirm_token });
      expect(created).toMatchObject({ created: true });
      expect(client.asked).toHaveLength(1);
    } finally {
      await client.close();
    }
  });
});
