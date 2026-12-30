import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { COMMANDS } from "../src/commands/index.js";
import { setKeyringFactoryForTests } from "../src/credentials.js";
import { ApiClient } from "../src/http.js";
import type { InStream } from "../src/io.js";
import { createMcpServer } from "../src/mcp.js";
import { loadUserConfig, saveUserConfig } from "../src/user-config.js";
import { startFakeServer, type FakeServer } from "./fake-server.js";
import { askingClient, cli, login, sandbox, type Sandbox } from "./helpers.js";
import { buildZip } from "./zip-writer.js";

let server: FakeServer;
let sb: Sandbox;
let tenant: string;

beforeEach(async () => {
  sb = sandbox();
  server = await startFakeServer();
  tenant = server.addTenant("example");
  await login(sb, server.url, server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant }));
});
afterEach(async () => {
  vi.restoreAllMocks();
  setKeyringFactoryForTests(undefined);
  sb.cleanup();
  await server.close();
});

async function connect() {
  const mcp = createMcpServer({
    cwd: sb.home, env: sb.env, stdout: { write: () => true }, stderr: { write: () => true },
    stdin: Readable.from([]) as unknown as InStream, now: () => new Date(), sleep: async () => {},
  }, COMMANDS);
  const client = askingClient();
  const [a, b] = InMemoryTransport.createLinkedPair();
  await mcp.connect(b);
  await client.connect(a);
  return {
    async call(name: string, args: Record<string, unknown>) {
      const answer = await client.callTool({ name, arguments: args });
      return { isError: answer.isError, data: JSON.parse((answer.content as { text: string }[])[0]!.text) };
    },
    async close() { await client.close(); await mcp.close(); },
  };
}

function intercept(route: string | RegExp, response: (url: string, options?: RequestInit) => Response | Promise<Response>) {
  const original = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((input, options) => {
    const url = new URL(String(input));
    const matches = typeof route === "string" ? url.pathname === route : route.test(url.pathname);
    return url.origin === server.url && matches ? Promise.resolve(response(String(input), options)) : original(input, options);
  });
}

it.each(["ENOSPC", "EACCES", "EOPNOTSUPP"])("checks publication before sending a write with --output (%s)", async code => {
  vi.spyOn(fs, "link").mockRejectedValue(Object.assign(new Error(), { code }));
  const result = await cli(sb, ["api", "create_harness", "--body", '{"name":"Local fixture","slug":"local-fixture"}',
    "--output", "result.json", "--json"]);
  const calls = server.state.requests.filter(r => r.method === "POST" && r.path === "/api/v1/harnesses");
  if (code === "EOPNOTSUPP") {
    expect(result.code, result.stdout).toBe(0);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(await fs.readFile(path.join(sb.home, "result.json"), "utf8"))).toMatchObject({ slug: "local-fixture" });
  } else {
    expect(calls).toHaveLength(0);
    expect(result.json()).toMatchObject({ error: { code: "output_write_failed", details: { sent: false } } });
  }
});

it.each([true, false])("keeps the original JSON bytes in API output and recovery files (hard links: %s)", async links => {
  if (!links) vi.spyOn(fs, "link").mockRejectedValue(Object.assign(new Error(), { code: "ENOTSUP" }));
  const query = randomUUID();
  const file = path.join(sb.home, "rows.json");
  const args = ["api", "test_run_database_query", "query_id=" + query, "--body", "{}", "--output", file, "--json"];
  const json = '{"outcome":"ok","model_text":"one row","duration_ms":1,"params_json_schema":{},' +
    '"columns":["id","label"],"rows":[[1234567890123456789,"1234567890123456789"]]}\r\n';
  let collide = false;
  intercept("/api/v1/database-connectors/queries/" + query + "/test-run", async () => {
    if (collide) await fs.writeFile(file, "other writer");
    return new Response(json, { headers: { "content-type": "application/json" } });
  });
  const result = await cli(sb, args);
  expect(result.code, result.stdout).toBe(0);
  expect.soft(await fs.readFile(file, "utf8")).toBe(json);
  expect.soft(result.json()).toMatchObject({ bytes: Buffer.byteLength(json) });
  await fs.unlink(file);
  collide = true;
  const late = await cli(sb, args);
  expect(late.code, late.stdout).toBe(4);
  const { error } = late.json<{ error: { details: { response_file: string } } }>();
  expect(await fs.readFile(file, "utf8")).toBe("other writer");
  expect(await fs.readFile(error.details.response_file, "utf8")).toBe(json);
});

it("keeps long public certificate serials as strings and filters other fields in CLI files and MCP", async () => {
  const file = path.join(sb.home, "cert.json");
  const serial = "1234567890123456789";
  const detail = { name: "partner", allowed_hosts: ["partner.example"], expires_at: "2099-01-01T00:00:00Z",
    subject: "Example", issuer: "Example CA", serial_number: serial, sha256_fingerprint: "01".repeat(32) };
  let body = JSON.stringify({ ...detail, extra: "unpublished" });
  intercept("/api/v1/client-certificates/partner", () => new Response(body, { headers: { "content-type": "application/json" } }));
  const args = ["api", "client_certificates.get", "name=partner", "--output", file, "--json"];
  const tool = { operation: "client_certificates.get", params: ["name=partner"] };
  const mcp = await connect();
  try {
    expect((await cli(sb, args)).code).toBe(0);
    expect(JSON.parse(await fs.readFile(file, "utf8"))).toEqual(detail);
    await fs.unlink(file);
    expect((await mcp.call("api", tool)).data).toEqual(detail);
    expect((await mcp.call("api", { ...tool, output: file })).data.error.code).toBe("unknown_argument");
    body = body.replace(JSON.stringify(serial), serial);
    expect((await cli(sb, args)).json().error).toMatchObject({ code: "certificate_metadata_invalid" });
    expect((await mcp.call("api", tool)).data.error.code).toBe("certificate_metadata_invalid");
    await expect(fs.stat(file)).rejects.toMatchObject({ code: "ENOENT" });
  } finally { await mcp.close(); }
});

