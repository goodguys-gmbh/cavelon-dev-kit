import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { COMMANDS } from "../src/commands/index.js";
import type { InStream } from "../src/io.js";
import { invoiceApplication } from "../src/invoice-application.js";
import { createMcpServer } from "../src/mcp.js";
import { openapiSnapshot, startFakeServer, type FakeServer } from "./fake-server.js";
import { askingClient, cli, login, sandbox, type Sandbox } from "./helpers.js";

let fake: FakeServer, sb: Sandbox, cwd: string, tenant: string;
beforeAll(async () => {
  fake = await startFakeServer();
  tenant = fake.addTenant("acme", "Acme");
});
afterAll(() => fake.close());
beforeEach(() => {
  sb = sandbox();
  cwd = path.join(sb.home, "project");
  mkdirSync(cwd);
  fake.state.requests.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
  fake.state.openapiEdit = null;
  fake.state.serveOpenapi = true;
  sb.cleanup();
});

async function personal() {
  await login(sb, fake.url, fake.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant }));
}
function run(...args: string[]) { return cli(sb, [...args, "--json"], { cwd }); }
function read(name: string) { return readFileSync(path.join(cwd, name), "utf8"); }
function write(name: string, value: string) { writeFileSync(path.join(cwd, name), value); }
async function connect() {
  const client = askingClient();
  const server = createMcpServer({
    stdout: { write: () => true }, stderr: { write: () => true }, env: sb.env, cwd,
    stdin: Readable.from([]) as unknown as InStream, now: () => new Date(), sleep: async () => {},
  }, COMMANDS);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
  return client;
}

it("starts offline with B and adds a Solution in the same folder, then repeats without overwriting", async () => {
  expect((await run("init", "--framework")).code).toBe(0);
  expect(readdirSync(cwd)).toEqual(["framework"]);
  expect((await run("validate")).json()).toMatchObject({ valid: true, framework: { invoices: 10 } });
  const result = await run("framework", "test");
  const b = { mode: "B", correct: 10, total: 10, solution_runs: 0 };
  expect(result.json()).toMatchObject({ passed: true, results: [b] });
  expect(fake.state.requests).toHaveLength(0);
  const fixtures = read("framework/invoices.json");
  write("framework/app.mjs", "throw Error('must never be run');");
  await personal();
  expect((await run("init", "--harness", "invoice-review")).code).toBe(0);
  expect((await run("validate", "--offline")).json()).toMatchObject({ valid: true, framework: { invoices: 10 } });
  const mixed = await run("framework", "test");
  expect(mixed.json()).toMatchObject({ passed: true, results: [
    { mode: "A", correct: 10, solution_runs: 10 }, b, { mode: "C", correct: 10, solution_runs: 6 },
  ] });
  expect(mixed.json<{ results: { decisions: { delta: number | null }[] }[] }>().results[2]!.decisions.map(d => d.delta))
    .toEqual([0, 0, 0, 0, 10000, -1, -100, null, null, null]);
  const project = read("cavelon.yaml");
  const before = fake.state.requests.length;
  expect((await run("init", "--framework", "--harness", "invoice-review")).code).toBe(0);
  expect((await run("framework", "test")).stdout).toBe(mixed.stdout);
  expect(fake.state.requests.slice(before).filter(r => r.method === "POST")).toHaveLength(0);
  expect(read("framework/app.mjs")).toContain("must never be run");
  expect(read("framework/invoices.json")).toBe(fixtures);
  expect(read("cavelon.yaml")).toBe(project);
});

it("preserves Solution-only init, pull, validation and preview/confirm, then adds local tests", async () => {
  await personal();
  write("notes.md", "customer");
  mkdirSync(path.join(cwd, "framework"));
  write("framework/cavelon.json", "unrelated");
  write("framework/custom.mjs", "customer");
  expect((await run("init", "--harness", "support")).code).toBe(0);
  expect((await run("pull")).code).toBe(0);
  expect((await run("validate", "--offline")).json()).not.toHaveProperty("framework");
  expect(existsSync(path.join(cwd, "framework/app.mjs"))).toBe(false);
  const preview = (await run("apply")).json<{ preview_id: string }>();
  expect(preview.preview_id).toMatch(/^pv_/);
  expect(fake.state.requests.some(r => r.path.endsWith("/import"))).toBe(false);
  expect((await run("apply", "--confirm", preview.preview_id)).code).toBe(0);
  const files = ["framework/cavelon.json", "framework/custom.mjs", "notes.md", "package/manifest.yaml", "cavelon.yaml", "env/test.yaml", "AGENTS.md"];
  const before = files.map(read);
  expect((await run("init", "--framework")).code).toBe(0);
  expect(files.map(read)).toEqual(before);
  expect((await run("framework", "test")).json()).toMatchObject({ passed: true });
});

