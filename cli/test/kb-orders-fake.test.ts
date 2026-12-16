import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { OpenApiDoc } from "../src/contracts.js";
import { operationAt, schemaErrors } from "../src/openapi.js";
import { kbOrderState, seedKbOrder } from "./fake-kb-orders.js";
import { openapiSnapshot, startFakeServer, type FakeServer } from "./fake-server.js";

/**
 * The fake's KB order profiles, orders and tenant settings: every success
 * body in the snapshot's shape, and the refusals the instance's routes give,
 * so the commands built on them later are tested against what the instance
 * does. An older release (`m1`, `m0`) serves the routes and fields it had.
 */

type J = Record<string, any>;

let server: FakeServer;
let doc: OpenApiDoc;
let tenant: string;
let token: string;
let tenants = 0;

const PROFILES = "/api/v1/knowledge-bases/order-profiles";
const PERMISSIONS = ["harnesses.manage", "knowledge_bases.manage", "knowledge_bases.view", "settings.manage", "settings.view"];

beforeAll(async () => {
  doc = JSON.parse(openapiSnapshot()) as OpenApiDoc;
  server = await startFakeServer();
});
afterAll(() => server.close());

// Each test gets a tenant of its own, so its profiles, harnesses and orders start empty.
beforeEach(() => {
  server.state.kbOrders = kbOrderState();
  tenant = server.addTenant(`kb-orders-${++tenants}`);
  // An administrator's permissions, as the profile and order routes ask for them.
  token = server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant, permissions: PERMISSIONS });
});