it.each([true, false])("names both remaining probes without sending the request (hard links: %s)", async links => {
  if (!links) vi.spyOn(fs, "link").mockRejectedValue(Object.assign(new Error(), { code: "ENOTSUP" }));
  const unlink = fs.unlink;
  const leftovers: string[] = [];
  vi.spyOn(fs, "unlink").mockImplementation(async name => {
    if (path.basename(String(name)).startsWith(".cavelon-")) {
      leftovers.push(String(name));
      throw Object.assign(new Error(), { code: "EACCES" });
    }
    await unlink(name);
  });
  const result = await cli(sb, ["api", "create_harness", "--body", '{"name":"Example","slug":"example"}', "--output", "result.json", "--json"]);
  expect(result.code, result.stdout).toBe(1);
  expect(leftovers).toHaveLength(2);
  const { error } = result.json<{ error: { message: string; details: { probes: string[] } } }>();
  for (const file of leftovers) expect(error.message).toContain(file);
  expect(error.details.probes).toEqual(leftovers);
  expect(await fs.readdir(sb.home)).not.toContain("result.json");
  expect(server.state.requests.some(r => r.method === "POST" && r.path === "/api/v1/harnesses")).toBe(false);
});

it.each([true, false])("cleans up both probes after a close error and names any leftovers (cleanup denied: %s)", async denied => {
  vi.spyOn(fs, "link").mockRejectedValue(Object.assign(new Error(), { code: "ENOTSUP" }));
  const open = fs.open;
  const probes: string[] = [];
  vi.spyOn(fs, "open").mockImplementation(async (name, flags, mode) => {
    const handle = await open(name, flags, mode);
    if (path.basename(String(name)).startsWith(".cavelon-")) probes.push(String(name));
    if (String(name).endsWith(".probe")) {
      const close = handle.close.bind(handle);
      vi.spyOn(handle, "close").mockImplementation(async () => {
        await close();
        throw Object.assign(new Error(), { code: "EIO" });
      });
    }
    return handle;
  });
  const unlink = fs.unlink;
  if (denied) vi.spyOn(fs, "unlink").mockImplementation(async name => {
    if (probes.includes(String(name))) throw Object.assign(new Error(), { code: "EACCES" });
    await unlink(name);
  });
  const result = await cli(sb, ["api", "create_harness", "--body", '{"name":"Example","slug":"example"}', "--output", "result.json", "--json"]);
  expect(result.code, result.stdout).toBe(1);
  expect(probes).toHaveLength(2);
  const { error } = result.json<{ error: { message: string; details: { sent: boolean; probes?: string[] } } }>();
  expect(error.details.sent).toBe(false);
  if (denied) {
    expect(error.details.probes?.sort()).toEqual(probes.sort());
    for (const file of probes) expect(error.message).toContain(file);
  }
  expect((await fs.readdir(sb.home)).filter(name => name.startsWith(".cavelon-")).sort())
    .toEqual(denied ? probes.map(file => path.basename(file)).sort() : []);
  expect(await fs.readdir(sb.home)).not.toContain("result.json");
  expect(server.state.requests.some(r => r.method === "POST" && r.path === "/api/v1/harnesses")).toBe(false);
});

it.each([true, false])("probes only a sibling and checks again before sending (hard links: %s)", async links => {
  if (!links) vi.spyOn(fs, "link").mockRejectedValue(Object.assign(new Error(), { code: "ENOTSUP" }));
  const file = path.join(sb.home, "result.json");
  const open = vi.spyOn(fs, "open");
  const unlink = fs.unlink;
  let probe = "";
  let refuse = true;
  vi.spyOn(fs, "unlink").mockImplementation(async name => {
    if (String(name).endsWith(".probe")) {
      probe = String(name);
      if (refuse) throw Object.assign(new Error(), { code: "EACCES" });
      await fs.writeFile(file, "other writer");
    }
    await unlink(name);
  });
  const args = ["api", "create_harness", "--body", JSON.stringify({ slug: "example", name: "Example" }), "--output", file, "--json"];
  const stopped = await cli(sb, args);
  expect(stopped.code, stopped.stdout).toBe(1);
  expect(probe).not.toBe("");
  expect(stopped.json().error).toMatchObject({ message: expect.stringContaining(probe), details: { sent: false } });
  expect(await fs.readdir(sb.home)).not.toContain("result.json");
  await unlink(probe);
  refuse = false;
  const collision = await cli(sb, args);
  expect(collision.code, collision.stdout).toBe(4);
  expect(collision.json()).toMatchObject({ error: { details: { sent: false } } });
  expect(open.mock.calls.some(([name]) => name === file)).toBe(false);
  expect(await fs.readFile(file, "utf8")).toBe("other writer");
  expect(server.state.requests.filter(r => r.method === "POST" && r.path === "/api/v1/harnesses")).toHaveLength(0);
});

it.each([true, false])("refuses existing output and retains a response after a late collision (hard links: %s)", async links => {
  if (!links) vi.spyOn(fs, "link").mockRejectedValue(Object.assign(new Error(), { code: "ENOTSUP" }));
  const file = path.join(sb.home, "result.json");
  const args = ["api", "create_harness", "--body", JSON.stringify({ slug: "example", name: "Example" }), "--output", file, "--json"];
  await fs.writeFile(file, "existing");
  let requests = 0;
  let lateCollision = true;
  intercept("/api/v1/harnesses", async () => {
    requests++;
    if (lateCollision) await fs.writeFile(file, "concurrent writer");
    return Response.json({ created: true });
  });
  const early = await cli(sb, args);
  expect(early.code).toBe(4);
  expect(early.json().error).toMatchObject({ code: "output_exists", message: expect.stringContaining("Nothing was sent") });
  expect(requests).toBe(0);
  expect(await fs.readFile(file, "utf8")).toBe("existing");
  await fs.unlink(file);
  const late = await cli(sb, args);
  expect(late.code).toBe(4);
  const error = late.json<{ error: { message: string; details: { response_file: string } } }>().error;
  expect(error).toMatchObject({ code: "output_exists", message: expect.stringContaining("request was sent"), details: { sent: true } });
  expect(path.dirname(error.details.response_file)).toBe(path.dirname(file));
  expect(error.message).toContain(error.details.response_file);
  expect(JSON.parse(await fs.readFile(error.details.response_file, "utf8"))).toEqual({ created: true });
  expect(requests).toBe(1);
  expect(await fs.readFile(file, "utf8")).toBe("concurrent writer");
  await fs.unlink(file);
  lateCollision = false;
  expect((await cli(sb, args)).code).toBe(0);
  expect(JSON.parse(await fs.readFile(file, "utf8"))).toEqual({ created: true });
});