it("refuses collisions and escapes before combined setup, and detects invalid or mismatched fixture data", async () => {
  mkdirSync(path.join(cwd, "framework"));
  write("framework/app.mjs", "mine");
  expect((await run("init", "--framework", "--harness", "new")).code).toBe(2);
  expect(read("framework/app.mjs")).toBe("mine");
  expect(fake.state.requests).toHaveLength(0);
  cwd = path.join(sb.home, "other");
  mkdirSync(cwd);
  symlinkSync(sb.home, path.join(cwd, "framework"), "junction");
  expect((await run("init", "--framework")).code).toBe(2);
  cwd = path.join(sb.home, "fresh");
  mkdirSync(cwd);
  await run("init", "--framework");
  const rows = JSON.parse(read("framework/invoices.json"));
  write("framework/invoices.json", JSON.stringify([rows[0], rows[0]]));
  expect((await run("validate")).code).toBe(3);
  for (const text of ["Invoice INV-002", "Invoice INV-001\nInvoice INV-003", "Invoice INV-001\nTotal EUR ?"]) {
    write("framework/invoices.json", JSON.stringify([{ ...rows[0], text }]));
    expect((await run("framework", "test")).code).toBe(3);
  }
});

it("runs the standalone HTTP application on ten cases and reconciles uncertain delivery without retries", async () => {
  await run("init", "--framework");
  expect(read("framework/app.mjs")).toBe(invoiceApplication);
  const { checkInvoice } = await import("data:text/javascript;base64," + Buffer.from(invoiceApplication).toString("base64"));
  const rows = JSON.parse(read("framework/invoices.json"));
  const origin = "https://example.invalid";
  const key = randomUUID(), trigger = randomUUID(), secret = randomUUID();
  let text = "", lost = false;
  const events = new Map<string, number | null>();
  let calls = 0;
  let valid = true;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const headers = new Headers(init?.headers);
    valid &&= init?.redirect === "error" && !headers.has("authorization");
    if (url === origin + "/api/v1/framework/tools/doc2md") {
      valid &&= headers.get("x-api-key") === key && !headers.has("x-trigger-secret") && init?.body instanceof FormData;
      return Response.json({ text, pages: 1 });
    }
    calls++;
    const event = JSON.parse(String(init?.body));
    valid &&= url === origin + "/api/v1/triggers/webhook/" + trigger && headers.get("x-trigger-secret") === secret &&
      !headers.has("x-api-key") && Object.keys(event).sort().join() === "delta,event_id,reference";
    if (events.has(event.event_id)) return Response.json({ status: "duplicate" });
    events.set(event.event_id, event.delta);
    if (lost) throw new Error("Reply lost");
    return Response.json({ status: "completed", mode: "sync", result: { structured_output: {
      reference: event.reference, delta: event.delta, decision: event.delta === null ? "missing" : "difference",
    } } });
  });
  for (const row of rows) {
    text = row.text;
    const input = { origin, reference: row.reference, ordered: row.ordered, document: new Uint8Array(), key };
    const direct = await checkInvoice(input);
    expect(direct.delta).toBe(row.expected);
    expect(direct.decision).not.toBe("manual");
    expect(await checkInvoice({ ...input, trigger, secret, eventId: row.reference })).toEqual(direct);
  }
  expect(calls).toBe(6);
  text = rows[4].text;
  lost = true;
  const input = { origin, reference: rows[4].reference, ordered: rows[4].ordered, document: new Uint8Array(), key, trigger, secret, eventId: "next" };
  expect((await checkInvoice({ ...input, expectedPages: 2 })).decision).toBe("manual");
  expect(calls).toBe(6);
  expect((await checkInvoice(input)).decision).toBe("manual");
  expect(calls).toBe(7);
  expect((await checkInvoice(input)).decision).toBe("manual");
  expect(events.size).toBe(7);
  expect(valid).toBe(true);
});

