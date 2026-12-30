import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { FileStore, setKeyringFactoryForTests } from "../src/credentials.js";
import { buildZip } from "./zip-writer.js";
import { COMMANDS } from "../src/commands/index.js";
import type { InStream } from "../src/io.js";
import { invoiceApplication } from "../src/invoice-application.js";
import { createMcpServer } from "../src/mcp.js";
import { describeSchema } from "../src/openapi.js";
import { withKbOrderRelease } from "./fake-kb-orders.js";
import { openapiSnapshot, startFakeServer, type FakeServer, type RecordedRequest } from "./fake-server.js";
import diagnosticsExamples from "./fixtures/framework-page-diagnostics-examples.json" with { type: "json" };
import { askingClient, cli, login, sandbox, type Sandbox } from "./helpers.js";

const keyring = new Map<string, string>();
let frameworkResponse: ((request: RecordedRequest) => { status: number; body?: unknown; headers?: Record<string, string> }) | undefined;
let fake: FakeServer, sb: Sandbox, cwd: string, tenant: string;
beforeAll(async () => {
  fake = await startFakeServer(request => request.headers["x-api-key"] ? frameworkResponse?.(request) : undefined);
  tenant = fake.addTenant("acme", "Acme");
});
afterAll(() => fake.close());
beforeEach(() => {
  sb = sandbox();
  delete sb.env.CAVELON_CREDENTIAL_STORE;
  keyring.clear();
  setKeyringFactoryForTests((_, name) => ({
    getPassword: () => keyring.get(name),
    setPassword: value => { keyring.set(name, value); },
    deletePassword: () => keyring.delete(name),
  }));
  cwd = path.join(sb.home, "project");
  mkdirSync(cwd);
  fake.state.requests.length = 0;
});
afterEach(() => {
  frameworkResponse = undefined;
  setKeyringFactoryForTests(undefined);
  fake.state.kbOrders.release = "main";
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
async function connect(person: "approves" | "cannot ask" = "approves") {
  const client = askingClient({ person });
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
  expect((await run("validate", "--strict", "--limit", "1")).json()).toMatchObject({
    valid: true, strict: true, warnings: [], warning_count: 0, errors: 0, error_count: 0,
    blocking_count: 0, findings: [], more: 0, skipped: [],
  });
  expect((await run("validate", "--limit", "abc")).code).toBe(2);
  const result = await run("framework", "test");
  const b = { mode: "B", correct: 10, total: 10, solution_runs: 0 };
  expect(result.json()).toMatchObject({ passed: true, results: [b],
    note: "Page coverage does not guarantee text or digit accuracy. The example never pays or approves invoices.",
  });
  expect(read("framework/README.md")).toContain("The application requests optional page diagnostics.");
  expect(fake.state.requests).toHaveLength(0);
  const fixtures = read("framework/invoices.json");
  write("framework/invoices.json", fixtures.replaceAll("\\n", "\\r\\n"));
  expect((await run("framework", "test")).stdout).toBe(result.stdout);
  write("framework/invoices.json", fixtures);
  write("framework/app.mjs", "throw Error('must never be run');");
  write("framework/README.md", "Project-specific instructions");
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
  expect(read("framework/README.md")).toBe("Project-specific instructions");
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

it("initializes the invoice example on a file system without hard links", async () => {
  const link = vi.spyOn(fs, "link").mockRejectedValue(Object.assign(new Error(), { code: "EOPNOTSUPP" }));
  try {
    expect((await run("init", "--framework")).code).toBe(0);
    expect((await run("framework", "test")).code).toBe(0);
  } finally { link.mockRestore(); }
});

it.each(["invoices.json", "app.mjs", "cavelon-invoices.json", "README.md"])("can resume a failed framework write at %s", async name => {
  mkdirSync(path.join(cwd, "framework"));
  write("framework/notes.txt", "mine");
  const original = fs.link;
  const fail = vi.spyOn(fs, "link").mockImplementation(async (temp, file) => {
    if (String(file).endsWith(path.sep + name)) throw new Error("interrupted");
    return original(temp, file);
  });
  const first = await run("init", "--framework");
  fail.mockRestore();
  expect(first.code).toBe(1);
  expect((await run("init", "--framework")).code).toBe(0);
  expect((await run("framework", "test")).code).toBe(0);
  expect(read("framework/notes.txt")).toBe("mine");
});

it("leaves an existing file named framework in place before combined setup", async () => {
  write("framework", "customer");
  const result = await run("init", "--framework", "--harness", "new");
  expect(result.code).toBe(2);
  expect(result.stdout).toContain("file named framework");
  expect(read("framework")).toBe("customer");
  expect(fake.state.requests).toHaveLength(0);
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

it("keeps a mixed PDF with a plausible total in manual review in B and C", async () => {
  const { checkInvoice } = await import("data:text/javascript;base64," + Buffer.from(invoiceApplication).toString("base64"));
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({
    ...diagnosticsExamples.partialPdf, text: "Invoice INV-001\nTotal EUR 980.00",
  }));
  const input = {
    origin: "https://example.invalid", reference: "INV-001", ordered: 98000,
    document: new Uint8Array(), documentType: "pdf", expectedPages: 2, key: randomUUID(),
  };
  const results = [
    await checkInvoice(input),
    await checkInvoice({ ...input, trigger: randomUUID(), secret: randomUUID(), eventId: "mixed-pdf" }),
  ];
  expect(results).toEqual([{ decision: "manual", delta: null }, { decision: "manual", delta: null }]);
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const [url, init] of fetch.mock.calls) {
    expect(url).toBe(input.origin + "/api/v1/framework/tools/doc2md?diagnostics=true");
    const form = init?.body as FormData;
    expect([...form.keys()]).toEqual(["file"]);
    expect((form.get("file") as File).name).toBe("INV-001.pdf");
  }
});

const { legacy, partialPdf, localized, unlocalized, blank, unknown, docx, ocr: ocrExample } = diagnosticsExamples;
const paginatedCases = [
  ["legacy response", legacy],
  ["partial PDF", partialPdf],
  ["localized failure", localized],
  ["unlocalized partial", unlocalized],
  ["unknown page", unknown],
  ["unlocalized unknown", { ...unknown, diagnostics: { ...unknown.diagnostics, page_status: [],
    warnings: [{ code: "page_unverified", page: null }] } }],
  ["without warnings or page details", { ...partialPdf, diagnostics: { status: "partial", page_status: [], warnings: [] } }],
  ["complete with warning", { ...blank, diagnostics: { ...blank.diagnostics, warnings: unlocalized.diagnostics.warnings } }],
  ["not paginated", { ...blank, diagnostics: docx.diagnostics }],
  ["unrecognized document status", { ...blank, diagnostics: { ...blank.diagnostics, status: "verified" } }],
  ["unrecognized warning code", { ...blank, diagnostics: { ...blank.diagnostics, warnings: [{ code: "other", page: 1 }] } }],
  ["unrecognized response field", { ...blank, extra: true }],
  ["unrecognized diagnostics field", { ...blank, diagnostics: { ...blank.diagnostics, extra: true } }],
  ["null diagnostics", { ...blank, diagnostics: null }],
  ["mistyped page list", { ...blank, diagnostics: { ...blank.diagnostics, page_status: "text" } }],
  ["mistyped warnings", { ...blank, diagnostics: { ...blank.diagnostics, warnings: {} } }],
  ["missing warnings", { ...blank, diagnostics: { status: "complete", page_status: blank.diagnostics.page_status } }],
  ["missing page count", { format: blank.format, diagnostics: blank.diagnostics }],
  ["mistyped page count", { ...blank, pages: "2" }],
] as const;

const pageCases = [
  ["unread page without warning", { page: 2, status: "no_text" }],
  ["failed page without warning", { page: 2, status: "failed" }],
  ["unknown page without warning", { page: 2, status: "unknown" }],
  ["duplicate page", { page: 1, status: "text" }],
  ["page above count", { page: 3, status: "text" }],
  ["zero page", { page: 0, status: "text" }],
  ["fractional page", { page: 1.5, status: "text" }],
  ["mistyped page number", { page: "2", status: "text" }],
  ["missing page number", { status: "text" }],
  ["unrecognized page status", { page: 2, status: "verified" }],
  ["unrecognized page field", { page: 2, status: "text", extra: true }],
  ["invalid page entry", null],
] as const;

it.each(["pdf", "png", "jpg", "jpeg", "docx"])("checks coverage and makes one conversion call in B and C for %s", async documentType => {
  const { checkInvoice } = await import("data:text/javascript;base64," + Buffer.from(invoiceApplication).toString("base64"));
  const origin = "https://example.invalid";
  const image = ["png", "jpg", "jpeg"].includes(documentType);
  const format = image ? "text" : "markdown";
  const tool = image ? "ocr" : "doc2md";
  const text = "Invoice INV-001\nTotal EUR 980.00";
  const input = { origin, reference: "INV-001", ordered: 98000, document: new Uint8Array(), documentType, key: randomUUID() };
  const fetch = vi.spyOn(globalThis, "fetch");
  async function check(label: string, body: Record<string, unknown>, decision: "match" | "manual", httpStatus = 200) {
    fetch.mockImplementation(async () => Response.json(body, { status: httpStatus }));
    for (const params of [input, { ...input, trigger: randomUUID(), secret: randomUUID(), eventId: "coverage" }]) {
      fetch.mockClear();
      expect(await checkInvoice(params), label).toEqual({ decision, delta: decision === "match" ? 0 : null });
      expect(fetch, label).toHaveBeenCalledTimes(1);
      const [url, init] = fetch.mock.calls[0]!;
      expect(url).toBe(origin + "/api/v1/framework/tools/" + tool + "?diagnostics=true");
      const form = init?.body as FormData;
      expect([...form.keys()]).toEqual(["file"]);
      expect((form.get("file") as File).name).toBe("INV-001." + documentType);
    }
  }
  if (documentType === "docx") {
    const { diagnostics: _diagnostics, ...legacyDocx } = docx;
    await check("not paginated DOCX", { ...docx, text }, "match");
    await check("legacy DOCX", { ...legacyDocx, text }, "match");
    await check("DOCX with pages", { ...legacyDocx, text, pages: 1 }, "manual");
    await check("DOCX with missing pages", { format, text }, "manual");
    await check("DOCX with wrong format", { ...docx, text, format: "text" }, "manual");
    await check("DOCX with wrong text type", { ...docx, text: 98000 }, "manual");
    await check("DOCX with contradictory diagnostics", { ...docx, text, diagnostics: blank.diagnostics }, "manual");
    await check("DOCX with warning", { ...docx, text,
      diagnostics: { ...docx.diagnostics, warnings: unlocalized.diagnostics.warnings } }, "manual");
  } else {
    const complete = image ? ocrExample : blank;
    await check("complete", { ...complete, text }, "match");
    const allBlank = { ...complete.diagnostics,
      page_status: complete.diagnostics.page_status.map(entry => ({ ...entry, status: "blank" })),
    };
    for (const [label, invoiceText] of [
      ["only blank pages with invoice text", text],
      ["only blank pages with a different total", "Invoice INV-001\nTotal EUR 981.00"],
      ["only blank pages with a missing total", "Invoice INV-001"],
    ] as const) {
      await check(label, { ...complete, text: invoiceText, diagnostics: allBlank }, "manual");
    }
    for (const [label, body] of paginatedCases) {
      await check(label, { ...body, format, text, ...("pages" in body && image && body.pages === 2 ? { pages: 1 } : {}) }, "manual");
    }
    for (const [label, entry] of pageCases) {
      const page = image && entry && "page" in entry && entry.page === 2 ? { ...entry, page: 1 } : entry;
      const page_status = image && label !== "duplicate page" ? [page] : [blank.diagnostics.page_status[0], page];
      await check(label, { ...complete, text, diagnostics: { ...complete.diagnostics, page_status } }, "manual");
    }
    await check("missing page entries", { ...complete, text,
      diagnostics: { ...complete.diagnostics, page_status: [] } }, "manual");
    await check("wrong format", { ...complete, text, format: image ? "markdown" : "text" }, "manual");
    await check("wrong text type", { ...complete, text: [] }, "manual");
    if (image) {
      await check("OCR with two pages", { ...blank, format, text }, "manual");
      for (const [status, pageStatus, code] of [
        ["partial", "no_text", "image_text_unread"], ["unknown", "unknown", "page_unverified"],
      ]) {
        await check("OCR " + status + " with page", { ...complete, text, diagnostics: {
          status, page_status: [{ page: 1, status: pageStatus }], warnings: [{ code, page: 1 }],
        } }, "manual");
        await check("OCR " + status + " without page", { ...complete, text, diagnostics: {
          status, page_status: [], warnings: [{ code, page: null }],
        } }, "manual");
      }
    }
  }
  await check("older server rejects diagnostics", {}, "manual", 422);
});

// Synthetic bodies recorded from doc2md with and without full page coverage.
const headingComplete = {
  ...blank,
  text: "## Invoice INV-001\n\n## Total EUR 980.00\n\n## Appendix CONTROL 73914",
  diagnostics: { ...blank.diagnostics, page_status: [{ page: 1, status: "text" }, { page: 2, status: "text" }] },
};
const headingPartial = { ...partialPdf, text: "## Invoice INV-001\n\n## Total EUR 980.00\n\n<!-- image -->" };
const sum = "Total EUR 980.00";
const otherSum = "Total EUR 981.23";
const invoiceLayouts = [
  ["measured complete PDF with a heading total", headingComplete.text, 0],
  ["heading total with a difference", "Invoice INV-001\n###### " + otherSum, 123],
  ["plain title and total", "Invoice INV-001\n" + sum, 0],
  ["empty total", "Invoice INV-001\n## Total EUR", null],
  ["unreadable total", "Invoice INV-001\n## Total EUR 9?0.00", null],
  ["absent total", "Invoice INV-001", null],
  ["duplicate plain totals", "Invoice INV-001\n" + sum + "\n" + sum, null],
  ["different plain totals", "Invoice INV-001\n" + sum + "\n" + otherSum, null],
  ["duplicate heading totals", "Invoice INV-001\n## " + sum + "\n# " + sum, null],
  ["different heading totals", "Invoice INV-001\n## " + sum + "\n# " + otherSum, null],
  ["duplicate plain and heading totals", "Invoice INV-001\n" + sum + "\n## " + sum, null],
  ["different plain and heading totals", "Invoice INV-001\n" + sum + "\n## " + otherSum, null],
  ["readable and unreadable totals", "Invoice INV-001\n" + sum + "\n## Total EUR 9?0.00", null],
  ["readable and empty totals", "Invoice INV-001\n" + sum + "\n## Total EUR", null],
  ["total with trailing text", "Invoice INV-001\n## " + sum + " due", null],
  ["total without exact cents", "Invoice INV-001\n## Total EUR 980.0", null],
  ["total with a single heading marker followed by CRLF", "Invoice INV-001\n# " + sum + "\r\n", 0],
] as const;
const nonTotalLines = [
  ["seven heading markers", "####### " + otherSum],
  ["heading marker without a space", "#" + otherSum],
  ["subtotal", "Subtotal EUR 981.23"],
  ["total words inside a line", "Due: " + otherSum],
] as const;

const invoiceLayoutCases = [
  ...invoiceLayouts,
  ...nonTotalLines.flatMap(([label, line]) => [
    [label + " alone", "Invoice INV-001\n" + line, null] as const,
    [label + " alongside a valid total", "Invoice INV-001\n" + line + "\n" + sum, 0] as const,
  ]),
];

it.each([...invoiceLayoutCases, ["measured partial PDF", headingPartial.text, "manual"] as const])(
  "compares invoice totals in B and C for %s", async (_label, text, expected) => {
    const { checkInvoice } = await import("data:text/javascript;base64," + Buffer.from(invoiceApplication).toString("base64"));
    const origin = "https://example.invalid", trigger = randomUUID();
    const conversionUrl = origin + "/api/v1/framework/tools/doc2md?diagnostics=true";
    const webhookUrl = origin + "/api/v1/triggers/webhook/" + trigger;
    const converted = expected === "manual" ? headingPartial : { ...headingComplete, text };
    const decision = expected === "manual" ? "manual" : expected === null ? "missing" : expected === 0 ? "match" : "difference";
    const result = { decision, delta: expected === "manual" ? null : expected };
    const input = {
      origin, reference: "INV-001", ordered: 98000, document: new Uint8Array(), documentType: "pdf", key: randomUUID(),
    };
    const webhookInputs: unknown[] = [];
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (url === conversionUrl) return Response.json(converted);
      if (url !== webhookUrl) throw new Error("Unexpected request");
      const event = JSON.parse(String(init?.body));
      webhookInputs.push(event);
      return Response.json({ mode: "sync", status: "completed", result: { structured_output: {
        reference: event.reference, delta: event.delta, decision: event.delta === null ? "missing" : "difference",
      } } });
    });
    expect.soft(await checkInvoice(input), "B decision").toEqual(result);
    expect.soft(fetch.mock.calls.map(([url]) => url), "B requests").toEqual([conversionUrl]);
    fetch.mockClear();
    expect.soft(await checkInvoice({ ...input, trigger, secret: randomUUID(), eventId: "invoice-layout" }), "C decision").toEqual(result);
    const shouldNotify = decision === "difference" || decision === "missing";
    expect.soft(fetch.mock.calls.map(([url]) => url), "C requests")
      .toEqual(shouldNotify ? [conversionUrl, webhookUrl] : [conversionUrl]);
    expect.soft(webhookInputs, "webhook payloads").toEqual(shouldNotify
      ? [{ event_id: "invoice-layout", reference: "INV-001", delta: expected }]
      : []);
  },
);

it("uses the same total grammar in the offline invoice comparison", async () => {
  await run("init", "--framework");
  const rows = invoiceLayoutCases.map(([, text, expected], index) => {
    const reference = "INV-" + String(index + 1).padStart(3, "0");
    return { reference, text: text.replace("INV-001", reference), ordered: 98000, expected };
  });
  write("framework/invoices.json", JSON.stringify(rows));
  const result = await run("framework", "test");
  expect(result.json()).toMatchObject({ passed: true, results: [{ mode: "B", correct: rows.length, solution_runs: 0 }] });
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
    if (url === origin + "/api/v1/framework/tools/doc2md?diagnostics=true") {
      valid &&= headers.get("x-api-key") === key && !headers.has("x-trigger-secret") && init?.body instanceof FormData;
      return Response.json({ format: "markdown", text, pages: null });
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
    text = row.text.replaceAll("\n", "\r\n");
    expect(await checkInvoice(input)).toEqual(direct);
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

it("asks for a Framework credential without displaying the personal token page", async () => {
  await personal();
  const credential = randomUUID();
  const result = await cli(sb, ["framework", "login", tools], { cwd, tty: true, stdin: `${credential}\n` });
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("Framework credential (hidden): ");
  expect(result.stdout + result.stderr).not.toContain("/account/access-tokens");
  expect(result.stdout + result.stderr).not.toContain(credential);
});

const source = "# Synthetic guide";
const digest = (data: string) => "sha256:" + createHash("sha256").update(data).digest("hex");
const item = { document_id: "Guide", ordnungsnummer: "1", version: "v1", path: "guide.md",
  media_type: "text/markdown", checksum: digest(source) };
const identity = [{ checksum: item.checksum, document_id: item.document_id, version: item.version }];
const order = { kind: "full", external_ref: "library", case_reference: "Library", manifest_version: 1,
  created_at: "2026-01-01T00:00:00Z", fingerprint: digest(JSON.stringify(identity)), profile: "manuals", items: [item] };
const itemBody = JSON.stringify({ metadata: item });
const delivery = { order_id: "example", external_ref: "library", fingerprint: order.fingerprint,
  state: "accepted", chat_ready: false, difference: { new: 1 }, progress: { done: 0 } };

function writeConverters() {
  writeFileSync(path.join(cwd, "scan.png"), Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));
  writeFileSync(path.join(cwd, "invoice.docx"), buildZip([
    { name: "[Content_Types].xml", content: '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
    { name: "_rels/.rels", content: '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: "word/document.xml", content: '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Invoice</w:t></w:r></w:p></w:body></w:document>' },
  ]));
}

it("never falls back to a file for Framework keys or proofs when the keyring fails", async () => {
  await personal();
  const file = new FileStore(sb.env);
  const value = randomUUID();
  for (const slot of [orders, reader]) {
    expect((await store(slot, randomUUID())).json()).toMatchObject({ store: "keyring" });
    expect(existsSync(file.file)).toBe(false);
  }
  setKeyringFactoryForTests((_, name) => ({
    getPassword: () => keyring.get(name),
    setPassword: () => { throw new Error(value); },
    deletePassword: () => false,
  }));
  const failed = await store(user, value);
  expect(failed.code).toBe(5);
  expect(failed.stdout).toContain("framework_keyring_unavailable");
  expect(failed.stdout + failed.stderr).not.toContain(value);
  // Keep the fake personal login available independently of the failed keyring.
  sb.env.CAVELON_URL = fake.url;
  sb.env.CAVELON_TOKEN = fake.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant });
  setKeyringFactoryForTests(null);
  expect((await store(reader, value)).code).toBe(5);
  expect(existsSync(file.file)).toBe(false);
});

it("explains how to retry Framework logout when the personal identity cannot be verified", async () => {
  await personal();
  await store(orders, randomUUID());
  const before = keyring.size;
  const original = globalThis.fetch;
  const refused = vi.spyOn(globalThis, "fetch").mockImplementation((url, init) =>
    String(url) === fake.url + "/api/v1/meta/principal"
      ? Promise.resolve(Response.json({ detail: "Not authorized" }, { status: 401 }))
      : original(url, init));
  const result = await run("framework", "logout", orders);
  expect(result.code).toBe(7);
  expect(result.json()).toMatchObject({ error: {
    code: "framework_logout_incomplete",
    message: expect.stringContaining("left in place"),
    hint: expect.stringContaining("same person"),
  } });
  expect(keyring.size).toBe(before);
  refused.mockRestore();
  expect((await run("framework", "logout", orders)).json()).toMatchObject({ deleted: true });
});

it("ignores legacy file entries on use and still removes them at logout", async () => {
  await personal();
  await store(orders, randomUUID());
  const name = [...keyring.keys()].find(k => k.endsWith(":" + orders))!;
  keyring.delete(name);
  const file = new FileStore(sb.env);
  await file.set(name, randomUUID());
  const args = ["api", "--framework", "get_order_by_ref", "external_ref=library"];
  expect((await run(...args)).stdout).toContain("framework_credential_missing");
  sb.env.CAVELON_CREDENTIAL_STORE = "file";
  sb.env.CAVELON_URL = fake.url;
  sb.env.CAVELON_TOKEN = fake.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant });
  expect((await store(user, randomUUID())).stdout).toContain("framework_keyring_unavailable");
  delete sb.env.CAVELON_CREDENTIAL_STORE;
  delete sb.env.CAVELON_URL;
  delete sb.env.CAVELON_TOKEN;
  expect((await run("framework", "logout", orders)).json()).toMatchObject({ deleted: true });
  expect(existsSync(file.file)).toBe(false);
});

it.each(["disabled", "refused"])("reports incomplete logout when keyring deletion is %s even after removing a legacy copy", async mode => {
  await personal();
  const value = randomUUID();
  await store(orders, value);
  const name = [...keyring.keys()].find(k => k.endsWith(":" + orders))!;
  const file = new FileStore(sb.env);
  await file.set(name, value);
  if (mode === "disabled") {
    sb.env.CAVELON_CREDENTIAL_STORE = "file";
    sb.env.CAVELON_URL = fake.url;
    sb.env.CAVELON_TOKEN = fake.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant });
  } else {
    setKeyringFactoryForTests((_, key) => ({
      getPassword: () => keyring.get(key),
      setPassword: () => {},
      deletePassword: () => false,
    }));
  }
  const result = await run("framework", "logout", orders);
  expect(result.code).toBe(5);
  expect(result.json()).toMatchObject({ error: {
    code: "framework_logout_incomplete",
    details: { file: "removed", keyring: mode === "disabled" ? "unavailable" : "remaining" },
  } });
  expect(result.stdout + result.stderr).not.toContain(value);
  expect(await file.get(name)).toBeUndefined();
  expect(keyring.has(name)).toBe(true);
  if (mode === "disabled") {
    delete sb.env.CAVELON_CREDENTIAL_STORE;
    await file.set(name, value);
    expect((await run("framework", "logout", orders)).json()).toEqual({ scope: orders, deleted: true });
    expect(keyring.has(name)).toBe(false);
    expect(await file.get(name)).toBeUndefined();
  }
});