it("retains the complete response when the exclusive destination write fails", async () => {
  const file = path.join(sb.home, "partial.json");
  vi.spyOn(fs, "link").mockRejectedValue(Object.assign(new Error(), { code: "ENOTSUP" }));
  const open = fs.open;
  vi.spyOn(fs, "open").mockImplementation(async (name, flags, mode) => {
    const handle = await open(name, flags, mode);
    if (name === file) vi.spyOn(handle, "writeFile").mockRejectedValue(Object.assign(new Error(), { code: "ENOSPC" }));
    return handle;
  });
  intercept("/api/v1/harnesses", () => Response.json({ created: true }));
  const result = await cli(sb, ["api", "create_harness", "--body", '{"name":"Example","slug":"example"}', "--output", file]);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain(file + " may be incomplete");
  expect(await fs.readFile(file, "utf8")).toBe("");
  const saved = (await fs.readdir(sb.home)).find(name => name.endsWith(".tmp"))!;
  expect(result.stderr).toContain(path.join(sb.home, saved));
  expect(JSON.parse(await fs.readFile(path.join(sb.home, saved), "utf8"))).toEqual({ created: true });
});

it.each(["cli", "mcp"])("binds the contents of a KB replacement requiring deactivation in %s", async mode => {
  const kb = randomUUID();
  server.state.kbs.push({ id: kb, tenant_id: tenant, name: "Reference" });
  for (const date of ["2026-01-02", "2026-01-01"]) {
    server.state.documents.push({ id: randomUUID(), tenant_id: tenant, kb_id: kb, filename: "note.md",
      size: 12, is_active: true, deleted: false, created_at: new Date(date).toISOString() });
  }
  const dir = path.join(sb.home, "uploads");
  await fs.mkdir(dir);
  const file = path.join(dir, "note.md");
  // The replaced file sorts into the second batch.
  for (let index = 0; index < 20; index++) await fs.writeFile(path.join(dir, `item-${index}.md`), `item ${index}`);
  await fs.writeFile(file, "first");
  const mcp = mode === "mcp" ? await connect() : undefined;
  const upload = async (confirm?: string) => {
    if (mcp) return (await mcp.call("kb_upload", { dir: "uploads", kb, replace: true, confirm })).data;
    return (await cli(sb, ["kb", "upload", "uploads", "--kb", kb, "--replace", "--json",
      ...(confirm ? ["--confirm", confirm] : [])], { env: { CAVELON_AGENT: "1" } })).json();
  };
  const writes = () => server.state.requests.filter(r => r.method !== "GET" && r.path.includes("/documents/"));
  try {
    const first = await upload();
    expect(first).toMatchObject({ uploaded: false, confirm_token: expect.any(String) });
    await fs.writeFile(file, "later");
    const stale = await upload(first.confirm_token as string);
    expect(stale).toMatchObject({ uploaded: false, token_mismatch: true });
    expect(writes()).toHaveLength(0);
    const fresh = await upload();
    const stat = fs.stat.bind(fs);
    let reads = 0;
    const changing = vi.spyOn(fs, "stat").mockImplementation(async (target, options) => {
      const result = await stat(target, options);
      // The upload limits read size before confirmation, the batch planner after it.
      if (target === file && ++reads === 2) await fs.writeFile(file, "raced");
      return result;
    });
    expect(await upload(fresh.confirm_token as string)).toMatchObject({
      error: { code: "upload_file_changed" }, confirmed_uploads: [], unconfirmed_uploads: [],
      not_uploaded: expect.arrayContaining([path.join("uploads", "note.md")]),
    });
    expect(writes()).toHaveLength(0);
    changing.mockRestore();
    const checked = await upload();
    const original = globalThis.fetch;
    const duringUpload = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
      const reply = await original(url, options);
      if (options?.method === "POST" && String(url).endsWith("/documents/upload")) await fs.writeFile(file, "changed between batches");
      return reply;
    });
    const partial = await upload(checked.confirm_token as string);
    expect(partial).toMatchObject({
      error: { code: "upload_file_changed", exit_code: 4 },
      not_uploaded: [path.join("uploads", "note.md")], unconfirmed_uploads: [],
    });
    expect(partial.confirmed_uploads).toHaveLength(20);
    expect(writes().map(r => r.method)).toEqual(["POST"]);
    expect(server.state.documents.filter(d => d.kb_id === kb && d.filename === "note.md" && d.is_active)).toHaveLength(2);
    duringUpload.mockRestore();
    const next = await upload();
    const success = await upload(next.confirm_token as string);
    expect(success).toMatchObject({ documents: expect.arrayContaining([expect.objectContaining({ filename: "note.md" })]),
      existing: expect.arrayContaining([expect.objectContaining({ outcome: "deactivated" })]) });
    expect(writes().map(r => r.method)).toEqual(["POST", "POST", "POST", "PATCH"]);
  } finally { await mcp?.close(); }
});

it("keeps a failed logout discoverable and continues logging out other instances", async () => {
  const locked = server.url;
  const absent = new URL("/absent", server.url).href;
  const cleared = new URL("/cleared", server.url).href;
  const stored = new Set([locked, cleared]);
  // Only test presence and deletion of generated entries. No native keyring is loaded.
  const marker = randomUUID();
  let unavailable = true;
  setKeyringFactoryForTests((_, url) => ({
    getPassword: () => stored.has(url) ? marker : undefined,
    setPassword: () => { stored.add(url); },
    deletePassword: () => {
      if (url === locked && unavailable) throw new Error("test store locked");
      return stored.delete(url);
    },
  }));
  delete sb.env.CAVELON_CREDENTIAL_STORE;
  const env = sb.env;
  // Move the fixture login out of the way so this exercises only the double.
  await fs.unlink(path.join(env.CAVELON_CONFIG_DIR!, "credentials.json"));
  await saveUserConfig(env, { current_instance: locked, instances: Object.fromEntries(
    [locked, absent, cleared].map(url => [url, { credential_store: "keyring" }]),
  ) });
  const partial = await cli(sb, ["logout", "--all", "--json"]);
  expect(partial.code).toBe(5);
  expect(partial.json()).toMatchObject({ logged_out: [
    { instance: locked, deleted: false, status: "unavailable" },
    { instance: absent, deleted: false, status: "absent" },
    { instance: cleared, deleted: true, status: "deleted" },
  ] });
  expect(await loadUserConfig(env)).toMatchObject({ current_instance: locked, instances: { [locked]: {} } });
  expect(Object.keys((await loadUserConfig(env)).instances)).toEqual([locked]);
  const single = await cli(sb, ["logout", "--instance", locked, "--json"]);
  expect(single.code).toBe(5);
  unavailable = false;
  expect((await cli(sb, ["logout", "--all", "--json"])).code).toBe(0);
  expect(stored.size).toBe(0);
  expect(await loadUserConfig(env)).toEqual({ current_instance: undefined, instances: {} });
});