const tools = "framework.tools.doc2md";
const search = "framework.search.read";
const reader = "X-End-User-Token";
const orders = "framework.orders.write";
const runs = "framework.runs.read";
const user = "X-Solution-User-Token";
const ocr = "framework.tools.ocr";
async function store(slot: string, value: string) {
  return cli(sb, ["framework", "login", slot, "--token-stdin", "--json"], { cwd, stdin: value });
}

it("keeps all ten application requests separate from personal metadata, with exact scoped credentials and proofs", async () => {
  await personal();
  const secrets = new Map<string, string>();
  for (const slot of [tools, ocr, search, reader, orders, runs, user]) {
    const value = randomUUID();
    secrets.set(slot, value);
    const saved = await store(slot, value);
    expect(saved.code, saved.stdout).toBe(0);
    expect(saved.stdout + saved.stderr).not.toContain(value);
  }
  write("sample.txt", "synthetic");
  const original = globalThis.fetch;
  const seen: string[] = [];
  let metadata = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const headers = new Headers(init?.headers);
    const key = headers.get("x-api-key");
    if (!key) {
      metadata++;
      if (!headers.get("authorization")?.startsWith("Bearer cvpat_")) throw new Error("Missing personal access");
      return original(url, init);
    }
    const slot = [...secrets].find(([, v]) => v === key)?.[0];
    const proof = slot === search ? reader : slot === runs ? user : undefined;
    if (!slot || headers.has("authorization") || headers.has("x-tenant-id") ||
        headers.get(reader) !== (proof === reader ? secrets.get(reader) : null) ||
        headers.get(user) !== (proof === user ? secrets.get(user) : null)) throw new Error("Wrong credentials");
    if (slot === tools || slot === ocr || String(url).endsWith("/items")) {
      const field = slot === orders ? "content" : "file";
      if (!(init?.body instanceof FormData) || !(init.body.get(field) instanceof Blob)) throw new Error("Missing file");
    }
    seen.push(slot);
    return Response.json({ accepted: true }, { status: String(url).endsWith("/items") ? 202 : 200 });
  });
  const ref = "external_ref=library";
  const order = { kind: "full", external_ref: "library", case_reference: "Library", manifest_version: 1,
    created_at: "2026-01-01T00:00:00Z", fingerprint: "sha256:" + "a".repeat(64),
    retrieval: { base_url: "https://library.invalid/" }, items: [{ document_id: "Guide", ordnungsnummer: "1",
      version: "2", media_type: "text/plain", checksum: "sha256:" + "b".repeat(64), path: "guide.txt" }] };
  for (const args of [
    ["framework_doc2md", "--file", "file=sample.txt"], ["framework_ocr", "--file", "file=sample.txt"],
    ["search_knowledge_base", "kb_id=test", "--body", '{"query":"test"}'],
    ["open_framework_passage", "kb_id=test", "doc_id=d", "version=1", "content_hash=h", "text_sha256=s"],
    ["place_order", ref, "--body", JSON.stringify(order)], ["get_order_by_ref", ref],
    ["submit_order_item", ref, "--file", "content=sample.txt", "--body", '{"metadata":{}}'],
    ["get_order_preparation", ref], ["framework_read_run", "harness_id=h", "run_id=r"],
    ["framework_read_artifact", "harness_id=h", "run_id=r", "artifact_id=a", "--output", "result.json"],
  ]) {
    const result = await run("api", "--framework", ...args);
    expect(result.code, args[0] + " " + result.stdout).toBe(0);
  }
  expect(read("result.json")).toBe('{"accepted":true}');
  expect(metadata).toBeGreaterThan(0);
  expect(seen).toEqual([tools, ocr, search, search, orders, orders, orders, orders, runs, runs]);
  for (const slot of secrets.keys()) {
    expect((await run("framework", "logout", slot)).json()).toEqual({ scope: slot, deleted: true });
  }
});