it("removes the keyring entry but reports an unreadable legacy file without printing its contents", async () => {
  await personal();
  await store(orders, randomUUID());
  const file = new FileStore(sb.env);
  const value = randomUUID();
  await file.set("legacy", value);
  writeFileSync(file.file, value);
  const result = await run("framework", "logout", orders);
  expect(result.code).toBe(5);
  expect(result.json()).toMatchObject({ error: {
    code: "framework_logout_incomplete", details: { file: "unavailable", keyring: "removed" },
  } });
  expect(result.stdout + result.stderr).not.toContain(value);
  expect(readFileSync(file.file, "utf8")).toBe(value);
});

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
  write(item.path, source);
  const original = globalThis.fetch;
  writeConverters();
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
    if (String(url).endsWith("/items")) {
      const form = init!.body as FormData;
      expect(JSON.parse(String(form.get("metadata")))).toEqual(item);
      expect(await (form.get("content") as Blob).text()).toBe(source);
      return Response.json({ document_id: item.document_id }, { status: 202 });
    }
    if (String(url).endsWith("/order")) return Response.json(delivery, { status: init?.method === "POST" ? 202 : 200 });
    return Response.json({ accepted: true });
  });
  const ref = "external_ref=library";
  for (const args of [
    ["framework_doc2md", "--file", "file=invoice.docx"], ["framework_ocr", "--file", "file=scan.png"],
    ["search_knowledge_base", "kb_id=test", "--body", '{"query":"test"}'],
    ["open_framework_passage", "kb_id=test", "doc_id=d", "version=1", "content_hash=h", "text_sha256=s"],
    ["place_order", ref, "--body", JSON.stringify(order)], ["get_order_by_ref", ref],
    ["submit_order_item", ref, "--file", "content=guide.md", "--body", itemBody],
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
    writeConverters();
    const args = { operation: "framework_doc2md", framework: true, file: ["file=invoice.docx"] };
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
    expect(result.code).toBe(status === 403 ? 7 : status === 404 ? 1 : 8);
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
  const { paths, components } = JSON.parse(openapiSnapshot());
  const base = "/api/v1/knowledge-bases/by-ref/{external_ref}";
  const upload = paths[base + "/items"].post.responses;
  const order = paths[base + "/order"];
  expect(upload["202"]?.content["application/json"].schema.$ref).toBe("#/components/schemas/OrderItemAccepted");
  expect(upload).not.toHaveProperty("200");
  expect(upload["503"].headers["Retry-After"].schema).toEqual({ type: "integer", minimum: 1 });
  expect(upload["503"].content["application/json"].schema.$ref).toBe("#/components/schemas/OrderError");
  expect(components.schemas.DeliveryDocument.properties.received.anyOf).toContainEqual({ type: "boolean" });
  expect(components.schemas.DeliveryReading.properties.reason_code.anyOf)
    .toContainEqual({ type: "string", const: "preparation_timeout" });
  for (const responses of [upload, order.get.responses, order.post.responses]) {
    expect(responses["404"].content["application/json"].schema.anyOf).toEqual([
      { $ref: "#/components/schemas/OrderError" }, { $ref: "#/components/schemas/OrderReferenceNotFound" },
    ]);
    for (const status of ["400", "422"]) {
      expect(responses[status].content["application/json"].schema.$ref).toBe("#/components/schemas/OrderError");
    }
  }
  expect(paths[base + "/preparation"].get.responses["404"].content["application/json"].schema)
    .toEqual({ $ref: "#/components/schemas/OrderError" });
});

