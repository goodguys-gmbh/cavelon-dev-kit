import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createContext } from "../src/context.js";
import type { OpenApiDoc } from "../src/contracts.js";
import type { CavelonError } from "../src/errors.js";
import { errorFromResponse } from "../src/http.js";
import type { Io, InStream } from "../src/io.js";
import { callKbOrder, KB_ORDER_OPERATIONS, kbOrderRefusal, kbOrderSupport, kbOrderSupportFrom, offersCopySourceVersion, requireKbOrder, type KbOrderOffer, type KbOrderOperation } from "../src/kb-order-support.js";
import { kitErrorEntry } from "../src/kit-codes.js";
import { kbOrderProfileSchema, withKbOrderRelease, type KbOrderRelease } from "./fake-kb-orders.js";
import { openapiSnapshot, startFakeServer, type FakeServer } from "./fake-server.js";
import { login, sandbox, type Sandbox } from "./helpers.js";

/**
 * The one place that decides whether an instance offers a KB order
 * operation: from its OpenAPI today, so an older instance is refused before
 * anything is sent, in words that say why.
 */

let server: FakeServer;
let sb: Sandbox;

const snapshot = () => JSON.parse(openapiSnapshot()) as OpenApiDoc;
function released(release: KbOrderRelease): OpenApiDoc {
  const doc = snapshot();
  withKbOrderRelease(doc as Record<string, any>, release);
  return doc;
}

function io(): Io {
  return {
    stdout: { write: () => true },
    stderr: { write: () => true },
    stdin: Readable.from([]) as unknown as InStream,
    env: sb.env,
    cwd: sb.home,
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
}
const failure = (promise: Promise<unknown>) => promise.then(() => undefined, (e: unknown) => e as CavelonError);
const sent = (method: string, path: string) => server.state.requests.filter((r) => r.method === method && r.path === path);

beforeAll(async () => {
  server = await startFakeServer();
  const tenant = server.addTenant("acme", "Acme");
  sb = sandbox();
  // Each test reads the OpenAPI the release it plays serves.
  sb.env.CAVELON_CONTRACT_TTL_SECONDS = "0";
  const token = server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant, permissions: ["settings.manage", "knowledge_bases.view"] });
  await login(sb, server.url, token, ["--tenant", "acme"]);
});
afterAll(async () => {
  sb.cleanup();
  await server.close();
});
beforeEach(() => {
  server.state.kbOrders.release = "m3";
  server.state.serveOpenapi = true;
  server.state.requests.length = 0;
});

const OFFER = JSON.parse(readFileSync(new URL("../../contracts/cavelon/meta-capabilities.json", import.meta.url), "utf8")).kb_order_profiles as KbOrderOffer;