it("keeps credentials out of MCP and preserves personal approval for uploads", async () => {
  await personal();
  const value = randomUUID();
  await store(tools, value);
  const client = await connect();
  try {
    const names = (await client.listTools()).tools.map(t => t.name);
    expect(names).toContain("framework_test");
    expect(names).not.toContain("framework_login");
    const call = async (name: string, args = {}) => {
      const response = await client.callTool({ name, arguments: args });
      return JSON.parse((response.content as { text: string }[])[0]!.text);
    };
    await call("init", { framework: true });
    expect(await call("framework_test")).toMatchObject({ passed: true, simulated: true });
    const args = { operation: "framework_doc2md", framework: true, file: ["file=framework/invoices.json"] };
    const preview = await call("api", args);
    expect(preview).toMatchObject({ sent: false, needs_person: "client" });
    expect(JSON.stringify(preview)).not.toContain(value);
    const original = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) =>
      new Headers(init?.headers).get("x-api-key") === value ? Response.json({ sent: true }) : original(url, init));
    expect(await call("api", { ...args, confirm: preview.confirm_token })).toMatchObject({ sent: true });
    expect(client.asked).toHaveLength(1);
    expect(JSON.stringify(client.asked)).not.toContain(value);
  } finally { await client.close(); }
});

it("fails closed on absent contracts, missing grants, wrong logins, leaked responses and missing proofs", async () => {
  const args = ["api", "--framework", "search_knowledge_base", "kb_id=test", "--body", '{"query":"q"}'];
  expect((await run(...args)).code).toBe(7);
  const wrong = await cli(sb, args, { cwd, env: { CAVELON_URL: fake.url, CAVELON_TOKEN: "cbp_" + randomUUID() } });
  expect(wrong.code).toBe(7);
  expect(fake.state.requests.length).toBe(0);
  await personal();
  const value = randomUUID();
  expect((await store(search, value)).code).toBe(0);
  expect((await store(reader, value)).code).toBe(2);
  expect((await run(...args)).stdout).toContain(reader);
  const proof = randomUUID();
  expect((await store(reader, proof)).code).toBe(0);
  const original = globalThis.fetch;
  let status = 403;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) =>
    new Headers(init?.headers).has("x-api-key") ? Response.json({ message: value + proof }, { status }) : original(url, init));
  for (status of [403, 404, 200]) {
    const result = await run(...args);
    expect(result.code).toBe(status === 403 ? 7 : 8);
    expect(result.stdout + result.stderr).not.toContain(value);
    expect(result.stdout + result.stderr).not.toContain(proof);
  }
  expect((await run("framework", "logout", reader)).json()).toMatchObject({ deleted: true });
  expect((await run(...args)).code).toBe(5);
  expect((await run("api", "--framework", "unknown_operation")).stdout).toContain("operation_unavailable");
  expect((await run("api", "--framework", "list_harnesses")).code).toBe(2);
  expect((await run("framework", "login", tools, "--token-stdin")).code).toBe(2);
  const refused = await cli(sb, ["framework", "login", tools, "--token-stdin"], { cwd, env: { CAVELON_AGENT: "1" } });
  expect(refused.code).toBe(5);
});

it("does not use a stored key when the personal account is denied the operation", async () => {
  const operation = { method: "GET", path: "/api/v1/knowledge-bases/by-ref/{external_ref}/order" };
  await login(sb, fake.url, fake.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant, withheldOperations: [operation] }));
  expect((await store(orders, randomUUID())).code).toBe(0);
  const result = await run("api", "--framework", "get_order_by_ref", "external_ref=library");
  expect(result.code).toBe(7);
  expect(result.stdout).toContain("framework_access_denied");
  expect(fake.state.requests.some(r => r.path.endsWith("/library/order"))).toBe(false);
});

it("refuses an unpublished catalog even with a cached copy", async () => {
  await personal();
  expect((await run("api", "list", "--tag", "Framework")).code).toBe(0);
  fake.state.serveOpenapi = false;
  const result = await run("api", "--framework", "framework_doc2md");
  expect(result.stdout).toContain("openapi_unavailable");
  expect(result.stdout).toContain("operator");
});

