import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { rootCertificates } from "node:tls";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bundledSkills, generatedCopy, SKILL_ROOTS } from "../src/agents.js";
import { COMMANDS } from "../src/commands/index.js";
import { detectInstall, type Install } from "../src/install.js";
import type { InStream, Io } from "../src/io.js";
import { createMcpServer } from "../src/mcp.js";
import type { UpdateCheckOptions } from "../src/update-check.js";
import { KIT_VERSION } from "../src/version.js";
import { seedQueryTool } from "./fake-database.js";
import { modelRow, startFakeServer, type FakeServer } from "./fake-server.js";
import { askingClient, cli, login, sandbox, type PersonAtClient, type Sandbox } from "./helpers.js";

let server: FakeServer;
let sb: Sandbox;
let client: ReturnType<typeof askingClient>;
let tenant: string;
let stdout = "";

/** Another MCP session on the same login and folder as `client`, whose person answers as given. */
async function sessionWith(person: PersonAtClient): Promise<ReturnType<typeof askingClient>> {
  const io: Io = {
    stdout: { write: () => true },
    stderr: { write: () => true },
    stdin: Readable.from([]) as unknown as InStream,
    env: sb.env,
    cwd: sb.home,
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(io, COMMANDS).connect(serverSide);
  const other = askingClient({ person });
  await other.connect(clientSide);
  return other;
}

beforeAll(async () => {
  server = await startFakeServer();
  tenant = server.addTenant("acme", "Acme");
  sb = sandbox();
  server.state.features = {
    ...server.state.features,
    sandbox_feature_enabled: true,
    sandbox_isolated_container_enabled: true,
    masterloop_enabled: true,
    database_connector_enabled: true,
  };
  await login(sb, server.url, server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant, email: "ada@example.com" }));
  const io: Io = {
    stdout: { write: (s: string) => ((stdout += s), true) },
    stderr: { write: () => true },
    stdin: Readable.from([]) as unknown as InStream,
    env: sb.env,
    cwd: sb.home,
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
  const mcp = createMcpServer(io, COMMANDS);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  client = askingClient();
  await client.connect(clientSide);
});
afterAll(async () => {
  await client.close();
  sb.cleanup();
  await server.close();
});

function payload(result: Awaited<ReturnType<Client["callTool"]>>): Record<string, any> {
  const content = result.content as Array<{ type: string; text: string }>;
  return JSON.parse(content[0]!.text);
}