it.each([
  { status: 202, structured: false }, { status: 200, structured: false },
  { status: 404, structured: true }, { status: 404, structured: false },
])("handles upload HTTP $status (structured error $structured) and checks status in CLI and MCP", async ({ status, structured }) => {
  await personal();
  await store(orders, randomUUID());
  write(item.path, source);
  if (status === 200) {
    fake.state.openapiEdit = doc => {
      doc.paths["/api/v1/knowledge-bases/by-ref/{external_ref}/items"].post.responses =
        { "200": { content: { "application/json": { schema: {} } } } };
    };
  }
  const original = globalThis.fetch;
  const calls: string[] = [];
  const accepted = { document_id: "Guide" };
  const report = delivery;
  const missing = { error: { code: "framework_not_found", status: 404, exit_code: 1, ...(structured
    ? { details: { order_code: "unknown_knowledge_base" } }
    : { hint: expect.stringContaining("delivery key binding") }) } };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (!new Headers(init?.headers).has("x-api-key")) return original(url, init);
    calls.push(init?.method + " " + new URL(String(url)).pathname);
    if (status === 404) return Response.json(structured
      ? { error: { code: "unknown_knowledge_base", message: "private" } }
      : { detail: "Collection not found" }, { status });
    return String(url).endsWith("/items") ? Response.json(accepted, { status }) : Response.json(report);
  });
  const ref = "external_ref=library";
  const file = "content=guide.md";
  const body = itemBody;
  const upload = "submit_order_item";
  const check = "get_order_by_ref";
  const client = await connect();
  try {
    const call = async (args: object) => {
      const response = await client.callTool({ name: "api", arguments: { framework: true, params: [ref], ...args } });
      return JSON.parse((response.content as { text: string }[])[0]!.text);
    };
    const sent = await run("api", "--framework", upload, ref, "--file", file, "--body", body);
    expect(sent.code).toBe(status === 404 ? 1 : 0);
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

it.each([202, 503])("reconciles an HTTP %i with the target and receipt before activation in CLI and MCP", async status => {
  await personal();
  await store(orders, randomUUID());
  write(item.path, source);
  const original = globalThis.fetch;
  const calls: string[] = [];
  const receipt = {
    target_fingerprint: delivery.fingerprint,
    documents: [{ document_id: item.document_id, received: true, reading: { state: "not_started" } }],
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (!new Headers(init?.headers).has("x-api-key")) return original(url, init);
    const route = new URL(String(url)).pathname.split("/").at(-1);
    calls.push(init?.method + " " + route);
    if (route === "order") return Response.json(delivery);
    if (route === "preparation") return Response.json(receipt);
    return status === 202 ? Response.json({ document_id: item.document_id }, { status })
      : Response.json({ error: { code: "storage_unavailable", message: "Wait 999 seconds" } },
        { status, headers: { "Retry-After": "10" } });
  });
  const ref = "external_ref=library", operation = "submit_order_item", file = "content=guide.md";
  const expected = status === 202 ? { document_id: item.document_id } : {
    error: { status, exit_code: 8, details: { order_code: "storage_unavailable", retry_after_seconds: 10 } },
  };
  const upload = await run("api", "--framework", operation, ref, "--file", file, "--body", itemBody);
  expect(upload.code).toBe(status === 202 ? 0 : 8);
  expect(upload.json()).toMatchObject(expected);
  expect(upload.stdout).not.toContain("999 seconds");
  expect((await run("api", "--framework", "get_order_by_ref", ref)).json()).toMatchObject(delivery);
  expect((await run("api", "--framework", "get_order_preparation", ref)).json()).toEqual(receipt);
  const sequence = ["POST items", "GET order", "GET preparation"];
  expect(calls).toEqual(sequence);
  const client = await connect();
  try {
    const call = async (args: object) => {
      const reply = await client.callTool({ name: "api", arguments: { framework: true, params: [ref], ...args } });
      return JSON.parse((reply.content as { text: string }[])[0]!.text);
    };
    const args = { operation, file: [file], body: itemBody };
    const preview = await call(args);
    expect(preview.confirm).toContain(preview.confirm_token);
    expect(JSON.parse(preview.next_command.slice("api ".length)).confirm).toBe(preview.confirm_token);
    expect(await call({ ...args, confirm: preview.confirm_token })).toMatchObject(expected);
    expect(await call({ operation: "get_order_by_ref" })).toMatchObject(delivery);
    expect(await call({ operation: "get_order_preparation" })).toEqual(receipt);
    expect(calls).toEqual([...sequence, ...sequence]);
  } finally { await client.close(); }
});