it("distinguishes accepted Framework uploads from delivery errors in the published snapshot", () => {
  const { paths } = JSON.parse(openapiSnapshot());
  const base = "/api/v1/knowledge-bases/by-ref/{external_ref}";
  const upload = paths[base + "/items"].post.responses;
  const order = paths[base + "/order"];
  expect(upload["202"]?.content["application/json"].schema.$ref).toBe("#/components/schemas/OrderItemAccepted");
  expect(upload).not.toHaveProperty("200");
  for (const responses of [upload, order.get.responses, order.post.responses]) {
    for (const status of ["400", "404", "422"]) {
      expect(responses[status].content["application/json"].schema.$ref).toBe("#/components/schemas/OrderError");
    }
  }
});

it.each([202, 200, 404])("handles upload HTTP %i and checks the order by reference through CLI and MCP", async status => {
  await personal();
  await store(orders, randomUUID());
  write("sample.txt", "synthetic");
  if (status === 200) {
    fake.state.openapiEdit = doc => {
      doc.paths["/api/v1/knowledge-bases/by-ref/{external_ref}/items"].post.responses =
        { "200": { content: { "application/json": { schema: {} } } } };
    };
  }
  const original = globalThis.fetch;
  const calls: string[] = [];
  const accepted = { document_id: "Guide" };
  const report = { external_ref: "library", state: "preparing" };
  const missing = { error: { code: "framework_not_found", status: 404, details: { order_code: "unknown_knowledge_base" } } };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (!new Headers(init?.headers).has("x-api-key")) return original(url, init);
    calls.push(init?.method + " " + new URL(String(url)).pathname);
    if (status === 404) return Response.json({ error: { code: "unknown_knowledge_base", message: "private" } }, { status });
    return String(url).endsWith("/items") ? Response.json(accepted, { status }) : Response.json(report);
  });
  const ref = "external_ref=library";
  const file = "content=sample.txt";
  const body = '{"metadata":{}}';
  const upload = "submit_order_item";
  const check = "get_order_by_ref";
  const client = await connect();
  try {
    const call = async (args: object) => {
      const response = await client.callTool({ name: "api", arguments: { framework: true, params: [ref], ...args } });
      return JSON.parse((response.content as { text: string }[])[0]!.text);
    };
    const sent = await run("api", "--framework", upload, ref, "--file", file, "--body", body);
    expect(sent.code).toBe(status === 404 ? 8 : 0);
    expect(sent.json()).toMatchObject(status === 404 ? missing : accepted);
    expect((await run("api", "--framework", check, ref)).json()).toMatchObject(status === 404 ? missing : report);
    const args = { operation: upload, file: [file], body };
    const preview = await call(args);
    expect(preview.sent).toBe(false);
    expect(await call({ ...args, confirm: preview.confirm_token })).toMatchObject(status === 404 ? missing : accepted);
    expect(await call({ operation: check })).toMatchObject(status === 404 ? missing : report);
    const base = "/api/v1/knowledge-bases/by-ref/library";
    const pair = ["POST " + base + "/items", "GET " + base + "/order"];
    expect(calls).toEqual([...pair, ...pair]);
  } finally { await client.close(); }
});

it("guides older installations that have an order endpoint without the Framework contract", async () => {
  await personal();
  fake.state.openapiEdit = doc => {
    doc.paths["/api/v1/knowledge-bases/by-ref/{external_ref}/order"].get.tags = ["knowledge_bases"];
    delete doc.paths["/api/v1/framework/tools/doc2md"];
  };
  for (const name of ["get_order_by_ref", "framework_doc2md"]) {
    const result = await run("api", "--framework", name);
    expect(result.stdout).toContain("operation_unavailable");
    expect(result.stdout).toContain("operator");
  }
});