describe("what an instance offers", () => {
  it("reads a recent instance's offer from its capabilities first", () => {
    const support = kbOrderSupportFrom(snapshot(), OFFER);
    expect(support.source).toBe("capabilities");
    expect(Object.values(support.operations).every(Boolean)).toBe(true);
    expect(Object.values(support.offers).every(Boolean)).toBe(true);
    expect(support.fields).toEqual({ renames: true, kb_orders_version: true, copy_of_version: true, card_for: true });
    expect(support.schema).toEqual({ path: "/api/v1/knowledge-bases/order-profiles/schema", version: OFFER.schema_version });
    // An offer without an operation takes it away, whatever the OpenAPI publishes.
    const narrow = kbOrderSupportFrom(snapshot(), { ...OFFER, operations: ["document_schema", "preview_update"] });
    expect(narrow.operations).toMatchObject({ "profile.schema": true, "settings.write": false, preparation: false, "profile.create": true });
    expect(narrow.offers).toMatchObject({ preview_update: true, preview_create: false, idempotent_create: false, order_settings: false });
  });

  it("reads the OpenAPI where the instance publishes no offer, but never promises the order settings", () => {
    const support = kbOrderSupportFrom(snapshot());
    expect(support.source).toBe("openapi");
    expect(support.offers).toMatchObject({ preview_create: true, preview_update: true, preview_delete: true, idempotent_create: true, document_schema: true });
    expect(support.offers).toMatchObject({ order_settings: false, preview_order_settings: false });
    expect(support.operations).toMatchObject({ "settings.read": false, "settings.write": false, "tenant-settings.write": true, preparation: true });
  });

  it("tells an m2, m1 and m0 instance by the routes and fields they lack", () => {
    const m2 = kbOrderSupportFrom(released("m2"));
    expect(Object.values(m2.offers).some(Boolean)).toBe(false);
    expect(m2.operations).toMatchObject({ "profile.create": true, "profile.remove": true, "profile.schema": false, preparation: false, "settings.write": false });
    const m1 = kbOrderSupportFrom(released("m1"));
    expect(m1.operations).toMatchObject({ "profile.create": false, "profile.remove": false, "profile.read": true, "profile.save": true, "tenant-settings.write": true });
    expect(m1.fields).toEqual({ renames: false, kb_orders_version: false, copy_of_version: false, card_for: false });
    const m0 = kbOrderSupportFrom(released("m0"));
    expect(m0.operations).toMatchObject({ "profile.read": false, "profile.save": false, "profiles.list": true, "orders.list": true });
  });

  it("leaves an instance without an OpenAPI to answer for itself, but sends it no preview", () => {
    const support = kbOrderSupportFrom(undefined);
    expect(support.source).toBe("unpublished");
    expect(support.operations).toMatchObject({ "profile.save": true, "profile.create": true, "settings.write": false });
    expect(Object.values(support.offers).some(Boolean)).toBe(false);
    expect(support.fields).toEqual({ renames: true, kb_orders_version: true, copy_of_version: false, card_for: false });
  });

  it("recognizes preparation pins on the personal response even when delivery is listed first", () => {
    const personal = { $ref: "#/components/schemas/PreparationPage" };
    const delivery = { $ref: "#/components/schemas/DeliveryPreparationPage" };
    const publishesPins = (schema: unknown) => {
      const doc = snapshot();
      const path = doc.paths[KB_ORDER_OPERATIONS.preparation.path]!;
      path.get = {
        ...(path.get as object),
        responses: { "200": { content: { "application/json": { schema } } } },
      };
      return kbOrderSupportFrom(doc, OFFER).preparationPins;
    };
    expect(publishesPins(personal)).toBe(true);
    expect(publishesPins(delivery)).toBe(false);
    expect(publishesPins({ anyOf: [delivery, personal] })).toBe(true);
    expect(publishesPins({ anyOf: [delivery, { type: "null" }] })).toBe(false);
  });

  it("requires published M5 routes and fields, even with the preparation_state offer", () => {
    const current = kbOrderSupportFrom(snapshot(), OFFER);
    expect(current).toMatchObject({ preparationPins: true, preparationFindings: true });
    expect(offersCopySourceVersion(kbOrderProfileSchema("m5"))).toBe(true);
    expect(offersCopySourceVersion(kbOrderProfileSchema("m4"))).toBe(false);
    expect(offersCopySourceVersion(undefined)).toBe(false);
    for (const doc of [released("m4"), undefined]) {
      const earlier = kbOrderSupportFrom(doc, OFFER);
      expect(earlier).toMatchObject({ preparationPins: false, preparationFindings: false, fields: { copy_of_version: false } });
      for (const [name, spec] of Object.entries(KB_ORDER_OPERATIONS)) {
        if ("requiresOpenApi" in spec) expect(earlier.operations[name as KbOrderOperation], name).toBe(false);
      }
    }
    const partial = snapshot();
    delete partial.paths[KB_ORDER_OPERATIONS["findings.judge"].path];
    expect(kbOrderSupportFrom(partial, OFFER).operations).toMatchObject({ "findings.judge": false, "findings.list": true });
  });

  it("names each operation by a route the snapshot publishes", () => {
    const doc = snapshot();
    for (const [name, { method, path }] of Object.entries(KB_ORDER_OPERATIONS)) {
      expect(kbOrderSupportFrom(doc, OFFER).operations[name as keyof typeof KB_ORDER_OPERATIONS], `${method} ${path}`).toBe(true);
    }
  });

  it("asks the fake's capabilities: an m3 instance offers, an m2 instance publishes none", async () => {
    const ctx = createContext(io(), { json: true });
    expect((await kbOrderSupport(ctx)).source).toBe("capabilities");
    server.state.kbOrders.release = "m2";
    const old = createContext(io(), { json: true });
    const support = await kbOrderSupport(old);
    expect(support.source).toBe("openapi");
    expect(support.offers.preview_update).toBe(false);
    const error = await failure(requireKbOrder(old, "settings.write"));
    expect(error).toMatchObject({
      code: "operation_unavailable",
      message: "This instance does not offer changing the KB order settings (its /api/v1/meta/capabilities lists no kb_order_profiles order_settings).",
      details: { operation: "settings.write", capability: "order_settings", sent: false },
    });
  });
});