const runId = randomUUID();
const fieldIssue = { field: "webhook_url", code: "invalid", message: "Use an HTTPS URL." };
it.each([
  { status: 409, exit: 4, detail: { code: "playground_request_already_accepted", run_id: runId, status: "running" }, expected: { run_id: runId, status: "running" } },
  { status: 503, exit: 8, detail: { code: "playground_dispatch_unknown", run_id: runId, status: "private" }, expected: { run_id: runId } },
  { status: 503, exit: 8, detail: { code: "playground_dispatch_unknown", run_id: "private" }, expected: undefined },
  { status: 422, exit: 3, detail: { configuration_errors: [{ ...fieldIssue, input: "private", message: "private" }, null,
    { ...fieldIssue, field: "private" }, { ...fieldIssue, code: "private" }, { ...fieldIssue, code: "deployment" }] },
    expected: { configuration_errors: [fieldIssue, ...Array(3).fill({ message: "Check the channel configuration." })] } },
  { status: 422, exit: 3, detail: { configuration_errors: [{ field: "webhook_url", code: "private", message: "private" }] },
    expected: { configuration_errors: [{ message: "Check the channel configuration." }] } },
  { status: 503, exit: 8, detail: { error: "slack_oauth_not_ready", missing_settings: ["SLACK_OAUTH_CLIENT_ID", "private=value", "SLACK_PRIVATE", "META_OAUTH_APP_ID", null] }, expected: { missing_settings: ["SLACK_OAUTH_CLIENT_ID"] } },
])("retains safe recovery fields for $status through CLI and MCP", async ({ status, exit, detail, expected }) => {
  const [route, operation] = "configuration_errors" in detail ? ["/api/v1/channels/bindings", "create_channel_binding"] as const
    : "missing_settings" in detail ? ["/api/v1/channels/slack/oauth/start", "start_slack_oauth"] as const
    : ["/api/v1/chat", "chat"] as const;
  if (operation !== "chat") server.state.openapiEdit = doc => {
    doc.paths[route] = { post: { ...doc.paths["/api/v1/chat"].post, operationId: operation } };
  };
  intercept(route, () => Response.json({ detail: { ...detail, input: "private", ctx: { password: "private" } } }, { status }));
  sb.env.CAVELON_CACHE_DIR = path.join(sb.home, "recovery-cache");
  const body = '{"message":"test"}';
  const text = await cli(sb, ["api", operation, "--body", body]);
  expect(text.code).toBe(exit);
  expect(text.stderr + text.stdout).not.toMatch(/private/i);
  if ("configuration_errors" in detail) expect(text.stderr).toContain("Check the channel configuration.");
  const read = await cli(sb, ["api", operation, "--body", body, "--json"]);
  expect(read.code, read.stdout).toBe(exit);
  const mcp = await connect();
  try {
    const args = { operation, body };
    const preview = await mcp.call("api", args);
    const reply = await mcp.call("api", { ...args, confirm: preview.data.confirm_token });
    expect(reply.isError, JSON.stringify(reply.data)).toBe(true);
    for (const result of [read.json(), reply.data]) {
      expect(result.error.details).toEqual(expected);
      expect(JSON.stringify(result)).not.toMatch(/private/i);
    }
  } finally { await mcp.close(); }
});

it.each(["{", ""])("reports unusable JSON (%j) through both HTTP paths and MCP", async body => {
  const response = () => new Response(body, { headers: { "content-type": "application/problem+json" } });
  intercept("/api/v1/harnesses", response);
  const read = await cli(sb, ["api", "list_harnesses", "--json"]);
  expect(read.code).toBe(8);
  expect(read.json().error).toMatchObject({ code: "invalid_json_response", status: 200 });
  await expect(new ApiClient({ url: server.url }).get("/api/v1/harnesses")).rejects.toMatchObject({ code: "invalid_json_response" });
  const mcp = await connect();
  try {
    expect(await mcp.call("api", { operation: "list_harnesses" })).toMatchObject({
      isError: true, data: { error: { code: "invalid_json_response", exit_code: 8 } },
    });
  } finally { await mcp.close(); }
  const write = await cli(sb, ["api", "create_harness", "--body", JSON.stringify({ slug: "example", name: "Example" }), "--json"]);
  expect(write.code).toBe(8);
  expect(write.json().error).toMatchObject({ code: "invalid_json_response", hint: expect.stringContaining("before retrying") });
});

it("accepts actual JSON null, text, and responses without a body", async () => {
  let response = new Response("null", { headers: { "content-type": "application/json" } });
  intercept("/api/v1/harnesses", () => response.clone());
  const client = new ApiClient({ url: server.url });
  for (const [status, body, media, expected] of [
    [200, "null", "application/json", null],
    [200, "plain", "text/plain", "plain"],
    [204, null, "application/json", null],
  ] as const) {
    response = new Response(body, { status, headers: { "content-type": media } });
    expect((await cli(sb, ["api", "list_harnesses", "--json"])).json()).toEqual(expected);
    expect((await client.get("/api/v1/harnesses")).data).toEqual(expected);
    const file = path.join(sb.home, `response-${status}-${body ?? "empty"}`);
    expect((await cli(sb, ["api", "list_harnesses", "--output", file])).code).toBe(0);
    expect(await fs.readFile(file, "utf8")).toBe(body ?? "");
  }

  server.state.openapiEdit = doc => {
    doc.paths["/api/v1/harnesses"].get.responses["200"] = { description: "Success without a response body" };
  };
  response = new Response(null, { headers: { "content-type": "application/json" } });
  const documented = await cli(sb, ["api", "list_harnesses", "--json"], { env: { CAVELON_CACHE_DIR: path.join(sb.home, "empty-response-cache") } });
  expect(documented.code).toBe(0);
  expect(documented.json()).toBeNull();
  expect((await client.get("/api/v1/harnesses", { allowEmptyJson: true })).data).toBeNull();
});

