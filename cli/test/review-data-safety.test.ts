import { randomUUID } from "node:crypto";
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

it("stops a writing API call before sending if its output exists, and reports a late collision separately", async () => {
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
  expect(late.json().error).toMatchObject({ code: "output_exists", message: expect.stringContaining("request completed") });
  expect(requests).toBe(1);
  expect(await fs.readFile(file, "utf8")).toBe("concurrent writer");
  await fs.unlink(file);
  lateCollision = false;
  expect((await cli(sb, args)).code).toBe(0);
  expect(JSON.parse(await fs.readFile(file, "utf8"))).toEqual({ created: true });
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
  // The replaced file sorts into the second batch. A stale copy must leave
  // even the first batch unsent.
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
    const copy = fs.copyFile.bind(fs);
    const changing = vi.spyOn(fs, "copyFile").mockImplementation(async (src, dest, mode) => {
      if (src === file) await fs.writeFile(file, "raced");
      await copy(src, dest, mode);
    });
    expect(await upload(fresh.confirm_token as string)).toMatchObject({ error: { code: "upload_file_changed" } });
    expect(writes()).toHaveLength(0);
    changing.mockRestore();
    const next = await upload();
    const success = await upload(next.confirm_token as string);
    expect(success).toMatchObject({ documents: expect.arrayContaining([expect.objectContaining({ filename: "note.md" })]),
      existing: expect.arrayContaining([expect.objectContaining({ outcome: "deactivated" })]) });
    expect(writes().map(r => r.method)).toEqual(["POST", "POST", "PATCH"]);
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

it.each(["cli", "mcp"])("keeps the original and selected document file byte-for-byte in %s", async mode => {
  const kb = randomUUID();
  const document = randomUUID();
  const attachment = randomUUID();
  const route = `/api/v1/knowledge-bases/${kb}/documents/${document}`;
  const bytes = Buffer.from("\uFEFF{\r\n  \"test\": true\r\n}\r\n");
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