it("uses the reason code alone to distinguish identical by-reference 404 messages in CLI and MCP", async () => {
  await personal();
  await store(orders, randomUUID());
  const original = globalThis.fetch;
  let reason: string | undefined;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (!new Headers(init?.headers).has("x-api-key")) return original(url, init);
    return Response.json({ error: { code: "unknown_knowledge_base", reason_code: reason,
      message: "The reference is unknown to this tenant or the order resource is disabled." } }, { status: 404 });
  });
  const client = await connect();
  try {
    for (reason of [undefined, "order_resource_disabled"]) {
      const operation = "get_order_by_ref", ref = "external_ref=library";
      const result = await run("api", "--framework", operation, ref);
      expect(result.code).toBe(1);
      const reply = await client.callTool({ name: "api", arguments: { framework: true, operation, params: [ref] } });
      const mcp = JSON.parse((reply.content as { text: string }[])[0]!.text);
      expect(mcp).toEqual(result.json());
      expect(mcp.error).toMatchObject({ status: 404, exit_code: 1, details: { order_code: "unknown_knowledge_base" } });
      if (reason) {
        expect(mcp.error.details.reason_code).toBe(reason);
        expect(mcp.error.hint).toMatch(/external reference.*then.*tenant.*read_capabilities/i);
      } else {
        expect(mcp.error.details).not.toHaveProperty("reason_code");
        expect(mcp.error.hint).not.toContain("read_capabilities");
      }
    }
  } finally { await client.close(); }
});

it("distinguishes neutral placement refusals, profile errors and unrecognized legacy 404s", async () => {
  await personal();
  await store(orders, randomUUID());
  const original = globalThis.fetch;
  let older = false;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (!new Headers(init?.headers).has("x-api-key")) return original(url, init);
    const detail = "Collection not found";
    const error = { code: "not_found", reason_code: "not_found", message: detail };
    if (older) return Response.json({ detail: "private diagnostic" }, { status: 404 });
    return Response.json(String(url).endsWith("/preparation") ? { detail, error } : { detail }, { status: 404 });
  });
  const place = () => run("api", "--framework", "place_order", "external_ref=library", "--body", JSON.stringify(order));
  expect((await place()).json()).toMatchObject({
    error: { status: 404, code: "framework_not_found", hint: expect.stringContaining("delivery key binding") },
  });
  const preparation = await run("api", "--framework", "get_order_preparation", "external_ref=library");
  expect(preparation.json()).toMatchObject({ error: {
    status: 404, details: { reason_code: "not_found" }, hint: expect.stringContaining("assigned profile"),
  } });
  older = true;
  const legacy = await place();
  expect(legacy.stdout).toContain("resource visibility");
  expect(legacy.stdout).not.toContain("private diagnostic");
});