describe("refusing before anything is sent", () => {
  it("refuses an operation an m1 instance lacks with operation_unavailable", async () => {
    server.state.kbOrders.release = "m1";
    const ctx = createContext(io(), { json: true });
    const error = await failure(callKbOrder(ctx, "profile.create", { body: { slug: "p", name: "P", access: { mode: "tenant" } } }));
    expect(error).toMatchObject({
      code: "operation_unavailable",
      message: "This instance does not offer creating KB order profiles (POST /api/v1/knowledge-bases/order-profiles is not in its OpenAPI).",
      details: { operation: "profile.create", sent: false },
    });
    expect(error!.hint).toMatch(/older than this feature; `cavelon status` shows its version/);
    expect(sent("POST", "/api/v1/knowledge-bases/order-profiles")).toEqual([]);
  });

  it("refuses a field the instance would drop without a word", async () => {
    server.state.kbOrders.release = "m1";
    const ctx = createContext(io(), { json: true });
    const error = await failure(requireKbOrder(ctx, "tenant-settings.write", ["kb_orders_version"]));
    expect(error).toMatchObject({
      code: "operation_unavailable",
      message: "This instance does not offer a version check on the tenant's KB order settings (PATCH /api/v1/tenants/{tenant_id} does not take kb_orders_version).",
      details: { operation: "tenant-settings.write", field: "kb_orders_version", sent: false },
    });
  });

  it("refuses the profile document on an m0 instance and calls what m2 offers", async () => {
    server.state.kbOrders.release = "m0";
    const old = createContext(io(), { json: true });
    expect(await failure(requireKbOrder(old, "profile.read"))).toMatchObject({ code: "operation_unavailable", details: { operation: "profile.read" } });
    server.state.kbOrders.release = "m2";
    const ctx = createContext(io(), { json: true });
    expect(await callKbOrder<unknown[]>(ctx, "profiles.list")).toEqual([]);
  });

  it("sends what an instance without an OpenAPI is asked, and reads its refusal", async () => {
    server.state.serveOpenapi = false;
    const ctx = createContext(io(), { json: true });
    const error = await failure(callKbOrder(ctx, "profile.read", { params: { slug: ["missing"] } }));
    expect(error).toMatchObject({ code: "profile_unknown", status: 422 });
    expect(error!.message).toMatch(/No profile 'missing' is configured for this tenant\.$/);
    expect(sent("GET", "/api/v1/knowledge-bases/order-profiles/missing/document")).toHaveLength(1);
  });
});