describe("cavelon mcp", () => {
  it("exposes public client certificate metadata and refuses Admin writes before reading a body", async () => {
    const { tools } = await client.listTools();
    const certificates = tools.filter(tool => tool.name.startsWith("client_certificates_"));
    expect(certificates.map(tool => tool.name).sort()).toEqual(["client_certificates_get", "client_certificates_list"]);
    expect(certificates.every(tool => tool.annotations?.readOnlyHint)).toBe(true);
    const cert = { name: "test-identity", allowed_hosts: ["partner.example"], expires_at: "2099-01-01T00:00:00Z",
      subject: "CN=Synthetic", issuer: "CN=Example", serial_number: "01", sha256_fingerprint: "01".repeat(32) };
    const extended = { ...cert, extra_field: "synthetic field outside the public contract" };
    server.state.clientCertificates.set(tenant, [extended]);
    server.state.certificateListResponse = { items: [extended], extra_field: extended.extra_field };
    try {
      const summaries = [{ name: cert.name, allowed_hosts: cert.allowed_hosts, expires_at: cert.expires_at }];
      expect(payload(await client.callTool({ name: "client_certificates_list", arguments: {} })).items).toEqual(summaries);
      expect(payload(await client.callTool({ name: "client_certificates_get", arguments: { name: cert.name } }))).toEqual(cert);
      expect(payload(await client.callTool({ name: "api", arguments: { operation: "client_certificates.list" } }))).toEqual({ items: summaries });
      expect(payload(await client.callTool({ name: "api", arguments: { operation: "client_certificates.get", params: [`name=${cert.name}`] } }))).toEqual(cert);
      for (const action of ["set", "delete"]) {
        const refused = await client.callTool({ name: "api", arguments: {
          operation: `client_certificates.${action}`, params: [`name=${cert.name}`], body: "@missing-file",
        } });
        expect(payload(refused).error).toMatchObject({ code: "operation_for_a_person", hint: expect.stringContaining("Client certificates") });
      }
      expect(server.state.requests.some(r => r.path.includes("client-certificates") && r.method !== "GET")).toBe(false);
    } finally {
      server.state.clientCertificates.delete(tenant);
      delete server.state.certificateListResponse;
    }
  });

  it("returns bounded errors from both certificate metadata tools and their generic API operations", async () => {
    const marker = "synthetic_mcp_response_marker";
    for (const tool of [
      { name: "client_certificates_list", arguments: {} },
      { name: "api", arguments: { operation: "client_certificates.list" } },
      { name: "client_certificates_get", arguments: { name: "absent" } },
      { name: "api", arguments: { operation: "client_certificates.get", params: ["name=absent"] } },
    ]) {
      const list = tool.name.endsWith("list") || tool.arguments.operation?.endsWith(".list");
      const code = list ? marker : "client_certificate_not_found";
      const status = list ? 503 : 404;
      server.state.failures.push({ method: "GET", path: /\/client-certificates\b/, status, code, remaining: 1,
        detail: { other: marker, hint: marker, docs: marker, changed: [marker] } });
      const result = await client.callTool(tool);
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).not.toContain(marker);
      expect(payload(result).error).toMatchObject({ status, code: list ? "server_error" : code });
      expect(payload(result).error).not.toHaveProperty("details");
    }
  });

  it("exposes connection inputs without passwords/write flags and confines public CA uploads", async () => {
    const { tools } = await client.listTools();
    const create = tools.find(t => t.name === "db_connection_create")!;
    expect(create.inputSchema.properties).not.toHaveProperty("password");
    expect(create.inputSchema.properties).not.toHaveProperty("allows_writes");
    expect(tools.find(t => t.name === "db_schema")!.annotations?.readOnlyHint).toBe(true);
    expect(tools.find(t => t.name === "db_connection_delete")!.annotations?.destructiveHint).toBe(true);
    const outside = mkdtempSync(path.join(os.tmpdir(), "cavelon-ca-"));
    try {
      const file = path.join(outside, "ca.pem"); writeFileSync(file, rootCertificates[0]!);
      const result = await client.callTool({ name: "db_connection_ca", arguments: { connection: "shop-db", file } });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain("path_outside_solution");
    } finally { rmSync(outside, { recursive: true, force: true }); }
  });
  it("never prompts for a tenant: use_tenant without one returns the choices and changes nothing, and init names them", async () => {
    const globex = server.addTenant("globex-mcp", "Globex");
    const multi = server.addToken({ kind: "pat", tenantIds: [tenant, globex] });
    const own = sandbox();
    const io: Io = {
      stdout: { write: () => true },
      stderr: { write: () => true },
      stdin: Object.assign(Readable.from([]), { isTTY: true }) as unknown as InStream,
      env: { ...own.env, CAVELON_URL: server.url, CAVELON_TOKEN: multi },
      cwd: own.home,
      now: () => new Date(),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    };
    const mcp = createMcpServer(io, COMMANDS);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverSide);
    const other = askingClient();
    await other.connect(clientSide);
    try {
      const choices = payload(await other.callTool({ name: "use_tenant", arguments: {} }));
      expect(choices).toMatchObject({
        tenant: null,
        chosen: false,
        reaches_all_tenants: false,
        choices: [
          // Over MCP a printed command is the tool call.
          { id: tenant, slug: "acme", name: "Acme", command: 'use_tenant {"tenant":"acme"}' },
          { id: globex, slug: "globex-mcp", name: "Globex", command: 'use_tenant {"tenant":"globex-mcp"}' },
        ],
      });
      const init = await other.callTool({ name: "init", arguments: {} });
      expect(init.isError).toBe(true);
      expect(payload(init).error).toMatchObject({ code: "tenant_required", details: { tenants: [{ command: 'init {"tenant":"acme"}' }, { command: 'init {"tenant":"globex-mcp"}' }] } });

      const chosen = payload(await other.callTool({ name: "use_tenant", arguments: { tenant: "Globex" } }));
      expect(chosen).toMatchObject({ tenant: { ref: "globex-mcp", id: globex } });
    } finally {
      await other.close();
      own.cleanup();
    }
  });

  it("describes the scope of preparation from findings in the MCP tool description", async () => {
    const { tools } = await client.listTools();
    const description = tools.find(t => t.name === "kb_order_reprepare_findings")?.description;
    expect(description).toContain("the preview shows no work plan");
    expect(description).toContain("matching open reading gaps");
    expect(description).toContain("unselected groups and the collection, costing extra model calls");
    expect(description).toContain("If a selected group or collection hit the budget, the run can also retry other budget-stopped groups and the collection.");
    expect(description).toContain("when resuming a stopped run, preparation can cover the whole collection");
    expect(description).toContain("stopped reading repair");
    expect(description).not.toMatch(/preparation of the whole collection|prepare or resume the whole collection/i);
  });

  it("offers coarse tools, one per workflow command plus api and docs_search, with annotations", async () => {
    const { tools } = await client.listTools();
    const apiDescription = tools.find(t => t.name === "api")?.description;
    expect(apiDescription).toContain("On restored_work_review_required, pause submissions");
    expect(apiDescription).toContain("If an upload, work_hold or receipt_hold reports restored_work_held, leave open receipts as they are and pause uploads for the order.");
    expect(apiDescription).toContain("If an upload returns 409 with tenant_capacity_exhausted, pause uploads");
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "activate",
        "api",
        "artifacts_export",
        "chat",
        "client_certificates_list",
        "client_certificates_get",
        "db_connections",
        "db_connection_create",
        "db_connection_update",
        "db_connection_delete",
        "db_connection_ca",
        "db_login_script",
        "db_schema",
        "db_instance",
        "db_queries",
        "db_query_delete",
        "db_query_disable",
        "db_query_enable",
        "db_query_rename",
        "db_runs",
        "db_test",
        "db_test_run",
        "deactivate",
        "loop_cancel",
        "loop_iterations",
        "loop_pause",
        "loop_resume",
        "loop_start",
        "sandbox_activity",
        "sandbox_cat",
        "sandbox_files",
        "sandbox_list",
        "sandbox_logs",
        "sandbox_receipt",
        "sandbox_refresh",
        "sandbox_seed",
        "sandbox_validate",
        "trigger_identity",
        "api_describe",
        "api_list",
        "docs_get",
        "docs_search",
        "engagement_preview",
        "explain",
        "framework_test",
        "apply",
        "fmt",
        "harness_clone",
        "harness_default",
        "harness_publication",
        "harness_discard_draft",
        "harness_rollback",
        "harness_list",
        "harness_new",
        "init",
        "kb_upload",
        "kb_documents",
        "kb_files",
        "kb_download",
        "kb_order_affected_documents",
        "kb_order_binding",
        "kb_order_cancel_batch",
        "kb_order_collections",
        "kb_order_findings",
        "kb_order_guide_preview",
        "kb_order_gate_off",
        "kb_order_gate_set",
        "kb_order_judge",
        "kb_order_order",
        "kb_order_orders",
        "kb_order_preparation",
        "kb_order_preparations",
        "kb_order_profile",
        "kb_order_profile_create",
        "kb_order_profile_propagate_schema",
        "kb_order_profile_remove",
        "kb_order_profile_save",
        "kb_order_profiles",
        "kb_order_reprepare",
        "kb_order_reprepare_batch",
        "kb_order_reprepare_findings",
        "kb_order_settings",
        "kb_order_settings_set",
        "kb_order_status",
        "limits",
        "limits_set",
        "models_list",
        "models_set_limit",
        "operation_status",
        "package_schema",
        "pull",
        "secrets_list",
        "solution_publish",
        "status",
        "tenant_create",
        "tenant_list",
        "test_compare",
        "test_report",
        "test_run",
        "trace",
        "use_tenant",
        "validate",
        "variables_get",
        "variables_list",
        "variables_set",
        "whoami",
      ].sort(),
    );
    // Never one tool per API operation, never login or logout.
    expect(names).not.toContain("login");
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.whoami!.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(byName.harness_new!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(byName.api!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(byName.validate!.annotations).toMatchObject({ readOnlyHint: true });
    // A token reads the connections, queries and runs; the Owner's two checks run on the instance and change no setting.
    for (const name of ["db_instance", "db_connections", "db_queries", "db_runs"]) expect(byName[name]!.annotations, name).toMatchObject({ readOnlyHint: true });
    for (const name of ["db_test", "db_test_run"]) {
      expect(byName[name]!.annotations, name).toMatchObject({ readOnlyHint: false, destructiveHint: false });
      expect(byName[name]!.description, name).toMatch(/changes no setting/);
    }
    for (const name of ["db_query_delete", "db_query_enable", "db_query_disable", "db_query_rename"]) {
      expect(byName[name]!.annotations, name).toMatchObject({ readOnlyHint: false, destructiveHint: name === "db_query_delete" });
      expect((byName[name]!.inputSchema as { properties: Record<string, unknown> }).properties).toHaveProperty("confirm");
    }
    expect((byName.db_test_run!.inputSchema as { properties: Record<string, unknown> }).properties.draft).toMatchObject({ type: "boolean" });
    expect(byName.explain!.annotations).toMatchObject({ readOnlyHint: true });
    expect(byName.apply!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(byName.activate!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(byName.deactivate!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(byName.chat!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    // The loop and Sandbox tools: what may stop or replace something is marked destructive and takes confirm.
    for (const name of ["loop_cancel", "sandbox_seed", "trigger_identity"]) {
      expect(byName[name]!.annotations, name).toMatchObject({ readOnlyHint: false, destructiveHint: true });
      expect(Object.keys((byName[name]!.inputSchema as { properties: object }).properties), name).toContain("confirm");
    }
    for (const name of ["sandbox_list", "sandbox_files", "sandbox_cat", "sandbox_activity", "sandbox_logs", "sandbox_receipt", "loop_iterations"]) {
      expect(byName[name]!.annotations, name).toMatchObject({ readOnlyHint: true });
    }
    // Every tool that confirms a change takes its preview's token, a string; apply takes the preview's id.
    const confirming = tools.filter((t) => "confirm" in (t.inputSchema as { properties: object }).properties).map((t) => t.name);
    expect(confirming).toEqual(
      expect.arrayContaining(["api", "limits_set", "models_set_limit", "loop_cancel", "sandbox_seed", "trigger_identity", "harness_default", "activate", "deactivate", "kb_upload", "apply"]),
    );
    for (const name of confirming) {
      const confirm = (byName[name]!.inputSchema as { properties: Record<string, { type: unknown; description: string }> }).properties.confirm!;
      if (name === "apply") continue;
      expect(confirm.type, name).toBe("string");
      expect(confirm.description, name).toMatch(/the confirm_token this tool's preview returned.*true is refused/);
    }
    // loop watch streams, like watch: no tool; loop_iterations and operation_status follow a loop instead.
    expect(names).not.toContain("loop_watch");
    for (const name of ["loop_start", "sandbox_seed", "artifacts_export"]) {
      expect(Object.keys((byName[name]!.inputSchema as { properties: object }).properties), name).not.toContain("wait");
    }
    // apply's options carry over, --env included.
    expect(Object.keys((byName.apply!.inputSchema as { properties: object }).properties)).toEqual(expect.arrayContaining(["env", "harness", "confirm"]));
    // Blocking options are not offered.
    expect(Object.keys((byName.test_run!.inputSchema as { properties: object }).properties)).not.toContain("wait");
    expect((byName.docs_search!.inputSchema as { required: string[] }).required).toEqual(["query"]);
    // use_tenant's own argument is the tenant to choose, not an override.
    expect((byName.use_tenant!.inputSchema as { properties: Record<string, { description: string }> }).properties.tenant!.description).toMatch(/name, slug or id/);
  });

  it("offers limits_set as a destructive tool that changes nothing without confirm", async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "limits_set")!;
    expect(tool.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect((tool.inputSchema as { required: string[] }).required).toEqual(["key", "value"]);
    expect(Object.keys((tool.inputSchema as { properties: object }).properties)).toEqual(expect.arrayContaining(["key", "value", "confirm"]));
    const before = server.state.requests.length;
    expect((tool.inputSchema as { properties: Record<string, { type: string }> }).properties.confirm!.type).toBe("string");
    const preview = await client.callTool({ name: "limits_set", arguments: { key: "agent_max_turns", value: 40 } });
    expect(preview.isError).toBeFalsy();
    const shown = payload(preview);
    expect(shown).toMatchObject({ key: "agent_max_turns", previous: 25, value: 40, changed: false, sent: false, confirm_token: expect.stringMatching(/^[0-9a-f]{12}$/) });
    // A limit is the person's: the confirm asks them through the client, which the agent cannot answer.
    expect(shown.needs_person).toBe("client");
    expect(shown.confirm).toMatch(/^Call limits_set again with the same arguments and confirm: "[0-9a-f]{12}": the client asks the person/);
    expect(JSON.parse(shown.next_command.slice("limits_set ".length))).toMatchObject({ confirm: shown.confirm_token });
    // true is refused, never taken as yes; a token of another change confirms nothing.
    const bare = await client.callTool({ name: "limits_set", arguments: { key: "agent_max_turns", value: 40, confirm: true } });
    expect(bare.isError).toBe(true);
    expect(payload(bare).error).toMatchObject({ code: "confirm_token_required", exit_code: 2 });
    const other = payload(await client.callTool({ name: "limits_set", arguments: { key: "agent_max_turns", value: 41, confirm: shown.confirm_token } }));
    expect(other).toMatchObject({ value: 41, changed: false, sent: false, token_mismatch: true, exit_code: 4 });
    expect(other.confirm_token).not.toBe(shown.confirm_token);
    expect(server.state.requests.slice(before).filter((r) => r.method === "PATCH")).toEqual([]);
    // Neither the preview nor a refused confirm asked the person anything.
    const asked = client.asked.length;
    const done = await client.callTool({ name: "limits_set", arguments: { key: "agent_max_turns", value: 40, confirm: shown.confirm_token } });
    expect(done.isError).toBeFalsy();
    expect(payload(done)).toMatchObject({ now: 40, source: "tenant", changed: true, sent: true });
    expect(client.asked.length).toBe(asked + 1);
    expect(client.asked.at(-1)).toMatch(/^agent_max_turns: 25 → 40\.\n.*\nA coding agent asks to make this change through cavelon \(limits_set\)/);
    server.state.tenantLimits.clear();
  });

  it.each([true, false])("limits_set handles a zero inference budget with ceiling enforcement %s", async (enforced) => {
    const key = "monthly_inference_token_budget";
    const maximum = 2_000_000;
    if (enforced) server.state.enforcedCeilings = { [key]: maximum };
    try {
      const args = { key, value: 0 };
      const preview = await client.callTool({ name: "limits_set", arguments: args });
      expect(preview.isError).toBeFalsy();
      const result = await client.callTool({ name: "limits_set", arguments: { ...args, confirm: payload(preview).confirm_token } });
      if (enforced) {
        expect(result.isError).toBe(true);
        expect(payload(result).error).toMatchObject({
          code: "limit_above_platform_ceiling",
          exit_code: 3,
          status: 403,
          hint: "Set monthly_inference_token_budget from 1 to 2000000. Only the instance operator can give more or remove the limit.",
          details: { key, setting: key, value: 0, maximum, maximum_setting: key, changed: false },
        });
        expect(server.state.inferenceBudgets.has(tenant)).toBe(false);
      } else {
        expect(result.isError).toBeFalsy();
        expect(payload(result)).toMatchObject({ now: 0, sent: true });
        expect(server.state.inferenceBudgets.get(tenant)).toBe(0);
      }
    } finally {
      server.state.enforcedCeilings = {};
      server.state.inferenceBudgets.delete(tenant);
    }
  });

  it("runs a read-only tool with the stored login", async () => {
    const result = await client.callTool({ name: "whoami", arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(payload(result).owner.email).toBe("ada@example.com");
  });

  it("offers the instance's limits as a read-only tool", async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "limits")!;
    expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    const result = await client.callTool({ name: "limits", arguments: { key: ["kb_upload_max_file_size_mb"] } });
    expect(result.isError).toBeFalsy();
    const data = payload(result);
    expect(data.groups).toEqual([{ source: "platform", limits: [expect.objectContaining({ key: "kb_upload_max_file_size_mb", value: 25 })] }]);
  });

  it("reports both quota limits through MCP when a later contract limits creation today", async () => {
    const original = server.state.quotaUsage;
    try {
      const applied = { applied_limit: 8, applied_limit_contract_starts_at: "2027-02-01T00:00:00+00:00" };
      server.state.quotaUsage = { ...original, agents: { current: 8, limit: 20, ...applied } };
      const newer = payload(await client.callTool({ name: "limits", arguments: {} }));
      expect(newer.tenant_quotas.items.find((q: { key: string }) => q.key === "agents")).toMatchObject({
        current: 8, limit: 20, ...applied, ratio: 1, near: true,
      });
      server.state.quotaUsage = { ...original, agents: { current: 8, limit: 20 } };
      const older = payload(await client.callTool({ name: "limits", arguments: {} }));
      const row = older.tenant_quotas.items.find((q: { key: string }) => q.key === "agents");
      expect(row).toMatchObject({ current: 8, limit: 20, ratio: 0.4, near: false });
      expect(row).not.toHaveProperty("applied_limit");
    } finally {
      server.state.quotaUsage = original;
    }
  });

  it("returns an operation id at once instead of blocking", async () => {
    const created = payload(await client.callTool({ name: "harness_new", arguments: { slug: "support" } }));
    expect(created.next).toEqual(expect.arrayContaining([expect.stringMatching(/chat_start.*demo_message.*trigger_start.*demo_payload/)]));
    server.state.suites.push({ id: "5a17e000-0000-4000-8000-0000000000f1", tenant_id: tenant, name: "smoke", harness_id: created.id, archived_at: null });
    server.state.defaultSteps = ["running", "running", "running", "succeeded"];
    const started = payload(await client.callTool({ name: "test_run", arguments: { suite: ["smoke"] } }));
    expect(started.operation_ids).toHaveLength(1);
    const status = payload(await client.callTool({ name: "operation_status", arguments: { operation: started.operation_ids } }));
    // Without a timeout it reads the state once: it did not wait, so it did not time out.
    expect(status).toMatchObject({ settled: false, timed_out: false, timeout_ms: 0, exit_code: 6 });
    expect(status.waited_ms).toBeLessThan(1000);
    expect(status.operations[0].status).toBe("running");
  });

  it.each([
    { summary: { failed: 7 }, status: "fail", code: 1 },
    { summary: { pending_review: 7 }, status: "pending_review", code: 5 },
  ])("returns the same later-pass $status verdict and case details from CLI and MCP waits", async ({ summary, status, code }) => {
    const suite = { tenant_id: tenant, harness_id: null, archived_at: null, name: "Repeated suite", id: "5a17e000-0000-4000-8000-0000000000bb" };
    server.state.suites.push(suite);
    const previousSteps = server.state.defaultSteps;
    server.state.defaultSteps = ["running", "succeeded"];
    server.state.batchPasses = [{ summary: { passed: 7 } }, { summary }];
    server.state.runResults = Array.from({ length: 7 }, (_, i) => ({ name: `Case ${i + 1}`, status, error_message: "Review this answer" }));
    const command = ["test", "run", "--suite", suite.id, "--wait"];
    try {
      const direct = await cli(sb, [...command, "--json"]);
      expect(direct.code, direct.stdout).toBe(code);
      const batch = server.state.batches.at(-1)!;
      const data = direct.json<{ operations: Array<{ id: string }>; failed_results: Array<{ cases: unknown[] }> }>();
      const operation = data.operations[0]!.id;
      expect(data.failed_results).toMatchObject([{ operation_id: operation, id: batch.runs[1], exit_code: code, counts: summary }]);
      expect(data.failed_results[0]!.cases).toHaveLength(5);
      expect(data.failed_results[0]!.cases[0]).toMatchObject({ case: "Case 1", status, reason: "Review this answer" });
      const wait = await cli(sb, ["wait", operation, "--json"]);
      expect(wait.code).toBe(code);
      expect(wait.json()).toMatchObject({ failed_results: data.failed_results });
      const mcp = payload(await client.callTool({ name: "operation_status", arguments: { operation: [operation] } }));
      expect(mcp).toMatchObject({ exit_code: code, failed_results: [{ ...data.failed_results[0], trace: `trace {"run":"${batch.runs[1]}"}` }] });

      const pending = await cli(sb, [...command, "--timeout", "0", "--json"]);
      expect(pending.code).toBe(6);
      const resumed = await cli(sb, [...pending.json<{ resume: string }>().resume.split(" ").slice(1), "--json"]);
      expect(resumed.code).toBe(code);
      expect(resumed.json()).toMatchObject({ failed_results: [{ id: server.state.batches.at(-1)!.runs[1], cases: data.failed_results[0]!.cases }] });
    } finally {
      server.state.defaultSteps = previousSteps;
      server.state.batchPasses = null;
      server.state.runResults = null;
      server.state.suites.pop();
    }
  });

  it.each([
    {
      scenario: "a worker failed while the next pass is running",
      operationStatus: "running" as const,
      passes: [{ status: "failed", summary: { error: "Worker stopped during setup" } }, { status: "running", summary: { pending_review: 1 } }],
      affected: [{ exit_code: 1, status: "failed", error: "Worker stopped during setup" }],
    },
    {
      scenario: "a pass finished degraded while the batch is running",
      operationStatus: "running" as const,
      passes: [{ status: "degraded", summary: { errors: 2, pass_rate: null } }],
      affected: [{ exit_code: 1, status: "degraded", errored_cases: 2, counts: { errors: 2 } }],
    },
    {
      scenario: "a succeeded batch contains a degraded pass without counters",
      operationStatus: "succeeded" as const,
      passes: [{ status: "degraded", summary: {} }],
      affected: [{ exit_code: 1, status: "degraded" }],
    },
    {
      scenario: "a pass needs review and a later pass failed",
      operationStatus: "succeeded" as const,
      passes: [{ status: "completed", summary: { pending_review: 1 } }, { status: "completed", summary: { failed: 1 } }],
      affected: [{ exit_code: 5, counts: { pending_review: 1 } }, { exit_code: 1, counts: { failed: 1 } }],
    },
    {
      scenario: "the batch operation failed after a pass needed review",
      operationStatus: "failed" as const,
      passes: [{ status: "completed", summary: { pending_review: 1 } }],
      affected: [{ exit_code: 5, counts: { pending_review: 1 } }],
    },
  ])("returns exit 1 across wait paths when $scenario", async ({ operationStatus, passes, affected }) => {
    const suite = { tenant_id: tenant, harness_id: null, archived_at: null, name: "Batch verdict", id: "5a17e000-0000-4000-8000-0000000000c1" };
    server.state.suites.push({ ...suite, operationSteps: [operationStatus] });
    server.state.batchPasses = passes;
    try {
      const direct = await cli(sb, ["test", "run", "--suite", suite.id, "--wait", "--timeout", "0", "--json"]);
      const data = direct.json<{ operations: Array<{ id: string }> }>();
      const operation = data.operations[0]!.id;
      const batch = server.state.batches.at(-1)!;
      const pending = operationStatus === "running";
      const expected = {
        settled: !pending, operations: [{ id: operation, status: operationStatus }],
        failed_results: affected.map((failure, i) => ({ ...failure, id: batch.runs[i], operation_id: operation })),
      };
      const standalone = await cli(sb, ["wait", operation, "--timeout", "0", "--json"]);
      const mcp = payload(await client.callTool({ name: "operation_status", arguments: { operation: [operation] } }));
      expect([direct.code, standalone.code, mcp.exit_code]).toEqual([1, 1, 1]);
      expect(data).toMatchObject(expected);
      expect(standalone.json()).toMatchObject(expected);
      expect(mcp).toMatchObject(expected);
      if (pending) {
        expect(data).toMatchObject({ resume: `cavelon wait ${operation} --timeout 0` });
        expect(standalone.json()).toMatchObject({ resume: `cavelon wait ${operation}` });
        expect(mcp.resume).toContain(operation);
        const watch = await cli(sb, ["watch", operation, "--timeout", "0", "--json"]);
        expect(watch.code).toBe(1);
        expect(watch.stdout).toContain(batch.runs[0]);
        expect(watch.stderr).toContain(`cavelon watch ${operation}`);
      }
    } finally {
      server.state.batchPasses = null;
      server.state.suites.pop();
    }
  });

  it.each([
    { status: 404, remaining: 2, code: 1 },
    { status: 503, remaining: 1, code: 8 },
    { status: 404, remaining: 1, code: 0 },
  ])("distinguishes test verdicts from operation success after $remaining HTTP $status responses", async ({ status, remaining, code }) => {
    const id = crypto.randomUUID();
    server.state.runs.push({ id, tenant_id: tenant, suite_id: crypto.randomUUID(), summary: { passed: 1, pass_rate: 1 } });
    const op = server.addOperation("test_run", tenant, ["succeeded"], { resultRef: { type: "test_run", id } });
    const unknown = { operation_id: op.id, id, verdict: "unknown", status, exit_code: code };
    const fail = () => { server.state.failures = [{ method: "GET", path: new RegExp(id + "$"), status, remaining }]; };
    try {
      fail();
      const waited = await cli(sb, ["wait", op.id, "--json"]);
      expect.soft(waited.code).toBe(code);
      expect(waited.json()).toMatchObject({ settled: true, operations: [{ id: op.id, status: "succeeded" }] });
      fail();
      const watched = await cli(sb, ["watch", op.id, "--json"]);
      expect.soft(watched.code).toBe(code);
      const frames = watched.stdout.trim().split("\n").map(line => JSON.parse(line));
      expect(frames[0]).toMatchObject({ operation: { id: op.id, status: "succeeded" } });
      fail();
      const mcp = await client.callTool({ name: "operation_status", arguments: { operation: [op.id] } });
      expect.soft(!!mcp.isError).toBe(code !== 0);
      if (code) {
        expect.soft(waited.json()).toMatchObject({ unknown_results: [unknown] });
        expect.soft(frames.at(-1)).toMatchObject({ type: "result", ...unknown });
        expect(payload(mcp)).toMatchObject({ exit_code: code, operations: [{ status: "succeeded" }], unknown_results: [unknown] });
      } else {
        expect(frames).toHaveLength(1);
        expect(payload(mcp)).not.toHaveProperty("unknown_results");
        expect(server.state.requests.filter(r => r.path.endsWith(id))).toHaveLength(6);
      }
    } finally {
      server.state.failures = [];
    }
  });

  it.each([
    { after: 90, timeout: "560ms", failed: 0 },
    { after: 1250, timeout: "2s", failed: 1 },
  ])("reads the verdict that becomes available after $after ms during the last default interval", async ({ after, timeout, failed }) => {
    const interval = sb.env.CAVELON_POLL_INTERVAL_MS!;
    delete sb.env.CAVELON_POLL_INTERVAL_MS;
    try {
      for (const mode of ["cli", "mcp"]) {
        const id = crypto.randomUUID();
        const run = { id, tenant_id: tenant, suite_id: crypto.randomUUID(), status: "running", summary: {} };
        server.state.runs.push(run);
        let started: number | undefined;
        const op = server.addOperation("test_run", tenant, ["running"], {
          live() {
            started ??= Date.now();
            const done = Date.now() - started >= after;
            if (done) Object.assign(run, { status: "completed", summary: { passed: 1 - failed, failed } });
            return { status: done ? "succeeded" : "running", phase: run.status, result_ref: { type: "test_run", id, href: `/api/v1/test-runs/${id}` } };
          },
        });
        const result = mode === "cli" ? await cli(sb, ["wait", op.id, "--timeout", timeout, "--json"]) : undefined;
        const data = result ? result.json() : payload(await client.callTool({ name: "operation_status", arguments: { operation: [op.id], timeout } }));
        expect.soft(result?.code ?? data.exit_code ?? 0, mode).toBe(failed);
        expect.soft(data, mode).toMatchObject({ timed_out: false, operations: [{ status: "succeeded" }],
          ...(failed ? { failed_results: [{ id, failed_cases: 1 }] } : {}) });
      }
    } finally {
      sb.env.CAVELON_POLL_INTERVAL_MS = interval;
    }
  });

  it("collects every verdict before waiting for optional case details", async () => {
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    const operation = ids.map(id => {
      server.state.runs.push({ id, tenant_id: tenant, suite_id: crypto.randomUUID(), summary: { failed: 1 } });
      return server.addOperation("test_run", tenant, ["succeeded"], { resultRef: { type: "test_run", id } }).id;
    });
    server.state.interruptions = [{ method: "GET", path: new RegExp(ids[0] + "/results$"), mode: "stall" }];
    try {
      const expected = { settled: true, failed_results: ids.map(id => ({ id, failed_cases: 1 })) };
      const result = await cli(sb, ["wait", ...operation, "--timeout", "500ms", "--json"]);
      expect.soft(result.json()).toMatchObject(expected);
      const mcp = payload(await client.callTool({ name: "operation_status", arguments: { operation, timeout: "500ms" } }));
      expect(mcp).toMatchObject({ ...expected, exit_code: 1 });
    } finally {
      server.state.interruptions = [];
    }
  });

  it.each(["missing", "empty", "duplicate", "running", "no verdict", "no plan", "failure and missing"])(
    "reports an unknown verdict for a succeeded batch with a pass problem (%s)", async problem => {
      const suite = { tenant_id: tenant, harness_id: null, archived_at: null, name: "Repeated", id: crypto.randomUUID() };
      server.state.suites.push({ ...suite, operationSteps: ["succeeded"] });
      server.state.batchPasses = [
        { summary: problem === "failure and missing" ? { failed: 1 } : { passed: 1 } },
        { summary: problem === "no verdict" ? {} : { passed: 1 }, status: problem === "running" ? "running" : "completed" },
      ];
      try {
        const start = await cli(sb, ["test", "run", "--suite", suite.id, "--json"]);
        const operation = start.json<{ operation_ids: string[] }>().operation_ids;
        const batch = server.state.batches.at(-1)!;
        if (problem.endsWith("missing")) batch.runs.pop();
        if (problem === "no plan") delete batch.repetitions;
        if (problem === "empty" || problem === "no plan") batch.runs.length = 0;
        if (problem === "duplicate") batch.runs[1] = batch.runs[0]!;
        const unknown = { id: batch.id, verdict: "unknown", exit_code: 1 };
        const expected = { unknown_results: [unknown], ...(problem === "failure and missing" ? { failed_results: [{ id: batch.runs[0] }] } : {}) };
        const waited = await cli(sb, ["wait", ...operation, "--json"]);
        expect.soft(waited.code).toBe(1);
        expect.soft(waited.json()).toMatchObject(expected);
        const watched = await cli(sb, ["watch", ...operation, "--json"]);
        expect.soft(watched.code).toBe(1);
        const frames = watched.stdout.trim().split("\n").map(line => JSON.parse(line));
        expect.soft(frames).toContainEqual(expect.objectContaining({ type: "result", ...unknown }));
        const mcp = await client.callTool({ name: "operation_status", arguments: { operation } });
        expect.soft(mcp.isError).toBe(true);
        expect(payload(mcp)).toMatchObject({ ...expected, exit_code: 1 });
      } finally {
        server.state.batchPasses = null;
        server.state.suites.pop();
      }
    });

  it.each([0, 1, 2])("judges %i of two evaluated steps without a failed count", async passed => {
    const id = crypto.randomUUID();
    const summary = { passed, behavior_evaluated: 2, comparable: true, pass_rate: passed / 2 };
    server.state.runs.push({ id, tenant_id: tenant, suite_id: crypto.randomUUID(), summary });
    const op = server.addOperation("test_run", tenant, ["succeeded"], { resultRef: { type: "test_run", id } });
    const waited = await cli(sb, ["wait", op.id, "--json"]);
    const watched = await cli(sb, ["watch", op.id, "--json"]);
    const status = payload(await client.callTool({ name: "operation_status", arguments: { operation: [op.id] } }));
    const code = passed === 2 ? 0 : 1;
    expect([waited.code, watched.code, status.exit_code ?? 0]).toEqual([code, code, code]);
    if (code) {
      const expected = { failed_results: [{ id, failed_cases: 2 - passed, counts: { failed: 2 - passed } }] };
      expect(waited.json()).toMatchObject(expected);
      expect(status).toMatchObject(expected);
      expect(watched.stdout).toContain('"failed_cases":' + (2 - passed));
    }
  });

  it.each(([[1, 3], [2, 3], [1, 7]] as const).flatMap(([passed, total]) =>
    [true, false].map(explicit => ({ passed, total, explicit })),
  ))("uses counts with a rounded rate for $passed/$total (explicit failures: $explicit)", async ({ passed, total, explicit }) => {
    const failed = total - passed;
    const summary = { passed, behavior_evaluated: total, pass_rate: Number((passed / total).toFixed(4)), comparable: true,
      ...(explicit ? { failed } : {}) };
    const previous = server.state.runSummary;
    const suite = { tenant_id: tenant, harness_id: null, archived_at: null, name: "Rounded", id: crypto.randomUUID() };
    server.state.suites.push(suite);
    try {
      server.state.runSummary = summary;
      for (const kind of ["single", "running batch", "completed batch"]) {
        const running = kind === "running batch";
        server.state.suites.at(-1)!.operationSteps = [running ? "running" : "succeeded"];
        server.state.batchPasses = kind === "single" ? null : [
          { summary, status: "completed" }, { summary: { passed: 1 }, status: running ? "running" : "completed" },
        ];
        const direct = await cli(sb, ["test", "run", "--suite", suite.id, "--wait", "--timeout", "0", "--json"]);
        const data = direct.json<{ operations: Array<{ id: string }> }>();
        const operation = data.operations[0]!.id;
        const waited = await cli(sb, ["wait", operation, "--timeout", "0", "--json"]);
        const watched = await cli(sb, ["watch", operation, "--timeout", "0", "--json"]);
        const status = payload(await client.callTool({ name: "operation_status", arguments: { operation: [operation] } }));
        const expected = { failed_results: [{ failed_cases: failed, counts: { failed } }], settled: !running };
        expect.soft([direct.code, waited.code, watched.code, status.exit_code], kind).toEqual([1, 1, 1, 1]);
        expect.soft(data, kind).toMatchObject({ ...expected, failed_cases: failed });
        expect.soft(waited.json(), kind).toMatchObject(expected);
        expect.soft(status, kind).toMatchObject(expected);
        expect.soft(watched.stdout, kind).toContain('"failed_cases":' + failed);
        expect.soft(watched.stdout, kind).not.toContain('"verdict":"unknown"');
      }
    } finally {
      server.state.runSummary = previous;
      server.state.batchPasses = null;
      server.state.suites.pop();
    }
  });

  it("operation_status resumes every unchecked ID after a stalled response", async () => {
    const ids = ["scrape", "document_ingestion"].map(kind => server.addOperation(kind, tenant, ["running"]).id);
    server.state.interruptions = [{ method: "GET", path: new RegExp(ids[0] + "$"), mode: "stall" }];
    try {
      const result = payload(await client.callTool({ name: "operation_status", arguments: { operation: ids, timeout: "100ms" } }));
      expect(result).toMatchObject({ pending: ids, settled: false, timed_out: true, exit_code: 6 });
      for (const id of ids) expect(result.resume).toContain(id);
      expect(result.operations).toMatchObject([{ id: ids[1], status: "running" }]);
    } finally {
      server.state.interruptions = [];
    }
  });

  it("operation_status waits up to its timeout, reports waited_ms, and caps a long timeout", async () => {
    const op = server.addOperation("document_ingestion", tenant, ["queued", "running", "running", "running", "succeeded"]);
    const waited = payload(await client.callTool({ name: "operation_status", arguments: { operation: [op.id], timeout: "20s" } }));
    expect(waited).toMatchObject({ settled: true, timed_out: false, timeout_ms: 20_000 });
    expect(waited.operations[0].status).toBe("succeeded");
    expect(waited.waited_ms).toBeGreaterThan(0);

    const capped = server.addOperation("document_ingestion", tenant, ["running", "succeeded"]);
    const long = payload(await client.callTool({ name: "operation_status", arguments: { operation: [capped.id], timeout: "90s" } }));
    expect(long).toMatchObject({ settled: true, timeout_ms: 50_000 });
    expect(long.warnings.join()).toMatch(/waits at most 50 s, not 90s/);

    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "operation_status")!;
    expect(tool.description).toMatch(/returns the state at once unless given a timeout, and waits at most 50 s/);
  });

  it("describes init and pull as changing local files only, never the instance", async () => {
    const { tools } = await client.listTools();
    for (const name of ["init", "pull"]) {
      const tool = tools.find((t) => t.name === name)!;
      expect(tool.description).not.toMatch(/Changes the instance/);
      expect(tool.description).toMatch(/changes nothing (on the instance|there)/i);
    }
    expect(tools.find((t) => t.name === "pull")!.description).toMatch(/Reads the instance/);
  });

  it("starts a loop and an export without blocking, and downloads the export by job later", async () => {
    const parent = "0f0e0d0c-0000-4000-8000-0000000000a1";
    server.state.harnesses.push({ id: parent, tenant_id: tenant, slug: "orders-parent", name: "Orders" });
    const box = {
      id: "0f0e0d0c-0000-4000-8000-0000000000b1",
      tenant_id: tenant,
      name: "orders-test",
      execution_mode: "isolated_container" as const,
      lifecycle_state: "ready",
      config_version: 1,
      revision: 0,
      allowed_harness_ids: [parent],
      machine_api_key_ids: [],
      files: new Map([["output/result.json", Buffer.from("{}")]]),
      writer_owner_run_id: null,
      healthy: true,
      readiness: null,
      activity: [],
      refreshKeys: new Map(),
    };
    server.state.lr.sandboxes.push(box);
    server.state.lr.triggers.push({
      id: "0f0e0d0c-0000-4000-8000-0000000000c1",
      tenant_id: tenant,
      slug: "counter",
      name: "Counter",
      harness_id: parent,
      trigger_type: "webhook",
      is_active: true,
      identity: { api_key_id: null, version: 1 },
      required_solutions: [],
      loop: { iterations: 2 },
    });
    // A run spends budget on its own: the first call previews, the second starts it with the preview's token.
    const shown = payload(await client.callTool({ name: "loop_start", arguments: { trigger: "counter" } }));
    expect(shown).toMatchObject({ started: false, would: "start_run", confirm_token: expect.stringMatching(/^[0-9a-f]{12}$/) });
    const started = payload(await client.callTool({ name: "loop_start", arguments: { trigger: "counter", confirm: shown.confirm_token } }));
    expect(started.operation_id).toMatch(/^op_trigger_run_/);
    const iterations = payload(await client.callTool({ name: "loop_iterations", arguments: { run: started.run_id } }));
    expect(iterations.loop.iteration).toBeGreaterThanOrEqual(1);

    const exported = payload(await client.callTool({ name: "artifacts_export", arguments: { sandbox: "orders-test", path: ["output"] } }));
    expect(exported).toMatchObject({ status: "active", download: expect.stringMatching(/^artifacts_export \{"sandbox":"orders-test","job":"[0-9a-f-]+"\}$/) });
    let status: Record<string, any> = {};
    for (let i = 0; i < 10; i++) {
      status = payload(await client.callTool({ name: "operation_status", arguments: { operation: [exported.operation_id] } }));
      if (status.settled) break;
    }
    expect(status.operations[0].status).toBe("succeeded");
    const downloaded = payload(await client.callTool({ name: "artifacts_export", arguments: { sandbox: "orders-test", job: exported.job_id, out: "result.tar" } }));
    expect(downloaded).toMatchObject({ file: "result.tar", status: "succeeded" });
    const refused = await client.callTool({ name: "sandbox_seed", arguments: { sandbox: "orders-test", source: "nowhere", confirm: true } });
    expect(refused.isError).toBe(true);
    // The archive is written only inside the solution folder.
    const outside = mkdtempSync(path.join(os.tmpdir(), "cavelon-outside-"));
    try {
      for (const [out, code] of [
        [path.join(outside, "export.tar"), "path_outside_solution"],
        [path.join(sb.env.CAVELON_CONFIG_DIR!, "export.tar"), "path_in_kit_directory"],
      ] as const) {
        const elsewhere = await client.callTool({ name: "artifacts_export", arguments: { sandbox: "orders-test", job: exported.job_id, out } });
        expect(elsewhere.isError).toBe(true);
        expect(payload(elsewhere).error).toMatchObject({ code, exit_code: 2 });
        expect(existsSync(out)).toBe(false);
      }
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("runs the repository loop: init, pull, validate, apply with an env, confirm", async () => {
    // The tools work in the folder the agent started `cavelon mcp` in.
    const init = payload(await client.callTool({ name: "init", arguments: { harness: "support", tenant: "acme" } }));
    expect(init.files.find((f: { file: string }) => f.file === "cavelon.yaml").action).toBe("created");
    const pulled = payload(await client.callTool({ name: "pull", arguments: { format_level: 0 } }));
    expect(pulled).toMatchObject({ harness: { slug: "support" }, left_out: [] });
    expect(server.state.requests.filter(r => r.path === "/api/v1/agent-graph/export").at(-1)?.query.get("format_level")).toBe("0");
    expect(payload(await client.callTool({ name: "validate", arguments: { offline: true } }))).toMatchObject({ valid: true, warning_count: 0, warnings: [] });
    const preview = payload(await client.callTool({ name: "apply", arguments: { env: "test" } }));
    expect(preview).toMatchObject({ previewed: true, env: "test", harness: { slug: "support" } });
    const applied = payload(await client.callTool({ name: "apply", arguments: { confirm: preview.preview_id } }));
    expect(applied).toMatchObject({ applied: true, preview_id: preview.preview_id });
    // A confirmed import its own check refuses names each blocker.
    const again = payload(await client.callTool({ name: "apply", arguments: { env: "test" } }));
    const blockers = ["Select valid destination runtime resources and preview again. runtime_external_iteration_harness_unavailable"];
    server.state.importRequirementsChanged = { blockers };
    const refused = await client.callTool({ name: "apply", arguments: { confirm: again.preview_id } });
    server.state.importRequirementsChanged = null;
    expect(refused.isError).toBe(true);
    const { error } = JSON.parse((refused.content as Array<{ text: string }>)[0]!.text);
    expect(error).toMatchObject({ code: "package_requirements_changed", exit_code: 4, blockers });
    expect(error.message).toMatch(/nothing was imported; preview again\.$/);
    expect(error.hint).toMatch(/^runtime_external_iteration_harness_unavailable: .*Step 1 comes first/);
    const explained = payload(await client.callTool({ name: "explain", arguments: { code: "package_version_unsupported" } }));
    expect(explained.kind).toBe("api");
  });

  it("the db tools carry the instance's stored-procedure fields in their JSON: the connection's refusal, a test's findings, a test run's notice", async () => {
    const { query, connection } = seedQueryTool(server.state.db, tenant);
    connection.dialect = "mssql";
    query.sql_text = "EXEC [shop].[order_status] @order_no = :order_no, @email = :email";
    connection.procedureCallRefusal = { code: "write_privileges_block_procedure", message: "The connection's last test found that its login can write." };
    connection.procedureFindings = [{ query_id: query.id, slug: query.slug, code: "procedure_definition_writes", message: "The procedure [shop].[order_status] updates [dbo].[orders]." }];
    query.result = { error_code: "query_failed", notice: "The procedure ended the connector's transaction." };
    try {
      const listed = payload(await client.callTool({ name: "db_connections", arguments: {} }));
      expect(listed.items[0]).toMatchObject({ name: "shop-db", procedure_call_refusal: { code: "write_privileges_block_procedure" } });
      const tested = payload(await client.callTool({ name: "db_test", arguments: { connection: "shop-db" } }));
      expect(tested.procedure_findings).toEqual([expect.objectContaining({ slug: "order_status", code: "procedure_definition_writes" })]);
      const run = await client.callTool({ name: "db_test_run", arguments: { query: "order_status", value: ["order_no=A-1", "email=ada@example.com"] } });
      expect(payload(run)).toMatchObject({ error_code: "query_failed", notice: "The procedure ended the connector's transaction." });
    } finally {
      server.state.db.connections = [];
      server.state.db.queries = [];
    }
  });

  it("points to the conflict list in the MCP response without requesting a second pull", async () => {
    const files = Array.from({ length: 6 }, (_, index) => "tests/local-" + index + ".yaml");
    try {
      for (const file of files) writeFileSync(path.join(sb.home, file), "name: Draft\n");
      const result = await client.callTool({ name: "pull", arguments: {} });
      expect(payload(result).error).toMatchObject({
        code: "uncommitted_changes", details: { files }, hint: expect.stringMatching(/error\.details\.files in this response.*same scope without --force/),
      });
      expect(payload(result).error.hint).not.toContain("--json");
    } finally {
      for (const file of files) rmSync(path.join(sb.home, file), { force: true });
    }
  });

  it("pull and apply take include_tenant_wide; apply returns the preview's tenant_wide report, and tenant_wide is still taken", async () => {
    // The folder the repository loop above set up for the solution support.
    const tool = (await client.listTools()).tools.find((t) => t.name === "apply")!;
    expect(Object.keys(tool.inputSchema.properties ?? {})).toContain("include_tenant_wide");
    expect(Object.keys(tool.inputSchema.properties ?? {})).not.toContain("tenant_wide");
    const asked = () => server.state.requests.filter((r) => r.path === "/api/v1/agent-graph/export").map((r) => r.query.get("include_tenant_wide"));
    // The import above left the tenant's settings out of the solution; the tenant still has its own.
    server.state.configs.get(tenant)!.pkg.tenant_settings = { default_guardrail_slugs: [] };
    server.state.requests.length = 0;
    const pulled = payload(await client.callTool({ name: "pull", arguments: { include_tenant_wide: true } }));
    expect(asked()).toEqual(["true"]);
    expect(pulled.tenant_wide_pulled).toEqual(expect.arrayContaining(["tenant_settings"]));

    const bodies = () => server.state.requests.filter((r) => r.path === "/api/v1/agent-graph/import/preview").map((r) => r.body as Record<string, unknown>);
    const preview = payload(await client.callTool({ name: "apply", arguments: { include_tenant_wide: true } }));
    expect(bodies().at(-1)).toMatchObject({ include_tenant_wide: true });
    expect(preview.tenant_wide).toMatchObject({
      applied: false,
      would_import: expect.arrayContaining(["tenant_settings"]),
      reported_by: "instance",
      sections: expect.arrayContaining(["tenant_settings"]),
    });
    expect(preview.show_to_person).toBe(true);
    expect(preview.needs_person).toBe("client");

    // A tenant-wide import completes only with the person's answer: a no, or a client that cannot ask, imports nothing.
    const imports = () => server.state.requests.filter((r) => r.method === "POST" && r.path === "/api/v1/agent-graph/import");
    const declines = await sessionWith("declines");
    const cannot = await sessionWith("cannot ask");
    try {
      const declined = await declines.callTool({ name: "apply", arguments: { confirm: preview.preview_id } });
      expect(declined.isError).toBe(true);
      expect(payload(declined).error).toMatchObject({ code: "confirm_declined", details: { answer: "declined" } });
      expect(declines.asked).toEqual([expect.stringMatching(/^Import preview \S+ into solution support: it changes what the whole tenant shares \(.*tenant_settings/)]);
      const shown = payload(await cannot.callTool({ name: "apply", arguments: { include_tenant_wide: true } }));
      expect(shown.needs_person).toBe("terminal");
      const refused = await cannot.callTool({ name: "apply", arguments: { confirm: shown.preview_id } });
      expect(payload(refused).error).toMatchObject({ code: "confirm_needs_person", details: { person_command: expect.stringMatching(new RegExp(`cavelon apply.*--confirm ${shown.preview_id}`)) } });
      expect(imports()).toEqual([]);
    } finally {
      await declines.close();
      await cannot.close();
    }

    const former = payload(await client.callTool({ name: "apply", arguments: { tenant_wide: true } }));
    expect(bodies().at(-1)).toMatchObject({ include_tenant_wide: true });
    expect(former.warnings).toEqual(expect.arrayContaining(['"tenant_wide" is now "include_tenant_wide"; "tenant_wide" is still taken for now and will be refused in a later release.']));
    // The CLI's spelling is refused, as for every argument.
    const kebab = await client.callTool({ name: "apply", arguments: { "tenant-wide": true } });
    expect(kebab.isError).toBe(true);
    expect(payload(kebab).error).toMatchObject({ code: "unknown_argument" });
    payload(await client.callTool({ name: "apply", arguments: { discard: "all" } }));
  });

  it("reads and sets variables; lists secrets but never sets one or shows a value", async () => {
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.variables_list!.annotations).toMatchObject({ readOnlyHint: true });
    expect(byName.variables_get!.annotations).toMatchObject({ readOnlyHint: true });
    expect(byName.variables_set!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(byName.secrets_list!.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    // No tool sets or deletes a secret, or deletes a variable; no secret tool takes a value.
    for (const name of ["secrets_set", "secrets_delete", "variables_delete"]) expect(byName[name], name).toBeUndefined();
    for (const tool of tools.filter((t) => t.name.startsWith("secrets"))) expect(Object.keys((tool.inputSchema as { properties: object }).properties)).not.toContain("value");
    expect(client.getInstructions()).toMatch(/the exact `cavelon secrets set <name>` command to run in their terminal, or, where the instance lets no token set one, the Admin under Settings › Secrets/);
    expect(client.getInstructions()).toMatch(/Never approve or decide an approval/);

    const set = payload(await client.callTool({ name: "variables_set", arguments: { name: "region", value: "eu" } }));
    expect(set).toMatchObject({ name: "region", value: "eu", created: true });
    expect(payload(await client.callTool({ name: "variables_get", arguments: { name: "region" } }))).toMatchObject({ value: "eu" });
    expect(payload(await client.callTool({ name: "variables_list", arguments: {} })).items).toEqual([{ name: "region", value: "eu", source: null }]);
    const noValue = await client.callTool({ name: "variables_set", arguments: { name: "region" } });
    expect(noValue.isError).toBe(true);

    // A person sets the secret in a terminal; the agent sees only its status.
    const value = `v-${Math.random().toString(36).slice(2)}`;
    expect((await cli(sb, ["secrets", "set", "crm_api_token"], { stdin: value })).code).toBe(0);
    const listed = await client.callTool({ name: "secrets_list", arguments: {} });
    expect(listed.isError).toBeFalsy();
    expect(payload(listed).items).toEqual([expect.objectContaining({ name: "crm_api_token", status: "set" })]);
    expect(JSON.stringify(listed)).not.toContain(value);
  });

  it("lists Model Registry rows read-only, and sets an endpoint's limit only with confirm (destructive)", async () => {
    const row = modelRow(tenant, { model_id: "llama-70b", provider: "openai", base_url: "http://vllm.internal:8000/v1", max_concurrent_requests: 4,
      reasoning: { levels: ["low", "high"], default_level: "low", default_when_unset: true } });
    server.state.models.push(row);
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.models_list!.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(byName.models_set_limit!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(Object.keys((byName.models_set_limit!.inputSchema as { properties: object }).properties)).toContain("confirm");
    expect(client.getInstructions()).toMatch(/Never change a limit on your own: propose the old and new value .*limits_set.*models_set_limit.* and let the person decide; an operator.s limit goes to the operator/);

    const listed = payload(await client.callTool({ name: "models_list", arguments: {} }));
    expect(listed.items).toEqual([expect.objectContaining({ model_id: "llama-70b", endpoint: "http://vllm.internal:8000/v1", max_concurrent_requests: 4,
      reasoning: { default_level: "low", default_when_unset: true } })]);
    server.state.models.push(modelRow(tenant, { model_id: "legacy", reasoning: null, reasoning_invalid: "The stored reasoning setting is not an object." }));
    expect(payload(await client.callTool({ name: "models_list", arguments: {} })).items).toContainEqual(expect.objectContaining({
      model_id: "legacy", reasoning: null, reasoning_invalid: "The stored reasoning setting is not an object.", repair_hint: expect.stringContaining("Settings > Models"),
    }));
    const shown = payload(await client.callTool({ name: "models_set_limit", arguments: { model: "llama-70b", limit: "8" } }));
    expect(shown).toMatchObject({ previous: 4, limit: 8, changed: false, sent: false });
    expect(row.max_concurrent_requests).toBe(4);
    const changed = payload(await client.callTool({ name: "models_set_limit", arguments: { model: "llama-70b", limit: "8", confirm: shown.confirm_token } }));
    expect(changed).toMatchObject({ previous: 4, limit: 8, changed: true });
    expect(row.max_concurrent_requests).toBe(8);
  });

  it("calls any operation through api, and reports errors as tool errors", async () => {
    const list = await client.callTool({ name: "api", arguments: { operation: "list_harnesses" } });
    expect(list.isError).toBeFalsy();
    const bad = await client.callTool({ name: "api", arguments: { operation: "create_harness", body: '{"name":"x"}' } });
    expect(bad.isError).toBe(true);
    expect(payload(bad).error).toMatchObject({ code: "validation_failed", exit_code: 3 });
    const stdinBody = await client.callTool({ name: "api", arguments: { operation: "create_harness", body: "-" } });
    expect(stdinBody.isError).toBe(true);
    expect(payload(stdinBody).error.exit_code).toBe(2);
    const missing = await client.callTool({ name: "docs_search", arguments: {} });
    expect(missing.isError).toBe(true);
    expect(payload(missing).error.exit_code).toBe(2);
  });

  it("sends a changing api operation only with confirm, and never one that is kept for a person", async () => {
    const { tools } = await client.listTools();
    const api = tools.find((t) => t.name === "api")!;
    expect(Object.keys((api.inputSchema as { properties: object }).properties)).toContain("confirm");
    expect(client.getInstructions()).toMatch(
      /In standard mode, review previews and confirm the exact token or apply preview id when no needs_person is present/,
    );
    expect(client.getInstructions()).toMatch(/confirm: true is refused, and changed input needs a new preview/);
    expect(client.getInstructions()).toMatch(/With needs_person "client", call again with the preview token: the client asks the person once/);
    expect(client.getInstructions()).toMatch(/With needs_person "terminal", give the person the exact command to run in their own terminal, never the agent's shell/);
    expect(client.getInstructions()).toMatch(/api refuses, even with confirm, an operation the instance marks for a person \(x-cavelon-person-only; its reason is in the error\), or on an instance that marks none, one that changes a secret, creates or revokes a credential/);
    const changes = (before: number) => server.state.requests.slice(before).filter((r) => r.method !== "GET");

    // Without confirm: what would be sent, and nothing is.
    let before = server.state.requests.length;
    const preview = await client.callTool({ name: "api", arguments: { operation: "set_variable", params: ["name=api_region"], body: '{"value":"eu"}' } });
    expect(preview.isError).toBeFalsy();
    const shown = payload(preview);
    expect(shown).toMatchObject({ operation: "set_variable", method: "PUT", path: "/api/v1/variables/api_region", body: { value: "eu" }, sent: false });
    expect(shown.confirm_token).toMatch(/^[0-9a-f]{12}$/);
    expect(changes(before)).toEqual([]);
    const missing = await client.callTool({ name: "api", arguments: { operation: "set_variable", body: '{"value":"eu"}' } });
    expect(payload(missing).error).toMatchObject({ code: "validation_failed" });
    // confirm without a preview's token sends nothing: true is refused, and so is the token of another body.
    const bare = await client.callTool({ name: "api", arguments: { operation: "set_variable", params: ["name=api_region"], body: '{"value":"eu"}', confirm: true } });
    expect(bare.isError).toBe(true);
    expect(payload(bare).error).toMatchObject({ code: "confirm_token_required", exit_code: 2 });
    const otherBody = payload(
      await client.callTool({ name: "api", arguments: { operation: "set_variable", params: ["name=api_region"], body: '{"value":"us"}', confirm: shown.confirm_token } }),
    );
    expect(otherBody).toMatchObject({ body: { value: "us" }, sent: false, token_mismatch: true, exit_code: 4 });
    expect(otherBody.confirm_token).not.toBe(shown.confirm_token);
    expect(changes(before)).toEqual([]);
    // The shown request's token sends it.
    const sent = await client.callTool({ name: "api", arguments: { operation: "set_variable", params: ["name=api_region"], body: '{"value":"eu"}', confirm: shown.confirm_token } });
    expect(sent.isError).toBeFalsy();
    expect(payload(await client.callTool({ name: "variables_get", arguments: { name: "api_region" } }))).toMatchObject({ value: "eu" });
    before = server.state.requests.length;
    expect(payload(await client.callTool({ name: "api", arguments: { operation: "delete_variable", params: ["name=api_region"] } }))).toMatchObject({ method: "DELETE", sent: false });
    expect(changes(before)).toEqual([]);
    expect(payload(await client.callTool({ name: "variables_get", arguments: { name: "api_region" } }))).toMatchObject({ value: "eu" });

    // A secret's value and its deletion stay with a person, confirm or not.
    expect((await cli(sb, ["secrets", "set", "smtp_password"], { stdin: "person-chosen" })).code).toBe(0);
    before = server.state.requests.length;
    for (const confirm of [false, true]) {
      for (const call of [
        { operation: "delete_secret", params: ["name=smtp_password"] },
        { operation: "set_secret", params: ["name=smtp_password"], body: '{"value":"agent-chosen"}' },
      ]) {
        const refused = await client.callTool({ name: "api", arguments: { ...call, confirm } });
        expect(refused.isError, `${call.operation} confirm=${confirm}`).toBe(true);
        expect(payload(refused).error).toMatchObject({ code: "operation_for_a_person", exit_code: 5 });
        expect(payload(refused).error.hint).toMatch(/cavelon secrets set <name>/);
      }
    }
    expect(changes(before)).toEqual([]);
    expect(payload(await client.callTool({ name: "secrets_list", arguments: {} })).items).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "smtp_password", status: "set" })]),
    );
    // The CLI is a person: it sends at once, as before.
    expect((await cli(sb, ["api", "delete_secret", "name=smtp_password", "--json"])).code).toBe(0);
  });

  it("reads and writes files only inside the solution folder, never in cavelon's own directories", async () => {
    const credentials = path.join(sb.env.CAVELON_CONFIG_DIR!, "credentials.json");
    expect(existsSync(credentials)).toBe(true);
    const kb = "0f0e0d0c-0000-4000-8000-0000000000d1";
    server.state.kbs.push({ id: kb, tenant_id: tenant, name: "Docs" });
    const outside = mkdtempSync(path.join(os.tmpdir(), "cavelon-outside-"));
    try {
      writeFileSync(path.join(outside, "notes.md"), "# outside\n");
      writeFileSync(path.join(outside, "body.json"), '{"value":"eu"}');
      const before = server.state.requests.length;
      const refusedWith = async (name: string, args: Record<string, unknown>, code: string) => {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError, `${name} ${JSON.stringify(args)}`).toBe(true);
        expect(payload(result).error, `${name} ${JSON.stringify(args)}`).toMatchObject({ code, exit_code: 2 });
      };
      const upload = (file: string) => ({ operation: "upload_documents", params: [`kb_id=${kb}`], file: [`files=${file}`], confirm: true });
      await refusedWith("api", upload(credentials), "path_in_kit_directory");
      await refusedWith("api", upload(path.relative(sb.home, credentials)), "path_in_kit_directory");
      await refusedWith("api", upload(path.join(outside, "notes.md")), "path_outside_solution");
      await refusedWith("api", upload(`${sb.home}/../${path.basename(outside)}/notes.md`), "path_outside_solution");
      await refusedWith("api", { operation: "set_variable", params: ["name=x"], body: `@${credentials}` }, "path_in_kit_directory");
      await refusedWith("api", { operation: "set_variable", params: ["name=x"], body: `@${path.join(outside, "body.json")}` }, "path_outside_solution");
      await refusedWith("kb_upload", { dir: sb.env.CAVELON_CONFIG_DIR!, kb: "Docs" }, "path_in_kit_directory");
      await refusedWith("kb_upload", { dir: outside, kb: "Docs" }, "path_outside_solution");
      await refusedWith("sandbox_seed", { sandbox: "orders-test", source: outside }, "path_outside_solution");
      await refusedWith("sandbox_seed", { sandbox: "orders-test", source: sb.env.CAVELON_CACHE_DIR! }, "path_in_kit_directory");
      await refusedWith("init", { from: path.join(outside, "notes.md") }, "path_outside_solution");
      if (process.platform !== "win32") {
        // A link inside the folder is judged by where it leads.
        symlinkSync(credentials, path.join(sb.home, "linked.json"));
        symlinkSync(outside, path.join(sb.home, "linked-dir"));
        await refusedWith("api", upload("linked.json"), "path_in_kit_directory");
        await refusedWith("api", upload("linked-dir/notes.md"), "path_outside_solution");
        await refusedWith("kb_upload", { dir: "linked-dir", kb: "Docs" }, "path_outside_solution");
      }
      expect(server.state.requests.slice(before).filter((r) => r.method !== "GET")).toEqual([]);

      // A file inside the solution folder goes, once confirmed.
      writeFileSync(path.join(sb.home, "faq.md"), "# FAQ\n");
      const { confirm: _bare, ...unconfirmed } = upload("faq.md");
      const insidePreview = payload(await client.callTool({ name: "api", arguments: unconfirmed }));
      expect(insidePreview).toMatchObject({ sent: false, files: [{ field: "files", file: "faq.md" }] });
      const inside = await client.callTool({ name: "api", arguments: { ...unconfirmed, confirm: insidePreview.confirm_token } });
      expect(inside.isError).toBeFalsy();
      expect(payload(inside).sent).toBeUndefined();
      // The CLI is a person, who may name any file.
      expect((await cli(sb, ["api", "set_variable", "name=from_outside", "--json", `@${path.join(outside, "body.json")}`])).code).toBe(0);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("searches the docs", async () => {
    const result = payload(await client.callTool({ name: "docs_search", arguments: { query: ["regression testing"], limit: 3 } }));
    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items.length).toBeLessThanOrEqual(3);
  });

  it("marks a platform page in docs_search and docs_get for a token that cannot act in Platform mode", async () => {
    server.state.docsAudience = true;
    const own = sandbox();
    const connect = async (token: string) => {
      const io: Io = {
        stdout: { write: () => true },
        stderr: { write: () => true },
        stdin: Readable.from([]) as unknown as InStream,
        env: { ...own.env, CAVELON_URL: server.url, CAVELON_TOKEN: token },
        cwd: own.home,
        now: () => new Date(),
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      };
      const mcp = createMcpServer(io, COMMANDS);
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await mcp.connect(serverSide);
      const other = askingClient();
      await other.connect(clientSide);
      return other;
    };
    const page = "platform/operating-the-platform";
    try {
      for (const [who, token, marked] of [
        ["platform role, no Platform mode", server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant, globalRole: "platform_support" }), true],
        ["Platform mode", server.addToken({ kind: "pat", tenantIds: [], platform: true }), false],
      ] as const) {
        const other = await connect(token);
        try {
          const found = payload(await other.callTool({ name: "docs_search", arguments: { query: ["operating the platform"] } }));
          const item = found.items.find((i: { page: string }) => i.page === page);
          expect(item?.audience, who).toBe("platform");
          expect(Boolean(item?.mark), who).toBe(marked);
          const got = payload(await other.callTool({ name: "docs_get", arguments: { page } }));
          expect(Boolean(got.mark), who).toBe(marked);
          // The mark comes before the page, so an agent reads it first.
          if (marked) expect(Object.keys(got).indexOf("mark")).toBeLessThan(Object.keys(got).indexOf("markdown"));
          const tenantPage = payload(await other.callTool({ name: "docs_get", arguments: { page: "concepts/regression-testing" } }));
          expect(tenantPage.mark, who).toBeUndefined();
        } finally {
          await other.close();
        }
      }
    } finally {
      server.state.docsAudience = false;
      own.cleanup();
    }
  });

  it("writes nothing to stdout itself (stdout belongs to the protocol)", () => {
    expect(stdout).toBe("");
  });
});

describe("the update warning over MCP", () => {
  const SCRIPT: Install = detectInstall({ executable: true, file: "/u/ada/.local/bin/cavelon", platform: "linux", env: { HOME: "/u/ada" }, exists: () => false });
  const NPX: Install = detectInstall({ executable: false, file: "/u/ada/.npm/_npx/0123abcd/node_modules/@cavelon/cli", platform: "linux", env: {}, exists: () => false });
  const UPDATE = "curl -fsSL https://github.com/goodguys-gmbh/cavelon-dev-kit/releases/latest/download/install.sh | sh";
  const CLAUDE = "`claude plugin marketplace update cavelon-dev-kit` and `claude plugin update cavelon@cavelon-dev-kit`";
  const CODEX = "`cavelon setup --update --agents codex`";
  const INSTALL_DOCS = "https://github.com/goodguys-gmbh/cavelon-dev-kit/blob/main/docs/install";
  const RELEASES = "https://api.github.com/repos/goodguys-gmbh/cavelon-dev-kit/releases/latest";

  interface SessionOptions {
    install: Install;
    env?: Record<string, string>;
    fetch?: typeof fetch;
    /** The latest release, looked up earlier today. */
    cached?: string;
    /** The client's name in MCP's initialize, as Claude Code and Codex send theirs. */
    client?: string;
    /** The kit version that wrote this folder's skills with `init --agents`. */
    skills?: string;
  }

  /** An agent's session in a solution folder of its own, with a cache folder of its own. */
  async function session(options: SessionOptions) {
    const cache = mkdtempSync(path.join(os.tmpdir(), "cavelon-cache-"));
    const folder = mkdtempSync(path.join(os.tmpdir(), "cavelon-solution-"));
    if (options.cached) {
      const state = { source: "github", checked_at: new Date(Date.now() - 60_000).toISOString(), latest: options.cached };
      writeFileSync(path.join(cache, "update-check.json"), JSON.stringify(state));
    }
    if (options.skills) {
      const [skill] = await bundledSkills();
      const file = skill!.files.find((f) => f.path === "SKILL.md")!;
      for (const root of SKILL_ROOTS) {
        mkdirSync(path.join(folder, root, skill!.name), { recursive: true });
        writeFileSync(path.join(folder, root, skill!.name, "SKILL.md"), generatedCopy(file).replace(`(cavelon ${KIT_VERSION})`, `(cavelon ${options.skills})`));
      }
    }
    const calls: string[] = [];
    const fetchImpl =
      options.fetch ??
      ((async (input: string | URL | Request) => {
        calls.push(String(input));
        return Response.json({ tag_name: "v99.0.0" });
      }) as typeof fetch);
    const io: Io = {
      stdout: { write: () => true },
      stderr: { write: () => true },
      stdin: Readable.from([]) as unknown as InStream,
      env: { ...sb.env, CAVELON_CACHE_DIR: cache, ...options.env },
      cwd: folder,
      now: () => new Date(),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    };
    const updates: UpdateCheckOptions = { install: options.install, fetch: fetchImpl };
    const mcp = createMcpServer(io, COMMANDS, updates);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverSide);
    const agent = askingClient({ name: options.client });
    await agent.connect(clientSide);
    return {
      calls,
      whoami: async () => payload(await agent.callTool({ name: "whoami", arguments: {} })),
      call: (name: string, args: Record<string, unknown>) => agent.callTool({ name, arguments: args }),
      close: async () => {
        await agent.close();
        rmSync(cache, { recursive: true, force: true });
        rmSync(folder, { recursive: true, force: true });
      },
    };
  }

  async function inSession<T>(options: SessionOptions, use: (s: Awaited<ReturnType<typeof session>>) => Promise<T>): Promise<T> {
    const s = await session(options);
    try {
      return await use(s);
    } finally {
      await s.close();
    }
  }

  const KIT = ["is out; this is", "The Cavelon plugin is", "cavelon init --agents"];
  const updateWarnings = (result: Record<string, any>) => ((result.warnings ?? []) as string[]).filter((w) => KIT.some((k) => w.includes(k)));

  /** The first result's one warning; the second result carries none. */
  async function firstOnly(s: Awaited<ReturnType<typeof session>>): Promise<string> {
    const first = await s.whoami();
    expect(first.owner.email).toBe("ada@example.com");
    const found = updateWarnings(first);
    expect(found).toHaveLength(1);
    expect(updateWarnings(await s.whoami())).toEqual([]);
    return found[0]!;
  }

  it("adds one warning to the first tool result when a newer release is cached, naming this install's update command", async () => {
    await inSession({ install: SCRIPT, cached: "99.0.0" }, async (s) => {
      const warning = await firstOnly(s);
      expect(warning).toContain(`cavelon 99.0.0 is out; this is ${KIT_VERSION}. Tell the user: Update cavelon with \`${UPDATE}\`.`);
      expect(warning).toContain("Then start a new agent session.");
      expect(warning).toContain("docs/installation.md#updating");
      // An agent without the plugin hears nothing of it; the cached answer needed no request.
      expect(warning).not.toContain("plugin");
      expect(s.calls).toEqual([]);
    });
  });

  it("names the plugin's update for Claude Code when the plugin does not say its version", async () => {
    await inSession({ install: SCRIPT, cached: "99.0.0", client: "claude-code" }, async (s) => {
      expect(await firstOnly(s)).toContain(`If they use the Cavelon plugin, also update it with ${CLAUDE}.`);
    });
  });

  it("names an older plugin and its update for that client, even when cavelon runs through npx", async () => {
    await inSession({ install: NPX, cached: "99.0.0", client: "codex-mcp-client", env: { CAVELON_PLUGIN_VERSION: "0.1.7" } }, async (s) => {
      const warning = await firstOnly(s);
      expect(warning).toBe(
        "The Cavelon plugin is 0.1.7, older than cavelon 99.0.0. " +
          `Tell the user: Update the plugin with ${CODEX}. Then start a new agent session. ` +
          "More: https://github.com/goodguys-gmbh/cavelon-dev-kit/blob/main/docs/installation.md#updating",
      );
    });
    // Nothing cached: the plugin's version is compared with the GitHub release.
    await inSession({ install: NPX, env: { CAVELON_PLUGIN_VERSION: "0.1.7" } }, async (s) => {
      expect(await firstOnly(s)).toContain(`Update the plugin: in Claude Code with ${CLAUDE}; in Codex with ${CODEX}; in another agent as its page in ${INSTALL_DOCS}/ says.`);
      expect(s.calls).toEqual([RELEASES]);
    });
  });

  it("names each other client's own way to update the plugin", async () => {
    for (const [client, update] of [
      ["gemini-cli-mcp-client", "with `gemini extensions update cavelon`"],
      ["cursor-vscode", `as ${INSTALL_DOCS}/cursor.md#update says`],
      ["Visual Studio Code", `as ${INSTALL_DOCS}/vscode-copilot.md#update says`],
      ["Kiro", `as ${INSTALL_DOCS}/kiro.md#update says`],
    ]) {
      await inSession({ install: NPX, cached: "99.0.0", client, env: { CAVELON_PLUGIN_VERSION: "0.1.7" } }, async (s) => {
        expect(await firstOnly(s)).toContain(`Tell the user: Update the plugin ${update}. Then start a new agent session.`);
      });
    }
  });

  it("reads an installed plugin's version from its manifest when Claude Code names the plugin's folder", async () => {
    // The plugin of this repository, as Claude Code installs it, from before its MCP entry said its version.
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../plugin");
    const manifest = JSON.parse(readFileSync(path.join(root, ".claude-plugin", "plugin.json"), "utf8")) as { version: string };
    await inSession({ install: NPX, client: "claude-code", env: { CLAUDE_PLUGIN_ROOT: root } }, async (s) => {
      const warning = await firstOnly(s);
      expect(warning).toContain(`The Cavelon plugin is ${manifest.version}, older than cavelon 99.0.0. Tell the user: Update the plugin with ${CLAUDE}.`);
      expect(s.calls).toEqual([RELEASES]);
    });
    // What the plugin's MCP entry says comes first.
    await inSession({ install: NPX, cached: "99.0.0", client: "claude-code", env: { CLAUDE_PLUGIN_ROOT: root, CAVELON_PLUGIN_VERSION: "99.0.0" } }, async (s) => {
      expect(updateWarnings(await s.whoami())).toEqual([]);
    });
  });

  it.each([
    ["another plugin's folder", { name: "other", version: "0.0.1" }],
    ["a manifest without a version", { name: "cavelon" }],
    ["a version that is not one", { name: "cavelon", version: "latest" }],
    ["no manifest", undefined],
  ])("guesses no plugin version from %s", async (_, manifest: Record<string, string> | undefined) => {
    const root = mkdtempSync(path.join(os.tmpdir(), "cavelon-plugin-"));
    try {
      if (manifest) {
        mkdirSync(path.join(root, ".claude-plugin"));
        writeFileSync(path.join(root, ".claude-plugin", "plugin.json"), JSON.stringify(manifest));
      }
      await inSession({ install: NPX, cached: "99.0.0", client: "claude-code", env: { CLAUDE_PLUGIN_ROOT: root } }, async (s) => {
        expect(updateWarnings(await s.whoami())).toEqual([]);
        expect(s.calls).toEqual([]);
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("says nothing of a plugin at the latest release", async () => {
    await inSession({ install: NPX, cached: "99.0.0", client: "claude-code", env: { CAVELON_PLUGIN_VERSION: "99.0.0" } }, async (s) => {
      expect(updateWarnings(await s.whoami())).toEqual([]);
    });
  });

  it("asks for cavelon init --update when this folder's skills are older than this cavelon", async () => {
    await inSession({ install: NPX, skills: "0.1.0" }, async (s) => {
      const warning = await firstOnly(s);
      expect(warning).toContain("The skills `cavelon init --agents` wrote in this solution folder are from cavelon 0.1.0.");
      expect(warning).toContain("Run `cavelon init --update` in it, and commit the result.");
      // Nothing to look up for npx without the plugin.
      expect(s.calls).toEqual([]);
    });
    await inSession({ install: NPX, skills: KIT_VERSION }, async (s) => {
      expect(updateWarnings(await s.whoami())).toEqual([]);
    });
  });

  it("says all of it in one warning", async () => {
    await inSession({ install: SCRIPT, cached: "99.0.0", client: "claude-code", skills: "0.1.0", env: { CAVELON_PLUGIN_VERSION: "0.1.0" } }, async (s) => {
      const warning = await firstOnly(s);
      expect(warning).toContain(`cavelon 99.0.0 is out; this is ${KIT_VERSION}. The Cavelon plugin is 0.1.0. The skills`);
      expect(warning).toContain(`Update cavelon with \`${UPDATE}\`. Update the plugin with ${CLAUDE}. Run \`cavelon init --update\` in it after updating cavelon`);
    });
  });

  it("rides on a failed first call too, beside the error", async () => {
    await inSession({ install: SCRIPT, cached: "99.0.0" }, async (s) => {
      const failed = await s.call("whoami", { no_such_argument: true });
      expect(failed.isError).toBe(true);
      const body = payload(failed);
      expect(body.error.code).toBe("unknown_argument");
      expect(updateWarnings(body)).toHaveLength(1);
      expect(updateWarnings(await s.whoami())).toEqual([]);
    });
  });

  it("looks the release up when nothing is cached, and keeps it for a day", async () => {
    await inSession({ install: SCRIPT }, async (s) => {
      expect(await firstOnly(s)).toContain("cavelon 99.0.0 is out");
      expect(s.calls).toEqual([RELEASES]);
    });
  });

  it.each([
    ["CAVELON_NO_UPDATE_CHECK=1", { env: { CAVELON_NO_UPDATE_CHECK: "1", CAVELON_PLUGIN_VERSION: "0.1.0" }, install: SCRIPT }],
    ["CI", { env: { CI: "true", CAVELON_PLUGIN_VERSION: "0.1.0" }, install: SCRIPT }],
    ["npx, which already runs the newest release", { install: NPX }],
    ["a build from a clone", { install: detectInstall({ executable: false, file: "/work/cavelon-dev-kit/cli", platform: "linux", env: {}, exists: () => false }), env: { CAVELON_PLUGIN_VERSION: "0.1.0" } }],
  ])("says nothing with %s, and looks nothing up", async (_, options: { env?: Record<string, string>; install: Install }) => {
    await inSession({ ...options, cached: "99.0.0", client: "claude-code", skills: options.install === NPX ? undefined : "0.1.0" }, async (s) => {
      expect(updateWarnings(await s.whoami())).toEqual([]);
      expect(updateWarnings(await s.whoami())).toEqual([]);
      expect(s.calls).toEqual([]);
    });
  });

  it("says nothing when this is the latest release", async () => {
    await inSession({ install: SCRIPT, cached: KIT_VERSION }, async (s) => {
      expect(updateWarnings(await s.whoami())).toEqual([]);
    });
  });

  it("never holds a tool call past the lookup's timeout, and stays silent when it fails", async () => {
    const hanging = ((_: string, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))) as typeof fetch;
    await inSession({ install: SCRIPT, fetch: hanging }, async (s) => {
      const began = Date.now();
      const first = await s.whoami();
      expect(Date.now() - began).toBeLessThan(3000);
      expect(first.owner.email).toBe("ada@example.com");
      expect(updateWarnings(first)).toEqual([]);
      expect(updateWarnings(await s.whoami())).toEqual([]);
    });
  });
});