it("binds terminal handoffs from a dialogless MCP client and agent shell to the previewed file", async () => {
  await personal();
  await store(orders, randomUUID());
  write(item.path, source);
  const original = globalThis.fetch;
  const sent: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (!new Headers(init?.headers).has("x-api-key")) return original(url, init);
    sent.push(await ((init?.body as FormData).get("content") as Blob).text());
    return Response.json({ document_id: item.document_id }, { status: 202 });
  });
  const args = ["api", "--framework", "submit_order_item", "external_ref=library", "--file", "content=guide.md", "--body", itemBody];
  const client = await connect("cannot ask");
  try {
    const response = await client.callTool({ name: "api", arguments: {
      framework: true, operation: "submit_order_item", params: ["external_ref=library"],
      file: ["content=guide.md"], body: itemBody,
    } });
    const preview = JSON.parse((response.content as { text: string }[])[0]!.text);
    const agent = await cli(sb, [...args, "--json"], { cwd, env: { CAVELON_AGENT: "1" } });
    const expected = ["--file-sha256", item.checksum.slice(7)];
    const token = preview.person_command.match(/--confirm ([0-9a-f]{12})/)?.[1];
    expect(token).toMatch(/^[0-9a-f]{12}$/);
    for (const result of [preview, agent.json()]) {
      expect(result).toMatchObject({ sent: false, needs_person: "terminal", confirm: expect.stringContaining(expected.join(" ")) });
      expect(result.person_command).toContain(expected.join(" "));
      expect(result.person_command).toContain(`--confirm ${token}`);
    }
    write(item.path, "replacement");
    const changed = await run(...args, ...expected);
    expect(changed.code).toBe(4);
    expect((await run(...args, ...expected, "--confirm", token)).code).toBe(4);
    expect(changed.json()).toMatchObject({ error: { code: "upload_file_changed" } });
    expect((await run(...args, "--file-sha256", "invalid")).code).toBe(2);
    expect((await run(...args, ...expected, ...expected)).code).toBe(2);
    expect(sent).toHaveLength(0);
    write(item.path, source);
    expect((await run(...args, ...expected, "--confirm", token)).code).toBe(0);
    expect(sent).toEqual([source]);
  } finally { await client.close(); }
});

it("reports an unreadable upload path as a usage error for previews and personal sends", async () => {
  await personal();
  await store(tools, randomUUID());
  for (const agent of ["1", "0"]) {
    const result = await cli(sb, ["api", "--framework", "framework_doc2md", "--file", "file=missing.docx", "--json"],
      { cwd, env: { CAVELON_AGENT: agent } });
    expect(result.code).toBe(2);
    expect(result.json()).toMatchObject({ error: {
      code: "usage", message: expect.stringContaining("missing.docx"), hint: expect.stringContaining("--file"),
    } });
    expect(result.stdout + result.stderr).not.toContain("ENOENT");
  }
});

it("rejects a replaced upload and sends the reviewed bytes even when the file changes during approval", async () => {
  await personal();
  await store(orders, randomUUID());
  write(item.path, source);
  const original = globalThis.fetch;
  const sent: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (!new Headers(init?.headers).has("x-api-key")) return original(url, init);
    sent.push(await ((init?.body as FormData).get("content") as Blob).text());
    return Response.json({ document_id: item.document_id }, { status: 202 });
  });
  const client = await connect();
  try {
    const call = async (confirm?: string) => {
      const response = await client.callTool({ name: "api", arguments: {
        framework: true, operation: "submit_order_item", params: ["external_ref=library"],
        file: ["content=guide.md"], body: itemBody, confirm,
      } });
      return JSON.parse((response.content as { text: string }[])[0]!.text);
    };
    const preview = await call();
    expect(preview.files[0].sha256).toBe(item.checksum.slice(7));
    write(item.path, "new export");
    const stale = await call(preview.confirm_token);
    expect(stale).toMatchObject({ sent: false, token_mismatch: true });
    expect(stale.confirm_token).not.toBe(preview.confirm_token);
    expect(client.asked).toHaveLength(0);
    expect(sent).toHaveLength(0);
    write(item.path, source);
    vi.spyOn(client.asked, "push").mockImplementation(() => {
      write(item.path, "changed while approving");
      return 1;
    });
    expect(await call(preview.confirm_token)).toEqual({ document_id: item.document_id });
    expect(read(item.path)).toBe("changed while approving");
    expect(sent).toEqual([source]);
  } finally { await client.close(); }
});

it.each([200, 202])("returns the published or accepted placement report for HTTP %i", async status => {
  await personal();
  await store(orders, randomUUID());
  const original = globalThis.fetch;
  const report = status === 200 ? { ...delivery, state: "completed", chat_ready: true, progress: { done: 1 } } : delivery;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (!new Headers(init?.headers).has("x-api-key")) return original(url, init);
    expect(JSON.parse(String(init?.body))).toEqual(order);
    return Response.json(report, { status });
  });
  const result = await run("api", "--framework", "place_order", "external_ref=library", "--body", JSON.stringify(order));
  expect(result.code, result.stdout).toBe(0);
  expect(result.json()).toEqual(report);
});

it("reports refused delivery inputs, unsupported converter formats and malformed acceptance", async () => {
  await personal();
  for (const slot of [orders, tools, ocr]) await store(slot, randomUUID());
  write(item.path, source);
  const original = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (!new Headers(init?.headers).has("x-api-key")) return original(url, init);
    if (String(url).endsWith("/order")) {
      const manifest = JSON.parse(String(init?.body));
      if (manifest.profile !== order.profile || manifest.retrieval) return Response.json({ error: { code: "invalid_delivery" } }, { status: 422 });
    } else if (String(url).endsWith("/items")) {
      const metadata = JSON.parse(String((init?.body as FormData).get("metadata")));
      if (metadata.document_id) return Response.json({}, { status: 202 });
      return Response.json({ error: { code: "malformed_request" } }, { status: 400 });
    }
    return Response.json({ detail: "Unsupported input format" }, { status: 415 });
  });
  for (const manifest of [{ ...order, profile: "other" }, { ...order, retrieval: { base_url: "https://example.invalid/" } }]) {
    const result = await run("api", "--framework", "place_order", "external_ref=library", "--body", JSON.stringify(manifest));
    expect(result.json()).toMatchObject({ error: { status: 422 } });
  }
  for (const name of ["framework_doc2md", "framework_ocr"]) {
    const result = await run("api", "--framework", name, "--file", "file=guide.md");
    expect(result.json()).toMatchObject({ error: { status: 415 } });
  }
  const upload = (body: string) => run("api", "--framework", "submit_order_item", "external_ref=library", "--file", "content=guide.md", "--body", body);
  expect((await upload('{"metadata":{}}')).json()).toMatchObject({ error: { status: 400 } });
  expect((await upload(itemBody)).json()).toMatchObject({ error: { code: "framework_request_failed", hint: expect.stringContaining("get_order_by_ref") } });
});

it.each(["main", "d3172d898"] as const)("supports personal KB calls without a Framework catalog on %s", async release => {
  await personal();
  fake.state.kbOrders.release = release;
  if (release === "main") fake.state.openapiEdit = doc => withKbOrderRelease(doc, release, false);
  expect((await run("api", "list", "--tag", "Framework")).stdout).toContain("no Framework API tag");
  expect((await run("api", "describe", "get_order_by_ref")).json()).not.toHaveProperty("framework");
  expect((await run("kb-order", "profiles")).code).toBe(0);
  for (const name of ["get_order_by_ref", "framework_doc2md"]) {
    const result = await run("api", "--framework", name);
    expect(result.stdout).toContain("operation_unavailable");
    expect(result.stdout).toContain("operator");
  }
});

it.each(["10", undefined, "0", "-1", "3.5", "10, 20", "9999999999", "private"])(
  "handles a storage refusal with Retry-After %s in CLI and MCP without replaying the upload", async delay => {
    await personal();
    const key = randomUUID();
    await store(orders, key);
    write(item.path, source);
    const original = globalThis.fetch;
    let calls = 0;
    const id = randomUUID();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (!new Headers(init?.headers).has("x-api-key")) return original(url, init);
      calls++;
      const headers = new Headers({ "X-Request-ID": id });
      if (delay !== undefined) headers.set("Retry-After", delay);
      return Response.json({ error: { code: "storage_unavailable", message: `Wait 999 seconds. ${key}` } }, { status: 503, headers });
    });
    const operation = "submit_order_item", ref = "external_ref=library", file = "content=guide.md";
    const args = ["api", "--framework", operation, ref, "--file", file, "--body", itemBody];
    const json = await run(...args);
    expect(json.code).toBe(8);
    const error = json.json<{ error: { details: unknown; hint: string } }>().error;
    expect(error).toMatchObject({ status: 503, code: "framework_request_failed" });
    expect(error.details).toEqual({
      request_id: id, order_code: "storage_unavailable", ...(delay === "10" && { retry_after_seconds: 10 }),
    });
    const plain = await cli(sb, args, { cwd });
    for (const text of [error.hint, plain.stderr]) {
      expect(text).toContain("get_order_by_ref");
      expect(text).toContain("get_order_preparation");
      if (delay === "10") expect(text).toContain("Wait at least 10 seconds");
      else {
        expect(text).toContain("Storage is unconfirmed");
        expect(text).not.toContain(" seconds");
      }
    }
    expect(json.stdout + plain.stderr).not.toContain(key);
    expect(json.stdout + plain.stderr).not.toContain("999 seconds");
    expect(calls).toBe(2);
    const client = await connect();
    try {
      const invoke = async (confirm?: string) => {
        const reply = await client.callTool({ name: "api", arguments: {
          framework: true, operation, params: [ref], file: [file], body: itemBody, confirm,
        } });
        return JSON.parse((reply.content as { text: string }[])[0]!.text);
      };
      const preview = await invoke();
      expect(preview.sent).toBe(false);
      expect(calls).toBe(2);
      expect((await invoke(preview.confirm_token)).error).toEqual(error);
      expect(calls).toBe(3);
    } finally { await client.close(); }
  },
);