describe("the profile routes' error body", () => {
  it("reads the code, message and field of `{\"error\": {...}}`", () => {
    const error = errorFromResponse(422, { error: { code: "profile_invalid", message: "slug is read-only", field: "slug", request_id: "r-1" } }, "saving a KB order profile");
    expect(error).toMatchObject({ code: "profile_invalid", status: 422, details: { field: "slug" } });
    expect(error.message).toMatch(/slug is read-only$/);
  });

  it("explains the published profile and settings reasons even when absent from the instance error catalog", () => {
    const schema = JSON.parse(readFileSync(new URL("../../contracts/cavelon/order-profile-schema.json", import.meta.url), "utf8")) as {
      "x-reason-codes": Record<string, { code: string; http_status: number[] }>;
    };
    for (const [reason, { code, http_status }] of Object.entries(schema["x-reason-codes"])) {
      if (!/^(?:profile_|order_settings_|finding_)/.test(reason)) continue;
      const operation: KbOrderOperation = reason.startsWith("finding_") ? "findings.judge" : reason.startsWith("order_settings_") ? "settings.write" : "profile.save";
      const error = errorFromResponse(http_status[0]!, { error: { code, message: "Instance detail", reason_code: reason } }, "previewing");
      const entry = kitErrorEntry(reason);
      expect(entry?.hint, reason).toBeTruthy();
      expect(kbOrderRefusal(operation, error), reason).toMatchObject({
        code,
        message: "previewing: Instance detail",
        hint: entry?.hint,
        details: { reason_code: reason },
      });
    }
  });

  it("keeps a bounded preparation reason beside the error and tolerates older envelopes", () => {
    const code = "preparation_original_unavailable";
    const documents = Array.from({ length: 30 }, (_, i) => ({ id: String(i), name: "Original", ignored: true }));
    const reason = { code, message: "Missing originals", count: 40, documents };
    const error = errorFromResponse(409, { error: { code, message: "Refused" }, reason }, "preparing");
    expect(error.details).toEqual({ reason_code: code, reason: { ...reason, documents: documents.slice(0, 25).map(({ id, name }) => ({ id, name })) } });
    expect(error.message).toBe("preparing: Refused");
    const plain = errorFromResponse(409, { error: { code, message: "Refused" }, reason: { documents: null } }, "preparing");
    expect(plain.details).toBeUndefined();
    const owner = errorFromResponse(409, { detail: "Managed", reason_code: "kb_order_managed_harness" }, "writing");
    expect(owner.details).toEqual({ reason_code: "kb_order_managed_harness" });
    expect(owner.hint).toContain("Change it only through the profile");
    expect(errorFromResponse(409, { detail: "Conflict" }, "writing").hint).toBeUndefined();
  });

  it("uses the primary reason on older instances and identifies the profile to edit on a managed-object lock", () => {
    const legacy = errorFromResponse(422, { error: { code: "profile_invalid", message: "Invalid profile" } }, "saving");
    expect(kbOrderRefusal("profile.save", legacy)).toMatchObject({ code: "profile_invalid", hint: expect.stringContaining("--output <file>") });
    const locked = errorFromResponse(409, { detail: "Edit this preparation step in Settings → KB Order, profile manuals." }, "updating a solution");
    expect(locked).toMatchObject({ status: 409, hint: expect.stringContaining("cavelon kb-order profile") });
    expect(locked.message).toContain("profile manuals");
  });
});

describe("preparation refusals", () => {
  it.each([400, 404, 409, 422])("preserves HTTP %i with and without the optional reason", status => {
    for (const operation of ["preparations.start", "preparations.cancel"] as const) {
      for (const detailed of [true, false]) {
        const code = status === 409 ? "document_processing_failed" : "request_invalid";
        const error = { code, message: "Request refused" };
        const reason = { ...error, count: 1, documents: [{ id: "doc", name: "original" }] };
        const result = kbOrderRefusal(operation, errorFromResponse(status, { error, ...(detailed && { reason }) }, "prepare")) as CavelonError;
        expect(result).toMatchObject({ code, status, hint: expect.any(String) });
        if (detailed) expect(result.details).toMatchObject({ reason });
        if (status === 409) expect(result.hint).toContain("No documents could be processed");
      }
    }
  });
});
