import { afterEach, beforeEach, expect, it } from "vitest";
import { ExitCode } from "../src/errors.js";
import { startFakeServer, type FakeServer } from "./fake-server.js";
import { cli, sandbox, type Sandbox } from "./helpers.js";

let server: FakeServer;
let sb: Sandbox;
let tenant: string;
beforeEach(async () => {
  server = await startFakeServer();
  tenant = server.addTenant("chosen", "Chosen");
  sb = sandbox();
  Object.assign(sb.env, {
    CAVELON_URL: server.url, CAVELON_TENANT: tenant,
    CAVELON_TOKEN: server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant }),
  });
});
afterEach(async () => {
  sb.cleanup();
  await server.close();
});

it.each([
  { sameTenant: true, spelling: "canonical" }, { sameTenant: false, spelling: "canonical" },
  { sameTenant: true, spelling: "compact" }, { sameTenant: false, spelling: "compact" },
  { sameTenant: true, spelling: "braced" }, { sameTenant: false, spelling: "braced" },
])("explains the key-list 403 for a $spelling UUID (same tenant: $sameTenant)", async ({ sameTenant, spelling }) => {
  const requested = sameTenant ? tenant : server.addTenant("other", "Other");
  const compact = requested.replaceAll("-", "").toUpperCase();
  const pathId = spelling === "canonical" ? requested : spelling === "compact" ? compact : `{${compact}}`;
  sb.env.CAVELON_TOKEN = server.addToken({
    kind: "pat", tenantIds: [tenant], defaultTenant: tenant,
    ...(sameTenant ? { permissions: [] } : { globalRole: "platform_admin", ceilingRole: "platform_admin", platform: true, permissions: ["settings.view"] }),
  });
  const detail = "Missing permission: settings.view";
  server.state.failures.push({ method: "GET", path: /\/api-keys$/, status: 403, detail });
  const result = await cli(sb, ["api", "list_api_keys", `tenant_id=${pathId}`, "--json"]);
  expect(result.code).toBe(ExitCode.unauthorized);
  const { error } = result.json<{ error: { status: number; hint: string; message: string; details?: Record<string, unknown> } }>();
  expect(error).toMatchObject({ status: 403, message: expect.stringContaining(detail) });
  if (sameTenant) {
    expect(error.hint).toContain("lacks settings.view");
  } else {
    expect(error.hint).toContain(`--tenant ${requested}`);
    expect(error.hint).toContain(tenant);
    expect(error.hint).not.toContain("lacks");
    expect(error.details).toMatchObject({ selected_tenant: tenant, requested_tenant: requested });
    expect(error.details).not.toHaveProperty("permissions");
  }
  const calls = server.state.requests.filter(r => r.path.endsWith("/api-keys"));
  expect(calls.map(r => [r.path, r.headers["x-tenant-id"]])).toEqual([[`/api/v1/tenants/${encodeURIComponent(pathId)}/api-keys`, tenant]]);
});

it.each(["tenant_suspended", "tenant_inactive", undefined])("shows the issuance refusal from a discovered operation (%s)", async code => {
  const route = "/api/v1/knowledge-bases/{kb_id}/structured/generate-upload-key";
  server.state.openapiEdit = doc => {
    doc.paths[route] = { post: {
      operationId: "generate_structured_upload_key_api_v1_knowledge_bases__kb_id__structured_generate_upload_key_post",
      parameters: [{ in: "path", name: "kb_id", required: true, schema: { type: "string" } }],
      "x-cavelon-person-only": true, responses: { "200": {} },
    } };
  };
  const detail = code
    ? `This tenant is ${code.slice("tenant_".length)}: no upload key is issued until it is reactivated.`
    : "It already has an upload key.";
  server.state.failures.push({ method: "POST", path: /\/generate-upload-key$/, status: 409, code, detail });
  const result = await cli(sb, ["api", "generate_structured_upload_key", "kb_id=kb", "--json"]);
  expect(result.code).toBe(ExitCode.conflict);
  expect(result.json().error).toMatchObject({ status: 409, code: code ?? "conflict", message: expect.stringContaining(detail) });
});

it("shows the discovery service's safe 400 without echoing the submitted issuer", async () => {
  server.state.openapiEdit = doc => {
    doc.paths["/api/v1/tenant-end-user-auth/discover"] = { post: {
      operationId: "discover_provider_api_v1_tenant_end_user_auth_discover_post",
      requestBody: { required: true, content: { "application/json": { schema: {
        type: "object", properties: { issuer: { type: "string" } }, required: ["issuer"],
      } } } }, responses: { "200": {}, "400": {} },
    } };
  };
  const detail = "URL host is not a valid host name.";
  server.state.failures.push({ method: "POST", path: /\/tenant-end-user-auth\/discover$/, status: 400, detail });
  const issuer = "https://[invalid]/private-path";
  const result = await cli(sb, ["api", "discover_provider", "--body", JSON.stringify({ issuer }), "--json"]);
  expect(result.code).toBe(ExitCode.validation);
  expect(result.json().error).toMatchObject({ status: 400, message: expect.stringContaining(detail) });
  expect(result.stdout + result.stderr).not.toContain(issuer);
});

it("reports the platform requirement without dropping the selected tenant to retry a clone", async () => {
  server.state.openapiEdit = doc => {
    doc.paths["/api/v1/tenants/{tenant_id}/clone"] = { post: {
      operationId: "clone_tenant_api_v1_tenants__tenant_id__clone_post",
      parameters: [{ in: "path", name: "tenant_id", required: true, schema: { type: "string" } }],
      requestBody: { required: true, content: { "application/json": { schema: { type: "object" } } } },
      responses: { "201": {} },
    } };
  };
  const detail = "Platform mode is required to clone a tenant";
  server.state.failures.push({ method: "POST", path: /\/clone$/, status: 403, detail });
  const result = await cli(sb, ["api", "clone_tenant", `tenant_id=${tenant}`, "--body", '{"name":"Copy","slug":"copy"}', "--json"]);
  expect(result.code).toBe(ExitCode.unauthorized);
  expect(result.json().error).toMatchObject({ status: 403, message: expect.stringContaining(detail), hint: expect.stringContaining("tenants.manage") });
  expect(server.state.requests.filter(r => r.path.endsWith("/clone")).map(r => r.headers["x-tenant-id"])).toEqual([tenant]);
});