const workReview = "restored_work_review_required";
const workHeld = "restored_work_held";
const storageCapacity = "tenant_capacity_exhausted";
const serverId = "e9c21443-16db-4c85-8e53-efabfc2fa382";
const bodyId = "27655f8c-fb7d-4fac-abab-8ed20438f27e";
const privateText = "Unpublished invoice text";
const orderRef = "external_ref=library";
const frameworkCalls = {
  doc2md: { operation: "framework_doc2md", file: "file=invoice.docx", route: "/framework/tools/doc2md", scope: tools },
  ocr: { operation: "framework_ocr", file: "file=scan.png", route: "/framework/tools/ocr", scope: ocr },
  upload: { operation: "submit_order_item", file: "content=guide.md", route: "/knowledge-bases/by-ref/library/items", scope: orders },
  order: { operation: "place_order", route: "/knowledge-bases/by-ref/library/order", scope: orders },
};

function frameworkRequests() {
  return fake.state.requests.filter(request => request.headers["x-api-key"]);
}

const orderError = (code: unknown) => ({ error: { code, request_id: bodyId, message: privateText, hint: privateText } });
const reviewHint = "Pause submissions and contact the installation operator with the request ID. Wait for confirmation that new work is admitted.";
const uploadReviewHint = reviewHint + " Then reconcile the order with get_order_by_ref and the receipt with get_order_preparation before uploading.";
const heldHint = "Leave the receipt open and do not resend. Ask the installation operator how to proceed with this held work. Include the request ID, order reference and item ID.";
const capacityHint = "Pause uploads and ask the installation operator to resolve the tenant's storage quota. Include the request ID. Once capacity is available, reconcile the order with get_order_by_ref and the receipt with get_order_preparation before deciding whether to resend.";
const capacityMessage = "The upload would exceed the tenant's storage limit (HTTP 409, tenant_capacity_exhausted).";
const capacityBody = { error: { ...orderError(storageCapacity).error, reason_code: storageCapacity,
  message: "This upload would use 654321 bytes of tenant storage. The limit is 123456 bytes." } };
const orderCapacityHint = "Do not resend until the installation operator has resolved the tenant's capacity. Include the request ID.";
const orderCapacityMessage = "The order request would exceed the tenant's capacity (HTTP 409, tenant_capacity_exhausted).";
const orderCapacityBody = { error: { ...orderError(storageCapacity).error,
  message: "This tenant may hold no further ordered corpus (123456/123456 knowledge bases)." } };
const ordinaryOrderHint = "Read the accepted order with get_order_by_ref before resubmitting.";
const ordinaryToolHint = "Read the current state again before retrying.";

interface RefusalProbe {
  call: keyof typeof frameworkCalls;
  body?: unknown;
  requestId?: string;
  status?: number;
  details?: Record<string, unknown>;
  hint: string;
  message?: string;
}

it.each<{ label: string } & RefusalProbe>([
  { label: "doc2md review with server ID", call: "doc2md", body: { detail: workReview }, requestId: serverId,
    details: { reason_code: workReview }, hint: reviewHint },
  { label: "OCR review without a header ID", call: "ocr", body: { detail: workReview, request_id: bodyId },
    details: { reason_code: workReview }, hint: reviewHint },
  { label: "new upload with distinct body and server IDs", call: "upload", body: orderError(workReview), requestId: serverId,
    details: { order_code: workReview }, hint: uploadReviewHint },
  { label: "new upload with body ID only", call: "upload", body: orderError(workReview),
    details: { order_code: workReview }, hint: uploadReviewHint },
  { label: "held upload with server ID", call: "upload", body: orderError(workHeld), requestId: serverId,
    details: { order_code: workHeld }, hint: heldHint },
  { label: "held upload with a non-UUID header", call: "upload", body: orderError(workHeld), requestId: "caller-label",
    details: { order_code: workHeld }, hint: heldHint },
  { label: "upload exceeds storage capacity with a server ID", call: "upload", body: capacityBody, requestId: serverId,
    details: { order_code: storageCapacity }, hint: capacityHint, message: capacityMessage },
  { label: "upload exceeds storage capacity with body ID only", call: "upload", body: capacityBody,
    details: { order_code: storageCapacity }, hint: capacityHint, message: capacityMessage },
  { label: "upload exceeds storage capacity with a non-UUID header", call: "upload", body: capacityBody, requestId: "caller-label",
    details: { order_code: storageCapacity }, hint: capacityHint, message: capacityMessage },
  { label: "order exceeds tenant capacity with a server ID", call: "order", body: orderCapacityBody, requestId: serverId,
    details: { order_code: storageCapacity }, hint: orderCapacityHint, message: orderCapacityMessage },
  { label: "order exceeds tenant capacity with body ID only", call: "order", body: orderCapacityBody,
    details: { order_code: storageCapacity }, hint: orderCapacityHint, message: orderCapacityMessage },
  { label: "order exceeds tenant capacity with a non-UUID header", call: "order", body: orderCapacityBody, requestId: "caller-label",
    details: { order_code: storageCapacity }, hint: orderCapacityHint, message: orderCapacityMessage },
  { label: "capacity code in the order reason_code", call: "order", body: { error: { reason_code: storageCapacity } },
    hint: ordinaryOrderHint },
  { label: "capacity code in the order detail", call: "order", body: { detail: storageCapacity }, hint: ordinaryOrderHint },
  { label: "array where the order capacity code should be a string", call: "order", body: orderError([storageCapacity]),
    hint: ordinaryOrderHint },
  { label: "order capacity code at the wrong status", call: "order", body: orderCapacityBody, status: 422,
    hint: "Check parameters, file type and size against cavelon api describe and the instance limits." },
  { label: "order capacity code with HTTP 503 and Retry-After", call: "order", body: orderCapacityBody, status: 503,
    hint: "Check service availability with the operator. Check the existing order with get_order_by_ref before sending again." },
  { label: "capacity code on the OCR route", call: "ocr", body: capacityBody, hint: ordinaryToolHint },
  { label: "capacity code in the upload detail", call: "upload", body: { detail: storageCapacity }, hint: ordinaryOrderHint },
  { label: "capacity code in the upload reason_code", call: "upload", body: { error: { reason_code: storageCapacity } },
    hint: ordinaryOrderHint },
  { label: "array where the upload capacity code should be a string", call: "upload", body: orderError([storageCapacity]),
    hint: ordinaryOrderHint },
  { label: "capacity code at the wrong status", call: "upload", body: capacityBody, status: 422,
    hint: "Check parameters, file type and size against cavelon api describe and the instance limits." },
  { label: "capacity code with HTTP 503 and Retry-After", call: "upload", body: capacityBody, status: 503,
    hint: "Check service availability with the operator. Check the target with get_order_by_ref and the receipt with get_order_preparation before sending again." },
  { label: "item outside the manifest", call: "upload", body: orderError("item_not_in_manifest"), requestId: serverId,
    details: { order_code: "item_not_in_manifest" },
    hint: "Read the accepted target with get_order_by_ref. Compare the document ID, version, checksum and media type with the accepted manifest." },
  { label: "unexpected predecessor", call: "order", body: orderError("unexpected_predecessor"),
    details: { order_code: "unexpected_predecessor" },
    hint: "Check the external reference. For a first order, omit expected_fingerprint and removed." },
  { label: "missing predecessor", call: "order", body: orderError("expected_fingerprint_required"),
    details: { order_code: "expected_fingerprint_required" },
    hint: "Read the accepted target with get_order_by_ref. Review the changes and set expected_fingerprint to the current fingerprint." },
  { label: "missing manifest", call: "order", body: orderError("missing_manifest"),
    details: { order_code: "missing_manifest" }, hint: "Stop and ask the operator to recover the accepted manifest." },
  { label: "removal refused", call: "order", body: orderError("removal_forbidden"), status: 403,
    details: { order_code: "removal_forbidden" }, hint: "Keep the documents or request removal permission for this source." },
  { label: "oversized item", call: "upload", body: orderError("payload_too_large"), status: 413,
    details: { order_code: "payload_too_large" }, hint: "Check the file size against the tenant and collection limits." },
  { label: "checksum mismatch", call: "upload", body: orderError("checksum_mismatch"), status: 422,
    details: { order_code: "checksum_mismatch" },
    hint: "Recompute the checksum of the file bytes and compare it with the accepted manifest." },
  { label: "item code on the order route", call: "order", body: orderError("item_not_in_manifest"), hint: ordinaryOrderHint },
  { label: "item code with extra text", call: "upload", body: orderError("item_not_in_manifest " + privateText), hint: ordinaryOrderHint },
  { label: "item code at the wrong status", call: "upload", body: orderError("item_not_in_manifest"), status: 422,
    hint: "Check parameters, file type and size against cavelon api describe and the instance limits." },
  { label: "unknown error code", call: "upload", body: orderError("future_order_code"), hint: ordinaryOrderHint },
  { label: "bodyless conflict", call: "upload", hint: ordinaryOrderHint },
  { label: "object where the tool detail should be a string", call: "doc2md", body: { detail: { code: workReview } },
    hint: ordinaryToolHint },
  { label: "array where the upload code should be a string", call: "upload", body: orderError([workHeld]), hint: ordinaryOrderHint },
  { label: "review code in the upload detail", call: "upload", body: { detail: workReview }, hint: ordinaryOrderHint },
  { label: "review code in the upload reason_code", call: "upload", body: { error: { reason_code: workReview } },
    hint: ordinaryOrderHint },
  { label: "review code in the tool error", call: "ocr", body: orderError(workReview), hint: ordinaryToolHint },
  { label: "held code in the tool detail", call: "doc2md", body: { detail: workHeld }, hint: ordinaryToolHint },
  { label: "review code on the manifest route", call: "order", body: orderError(workReview), hint: ordinaryOrderHint },
  { label: "review code mixed with document text", call: "ocr", body: { detail: workReview + " " + privateText },
    hint: ordinaryToolHint },
  { label: "hold code at the wrong status", call: "upload", body: orderError(workHeld), status: 422,
    hint: "Check parameters, file type and size against cavelon api describe and the instance limits." },
  { label: "storage unavailable", call: "upload", body: orderError("storage_unavailable"), status: 503,
    details: { order_code: "storage_unavailable", retry_after_seconds: 10 },
    hint: "Wait at least 10 seconds before retrying. Check the target with get_order_by_ref and the receipt with get_order_preparation before sending again." },
])("reports Framework refusals safely in CLI and MCP ($label)", async ({
  call, body, requestId, status = 409, details, hint, message,
}) => {
  const binding = frameworkCalls[call];
  const { operation, route, scope } = binding;
  const file = "file" in binding ? binding.file : undefined;
  const params = scope === orders ? [orderRef] : [];
  const payload = call === "upload" ? itemBody : call === "order" ? JSON.stringify(order) : undefined;
  const args = ["api", "--framework", operation, ...params, ...(file ? ["--file", file] : []), ...(payload ? ["--body", payload] : [])];
  await personal();
  await store(scope, randomUUID());
  writeConverters();
  write(item.path, source);
  frameworkResponse = () => ({ status, body, headers: {
    ...(requestId && { "X-Request-ID": requestId }), ...(status === 503 && { "Retry-After": "10" }),
  } });

  const exitCode = status === 409 ? 4 : status === 422 ? 3 : status === 403 ? 7 : status === 413 ? 1 : 8;
  const expectedDetails = { ...details, ...(requestId === serverId && { request_id: serverId }) };
  const reason = details?.reason_code ?? details?.order_code;
  const expectedMessage = message && message + (requestId === serverId ? ` Request ID ${serverId}.` : "");
  const assertPrivate = (output: string) => {
    for (const value of [privateText, bodyId, "caller-label", "future_order_code", "654321", "123456"]) expect(output).not.toContain(value);
    if (reason !== storageCapacity) expect(output).not.toContain(storageCapacity);
  };
  const count = (n: number) => expect(frameworkRequests().map(req => req.method + " " + req.path))
    .toEqual(Array<string>(n).fill("POST /api/v1" + route));
  const plain = await cli(sb, args, { cwd });
  count(1);
  expect(plain.code).toBe(exitCode);
  expect.soft(plain.stderr).toContain(hint);
  if (expectedMessage) expect.soft(plain.stderr).toBe(`error: ${expectedMessage}\nhint: ${hint}\n`);
  if (reason && status === 409) expect.soft(plain.stderr).toContain(reason);
  if (requestId === serverId) expect(plain.stderr).toContain(serverId);
  else expect(plain.stderr).not.toContain("Request ID ");
  assertPrivate(plain.stdout + plain.stderr);
  if (reason && status === 409) expect.soft(plain.stderr).not.toMatch(/before (resubmitting|retrying)/);

  const json = await run(...args);
  count(2);
  expect(json.code).toBe(exitCode);
  const error = json.json<{ error: Record<string, unknown> }>().error;
  expect.soft(error).toMatchObject({ status, exit_code: exitCode, code: status === 403 ? "framework_access_denied" : "framework_request_failed", hint });
  if (expectedMessage) expect.soft(error.message).toBe(expectedMessage);
  expect.soft(error.details).toEqual(Object.keys(expectedDetails).length ? expectedDetails : undefined);
  assertPrivate(json.stdout + json.stderr);
  if (!reason) expect(json.stdout + plain.stderr).not.toMatch(/restored_work_(held|review_required)/);

  const client = await connect();
  try {
    const invoke = (confirm?: string) => client.callTool({ name: "api", arguments: {
      framework: true, operation, params, ...(file && { file: [file] }), ...(payload && { body: payload }), confirm,
    } });
    const preview = await invoke();
    const previewData = JSON.parse((preview.content as { text: string }[])[0]!.text);
    expect(previewData.sent).toBe(false);
    count(2);
    const reply = await invoke(previewData.confirm_token);
    count(3);
    expect(reply.isError).toBe(true);
    const mcpText = (reply.content as { text: string }[])[0]!.text;
    assertPrivate(mcpText);
    expect(JSON.parse(mcpText)).toEqual({ error });
  } finally { await client.close(); }
});