it.each(["cli", "mcp", "without hard links"])("keeps the original and selected document file byte-for-byte in %s", async mode => {
  if (mode === "without hard links") vi.spyOn(fs, "link").mockRejectedValue(Object.assign(new Error(), { code: "EPERM" }));
  const kb = randomUUID();
  const document = randomUUID();
  const attachment = randomUUID();
  const route = `/api/v1/knowledge-bases/${kb}/documents/${document}`;
  const bytes = Buffer.from("\uFEFF{\r\n  \"test\":");
  intercept(new RegExp(`^${route}/(?:download|files)`), url =>
    new URL(url).pathname === route + "/files"
      ? Response.json({ status: "ready", files: [{ id: attachment, kind: "tables_xlsx", agent_readable: true }] })
      : new Response(bytes, { headers: { "content-type": "application/json" } }));
  const mcp = mode === "mcp" ? await connect() : undefined;
  try {
    for (const file of [undefined, attachment]) {
      const output = file ? "derivative.json" : "original.json";
      const result = mcp ? await mcp.call("kb_download", { document, kb, file, output })
        : { data: (await cli(sb, ["kb", "download", document, "--kb", kb, "--output", output, "--json",
          ...(file ? ["--file", file] : [])])).json() };
      expect(result.data).toMatchObject({ written: output, bytes: bytes.length });
      expect(await fs.readFile(path.join(sb.home, output))).toEqual(bytes);
    }
  } finally { await mcp?.close(); }
});

async function replacement(count = 1) {
  const kb = randomUUID();
  server.state.uploadReplace = "none";
  sb.env.CAVELON_CONTRACT_TTL_SECONDS = "0";
  server.state.kbs.push({ id: kb, tenant_id: tenant, name: "Reference" });
  server.state.documents.push({ id: randomUUID(), tenant_id: tenant, kb_id: kb, filename: "note.md",
    size: 12, is_active: true, deleted: false, created_at: "2026-01-02T00:00:00Z" });
  await fs.mkdir(path.join(sb.home, "files"));
  for (let index = 1; index < count; index++) {
    await fs.writeFile(path.join(sb.home, "files", `file-${String(index).padStart(2, "0")}.md`), "new");
  }
  await fs.writeFile(path.join(sb.home, "files", "note.md"), "new", { mode: 0o644 });
  return { kb, args: ["kb", "upload", "files", "--kb", kb, "--replace"] };
}

const writeRequests = () => server.state.requests.filter(r => r.method !== "GET" && r.path.includes("/documents/"));

it.each([
  ["cli", false], ["mcp", false], ["cli text", false], ["cli", true], ["mcp", true],
] as const)("reports a legacy replacement request in %s (deduplicated: %s)", async (mode, deduplicated) => {
  const { kb, args } = await replacement();
  const old = server.state.documents[0]!;
  const sha256 = createHash("sha256").update("new").digest("hex");
  server.state.uploadReplace = "ids";
  server.state.uploadDedup = deduplicated;
  if (deduplicated) old.sha256 = sha256;
  const fetch = globalThis.fetch;
  intercept(/\/documents\/upload$/, async (url, init) => {
    expect((init?.body as FormData).get("replace_doc_ids")).toBe(JSON.stringify({ "note.md": old.id }));
    const response = await fetch(url, init);
    const rows = await response.json() as { id: string }[];
    return Response.json(rows.map(row => ({ ...row, file_sha256: sha256 })), { status: response.status });
  });
  const mcp = mode === "mcp" ? await connect() : undefined;
  try {
    let data: unknown;
    if (mcp) {
      const result = await mcp.call("kb_upload", { kb, dir: "files", replace: true });
      expect(result.isError).not.toBe(true);
      data = result.data;
    } else {
      const result = await cli(sb, [...args, ...(mode === "cli" ? ["--json"] : [])]);
      expect(result.code, result.stdout).toBe(0);
      if (mode === "cli") data = result.json();
      else expect(result.stdout).toContain("replacement requested");
    }
    if (mode !== "cli text") expect(data).toMatchObject({ existing: [{ document_id: old.id, plan: "replace_by_id",
      outcome: deduplicated ? "identical" : "replace_requested" }] });
    expect(old.deleted).toBe(!deduplicated);
    expect(writeRequests().map(r => r.method)).toEqual(["POST"]);
  } finally { await mcp?.close(); }
});

it.each([
  ["cli", "held"], ["mcp", "held"], ["cli text", "held"], ["cli", "ready"], ["mcp", "ready"],
] as const)("handles a %s partial upload whose first batch leaves the replacement %s", async (mode, status) => {
  const { kb, args } = await replacement(21);
  const old = server.state.documents[0]!;
  old.filename = "file-01.md";
  let replacementId: string | undefined;
  const fetch = globalThis.fetch;
  let posts = 0;
  intercept(/\/documents\/upload$/, async (url, init) => {
    posts++;
    const files = (init?.body as FormData).getAll("files") as File[];
    if (files.some(file => file.name === "note.md")) {
      return Response.json({ detail: "The second batch was refused" }, { status: 422 });
    }
    const response = await fetch(url, init);
    const rows = await response.json() as { id: string; filename: string }[];
    replacementId = rows.find(row => row.filename === old.filename)!.id;
    server.state.documents.find(d => d.id === replacementId)!.status = status;
    return Response.json(rows.map(row => row.id === replacementId ? { ...row, status } : row), { status: response.status });
  });
  const mcp = mode === "mcp" ? await connect() : undefined;
  try {
    let data: unknown;
    if (mcp) {
      const preview = await mcp.call("kb_upload", { kb, dir: "files", replace: true });
      expect(preview.data.confirm_token).toEqual(expect.any(String));
      const result = await mcp.call("kb_upload", { kb, dir: "files", replace: true, confirm: preview.data.confirm_token });
      expect(result.isError).toBe(true);
      data = result.data;
    } else {
      const preview = (await cli(sb, [...args, "--json"])).json<{ confirm_token: string }>();
      const result = await cli(sb, [...args, "--confirm", preview.confirm_token, ...(mode === "cli" ? ["--json"] : [])]);
      expect(result.code).toBe(3);
      if (mode === "cli") data = result.json();
      else {
        expect.soft(result.stdout).toContain(`Warning: ${path.join("files", old.filename)}:`);
        expect.soft(result.stdout).toContain("held for privacy review");
        expect.soft(result.stdout).toContain("The old document stays active");
      }
    }
    if (mode !== "cli text") {
      expect.soft(data).toMatchObject({
        error: { status: 422 }, rejected_uploads: [path.join("files", "note.md")],
        existing: [{ document_id: old.id, ...(status === "held"
          ? { outcome: "stays_active", reason: expect.stringContaining("held for privacy review") }
          : { outcome: "deactivated" }) }],
      });
      if (status === "held") expect.soft(data).toMatchObject({ held_documents: [replacementId], needs_person: expect.stringContaining("Admin") });
    }
    expect(posts).toBe(2);
    expect(replacementId).toEqual(expect.any(String));
    expect.soft(writeRequests().filter(r => r.method === "PATCH").map(r => r.body)).toEqual(
      status === "held" ? [] : [{ updates: [{ id: old.id, is_active: false }] }],
    );
    expect(old.is_active).toBe(status === "held");
  } finally { await mcp?.close(); }
});