it("reports safe Framework diagnostics in CLI and MCP without retrying a refused call", async () => {
  await personal();
  const key = randomUUID();
  await store(orders, key);
  const original = globalThis.fetch;
  const id = randomUUID();
  let calls = 0;
  let status = 429;
  let reason = "";
  let requestId: string = id;
  let retry = "13";
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (!new Headers(init?.headers).has("x-api-key")) return original(url, init);
    calls++;
    return Response.json({ error: { reason_code: reason, hint: "private example", message: key } }, {
      status, headers: { "Retry-After": retry, "X-Request-ID": requestId },
    });
  });
  const invoke = async () => {
    const before = calls;
    const result = await run("api", "--framework", "get_order_by_ref", "external_ref=library");
    expect(calls).toBe(before + 1);
    expect(result.code).toBe(status === 401 || status === 403 ? 7 : 8);
    expect((result.stdout + result.stderr).includes(key)).toBe(false);
    expect(result.stdout).not.toContain("private example");
    return result.json<{ error: { status: number; hint: string; details?: unknown } }>().error;
  };
  const expected = { status: 429, details: { request_id: id, retry_after_seconds: 13 } };
  expect(await invoke()).toMatchObject(expected);
  const plain = await cli(sb, ["api", "--framework", "get_order_by_ref", "external_ref=library"], { cwd });
  expect(plain.stderr).toContain(id);
  expect(plain.stderr).toContain("13 seconds");
  expect((plain.stdout + plain.stderr).includes(key)).toBe(false);
  const client = await connect();
  try {
    const response = await client.callTool({ name: "api", arguments: {
      framework: true, operation: "get_order_by_ref", params: ["external_ref=library"],
    } });
    expect(response.isError).toBe(true);
    const text = (response.content as { text: string }[])[0]!.text;
    expect(text.includes(key)).toBe(false);
    expect(text).not.toContain("private example");
    expect(JSON.parse(text)).toMatchObject({ error: expected });
    expect(calls).toBe(3);
  } finally { await client.close(); }
  requestId = key;
  retry = "not a delay";
  expect((await invoke()).details).toBeUndefined();
  requestId = "not an id";
  status = 401;
  expect((await invoke()).hint).toContain("expiry");
  status = 403;
  expect((await invoke()).hint).toContain("grant");
  status = 409;
  expect((await invoke()).hint).toContain("accepted");
  status = 404;
  expect((await invoke()).hint).toContain("visibility");
  reason = "order_resource_disabled";
  expect(await invoke()).toMatchObject({ details: { reason_code: reason }, hint: expect.stringContaining("read_capabilities") });
  status = 503;
  write("sample.txt", "synthetic");
  const before = calls;
  const upload = await run("api", "--framework", "submit_order_item", "external_ref=library",
    "--file", "content=sample.txt", "--body", '{"metadata":{}}');
  expect(calls).toBe(before + 1);
  expect(upload.code).toBe(8);
  expect(upload.stdout).toContain("get_order_by_ref");
  expect(upload.stdout).not.toContain("order_resource_disabled");
});

it("describes required Solution user proofs and both order response variants to CLI and MCP callers", async () => {
  await personal();
  const client = await connect();
  try {
    for (const operation of ["framework_read_run", "framework_read_artifact", "get_order_by_ref", "place_order", "get_order_preparation", "submit_order_item"]) {
      const description = await run("api", "describe", operation);
      expect(description.code).toBe(0);
      const data = description.json<{ responses: Record<string, { anyOf: { name: string }[] }> }>();
      const result = await client.callTool({ name: "api_describe", arguments: { operation } });
      expect(result.isError).not.toBe(true);
      expect(JSON.parse((result.content as { text: string }[])[0]!.text)).toEqual(data);
      if (operation === "submit_order_item") {
        expect(data.responses).toMatchObject({ "202": { name: "OrderItemAccepted" } });
        expect(data.responses).not.toHaveProperty("200");
      } else if (operation.startsWith("framework_read")) {
        expect(data).toMatchObject({
          framework: { scope: "framework.runs.read", proof: user },
          parameters: expect.arrayContaining([expect.objectContaining({ name: user, in: "header", required: true })]),
        });
      } else {
        const types = operation === "get_order_preparation"
          ? ["PreparationPage", "DeliveryPreparationPage"] : ["OrderReport", "DeliveryReport"];
        for (const code of operation === "place_order" ? ["200", "202"] : ["200"]) {
          expect(data.responses[code]?.anyOf?.map(v => v.name)).toEqual(types);
        }
      }
    }
  } finally { await client.close(); }
});