it.each([
  { holds: true, incomplete: false },
  { holds: false, incomplete: false },
  { holds: false, incomplete: true },
])("preserves Framework reconciliation across pages in CLI and MCP ($holds, $incomplete)", async ({ holds, incomplete }) => {
  await personal();
  await store(orders, randomUUID());
  const status = { ...delivery, ...(incomplete && {
    state: "incomplete", chat_ready: true, progress: { done: 1, total: 2 },
    failed_items: [{ ordnungsnummer: "2", document_id: "Other", reason: "conversion_failed", permanent: true }],
  }), ...(holds && {
    work_hold: workHeld, preparation_hold: { code: "ingestion_budget_exceeded", affected_documents: 2 },
  }) };
  const page = { external_ref: "library", target_fingerprint: delivery.fingerprint, collection: {} };
  const first = { ...page, documents: [{ document_id: "Guide", ...(holds && { receipt_hold: workHeld }) }], next_cursor: "Guide" };
  const second = { ...page, documents: [{ document_id: "Other", received: false }], next_cursor: null };
  frameworkResponse = request => ({ status: 200, body: request.path.endsWith("/order") ? status :
    request.query.get("after") === "Guide" ? second : first });
  const client = await connect();
  try {
    let count = 0;
    for (const [operation, route, paging, expected] of [
      ["get_order_by_ref", "order", [], status],
      ["get_order_preparation", "preparation", ["limit=1"], first],
      ["get_order_preparation", "preparation", ["limit=1", "after=Guide"], second],
    ] as const) {
      const params = [orderRef, ...paging];
      const args = ["api", "--framework", operation, ...params];
      const plain = await cli(sb, args, { cwd });
      expect(plain.code).toBe(0);
      expect(JSON.parse(plain.stdout)).toEqual(expected);
      expect(frameworkRequests()).toHaveLength(++count);
      const json = await run(...args);
      expect(json.code).toBe(0);
      expect(json.json()).toEqual(expected);
      expect(frameworkRequests()).toHaveLength(++count);
      const reply = await client.callTool({ name: "api", arguments: { framework: true, operation, params } });
      expect(reply.isError).not.toBe(true);
      expect(JSON.parse((reply.content as { text: string }[])[0]!.text)).toEqual(expected);
      expect(frameworkRequests()).toHaveLength(++count);
      for (const request of frameworkRequests().slice(-3)) {
        expect(request.method + " " + request.path).toBe("GET /api/v1/knowledge-bases/by-ref/library/" + route);
        expect([...request.query].map(([key, value]) => key + "=" + value)).toEqual(paging);
      }
    }
  } finally { await client.close(); }
});

it("ignores a 503 delay for unrelated refusals and other Framework routes", async () => {
  await personal();
  await store(orders, randomUUID());
  write(item.path, source);
  const original = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (!new Headers(init?.headers).has("x-api-key")) return original(url, init);
    const code = String(url).endsWith("/items") ? "unknown" : "storage_unavailable";
    return Response.json({ error: { code } }, { status: 503, headers: { "Retry-After": "17" } });
  });
  for (const args of [
    ["submit_order_item", "external_ref=library", "--file", "content=guide.md", "--body", itemBody],
    ["get_order_by_ref", "external_ref=library"],
  ]) {
    const result = await run("api", "--framework", ...args);
    expect(result.code).toBe(8);
    expect(result.stdout).not.toMatch(/retry_after_seconds|storage_unavailable|17 seconds/);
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
    expect(result.code).toBe(status === 401 || status === 403 ? 7 : status === 409 ? 4 : status === 404 ? 1 : status === 422 ? 3 : 8);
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
  status = 422;
  expect((await invoke()).hint).toContain("parameters");
  status = 409;
  expect((await invoke()).hint).toContain("accepted");
  status = 404;
  expect((await invoke()).hint).toContain("visibility");
  reason = "order_resource_disabled";
  const sharedRefusal = { details: { reason_code: reason }, hint: expect.stringMatching(/check.*external reference.*then.*tenant.*read_capabilities/i) };
  expect(await invoke()).toMatchObject(sharedRefusal);
  const again = await connect();
  try {
    const refused = await again.callTool({ name: "api", arguments: { framework: true, operation: "get_order_by_ref", params: ["external_ref=library"] } });
    expect(JSON.parse((refused.content as { text: string }[])[0]!.text)).toMatchObject({ error: sharedRefusal });
  } finally { await again.close(); }
  status = 503;
  write(item.path, source);
  const before = calls;
  const upload = await run("api", "--framework", "submit_order_item", "external_ref=library",
    "--file", "content=guide.md", "--body", itemBody);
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
          ? ["PreparationPage", "DeliveryPreparationPage"] : ["OrderReport", operation === "get_order_by_ref" ? "DeliveryOrderStatus" : "DeliveryReport"];
        for (const code of operation === "place_order" ? ["200", "202"] : ["200"]) {
          expect(data.responses[code]?.anyOf?.map(v => v.name)).toEqual(types);
        }
      }
    }
  } finally { await client.close(); }
});