it("prints and binds the wait policy for replacement and keeps old content when ingestion fails", async () => {
  const { args } = await replacement();
  await fs.rename(path.join(sb.home, "files"), path.join(sb.home, "files with spaces"));
  args[2] = "files with spaces";
  sb.env.CAVELON_SHELL = "posix";
  const previous = server.state.documents[0]!;
  const wait = ["--wait", "--timeout", "2s"];
  const preview = (await cli(sb, [...args, ...wait, "--json"])).json<{ confirm_token: string; confirm: string; next_command: string; deactivation: string }>();
  expect(preview.confirm).toContain("--wait --timeout 2s");
  expect(preview.next_command).toContain("--wait --timeout 2s");
  expect(preview.next_command).toContain(`--confirm ${preview.confirm_token}`);
  expect(preview.deactivation).toBe("after_processing");
  const text = await cli(sb, [...args, ...wait]);
  expect(text.stdout.split("\n")[0]).toBe("Preview — nothing was saved.");
  expect(text.stdout).toContain("only after successful processing");
  expect((await cli(sb, [...args, "--wait", "--json"])).json().next_command).toMatch(/--wait .*--timeout \d+ms/);
  expect((await cli(sb, [...args, "--json"])).json()).toMatchObject({ deactivation: "after_upload" });
  for (const changed of [[], ["--wait", "--timeout", "1s"]]) {
    const stale = await cli(sb, [...args, ...changed, "--confirm", preview.confirm_token, "--json"]);
    expect(stale.code).toBe(4);
    expect(stale.json()).toMatchObject({ token_mismatch: true });
    expect(writeRequests()).toEqual([]);
  }
  server.state.defaultSteps = ["failed"];
  let confirmed;
  if (process.platform !== "win32") {
    const elsewhere = path.join(sb.home, "other directory");
    await fs.mkdir(elsewhere);
    const probe = `cavelon() { node -e 'process.stdout.write(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(1) }))' -- "$@"; }; `;
    const shell = spawnSync("bash", ["-c", probe + preview.next_command], { cwd: elsewhere, encoding: "utf8" });
    expect(shell.status, shell.stderr).toBe(0);
    const invocation = JSON.parse(shell.stdout) as { args: string[]; cwd: string };
    expect(invocation.cwd).toBe(await fs.realpath(sb.home));
    expect(invocation.args[2]).toBe("files with spaces");
    confirmed = await cli(sb, invocation.args, { cwd: invocation.cwd });
  } else {
    confirmed = await cli(sb, [...args, ...wait, "--confirm", preview.confirm_token, "--json"]);
  }
  expect(confirmed.code).toBe(1);
  expect(writeRequests().map(r => r.method)).toEqual(["POST"]);
  expect(previous.is_active).toBe(true);
});

it("keeps the previous document active if the instance cannot prove ingestion after --wait", async () => {
  const { args } = await replacement();
  server.state.serveOperations = false;
  const wait = [...args, "--wait"];
  const preview = (await cli(sb, [...wait, "--json"])).json<{ confirm_token: string }>();
  const result = await cli(sb, [...wait, "--confirm", preview.confirm_token, "--json"]);
  expect(result.code).toBe(5);
  expect(result.json()).toMatchObject({ settled: false, existing: [{ outcome: "stays_active" }] });
  expect(writeRequests().map(r => r.method)).toEqual(["POST"]);
});

it.each(["cli", "mcp"])("reports a sent but unconfirmed batch separately from unsent files in %s", async mode => {
  const { kb, args } = await replacement(41);
  // No replacement gate needed here. Fail only the response of the second batch.
  const upload = args.filter(arg => arg !== "--replace");
  let sent = 0;
  const original = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, options) => {
    const reply = await original(input, options);
    if (!String(input).endsWith("/documents/upload") || ++sent !== 2) return reply;
    await reply.arrayBuffer();
    return new Response("[", { status: 201, headers: { "content-type": "application/json" } });
  });
  const mcp = mode === "mcp" ? await connect() : undefined;
  try {
    let data: unknown;
    if (mcp) {
      const result = await mcp.call("kb_upload", { kb, dir: "files" });
      expect(result.isError).toBe(true);
      data = result.data;
    } else {
      const result = await cli(sb, [...upload, "--json"]);
      expect(result.code).toBe(8);
      data = result.json();
    }
    expect(data).toMatchObject({ not_uploaded: [path.join("files", "note.md")],
      unconfirmed_uploads: Array.from({ length: 20 }, (_, i) => path.join("files", `file-${i + 21}.md`)),
      error: { code: "invalid_json_response", exit_code: 8 } });
    expect(sent).toBe(2);
    expect(server.state.documents).toHaveLength(41);
  } finally { await mcp?.close(); }
});

it("refuses a missing or unsuitable API output parent before sending a write", async () => {
  const routes = () => server.state.requests.filter(r => r.method === "POST" && r.path === "/api/v1/harnesses");
  await fs.writeFile(path.join(sb.home, "file-parent"), "regular file");
  for (const parent of ["absent", "file-parent"]) {
    const result = await cli(sb, ["api", "create_harness", "--body", '{"name":"Local fixture","slug":"local-fixture"}',
      "--output", `${parent}/response.json`, "--json"]);
    expect(result.json()).toMatchObject({ error: { code: "output_write_failed", details: { sent: false } } });
    expect(routes()).toHaveLength(0);
  }
  await fs.mkdir(path.join(sb.home, "valid"));
  expect((await cli(sb, ["api", "create_harness", "--body", '{"name":"Local fixture","slug":"local-fixture"}',
    "--output", "valid/response.json", "--json"])).code).toBe(0);
  expect(routes()).toHaveLength(1);
});

it.each(["cli", "mcp"])("stops a replacement with an unreadable document list in %s", async mode => {
  const { kb, args } = await replacement();
  const route = `/api/v1/knowledge-bases/${kb}/documents`;
  intercept(route, () => new Response("[", { headers: { "content-type": "application/json" } }));
  const mcp = mode === "mcp" ? await connect() : undefined;
  try {
    if (mcp) {
      expect(await mcp.call("kb_upload", { dir: "files", kb, replace: true })).toMatchObject({
        isError: true, data: { error: { code: "invalid_json_response" } },
      });
    } else {
      const result = await cli(sb, [...args, "--json"]);
      expect(result.code).toBe(8);
      expect(result.json()).toMatchObject({ error: { code: "invalid_json_response" } });
    }
    expect(writeRequests()).toEqual([]);
    vi.restoreAllMocks();
    server.state.openapiWithout = ["GET /api/v1/knowledge-bases/{kb_id}/documents"];
    const legacy = await cli(sb, [...args, "--json"], { env: { CAVELON_CACHE_DIR: path.join(sb.home, "older-cache") } });
    expect(legacy.code).toBe(0);
    expect(writeRequests().map(r => r.method)).toEqual(["POST"]);
  } finally { await mcp?.close(); }
});

