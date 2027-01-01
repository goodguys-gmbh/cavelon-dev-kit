import { randomUUID } from "node:crypto";
import { errorFromResponse } from "../src/http.js";
import { kbOrderRefusal } from "../src/kb-order-support.js";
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
const PERMISSIONS = ["agents.view", "harnesses.manage", "knowledge_bases.manage", "knowledge_bases.view", "settings.manage", "settings.view"];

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

async function call(method: string, p: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; data: J }> {
  const response = await fetch(`${server.url}${p}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "X-Tenant-Id": tenant, ...headers, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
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
  it("ignores only the output warning when comparing read-only limits on supporting instances", async () => {
    const { version, profile, limits } = await create("manuals");
    const warning = { reason_code: "profile_output_limit", columns: [], message: "Earlier advice." };
    const [existing] = limits.warnings;
    expect(existing.reason_code).toBe("profile_list_without_producer");
    const echoed = { version, profile, limits: { ...limits, warnings: [existing, warning] } };
    const refused = { status: 422, data: { error: { reason_code: "profile_readonly_field" } } };
    expect(await save("manuals", echoed)).toMatchObject(refused);
    server.state.kbOrders.outputLimits = "checked";
    const saved = await save("manuals", echoed);
    expect(saved.status).toBe(200);
    expect(saved.data.limits).toEqual(limits);
    server.state.kbOrders.outputLimits = "unchecked";
    const current = await read("manuals");
    expect(current.limits.warnings).toEqual([existing, { ...warning, message: "Findings could not be checked. Completeness is uncertain." }]);
    for (const supplied of [limits, echoed.limits]) {
      expect(await save("manuals", { ...echoed, limits: supplied })).toMatchObject({ status: 200, data: { limits: current.limits } });
    }
    const other = { ...existing, message: "Changed." };
    expect(await save("manuals", { ...echoed, limits: { ...limits, warnings: [other, warning] } })).toMatchObject(refused);
    expect(await save("manuals", { ...echoed, limits: { ...limits, pages_per_document: 1 } })).toMatchObject(refused);
    const enabled = await save("manuals", withReading(current));
    expect(enabled.data.limits.warnings).toEqual([current.limits.warnings[1]]);
    server.state.kbOrders.outputLimits = "checked";
    const snapshot = await read("manuals");
    expect(await save("manuals", snapshot)).toMatchObject({ status: 200 });
  });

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

async function served(): Promise<OpenApiDoc> {
  return (await (await fetch(`${server.url}/openapi.json`)).json()) as OpenApiDoc;
}

describe("older releases", () => {
  it("publishes the read marker and required guide fields only on the latest preview", async () => {
    const path = "/api/v1/agents/{agent_id}/research-guide/preview";
    const draft = { settings: {}, bindings: [] };
    const endpoint = path.replace("{agent_id}", randomUUID());
    const op = operationAt(doc, "POST", path)!;
    expect(op).toMatchObject({ operationId: "previewPreparedCollectionResearchGuide", readOnly: true });
    expect(op.responses["200"]?.content?.["application/json"]?.schema).toEqual({ $ref: "#/components/schemas/GuidePreviewResponse" });
    const schemas = doc.components!.schemas as J;
    expect(schemas.GuidePreviewResponse.required.toSorted()).toEqual([
      "descriptions", "effective_descriptions", "guide", "label_overrides", "labels", "mixed_labels", "new_wording", "profile", "profiles",
    ]);
    expect(await ok("POST", endpoint, path, draft)).toMatchObject({ profile: null, effective_descriptions: {} });
    server.state.kbOrders.release = "bfa7c7ada";
    const old = await served();
    expect(operationAt(old, "POST", path)?.readOnly).toBe(false);
    expect(old.components!.schemas).not.toHaveProperty("GuidePreviewResponse");
    expect((await call("POST", endpoint, draft)).data).not.toHaveProperty("effective_descriptions");
  });

  it.each(["main", "bfa7c7ada", "e4fd4f90c", "d3172d898", "238f049ae", "m5", "m4"] as const)("serves consistent profile and trace contracts on %s", async release => {
    server.state.kbOrders.release = release;
    const profile = (await call("GET", PROFILES + "/schema")).data;
    const caps = (await call("GET", "/api/v1/meta/capabilities")).data;
    expect(caps.kb_order_profiles.schema_version).toBe(profile["x-schema-version"]);
    expect("document_processing_failed" in profile["x-reason-codes"]).toBe(release === "main" || release === "bfa7c7ada");
    const schemas = (await served()).components!.schemas as J;
    for (const name of ["ConversationTraceSpanResponse", "AgentRunTraceSpanResponse"]) {
      const fields = schemas[name].properties.attributes_json.anyOf[0].properties;
      expect("search_pointers" in fields).toBe(release === "main" || release === "bfa7c7ada");
    }
    const catalog = (await call("GET", "/api/v1/meta/error-catalog")).data;
    for (const code of ["time_limit", "cleanup_incomplete", "acl_reconciliation_pending"]) {
      expect(catalog.api_error_codes.some((entry: J) => entry.code === code)).toBe(release === "main" || release === "bfa7c7ada");
    }
  });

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

describe("M5 contracts", () => {
  const profile = PROFILES + "/p";
  const plans = profile + "/preparations";
  const template = PROFILES + "/{slug}/preparations";
  const reference = "/api/v1/knowledge-bases/by-ref/A";
  const byRef = "/api/v1/knowledge-bases/by-ref/{external_ref}";
  const findings = reference + "/findings";
  const judge = findings + "/judge";
  const collection = (externalRef = "A") => seedOrder({ externalRef, profileSlug: "p" }).collection;
  const key = { "Idempotency-Key": "repeat" };

  beforeEach(async () => {
    server.state.tenantFlags.set(tenant, new Map([["KNOWLEDGE_BASE_ORDERS", true]]));
    await create("p");
  });

  it("binds both preview and create to the source version and includes it in replay matching", async () => {
    const source = (await read("p")).version;
    const body = { slug: "copy", name: "Copy", access: { mode: "tenant" }, copy_of: "p", copy_of_version: source };
    for (const path of [PROFILES, PROFILES + "?dry_run=true"]) {
      const bad = await call("POST", path, { ...body, copy_of: undefined });
      expect(bad).toMatchObject({ status: 422, data: { error: { code: "profile_invalid", reason_code: "profile_invalid" } } });
      const stale = await call("POST", path, { ...body, copy_of_version: "old" });
      check("POST", PROFILES, 409, stale.data);
      const error = kbOrderRefusal("profile.create", errorFromResponse(stale.status, stale.data, "copying"));
      expect(error).toMatchObject({ status: 409, code: "profile_conflict", details: { reason_code: "profile_copy_source_version_conflict" }, hint: expect.stringContaining("source profile") });
    }
    const preview = await ok("POST", PROFILES + "?dry_run=true", PROFILES, body);
    expect(preview).toMatchObject({ dry_run: true, plan: { template: "created" }, result: { profile: { slug: "copy" } } });
    const created = await call("POST", PROFILES, body, key);
    expect(created.status).toBe(201);
    await save("p", withReading(await read("p")));
    expect(await call("POST", PROFILES, body, key)).toEqual(created);
    expect(await call("POST", PROFILES, { ...body, copy_of_version: "other" }, key)).toMatchObject({ status: 409, data: { error: { code: "idempotency_conflict" } } });
  });

  it("distinguishes a current pin, an earlier pin and a legacy collection in the three reads", async () => {
    collection().changedSteps = [];
    collection("B").changedSteps = ["privacy", "reading"];
    collection("C");
    const profiles = await ok("GET", PROFILES, PROFILES);
    expect(profiles[0]).toMatchObject({ collection_count: 3, earlier_profile_collections: 1, first_changed_steps: { privacy: 1 } });
    expect(profiles[0]).not.toHaveProperty("open_findings");
    const page = await ok("GET", profile + "/collections", PROFILES + "/{slug}/collections");
    expect(page).toMatchObject({ collection_count: 3, documents_total: 6, open_findings: 0 });
    for (const [ref, steps] of [["A", []], ["B", ["privacy", "reading"]], ["C", undefined]] as const) {
      const evidence = await ok("GET", reference.replace("/A", "/" + ref) + "/preparation", byRef + "/preparation");
      expect(evidence.collection.changed_steps).toEqual(steps);
      expect(evidence.collection.first_changed_step).toBe(steps ? steps[0] ?? null : undefined);
      expect(evidence.collection).not.toHaveProperty("findings");
    }
    expect(await ok("GET", plans, template)).toMatchObject([{ external_ref: "B", progress: null, batch: null }]);
  });

  it("serves the corrected preparation response schemas and the earlier M5 contract separately", async () => {
    const op = operationAt(doc, "POST", template)!;
    expect(op.responses["200"]?.content?.["application/json"]?.schema).toEqual({ $ref: "#/components/schemas/PreparationPreview" });
    for (const [body, headers, status] of [
      [{}, { "Idempotency-Key": "x".repeat(201) }, 400],
      [{ knowledge_base_id: randomUUID() }, {}, 404],
      [{ confirmation: "bad" }, {}, 422],
    ] as const) {
      const refusal = await call("POST", plans, body, headers);
      expect(refusal.status).toBe(status);
      check("POST", template, status, refusal.data);
    }
    server.state.kbOrders.release = "m5";
    const earlier = (await call("GET", "/openapi.json")).data as OpenApiDoc;
    const responses = operationAt(earlier, "POST", template)!.responses;
    expect(responses["400"]).toBeUndefined();
    expect(responses["200"]?.content?.["application/json"]?.schema).toHaveProperty("anyOf");
    expect((await call("GET", PROFILES + "/schema")).data).not.toHaveProperty("x-warning-codes");
    const old = await call("POST", plans, { confirmation: "bad" });
    expect(old.data).toMatchObject({ error: { code: "request_invalid" } });
    expect(old.data).not.toHaveProperty("reason");
  });

  it("compares pins after saving and rejects an obsolete preview without starting work", async () => {
    collection().changedSteps = [];
    const source = await read("p");
    const body = withReading(source);
    expect((await save("p", body)).status).toBe(200);
    const plan = await ok("POST", plans, template, {});
    expect(plan.collections).toMatchObject([{ changed_steps: ["reading"] }]);
    const updated = await read("p");
    updated.profile.reading.instruction = "Read the last page.";
    expect((await save("p", updated)).status).toBe(200);
    expect(await call("POST", plans, { confirmation: plan.confirmation })).toMatchObject({ status: 409, data: { reason: { code: "preparation_profile_changed" } } });
    expect(await ok("GET", plans, template)).toMatchObject([{ progress: null, batch: null }]);
  });

  it("previews without starting, checks confirmation, replays a 202 and reports interruption and resumption", async () => {
    const c = collection();
    c.changedSteps = ["privacy"];
    const body = { knowledge_base_id: c.knowledgeBaseId };
    const plan = await ok("POST", plans, template, body);
    expect(plan.collections[0]).toMatchObject({ first_step: "convert", refusal: null, cost: { tokens: null, documents: 2 } });
    expect(c.progress).toBeUndefined();
    const wrong = await call("POST", plans, { ...body, confirmation: "a".repeat(64) });
    expect(wrong).toMatchObject({ status: 409, data: { reason: { code: "preparation_profile_changed" } } });
    check("POST", template, 409, wrong.data);
    const start = { ...body, confirmation: plan.confirmation };
    const accepted = await call("POST", plans, start, key);
    expect(accepted.status).toBe(202);
    check("POST", template, 202, accepted.data);
    expect(await call("POST", plans, start, key)).toEqual(accepted);
    expect(await call("POST", plans, { confirmation: plan.confirmation }, key)).toMatchObject({ status: 409, data: { error: { reason_code: "idempotency_conflict" } } });
    expect(await ok("GET", plans, template)).toMatchObject([{ progress: { id: accepted.data.id, status: "running" } }]);
    expect((await ok("GET", reference + "/preparation", byRef + "/preparation")).collection).toMatchObject({ profile_comparison: "preparing", preparation: { id: accepted.data.id } });
    collection();
    expect(c.progress).toMatchObject({ status: "stopped", reason: { code: "superseded_by_source_order" } });
    const resumed = await ok("POST", plans, template, start, 202);
    expect(resumed.id).not.toBe(accepted.data.id);
    expect(c.progress).toMatchObject({ id: resumed.id, status: "running", reason: null });
  });

  it("pages all affected originals while keeping only 25 examples in refusals, and cancels only queued members", async () => {
    const c = collection();
    c.changedSteps = ["fetch"];
    const documents = Array.from({ length: 26 }, () => ({ id: randomUUID(), name: "Missing" })).sort((a, b) => a.id < b.id ? -1 : 1);
    c.blocker = { code: "preparation_original_unavailable", documents };
    collection("B").changedSteps = ["reading"];
    const body = { knowledge_base_id: c.knowledgeBaseId };
    const plan = await ok("POST", plans, template, body);
    const blocked = await call("POST", plans, { ...body, confirmation: plan.confirmation });
    check("POST", template, 409, blocked.data);
    expect(blocked.data.reason).toMatchObject({ count: 26, documents: documents.slice(0, 25) });
    expect(blocked.data.reason).toEqual(plan.collections[0].refusal);
    const path = plans + "/" + c.knowledgeBaseId + "/affected-documents";
    const route = template + "/{knowledge_base_id}/affected-documents";
    const page = await ok("GET", path, route);
    expect(page.documents).toEqual(documents.slice(0, 25));
    expect(await ok("GET", path + "?after=" + page.next_cursor, route)).toEqual({ count: 26, documents: documents.slice(25), next_cursor: null });
    expect(await call("GET", path + "?limit=101")).toMatchObject({ status: 422, data: { error: { reason_code: "request_invalid" } } });
    const batch = await ok("POST", plans, template, {});
    const { id } = await ok("POST", plans, template, { confirmation: batch.confirmation }, 202);
    expect(await ok("GET", plans, template)).toMatchObject([{ batch: { status: "refused" } }, { batch: { status: "queued" } }]);
    for (const cancelled of [1, 0]) {
      expect(await ok("POST", plans + "/" + id + "/cancel", template + "/{batch_id}/cancel")).toEqual({ cancelled });
    }
    expect(await call("POST", plans + "/" + randomUUID() + "/cancel")).toMatchObject({ status: 404, data: { reason: { code: "preparation_batch_not_found" } } });
  });

  function finding(kind = "reading_incomplete", category = "confirmed_loss", document_id = "doc-1"): J {
    const now = "2026-12-17T10:00:00Z";
    return { id: randomUUID(), finding_key: kind, kind, category, document_id, document_label: document_id, lifecycle: "active", judgement: "unjudged",
      title: "Check reading", summary: "Check pages", short_place: "Page 1", detected_at: now, updated_at: now };
  }

  it.each(["main", "2026.12.10"] as const)("serves the findings check and import contracts on %s", async release => {
    server.state.kbOrders.release = release;
    const current = release === "main";
    const schema = (await call("GET", PROFILES + "/schema")).data;
    const caps = (await call("GET", "/api/v1/meta/capabilities")).data;
    expect(caps.kb_order_profiles.schema_version).toBe(schema["x-schema-version"]);
    expect("service_unavailable" in schema["x-reason-codes"]).toBe(current);
    const contract = await served();
    const shapes = contract.components!.schemas as J;
    for (const name of ["GraphPackageImportPreviewResponse", "GraphPackageImportResponse"]) {
      expect("left_out_edges" in shapes[name].properties).toBe(current);
    }
    const catalog = (await call("GET", "/api/v1/meta/error-catalog")).data;
    for (const code of ["output_cut_off", "portable_iteration_harness_requirement_missing"]) {
      expect(catalog.api_error_codes.some((entry: J) => entry.code === code)).toBe(current);
    }
    const c = collection();
    const since = "2026-12-29T11:00:00Z";
    for (const value of [null, since]) {
      c.uncheckedSince = value;
      const result = await call("GET", findings);
      check("GET", byRef + "/findings", 200, result.data, contract);
      expect("unchecked_since" in result.data).toBe(current);
      if (current) expect(result.data.unchecked_since).toBe(value);
    }
    for (const [method, path] of [["GET", byRef + "/findings"], ["POST", byRef + "/findings/judge"],
      ["GET", byRef + "/preparation"], ["GET", PROFILES], ["GET", PROFILES + "/{slug}/collections"]] as const) {
      expect("503" in operationAt(contract, method, path)!.responses).toBe(current);
    }
  });

  it("counts disclosed gaps separately and filters and pages findings without changing the summary", async () => {
    const c = collection();
    c.findings = [finding(), finding("page_map_missing", "evidence_check"), finding("empty_pages", "possible_loss", "doc-2")];
    const page = await ok("GET", findings + "?limit=1", byRef + "/findings");
    expect(page).toMatchObject({ total: 3, counts: { open: 3, confirmed_loss: 1, possible_loss: 1, evidence_check: 1 } });
    const rest = await ok("GET", findings + "?after=" + page.next_cursor, byRef + "/findings");
    expect(rest.next_cursor).toBeNull();
    expect(rest.findings).toHaveLength(2);
    expect(await ok("GET", findings + "?state=open&kind=empty_pages&document=doc-2", byRef + "/findings")).toMatchObject({ total: 1, counts: { open: 3 } });
    const evidence = await ok("GET", reference + "/preparation?include=findings", byRef + "/preparation");
    expect(evidence).toMatchObject({ collection: { open_findings: 2, findings: { open: 3 } }, documents: [{ open_findings: 1 }, { open_findings: 1 }] });
    expect((await ok("GET", PROFILES, PROFILES))[0].open_findings).toBe(2);
    for (const [query, status, code] of [["state=bad", 422, "finding_filter_invalid"], ["after=bad", 400, "finding_cursor_invalid"]] as const) {
      expect(await call("GET", findings + "?" + query)).toMatchObject({ status, data: { error: { reason_code: code } } });
    }
  });

  it("applies delegated document visibility before counting and keeps administration separate from reading", async () => {
    const c = collection();
    const id = randomUUID();
    c.findings = [{ ...finding(), stored_document_id: id }, { ...finding("page_map_missing", "evidence_check"), stored_document_id: id },
      { ...finding("empty_pages", "possible_loss", "doc-2"), stored_document_id: randomUUID() }];
    const reader = server.addToken({ kind: "pat", tenantIds: [tenant], permissions: ["knowledge_bases.view"], visibleFindingDocuments: [id] });
    const headers = { Authorization: "Bearer " + reader };
    expect((await call("GET", findings, undefined, headers)).data).toMatchObject({ total: 1, counts: { open: 1, evidence_check: 0 } });
    expect((await call("GET", reference + "/preparation?include=findings", undefined, headers)).data.collection.open_findings).toBe(1);
    expect((await call("POST", judge, { action: "harmless", finding_ids: [c.findings[0]!.id] }, headers)).status).toBe(403);
    const orderKey = server.addToken({ kind: "key", tenantIds: [tenant], scopes: ["knowledge_bases.order"] });
    const service = { Authorization: "Bearer " + orderKey };
    expect((await call("GET", findings, undefined, service)).data.total).toBe(3);
    expect((await call("GET", plans, undefined, service)).status).toBe(403);
    server.state.tenantFlags.set(tenant, new Map());
    expect(await call("GET", findings)).toMatchObject({ status: 404, data: { error: { reason_code: "order_resource_disabled" } } });
    expect(await call("POST", judge, { action: "prepare_again", finding_ids: [c.findings[0]!.id] })).toMatchObject({
      status: 404, data: { reason: { code: "ordered_collection_not_found" } },
    });
  });

  it("requires every selected reading gap to match before starting targeted repair", async () => {
    const c = collection();
    c.changedSteps = [];
    const section = finding();
    const list = finding("reading_list_cut");
    c.findings = [section, list];
    c.repairableReadingIds = [section.id];
    const request = { action: "prepare_again", finding_ids: [section.id, list.id] };
    expect(await call("POST", judge, request)).toMatchObject({ status: 409, data: { reason: { code: "collection_profile_current" } } });
    expect(c.progress).toBeUndefined();
    c.repairableReadingIds.push(list.id);
    const result = await ok("POST", judge, byRef + "/findings/judge", request, 202);
    expect(c.progress).toMatchObject({ id: result.operation_id, first_step: "reading" });
  });

  it("checks all selections before judging and returns a run ID only on prepare_again", async () => {
    const c = collection();
    c.changedSteps = ["reading"];
    const f = finding();
    c.findings = [f, { ...finding(), lifecycle: "closed" }];
    const body = { action: "acknowledged", finding_ids: [f.id], expected_updated_at: { [f.id]: f.updated_at }, note: "  Seen  " };
    const route = byRef + "/findings/judge";
    for (const [ids, status, reason] of [[[], 422, "finding_judgement_invalid"], [[randomUUID()], 404, "finding_not_found"], [[f.id, c.findings[1]!.id], 409, "finding_closed"]] as const) {
      expect(await call("POST", judge, { ...body, finding_ids: ids })).toMatchObject({ status, data: { error: { reason_code: reason } } });
    }
    expect(f.judgement).toBe("unjudged");
    expect(await ok("POST", judge, route, body)).toMatchObject({ counts: { open: 1, acknowledged: 1 }, findings: [{ judgement_note: "Seen" }] });
    expect(await call("POST", judge, body)).toMatchObject({ status: 409, data: { error: { code: "conflict", reason_code: "finding_changed" } } });
    for (const action of ["harmless", "unjudged", "prepare_again"]) {
      const result = await ok("POST", judge, route, { action, finding_ids: [f.id] }, action === "prepare_again" ? 202 : 200);
      expect(result.counts.open).toBe(action === "harmless" ? 0 : 1);
      expect(result).not.toHaveProperty("id");
      if (action === "prepare_again") expect(result.operation_id).toBe(c.progress?.id);
      else expect(result).not.toHaveProperty("operation_id");
    }
    expect(c.progress?.status).toBe("running");
    expect(f.judgement).toBe("unjudged");
  });

  it("reports graph ownership only within scope and keeps extractor and tenant conflicts distinct", async () => {
    const step = (await save("p", withReading(await read("p")))).data.profile.reading.harness_id;
    const agents = "/api/v1/agents";
    const owner = { reason_code: "kb_order_managed_harness", profile_slug: "p" };
    const graph = await call("POST", agents, { harness_id: step });
    expect(graph).toMatchObject({ status: 409, data: owner });
    check("POST", agents, 409, graph.data);
    const id = randomUUID();
    server.state.kbOrders.graphAgentHarness.set(id, step);
    expect(await call("PATCH", agents + "/" + id, {})).toMatchObject({ status: 409, data: owner });
    const scoped = server.addToken({ kind: "key", tenantIds: [tenant], scopes: ["admin"], allowedHarnessIds: [randomUUID()] });
    const hidden = await call("POST", agents, { harness_id: step }, { Authorization: "Bearer " + scoped });
    expect(hidden).toEqual({ status: 409, data: { detail: expect.any(String) } });
    const h = (await call("POST", "/api/v1/harnesses", { slug: "extractor", name: "Extractor" })).data;
    collection().extractorHarnessId = h.id;
    expect(await call("DELETE", "/api/v1/harnesses/" + h.id)).toMatchObject({ status: 409, data: { code: "ordered_metadata_extractor_in_use" } });
    const conflict = await patchTenant({ secret_replacements: { "kb_order_callback:test": "" }, remove_secret_keys: ["kb_order_callback:test"] });
    expect(conflict.status).toBe(422);
    const error = kbOrderRefusal("tenant-settings.write", errorFromResponse(422, conflict.data, "changing settings"));
    expect(error).toMatchObject({ code: "order_settings_invalid", details: { reason_code: "order_settings_secret_conflict" }, hint: expect.stringContaining("one change") });
  });

  it("keeps M4 free of M5 routes, parameters, fields, notices and reasons", async () => {
    const h = (await call("POST", "/api/v1/harnesses", { slug: "chat", name: "Chat" })).data;
    const turn = { harness_id: h.id, message: "Ready?" };
    server.state.chatNotices = [{ code: "collection_preparation_incomplete", message: "The collection is being prepared again." }];
    expect((await ok("POST", "/api/v1/chat", "/api/v1/chat", turn)).notices).toEqual(server.state.chatNotices);
    collection().changedSteps = ["convert"];
    server.state.kbOrders.release = "m4";
    expect((await call("POST", "/api/v1/chat", turn)).data).not.toHaveProperty("notices");
    expect((await call("GET", PROFILES)).data[0]).not.toHaveProperty("earlier_profile_collections");
    expect((await call("GET", reference + "/preparation")).data.collection).not.toHaveProperty("changed_steps");
    expect((await call("GET", reference + "/preparation?include=findings")).status).toBe(422);
    for (const path of [profile + "/collections", plans, findings]) expect((await call("GET", path)).status).toBe(404);
    const schema = (await call("GET", PROFILES + "/schema")).data;
    expect(schema["x-reason-codes"]).not.toHaveProperty("profile_copy_source_version_conflict");
    expect((await call("GET", "/api/v1/meta/capabilities")).data.kb_order_profiles.schema_version).toBe(schema["x-schema-version"]);
    expect((await call("POST", PROFILES, { slug: "test", name: "Copy", access: {}, copy_of: "p", copy_of_version: "old" })).status).toBe(422);
  });
});