it("describes inclusive response bounds and preserves the request body display", () => {
  const doc = { openapi: "3.1.0", paths: {} };
  const schema = { type: "object", properties: {
    direct: { type: "integer", minimum: 1 },
    nullable: { anyOf: [{ type: "integer", minimum: 2 }, { type: "null" }] },
    legacy: { type: "integer", exclusiveMinimum: true },
  } };
  expect(describeSchema(doc, schema, "body")).toEqual({
    type: "object", fields: { direct: "integer", nullable: "integer", legacy: "integer" },
  });
  expect(describeSchema(doc, schema, "response")).toEqual({
    type: "object", fields: { direct: "integer, minimum 1", nullable: "integer, nullable, minimum 2", legacy: "integer" },
  });
});

it("describes only explicitly closed response objects", () => {
  const doc = { openapi: "3.1.0", paths: {} };
  const closed = { type: "object", additionalProperties: false };
  const schema = {
    ...closed, properties: {
      nested: { ...closed, properties: { note: { type: "string" } } },
      items: { type: "array", items: closed },
      unspecified: { type: "object", properties: {} },
      open: { type: "object", properties: {}, additionalProperties: true },
      mapped: { type: "object", properties: {}, additionalProperties: { type: "string" } },
    },
  };
  expect(describeSchema(doc, schema, "body")).toEqual({
    type: "object", fields: { nested: "object", items: "array", unspecified: "object", open: "object", mapped: "object" },
  });
  expect(describeSchema(doc, schema, "response")).toEqual({
    type: "object", additionalProperties: false, fields: {
      nested: "object", "nested{}": { type: "object", additionalProperties: false, fields: { note: "string" } },
      items: "array of object", "items[]": { type: "object", additionalProperties: false },
      unspecified: "object", "unspecified{}": { type: "object", fields: {} },
      open: "object", "open{}": { type: "object", fields: {} },
      mapped: "object", "mapped{}": { type: "object", fields: {} },
    },
  });
});

it.each([false, true])("uses the published doc2md and OCR parameter in CLI and MCP (published: %s)", async published => {
  if (!published) {
    fake.state.openapiEdit = doc => {
      // Serve the converter contract from before page diagnostics were published.
      for (const tool of ["doc2md", "ocr"]) {
        const operation = doc.paths[`/api/v1/framework/tools/${tool}`].post;
        delete operation.parameters;
        operation.responses["200"].content["application/json"].schema = {
          $ref: "#/components/schemas/ConvertedDocument",
        };
      }
      const schemas = doc.components.schemas;
      delete schemas.ConvertedDocument.additionalProperties;
      delete schemas.ConvertedPage;
      delete schemas.ConversionWarning;
      delete schemas.ConversionDiagnostics;
      delete schemas.DiagnosedDocument;
    };
  }
  await personal();
  await store(tools, randomUUID());
  await store(ocr, randomUUID());
  writeConverters();
  const original = globalThis.fetch;
  const requests: { url: URL; fields: string[]; filename: string }[] = [];
  let reply: unknown = legacy;
  let status = 200;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (!new Headers(init?.headers).has("x-api-key")) return original(url, init);
    const form = init?.body as FormData;
    requests.push({ url: new URL(String(url)), fields: [...form.keys()], filename: (form.get("file") as File).name });
    return Response.json(reply, { status });
  });
  const client = await connect();
  try {
    const call = async (name: string, args: Record<string, unknown>) => {
      const { content } = await client.callTool({ name, arguments: args });
      return JSON.parse((content as { text: string }[])[0]!.text);
    };
    for (const [tool, filename] of [["doc2md", "invoice.docx"], ["ocr", "scan.png"]] as const) {
      const operation = "framework_" + tool;
      const description = (await run("api", "describe", operation)).json();
      expect(await call("api_describe", { operation })).toEqual(description);
      if (published) {
        expect(description).toMatchObject({
          parameters: expect.arrayContaining([expect.objectContaining({
            name: "diagnostics", in: "query", type: "boolean", required: false, default: false,
          })]),
          responses: { "200": { anyOf: [
            { name: "ConvertedDocument", additionalProperties: false, fields: {
              format: "string, required, one of markdown, text", text: "string, required", pages: "integer, required, nullable",
            } },
            { name: "DiagnosedDocument", additionalProperties: false, fields: {
              diagnostics: "ConversionDiagnostics, required",
              "diagnostics{}": { name: "ConversionDiagnostics", additionalProperties: false, fields: {
                status: "string, required, one of complete, partial, unknown, not_paginated",
                "page_status[]": { name: "ConvertedPage", additionalProperties: false, fields: {
                  page: "integer, required, > 0", status: "string, required, one of text, blank, no_text, failed, unknown",
                } },
                "warnings[]": { name: "ConversionWarning", additionalProperties: false, fields: {
                  page: "integer, required, nullable, > 0",
                  code: "string, required, one of partial_conversion, page_failed, image_text_unread, page_without_text, page_unverified, ocr_step_failed",
                } },
              } },
            } },
          ] } },
        });
        const human = await cli(sb, ["api", "describe", operation], { cwd });
        expect(human.stdout).toMatch(/diagnostics\s+query\s+false\s+boolean\s+false/);
        expect(human.stdout).toContain("one of complete, partial, unknown, not_paginated");
        expect(human.stdout).toContain('"page": "integer, required, > 0"');
        expect(human.stdout).toContain('"page": "integer, required, nullable, > 0"');
        const humanResponses = JSON.parse(human.stdout.split("\nResponses:\n")[1]!);
        expect(humanResponses).toEqual(description.responses);
        expect(humanResponses["200"].anyOf[0].fields).not.toHaveProperty("diagnostics");
      } else {
        expect(description.parameters).not.toEqual(expect.arrayContaining([expect.objectContaining({ name: "diagnostics" })]));
        expect(JSON.stringify(description.responses)).not.toContain("diagnostics");
      }

      const file = ["file=" + filename];
      const invoke = async (params: string[]) => {
        const start = requests.length;
        const cliResult = await run("api", "--framework", operation, ...params, "--file", ...file);
        const args = { operation, framework: true, file, params };
        const preview = await call("api", args);
        const mcpResult = preview.confirm_token ? await call("api", { ...args, confirm: preview.confirm_token }) : preview;
        const sent = requests.slice(start);
        for (const { url, fields, filename: sentFile } of sent) {
          expect(url.pathname).toBe("/api/v1/framework/tools/" + tool);
          expect(url.search).toBe(params.length ? "?" + params[0] : "");
          expect(fields).toEqual(["file"]);
          expect(sentFile).toBe(filename);
        }
        return { cliResult, mcpResult, sent: sent.length };
      };
      const unextended = tool === "ocr" ? { ...legacy, format: "text", pages: 1 } : legacy;
      reply = unextended;
      status = 200;
      const standard = await invoke([]);
      expect(standard.cliResult.json()).toEqual(unextended);
      expect(standard.mcpResult).toEqual(unextended);
      expect(standard.sent).toBe(2);
      if (!published) {
        const unsupported = await invoke(["diagnostics=true"]);
        expect(unsupported.cliResult.code).toBe(3);
        expect(unsupported.mcpResult).toMatchObject({ error: { details: { unknown: ["diagnostics"] } } });
        expect(unsupported.sent).toBe(0);
        continue;
      }
      const cases = tool === "ocr" ? [ocrExample] : [partialPdf, localized, unlocalized, blank, unknown, docx];
      for (reply of [...cases, unextended]) {
        const optIn = await invoke(["diagnostics=true"]);
        expect(optIn.cliResult.json()).toEqual(reply);
        expect(optIn.mcpResult).toEqual(reply);
        expect(optIn.sent).toBe(2);
      }
      const optOut = await invoke(["diagnostics=false"]);
      expect(optOut.cliResult.json()).toEqual(unextended);
      expect(optOut.mcpResult).toEqual(unextended);
      expect(optOut.sent).toBe(2);
      status = 422;
      reply = { detail: "Unknown query parameter" };
      const refusal = await invoke(["diagnostics=true"]);
      expect(refusal.cliResult.code).toBe(3);
      expect(refusal.mcpResult).toMatchObject({ error: { status: 422 } });
      expect(refusal.sent).toBe(2);
    }
  } finally { await client.close(); }
});