it("reads documented Markdown even when the instance labels the success as JSON", async () => {
  const body = "# Local manual\n\nSynthetic documentation.\n";
  const page = "/api/v1/docs/manual/local";
  intercept(/^\/(?:llms\.txt|api\/v1\/docs\/manual\/local)$/, url =>
    new Response(new URL(url).pathname === page ? body : `# Local docs\n\n## Manual\n- [Local](${server.url}${page})\n`,
      { headers: { "content-type": "application/json" } }));
  const mcp = await connect();
  try {
    const result = await cli(sb, ["docs", "get", "manual/local", "--json"]);
    expect(result.code).toBe(0);
    expect(result.json()).toMatchObject({ markdown: body });
    expect(await mcp.call("docs_get", { page: "manual/local" })).toMatchObject({ data: { markdown: body } });
  } finally { await mcp.close(); }
});

it("reports each credential store and explains the explicit file-only logout", async () => {
  setKeyringFactoryForTests(() => ({
    getPassword: () => { throw new Error("test store locked"); },
    deletePassword: () => { throw new Error("test store locked"); },
    setPassword: () => { throw new Error("test store locked"); },
  }));
  delete sb.env.CAVELON_CREDENTIAL_STORE;
  const binary = await cli(sb, ["logout", "--all", "--json"]);
  expect(binary.code).toBe(5);
  expect(binary.json()).toMatchObject({ logged_out: [{
    status: "unavailable", stores: { keyring: "unavailable", file: "removed" },
    hint: expect.stringContaining("CAVELON_CREDENTIAL_STORE=file"),
  }] });
  expect((await loadUserConfig(sb.env)).instances).toHaveProperty([server.url]);
  const fileOnly = await cli(sb, ["logout", "--json"], { env: { CAVELON_CREDENTIAL_STORE: "file" } });
  expect(fileOnly.code).toBe(0);
  expect(fileOnly.json()).toMatchObject({ logged_out: [{ status: "absent", stores: { keyring: "skipped", file: "absent" } }] });
});

it.each([
  ["cli", false], ["mcp", false], ["cli", true], ["mcp", true],
] as const)("accepts an expanded ZIP in %s (confirmation: %s)", async (mode, confirmed) => {
  const { kb, args } = await replacement();
  server.state.tenantLimits.set(tenant, new Map([["kb_upload_archive_enabled", true]]));
  const names = ["first.md", "second.md"];
  await fs.writeFile(path.join(sb.home, "files", "archive.zip"), buildZip(names.map(name => ({ name, content: name }))));
  if (!confirmed) await fs.unlink(path.join(sb.home, "files", "note.md"));
  let posts = 0;
  intercept(/\/documents\/upload$/, async (_url, init) => {
    const attachments = (init?.body as FormData).getAll("files") as File[];
    expect(attachments.map(a => a.name).sort()).toEqual(confirmed ? ["archive.zip", "note.md"] : ["archive.zip"]);
    posts++;
    return Response.json([...names, ...(confirmed ? ["note.md"] : [])].map(filename => ({
      id: randomUUID(), filename, status: "pending", operation_id: null,
    })), { status: 202 });
  });
  const mcp = mode === "mcp" ? await connect() : undefined;
  const upload = async (token?: string) => {
    if (mcp) return mcp.call("kb_upload", { kb, dir: "files", replace: confirmed, ...(token ? { confirm: token } : {}) });
    const result = await cli(sb, [...args.filter(arg => confirmed || arg !== "--replace"),
      ...(token ? ["--confirm", token] : []), "--json"]);
    return { data: result.json(), isError: result.code !== 0 };
  };
  try {
    let token: string | undefined;
    if (confirmed) {
      const preview = await upload();
      expect(preview.data).toMatchObject({ uploaded: false, confirm_token: expect.any(String) });
      token = preview.data.confirm_token;
      expect(posts).toBe(0);
    }
    const result = await upload(token);
    expect(result.isError).not.toBe(true);
    expect(result.data.documents.map((d: { filename: string }) => d.filename)).toEqual([...names, ...(confirmed ? ["note.md"] : [])]);
    expect(posts).toBe(1);
    expect(writeRequests()).toEqual([]);
    if (confirmed) expect(result.data.existing).toMatchObject([{ outcome: "stays_active", reason: expect.stringMatching(/archive/i) }]);
  } finally { await mcp?.close(); }
});

it("accepts an empty documented upload list without deactivating an unconfirmed replacement", async () => {
  const { args } = await replacement();
  intercept(/\/documents\/upload$/, () => Response.json([], { status: 202 }));
  const preview = (await cli(sb, [...args, "--json"])).json<{ confirm_token: string }>();
  const result = await cli(sb, [...args, "--confirm", preview.confirm_token, "--json"]);
  expect(result.code).toBe(0);
  expect(result.json()).toMatchObject({ documents: [], existing: [{ outcome: "stays_active", reason: expect.stringMatching(/upload response/i) }] });
  const text = await cli(sb, [...args, "--confirm", preview.confirm_token]);
  expect(text.stdout).toContain(`Warning: ${path.join("files", "note.md")}: The upload response did not confirm this file's replacement. Check the knowledge base with cavelon kb documents`);
  expect(writeRequests()).toEqual([]);
});