async function call(method: string, p: string, body?: unknown): Promise<{ status: number; data: J }> {
  const response = await fetch(`${server.url}${p}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "X-Tenant-Id": tenant, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: (await response.json()) as J };
}

function check(method: string, template: string, status: number, data: unknown, against: OpenApiDoc = doc) {
  const op = operationAt(against, method, template);
  expect(op, `${method} ${template} is in the snapshot`).toBeDefined();
  const schema = op!.responses[String(status)]?.content?.["application/json"]?.schema;
  expect(schema, `${method} ${template} documents ${status}`).toBeDefined();
  expect(schemaErrors(against, schema!, data)).toEqual([]);
}

async function ok(method: string, p: string, template: string, body?: unknown, status = 200): Promise<any> {
  const answer = await call(method, p, body);
  expect(answer.status, JSON.stringify(answer.data)).toBe(status);
  check(method, template, status, answer.data);
  return answer.data;
}

const create = (slug: string, extra: J = {}) =>
  ok("POST", PROFILES, PROFILES, { slug, name: `Profile ${slug}`, access: { mode: "tenant" }, ...extra }, 201);
const read = (slug: string) => ok("GET", `${PROFILES}/${slug}/document`, `${PROFILES}/{slug}/document`);
const save = (slug: string, body: J) => call("PUT", `${PROFILES}/${slug}/document`, body);
const tenantDetail = () => ok("GET", `/api/v1/tenants/${tenant}`, "/api/v1/tenants/{tenant_id}");
const patchTenant = (body: J) => call("PATCH", `/api/v1/tenants/${tenant}`, body);

/** The document with reading turned on: a first instruction and model build the step's harness. */
function withReading(document: J): J {
  const profile = structuredClone(document.profile);
  profile.reading = { ...profile.reading, enabled: true, model: "gpt-test", instruction: "Read every page." };
  return { version: document.version, profile };
}

function seedOrder(init: { externalRef: string; profileSlug: string; [field: string]: unknown }) {
  return seedKbOrder(server.state.kbOrders, server.state.kbs, { tenantId: tenant, ...init });
}

const stepHarness = async (slug: string, step: string) => (await read(slug)).profile[step].harness_id as string;
const harnessIds = async () => ((await call("GET", "/api/v1/harnesses")).data as unknown as J[]).map((h) => h.id as string);

describe("profiles", () => {
  it("creates an empty profile with its own template, lists it and reads its document", async () => {
    expect(await ok("GET", PROFILES, PROFILES)).toEqual([]);
    const created = await create("contracts");
    expect(created.profile).toMatchObject({ slug: "contracts", name: "Profile contracts", use: { access: { mode: "tenant", mode_chosen: true } } });
    expect(created.limits).toMatchObject({ template_storage: "managed", template_shared_with: [], step_ownership: { reading: false } });
    expect(await ok("GET", PROFILES, PROFILES)).toEqual([expect.objectContaining({ slug: "contracts", usable: true, blocked_code: null })]);
    expect((await read("contracts")).version).toBe(created.version);
  });

  it("refuses a create without access, a taken slug and a copy of an unknown profile, in the route's error body", async () => {
    const noAccess = await call("POST", PROFILES, { slug: "a", name: "A" });
    expect(noAccess).toMatchObject({ status: 422, data: { detail: [{ type: "missing", loc: ["body", "access"] }] } });
    await create("a");
    expect(await call("POST", PROFILES, { slug: "a", name: "Other", access: { mode: "tenant" } })).toMatchObject({
      status: 409,
      data: { error: { code: "profile_exists", message: "Profile 'a' already exists in this tenant. Choose another slug.", reason_code: "profile_exists" } },
    });
    expect(await call("POST", PROFILES, { slug: "b", name: "B", access: { mode: "tenant" }, copy_of: "nope" })).toMatchObject({
      status: 422,
      data: { error: { code: "profile_unknown", message: "No profile 'nope' is configured for this tenant.", reason_code: "kb_order_profile_unknown" } },
    });
    expect(await call("POST", PROFILES, { slug: "c", name: "C", access: { mode: "source_system" } })).toMatchObject({
      status: 422,
      data: { error: { code: "profile_invalid", message: "access.mode requires kb_orders.chat_external_ref_claim", reason_code: "profile_sign_in_claim_required" } },
    });
  });

  it("copies a profile with its settings and its own copy of each step the source owns", async () => {
    await create("source");
    const saved = await save("source", withReading(await read("source")));
    expect(saved.status, JSON.stringify(saved.data)).toBe(200);
    const copy = await create("copy", { copy_of: "source" });
    expect(copy.profile.reading).toMatchObject({ enabled: true, instruction: "Read every page.", model: "gpt-test" });
    expect(copy.profile.reading.harness_id).not.toBe(await stepHarness("source", "reading"));
    expect(copy.limits.step_ownership).toMatchObject({ reading: true });
  });

  it("saves with the version it read, reports the changed steps, and refuses a stale version with 409", async () => {
    await create("p");
    const first = await read("p");
    const saved = await save("p", withReading(first));
    expect(saved.status, JSON.stringify(saved.data)).toBe(200);
    check("PUT", `${PROFILES}/{slug}/document`, 200, saved.data);
    expect(saved.data.impact).toEqual({ changed_steps: ["reading"], collections: 0, documents: 0, collections_with_different_access: 0 });
    expect(saved.data.version).not.toBe(first.version);
    expect(await save("p", withReading(first))).toEqual({
      status: 409,
      data: { error: { code: "profile_conflict", message: "The stored profile has changed. Reload it.", reason_code: "profile_conflict" } },
    });
    const missing = await call("GET", `${PROFILES}/missing/document`);
    check("GET", `${PROFILES}/{slug}/document`, 404, missing.data);
    expect(missing).toMatchObject({ status: 404, data: { error: { code: "profile_unknown", reason_code: "kb_order_profile_not_found" } } });
  });

  it("counts the collections and documents a changed step touches", async () => {
    await create("p");
    seedOrder({ externalRef: "case-1", profileSlug: "p", items: 3 });
    const saved = await save("p", withReading(await read("p")));
    expect(saved.data.impact).toMatchObject({ changed_steps: ["reading"], collections: 1, documents: 3 });
  });

  it("takes renames of stored names and refuses one that names nothing stored", async () => {
    await create("p");
    const first = await read("p");
    first.profile.metadata.columns = [{ name: "court", type: "string" }];
    const withColumn = await save("p", { version: first.version, profile: first.profile });
    expect(withColumn.status, JSON.stringify(withColumn.data)).toBe(200);
    const renamed = structuredClone(withColumn.data.profile);
    renamed.metadata.columns = [{ name: "tribunal", type: "string" }];
    expect(await save("p", { version: withColumn.data.version, profile: renamed, renames: { columns: { missing: "tribunal" } } })).toMatchObject({
      status: 422,
      data: { error: { code: "profile_invalid", message: "renames.columns: 'missing' is not stored on this profile", reason_code: "profile_rename_source_missing" } },
    });
    const done = await save("p", { version: withColumn.data.version, profile: renamed, renames: { columns: { court: "tribunal" } } });
    expect(done.status, JSON.stringify(done.data)).toBe(200);
    expect(done.data.profile.metadata.column_order).toEqual(["tribunal"]);
  });

  it("deletes a removed step's harness, keeps one used elsewhere, and refuses while it runs", async () => {
    await create("p");
    const withStep = (await save("p", withReading(await read("p")))).data;
    const harness = withStep.profile.reading.harness_id as string;
    const off = (from: J) => {
      const profile = structuredClone(from.profile);
      profile.reading = { ...profile.reading, enabled: false };
      return { version: from.version, profile };
    };

    server.state.kbOrders.busy.set(harness, "a run (run-1)");
    expect(await save("p", off(withStep))).toEqual({
      status: 409,
      data: { error: { code: "profile_step_busy", message: "Step 'reading' still has a run (run-1) in progress. Try again when it has finished.", reason_code: "profile_step_busy" } },
    });
    expect((await read("p")).profile.reading.harness_id).toBe(harness);
    server.state.kbOrders.busy.clear();

    server.state.kbOrders.retained.set(harness, ["trigger 'nightly'"]);
    const kept = await save("p", off(withStep));
    expect(kept.status, JSON.stringify(kept.data)).toBe(200);
    expect(kept.data.impact.kept_managed_harnesses).toEqual([
      { harness_id: harness, slug: "p-reading", name: "Profile p – Read", released_to_solutions: true, reasons: ["trigger 'nightly'"] },
    ]);
    expect(await harnessIds()).toContain(harness);

    const again = (await save("p", withReading(await read("p")))).data;
    const second = again.profile.reading.harness_id as string;
    const deleted = await save("p", off(again));
    expect(deleted.data.impact.kept_managed_harnesses).toBeUndefined();
    expect(server.state.harnesses.some((h) => h.id === second)).toBe(false);
  });

  it("copies the metadata schema onto the profile's collections, as a dry run unless told otherwise", async () => {
    await create("p");
    const first = await read("p");
    first.profile.metadata.columns = [{ name: "court", type: "string" }];
    expect((await save("p", { version: first.version, profile: first.profile })).status).toBe(200);
    seedOrder({ externalRef: "case-1", profileSlug: "p" });
    const template = `${PROFILES}/{slug}/propagate-schema`;
    const dry = await ok("POST", `${PROFILES}/p/propagate-schema`, template, {});
    expect(dry).toMatchObject({ dry_run: true, applied: 1, corpora: [{ new_columns: ["document.court"], changed: true }] });
    await ok("POST", `${PROFILES}/p/propagate-schema`, template, { dry_run: false });
    expect(await ok("POST", `${PROFILES}/p/propagate-schema`, template, {})).toMatchObject({ applied: 0, skipped: 1 });
  });
});

describe("removing a profile", () => {
  it("removes the profile and its dedicated template and answers the new settings version", async () => {
    const created = await create("p");
    const templateId = (await ok("GET", PROFILES, PROFILES))[0].knowledge_base_id as string;
    const before = (await tenantDetail()).kb_orders_version as string;
    const removed = await ok("DELETE", `${PROFILES}/p?kb_orders_version=${before}&profile_version=${created.version}`, `${PROFILES}/{slug}`);
    expect(removed).toMatchObject({
      removed: "p",
      template_knowledge_base_id: templateId,
      template_knowledge_base_deleted: true,
      deleted_managed_harnesses: [],
      kept_managed_harnesses: [],
    });
    expect(removed.kb_orders_version).toBe((await tenantDetail()).kb_orders_version);
    expect(removed.kb_orders_version).not.toBe(before);
    expect(server.state.kbs.some((k) => k.id === templateId)).toBe(false);
  });

  it("refuses a stale settings or profile version, a profile in use and a step still running", async () => {
    const created = await create("p");
    expect(await call("DELETE", `${PROFILES}/p?kb_orders_version=stale`)).toMatchObject({ status: 409, data: { error: { code: "profile_conflict", reason_code: "order_settings_version_conflict" } } });
    expect(await call("DELETE", `${PROFILES}/p?profile_version=stale`)).toMatchObject({ status: 409, data: { error: { code: "profile_conflict" } } });
    expect(await call("DELETE", `${PROFILES}/missing`)).toMatchObject({ status: 404, data: { error: { code: "profile_unknown", reason_code: "kb_order_profile_not_found" } } });

    const saved = (await save("p", withReading({ version: created.version, profile: created.profile }))).data;
    server.state.kbOrders.busy.set(saved.profile.reading.harness_id, "a run (run-2)");
    expect(await call("DELETE", `${PROFILES}/p`)).toMatchObject({ status: 409, data: { error: { code: "profile_step_busy" } } });
    expect((await ok("GET", PROFILES, PROFILES)).map((p: J) => p.slug)).toEqual(["p"]);
    server.state.kbOrders.busy.clear();

    seedOrder({ externalRef: "case-1", profileSlug: "p", state: "in_progress" });
    expect(await call("DELETE", `${PROFILES}/p`)).toEqual({
      status: 409,
      data: { error: { code: "profile_in_use", message: "Profile 'p' cannot be removed while 1 ordered collection and 1 unfinished order depend on it.", reason_code: "profile_in_use" } },
    });
  });

  it("reports the step harnesses it deleted and the ones it kept", async () => {
    const created = await create("p");
    const saved = (await save("p", withReading({ version: created.version, profile: created.profile }))).data;
    const harness = saved.profile.reading.harness_id as string;
    server.state.kbOrders.retained.set(harness, ["sandbox 'lab'"]);
    const removed = await ok("DELETE", `${PROFILES}/p`, `${PROFILES}/{slug}`);
    expect(removed.deleted_managed_harnesses).toEqual([]);
    expect(removed.kept_managed_harnesses).toEqual([expect.objectContaining({ harness_id: harness, reasons: ["sandbox 'lab'"] })]);
    // Released: the solution lists show it again and it takes direct writes.
    expect(await harnessIds()).toContain(harness);
  });
});

describe("tenant settings", () => {
  it("answers kb_orders_version, saves with it, and refuses a stale one with 409", async () => {
    await create("p");
    const detail = await tenantDetail();
    expect(detail.settings.kb_orders.profiles.p).toMatchObject({ access: { mode: "tenant" } });
    const kbOrders = { ...detail.settings.kb_orders, default_profile: "p" };
    const saved = await patchTenant({ settings: { kb_orders: kbOrders }, kb_orders_version: detail.kb_orders_version });
    expect(saved.status, JSON.stringify(saved.data)).toBe(200);
    check("PATCH", "/api/v1/tenants/{tenant_id}", 200, saved.data);
    expect(saved.data.settings.kb_orders.default_profile).toBe("p");
    expect(saved.data.kb_orders_version).not.toBe(detail.kb_orders_version);
    expect(await patchTenant({ settings: { kb_orders: kbOrders }, kb_orders_version: detail.kb_orders_version })).toEqual({
      status: 409,
      data: { detail: "The tenant's KB Order settings were changed by another administrator. Reload and review the current settings before saving." },
    });
  });

  it("refuses to drop a profile with dedicated storage or one in use, and a step harness as the answering harness", async () => {
    await create("p");
    const detail = await tenantDetail();
    expect(await patchTenant({ settings: { kb_orders: { ...detail.settings.kb_orders, profiles: {} } } })).toEqual({
      status: 409,
      data: { detail: "Remove profile 'p' in Settings → KB Order so its dedicated storage is removed with it." },
    });
    seedOrder({ externalRef: "case-1", profileSlug: "p" });
    expect(await patchTenant({ settings: { kb_orders: { ...detail.settings.kb_orders, profiles: {} } } })).toMatchObject({
      status: 409,
      data: { detail: "Profile 'p' cannot be removed while 1 ordered collection and 0 unfinished orders depend on it." },
    });
    const step = (await save("p", withReading(await read("p")))).data.profile.reading.harness_id;
    const current = (await tenantDetail()).settings.kb_orders;
    expect(await patchTenant({ settings: { kb_orders: { ...current, default_answer_harness: step } } })).toEqual({
      status: 422,
      data: {
        detail: `settings.kb_orders.default_answer_harness names a managed preparation step harness of order profile p, which cannot be used as an answering chat harness.`,
      },
    });
  });

  it("switches the sign-in gate only with compatible access modes, and counts the collections it affects", async () => {
    await create("p");
    seedOrder({ externalRef: "case-1", profileSlug: "p" });
    const current = (await tenantDetail()).settings.kb_orders;
    const gated = { ...current, chat_external_ref_claim: "case_refs" };
    expect(await patchTenant({ settings: { kb_orders: gated } })).toEqual({
      status: 422,
      data: { detail: "Switching the sign-in gate for all ordered collections requires a compatible access.mode in this write for profiles: p" },
    });
    const switched = await patchTenant({ settings: { kb_orders: { ...gated, profiles: { p: { ...current.profiles.p, access: { mode: "source_system" } } } } } });
    expect(switched.status, JSON.stringify(switched.data)).toBe(200);
    check("PATCH", "/api/v1/tenants/{tenant_id}", 200, switched.data);
    expect(switched.data.ordered_collections_affected_by_gate_switch).toBe(1);
    // A later write that leaves the claim out keeps it.
    const kept = await patchTenant({ settings: { kb_orders: { profiles: switched.data.settings.kb_orders.profiles } } });
    expect(kept.data.settings.kb_orders.chat_external_ref_claim).toBe("case_refs");
    expect(kept.data.ordered_collections_affected_by_gate_switch).toBeUndefined();
  });
});

describe("managed objects", () => {
  it("hides a profile's step harness from the harness list and refuses writes to it with a pointer to the profile", async () => {
    await create("p");
    const step = (await save("p", withReading(await read("p")))).data.profile.reading.harness_id as string;
    const slug = server.state.harnesses.find((h) => h.id === step)!.slug;
    expect(await harnessIds()).not.toContain(step);
    for (const ref of [step, `by-slug/${slug}`]) {
      expect(await call("GET", `/api/v1/harnesses/${ref}`)).toMatchObject({ status: 200, data: { managed_by_profile_slug: "p" } });
    }
    const message = "Edit this preparation step in Settings → KB Order, profile p.";
    // A dev-kit operation adds its catalog code; a plain route answers FastAPI's detail.
    expect(await call("POST", `/api/v1/harnesses/${step}/activate`, {})).toMatchObject({
      status: 409,
      data: { detail: message, code: "conflict", message, docs: expect.any(String), reason_code: "kb_order_managed_harness", profile_slug: "p" },
    });
    const locked = await call("PATCH", `/api/v1/harnesses/${step}`, { name: "Renamed" });
    check("PATCH", "/api/v1/harnesses/{harness_id}", 409, locked.data);
    expect(locked).toEqual({ status: 409, data: { detail: message, reason_code: "kb_order_managed_harness", profile_slug: "p" } });
  });

  it("hides an empty dedicated template from the knowledge-base list and refuses writes to it", async () => {
    await create("p");
    const templateId = (await ok("GET", PROFILES, PROFILES))[0].knowledge_base_id as string;
    const listed = (await call("GET", "/api/v1/knowledge-bases")).data.items as J[];
    expect(listed.map((k) => k.id)).not.toContain(templateId);
    const message = "Edit this template in Settings → KB Order, profile p.";
    const locked = await call("PATCH", `/api/v1/knowledge-bases/${templateId}`, { name: "Renamed" });
    check("PATCH", "/api/v1/knowledge-bases/{kb_id}", 409, locked.data);
    expect(locked).toEqual({ status: 409, data: { detail: message, reason_code: "kb_order_managed_template", profile_slug: "p" } });
    expect(await call("POST", `/api/v1/knowledge-bases/${templateId}/documents/upload`, {})).toMatchObject({ status: 409, data: { code: "conflict", message } });
  });
});

describe("orders", () => {
  it("lists newest first in pages, and reads an order, its manifest and the collection's latest order", async () => {
    await create("p");
    const older = seedOrder({ externalRef: "case-1", profileSlug: "p", createdAt: "2026-12-01T10:00:00.000Z", delivered: true });
    const newer = seedOrder({ externalRef: "case-2", profileSlug: "p", createdAt: "2026-12-02T10:00:00.000Z" });
    const first = await ok("GET", "/api/v1/knowledge-bases/orders?limit=1", "/api/v1/knowledge-bases/orders");
    expect(first.items.map((o: J) => o.order_id)).toEqual([newer.order.id]);
    expect(first.has_more).toBe(true);
    const second = await ok("GET", `/api/v1/knowledge-bases/orders?limit=1&cursor=${first.next_cursor}`, "/api/v1/knowledge-bases/orders");
    expect(second).toMatchObject({ items: [{ order_id: older.order.id }], has_more: false, next_cursor: null });
    expect(await call("GET", "/api/v1/knowledge-bases/orders?cursor=bad")).toEqual({ status: 422, data: { detail: "Invalid order cursor" } });

    const detail = await ok("GET", `/api/v1/knowledge-bases/orders/${older.order.id}`, "/api/v1/knowledge-bases/orders/{order_id}");
    expect(detail).toMatchObject({ previous_id: newer.order.id, next_id: null, position: 2, total: 2 });
    expect(await call("GET", "/api/v1/knowledge-bases/orders/00000000-0000-0000-0000-000000000000")).toEqual({ status: 404, data: { detail: "Order not found" } });

    const manifest = "/api/v1/knowledge-bases/orders/{order_id}/manifest";
    const delivered = await ok("GET", `/api/v1/knowledge-bases/orders/${older.order.id}/manifest`, manifest);
    expect(delivered).toMatchObject({ source: "delivered", manifest: { retrieval: { token: "[redacted]" } }, item_count: 2 });
    const rebuilt = await ok("GET", `/api/v1/knowledge-bases/orders/${newer.order.id}/manifest`, manifest);
    expect(rebuilt.source).toBe("reconstructed");
    expect(rebuilt.caveats.map((c: J) => c.field)).toEqual(["created_at", "retrieval", "profile", "items"]);
    expect(JSON.stringify(rebuilt)).not.toContain("source-token");
  });

  it("reads a collection's latest order only where the tenant has orders enabled", async () => {
    await create("p");
    const { order } = seedOrder({ externalRef: "case-1", profileSlug: "p" });
    const byRef = "/api/v1/knowledge-bases/by-ref/case-1/order";
    expect(await call("GET", byRef)).toEqual({
      status: 404,
      data: { error: { code: "unknown_knowledge_base", message: "The knowledge-base order resource is not enabled for this tenant.", reason_code: "order_resource_disabled" } },
    });
    server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
    expect(await ok("GET", byRef, "/api/v1/knowledge-bases/by-ref/{external_ref}/order")).toMatchObject({ order_id: order.id, state: "completed", chat_ready: true });
    expect(await call("GET", "/api/v1/knowledge-bases/by-ref/unknown/order")).toMatchObject({ status: 404, data: { error: { code: "unknown_knowledge_base" } } });
  });

  it("tells an ordered collection and a profile's template from any other knowledge base", async () => {
    await create("p");
    const { collection } = seedOrder({ externalRef: "case-1", profileSlug: "p" });
    const templateId = (await ok("GET", PROFILES, PROFILES))[0].knowledge_base_id as string;
    const template = "/api/v1/knowledge-bases/{kb_id}/order-binding";
    expect(await ok("GET", `/api/v1/knowledge-bases/${collection.knowledgeBaseId}/order-binding`, template)).toMatchObject({
      ordered: true, external_ref: "case-1", profile_slug: "p", state: "completed",
    });
    expect(await ok("GET", `/api/v1/knowledge-bases/${templateId}/order-binding`, template)).toEqual({ ordered: false, template_for: ["p"] });
    expect(await ok("GET", "/api/v1/knowledge-bases/not-a-uuid/order-binding", template)).toEqual({ ordered: false, template_for: [] });
  });
});

describe("older releases", () => {
  async function served(): Promise<OpenApiDoc> {
    return (await (await fetch(`${server.url}/openapi.json`)).json()) as OpenApiDoc;
  }

  it("m1 has no create, remove, renames or kb_orders_version, and ignores the last on a write", async () => {
    await create("p");
    server.state.kbOrders.release = "m1";
    const m1 = await served();
    expect(operationAt(m1, "POST", PROFILES)).toBeUndefined();
    expect(operationAt(m1, "DELETE", `${PROFILES}/{slug}`)).toBeUndefined();
    expect(operationAt(m1, "PUT", `${PROFILES}/{slug}/document`)).toBeDefined();
    expect(await call("POST", PROFILES, { slug: "q", name: "Q", access: { mode: "tenant" } })).toMatchObject({ status: 405 });
    expect(await call("DELETE", `${PROFILES}/p`)).toMatchObject({ status: 404 });

    const document = await read("p");
    const renames = await save("p", { ...withReading(document), renames: {} });
    expect(renames).toMatchObject({ status: 422, data: { detail: [{ type: "extra_forbidden", loc: ["body", "renames"] }] } });

    const detail = (await call("GET", `/api/v1/tenants/${tenant}`)).data;
    check("GET", "/api/v1/tenants/{tenant_id}", 200, detail, m1);
    expect(detail.kb_orders_version).toBeUndefined();
    const ignored = await patchTenant({ settings: { kb_orders: { ...detail.settings.kb_orders, default_profile: "p" } }, kb_orders_version: "stale" });
    expect(ignored.status).toBe(200);
    check("PATCH", "/api/v1/tenants/{tenant_id}", 200, ignored.data, m1);
    // Nothing hidden or locked before m2.
    const step = (await save("p", withReading(await read("p")))).data.profile.reading.harness_id;
    const current = await read("p");
    check("PUT", `${PROFILES}/{slug}/document`, 200, (await save("p", { version: current.version, profile: current.profile })).data, m1);
    expect(await harnessIds()).toContain(step);
  });

  it("m0 lists profiles and orders but has no profile document", async () => {
    await create("p");
    server.state.kbOrders.release = "m0";
    const m0 = await served();
    expect(operationAt(m0, "GET", `${PROFILES}/{slug}/document`)).toBeUndefined();
    expect(operationAt(m0, "GET", PROFILES)).toBeDefined();
    expect(await call("GET", `${PROFILES}/p/document`)).toEqual({ status: 404, data: { detail: "Not Found" } });
    const listed = await call("GET", PROFILES);
    check("GET", PROFILES, 200, listed.data, m0);
    expect(listed.data.map((p: J) => p.slug)).toEqual(["p"]);
  });
});
