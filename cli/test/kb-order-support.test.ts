import { Readable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createContext } from "../src/context.js";
import type { OpenApiDoc } from "../src/contracts.js";
import type { CavelonError } from "../src/errors.js";
import { errorFromResponse } from "../src/http.js";
import type { Io, InStream } from "../src/io.js";
import { callKbOrder, KB_ORDER_OPERATIONS, kbOrderSupportFrom, requireKbOrder } from "../src/kb-order-support.js";
import { withKbOrderRelease, type KbOrderRelease } from "./fake-kb-orders.js";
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
  server.state.kbOrders.release = "m2";
  server.state.serveOpenapi = true;
  server.state.requests.length = 0;
});

describe("what an instance offers", () => {
  it("offers every operation and field the snapshot publishes", () => {
    const support = kbOrderSupportFrom(snapshot());
    expect(support.source).toBe("openapi");
    expect(Object.values(support.operations).every(Boolean)).toBe(true);
    expect(support.fields).toEqual({ renames: true, kb_orders_version: true });
  });

  it("tells an m1 and an m0 instance by the routes and fields they lack", () => {
    const m1 = kbOrderSupportFrom(released("m1"));
    expect(m1.operations).toMatchObject({ "profile.create": false, "profile.remove": false, "profile.read": true, "profile.save": true, "settings.write": true });
    expect(m1.fields).toEqual({ renames: false, kb_orders_version: false });
    const m0 = kbOrderSupportFrom(released("m0"));
    expect(m0.operations).toMatchObject({ "profile.read": false, "profile.save": false, "profiles.list": true, "orders.list": true });
  });

  it("leaves an instance without an OpenAPI to answer for itself", () => {
    const support = kbOrderSupportFrom(undefined);
    expect(support.source).toBe("unpublished");
    expect(Object.values(support.operations).every(Boolean)).toBe(true);
    expect(Object.values(support.fields).every(Boolean)).toBe(true);
  });

  it("names each operation by a route the snapshot publishes", () => {
    const doc = snapshot();
    for (const [name, { method, path }] of Object.entries(KB_ORDER_OPERATIONS)) {
      expect(kbOrderSupportFrom(doc).operations[name as keyof typeof KB_ORDER_OPERATIONS], `${method} ${path}`).toBe(true);
    }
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
    const error = await failure(requireKbOrder(ctx, "settings.write", ["kb_orders_version"]));
    expect(error).toMatchObject({
      code: "operation_unavailable",
      message: "This instance does not offer a version check on the tenant's KB order settings (PATCH /api/v1/tenants/{tenant_id} does not take kb_orders_version).",
      details: { operation: "settings.write", field: "kb_orders_version", sent: false },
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
});