it.each(["cli", "mcp"])("requires evidence for separate deactivation in %s", async mode => {
  const { kb, args } = await replacement();
  const old = server.state.documents[0]!;
  const base = path.join(sb.home, "files");
  const note = path.join("files", "note.md");
  const row = (filename: string, file_sha256?: string) => ({ id: randomUUID(), filename, status: "ready", file_sha256 });
  const hash = (bytes: string) => createHash("sha256").update(bytes).digest("hex");
  const archive = async () => {
    server.state.tenantLimits.set(tenant, new Map([["kb_upload_archive_enabled", true]]));
    await fs.writeFile(path.join(base, "archive.zip"), buildZip([{ name: "note.md", content: "archive member" }]));
  };
  const recursive = async () => {
    for (const dir of ["a", "b"]) {
      await fs.mkdir(path.join(base, dir));
      await fs.writeFile(path.join(base, dir, "note.md"), dir);
    }
    await fs.unlink(path.join(sb.home, note));
  };
  const rows: ReturnType<typeof row>[] = [];
  intercept(/\/documents\/upload$/, () => Response.json(rows, { status: 202 }));
  const mcp = mode === "mcp" ? await connect() : undefined;
  const upload = async (confirm?: string) => {
    if (mcp) return mcp.call("kb_upload", { kb, dir: "files", recursive: true, replace: true, ...(confirm ? { confirm } : {}) });
    const result = await cli(sb, [...args, "--recursive", ...(confirm ? ["--confirm", confirm] : []), "--json"]);
    return { data: result.json(), isError: result.code !== 0 };
  };
  try {
    const check = async (documents: ReturnType<typeof row>[], targets: string[], warning: RegExp | null, deactivated: string[] = []) => {
      old.is_active = true;
      const requestStart = writeRequests().length;
      rows.splice(0, rows.length, ...documents);
      const preview = await upload();
      expect(preview.data).toMatchObject({ uploaded: false, confirm_token: expect.any(String) });
      if (warning) {
        expect(preview.data.existing).toEqual(targets.map(file => expect.objectContaining({ file, deactivation_warning: expect.stringMatching(warning) })));
      }
      const result = await upload(preview.data.confirm_token);
      expect(result.isError).not.toBe(true);
      expect(result.data.documents).toHaveLength(documents.length);
      expect(result.data.existing).toEqual(targets.map(file => expect.objectContaining(deactivated.includes(file)
        ? { file, outcome: "deactivated" }
        : { file, outcome: "stays_active", reason: expect.stringMatching(warning ?? /upload response/i) })));
      const patches = writeRequests().slice(requestStart).filter(r => r.method === "PATCH");
      expect(patches.map(r => r.body)).toEqual(deactivated.length ? [{ updates: [{ id: old.id, is_active: false }] }] : []);
      expect(old.is_active).toBe(deactivated.length === 0);
    };
    await check([row("another.md")], [note], null);
    await check([row("note.md"), row("note.md")], [note], null);
    await check([row("note.md", hash("different bytes"))], [note], null);
    await archive();
    await check([row("note.md")], [note], /archive/i);
    await check([row("note.md", hash("archive member"))], [note], /archive/i);
    old.filename = "archive.zip";
    await check([row("note.md"), row("another.md")], [path.join("files", "archive.zip")], /archive/i);
    old.filename = "note.md";
    await fs.unlink(path.join(base, "archive.zip"));
    await recursive();
    const paths = [path.join("files", "a", "note.md"), path.join("files", "b", "note.md")];
    await check([row("note.md")], paths, /name/i);
    await check([row("note.md", hash("a"))], paths, /name/i, paths.slice(0, 1));
    await fs.writeFile(path.join(sb.home, paths[1]!), "a");
    await check([row("note.md", hash("a"))], paths, /name/i, paths);
  } finally { await mcp?.close(); }
});

it.each([
  ["cli", "later change"], ["mcp", "later change"],
  ["cli", "new version"], ["mcp", "new version"],
  ["cli", "new version in same batch"], ["mcp", "new version in same batch"],
  ["cli", "same file"], ["mcp", "same file"],
  ["cli", "ambiguous"], ["mcp", "ambiguous"],
] as const)("attributes a deduplicated upload to its input in %s (%s)", async (mode, scenario) => {
  const count = scenario === "same file" ? 1 : scenario === "ambiguous" || scenario === "new version in same batch" ? 2 : 21;
  const { kb, args } = await replacement(count);
  const old = server.state.documents[0]!;
  const note = path.join("files", "note.md");
  const duplicate = scenario === "same file" ? note : path.join("files", "file-01.md");
  const original = "the old document's bytes";
  const latest = "the new version's distinct bytes";
  const otherId = randomUUID();
  old.sha256 = createHash("sha256").update(original).digest("hex");
  if (scenario === "ambiguous") {
    server.state.documents.push({ ...old, id: otherId, filename: "other.md", sha256: createHash("sha256").update(latest).digest("hex") });
  }
  server.state.uploadDedup = true;
  server.state.documentHashes = scenario === "later change" || scenario === "new version";
  await fs.writeFile(path.join(sb.home, note), latest);
  await fs.writeFile(path.join(sb.home, duplicate), original);

  const mcp = mode === "mcp" ? await connect() : undefined;
  const upload = async (confirm?: string) => {
    if (mcp) return mcp.call("kb_upload", { kb, dir: "files", replace: true, ...(confirm ? { confirm } : {}) });
    const result = await cli(sb, [...args, ...(confirm ? ["--confirm", confirm] : []), "--json"]);
    return { data: result.json(), isError: result.code !== 0 };
  };
  try {
    const preview = await upload();
    expect(preview.data.confirm_token).toEqual(expect.any(String));
    const newVersion = scenario === "new version" || scenario === "new version in same batch";
    if (scenario === "later change") {
      const fetch = globalThis.fetch;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, options) => {
        const response = await fetch(input, options);
        if (options?.method === "POST" && String(input).endsWith("/documents/upload")) {
          await fs.writeFile(path.join(sb.home, note), "changed after the first batch");
        }
        return response;
      });
    }
    const result = await upload(preview.data.confirm_token);
    if (scenario === "later change") {
      expect(result.isError).toBe(true);
      expect(result.data).toMatchObject({
        error: { code: "upload_file_changed", exit_code: 4 },
        not_uploaded: [note], existing: [{ file: note, outcome: "not_uploaded" }],
      });
      expect(writeRequests().map(r => r.method)).toEqual(["POST"]);
    } else {
      expect(result.isError).not.toBe(true);
      expect(result.data).toMatchObject({ existing: [{ file: note, outcome:
        scenario === "same file" ? "identical" : newVersion ? "deactivated" : "stays_active",
      }] });
      expect(writeRequests().map(r => r.method)).toEqual([
        "POST", ...(scenario === "new version" ? ["POST"] : []), ...(newVersion ? ["PATCH"] : []),
      ]);
    }
    if (scenario === "ambiguous") {
      expect(result.data).toMatchObject({ unattributed_deduplications: expect.arrayContaining([old.id, otherId]) });
      expect(result.data.deduplicated_uploads).toBeUndefined();
    } else {
      expect(result.data).toMatchObject({ deduplicated_uploads: [{ file: duplicate, document_id: old.id }] });
    }
    expect(server.state.documents.find(d => d.id === old.id)?.is_active).toBe(!newVersion);
  } finally { await mcp?.close(); }
});
