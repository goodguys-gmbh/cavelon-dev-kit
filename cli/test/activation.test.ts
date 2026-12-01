import { randomUUID } from "node:crypto";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { COMMANDS } from "../src/commands/index.js";
import type { InStream } from "../src/io.js";
import { createMcpServer } from "../src/mcp.js";
import { startFakeServer, type FakeServer } from "./fake-server.js";
import { askingClient, cli, login, sandbox, type Sandbox } from "./helpers.js";

let server: FakeServer;
let sb: Sandbox;
let tenant: string;

const AGENT = { CLAUDECODE: "1", SHELL: "/bin/sh" };
const activations = () => server.state.requests.filter((r) => r.method === "POST" && r.path.endsWith("/activate"));
const solution = () => server.state.harnesses.find((h) => h.tenant_id === tenant && h.slug === "candidate")!;
const confirmations = () => server.state.requests.filter((r) => r.path === "/api/v1/confirmations");
const replacement = { takes_default_route: true, takes_default_route_from: "previous", takes_default_route_from_name: "Previous" };
const assignment = { takes_default_route: true, takes_default_route_from: null, takes_default_route_from_name: null };
const noRouteChange = { takes_default_route: false, takes_default_route_from: null, takes_default_route_from_name: null };

async function mcpClient() {
  const mcp = createMcpServer({
    stdout: { write: () => true }, stderr: { write: () => true },
    stdin: Readable.from([]) as unknown as InStream, env: sb.env, cwd: sb.home,
    now: () => new Date(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  }, COMMANDS);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = askingClient();
  await mcp.connect(serverSide);
  await client.connect(clientSide);
  return {
    asked: client.asked,
    async call(args: Record<string, unknown>) {
      const result = await client.callTool({ name: "activate", arguments: { harness: "candidate", ...args } });
      return JSON.parse((result.content as Array<{ text: string }>)[0]!.text) as Record<string, any>;
    },
    close: () => client.close(),
  };
}

beforeEach(async () => {
  server = await startFakeServer();
  tenant = server.addTenant("example", "Example");
  sb = sandbox();
  sb.env.SHELL = "/bin/sh";
  sb.env.CAVELON_CONTRACT_TTL_SECONDS = "0";
  await login(sb, server.url, server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant, mayActivate: true }));
  await cli(sb, ["harness", "new", "other"]);
  server.state.harnesses.find((h) => h.tenant_id === tenant && h.slug === "other")!.channel_count = 7;
  await cli(sb, ["harness", "new", "candidate", "--name", "Candidate"]);
  server.state.requests.length = 0;
});

afterEach(async () => {
  sb.cleanup();
  await server.close();
});

describe("activation reach and published route effects", () => {
  const defaults = () => server.state.requests.filter(r => r.method === "POST" && r.path.endsWith("/default"));
  const withhold = async (action: string, mayActivate = true) => {
    await login(sb, server.url, server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant, mayActivate,
      withheldOperations: [{ method: "POST", path: `/api/v1/harnesses/{harness_id}/${action}`, surface: "restricted" }] }));
    server.state.requests.length = 0;
  };

  it.each([true, false])("changes only the default of an active solution with activation withheld (may activate %s)", async mayActivate => {
    solution().status = "active";
    await withhold("activate", mayActivate);
    const query = await cli(sb, ["activate", "--harness", "candidate", "--json"]);
    expect.soft(query.json()).toMatchObject({ activated: false, already_active: true });
    const result = await cli(sb, ["activate", "--harness", "candidate", "--make-default", "--confirm", "--json"]);
    expect.soft(result.json()).toMatchObject({ activated: false, already_active: true, default_route: { changed: true } });
    expect.soft(defaults()).toHaveLength(1);
    expect(activations()).toHaveLength(0);
  });

  it.each(["active", "draft"])("refuses a required default change for a solution in state %s before either mutation", async status => {
    solution().status = status;
    await withhold("default");
    for (const flags of [[], ["--confirm"]]) {
      const result = await cli(sb, ["activate", "--harness", "candidate", "--make-default", "--json", ...flags]);
      expect.soft(result.code).toBe(7);
      expect.soft(result.json()).toMatchObject({ error: { details: { sent: false, operation: "POST /api/v1/harnesses/{harness_id}/default" } } });
    }
    expect.soft(confirmations()).toHaveLength(0);
    expect.soft(defaults()).toHaveLength(0);
    expect(activations()).toHaveLength(0);
  });

  it("permits activation that takes the route without a separate default change", async () => {
    await withhold("default");
    server.state.readinessRouteEffect = assignment;
    const result = await cli(sb, ["activate", "--harness", "candidate", "--make-default", "--confirm", "--json"]);
    expect(result.json()).toMatchObject({ activated: true, default_route: { is_default: true } });
    expect(activations()).toHaveLength(1);
    expect(defaults()).toHaveLength(0);
  });

  it("skips a withheld default change when the target already owns the route", async () => {
    solution().status = "active";
    solution().is_default = true;
    await withhold("default");
    const result = await cli(sb, ["activate", "--harness", "candidate", "--make-default", "--confirm", "--json"]);
    expect(result.json()).toMatchObject({ already_active: true, default_route: { is_default: true } });
    expect(defaults()).toHaveLength(0);
  });

  it("reports an uncertain combined activation and skips a withheld follow-up when the route stays put", async () => {
    await withhold("default");
    server.state.readinessWithoutRouteEffect = true;
    const args = ["activate", "--harness", "candidate", "--make-default"];
    const preview = await cli(sb, args);
    expect(preview.stdout).toContain("this credential cannot send it");
    const result = await cli(sb, [...args, "--confirm", "--json"]);
    expect(result.code).toBe(7);
    expect(result.json()).toMatchObject({ activated: true, default_route: { changed: false, error: { code: "forbidden" } } });
    expect(activations()).toHaveLength(1);
    expect(defaults()).toHaveLength(0);
  });

  it("refuses a standalone withheld default change but permits the already-default query", async () => {
    solution().status = "active";
    await withhold("default");
    const args = ["harness", "default", "candidate", "--confirm", "--json"];
    expect((await cli(sb, args)).code).toBe(7);
    solution().is_default = true;
    expect((await cli(sb, args)).json()).toMatchObject({ already_default: true });
    expect(defaults()).toHaveLength(0);
    expect(confirmations()).toHaveLength(0);
  });

  const refuseCollection = () => {
    server.state.failures.push({ method: "GET", path: /^\/api\/v1\/harnesses$/, status: 403 });
  };
  const writes = () => server.state.requests.filter(r => r.method !== "GET" && r.method !== "HEAD");

  it.each(["unmarked", "unreadable", "partially marked"])("previews possible partial activation before any write with a collection that is %s", async collection => {
    await withhold("default");
    const harness = solution();
    server.state.singleHarnessWithoutDefault = true;
    if (collection === "unreadable") refuseCollection();
    else if (collection === "partially marked") delete harness.is_default;
    else server.state.harnessesWithoutDefault = true;
    const args = ["activate", "--harness", harness.id, "--make-default"];
    const preview = await cli(sb, [...args, "--json"]);
    expect(preview.code).toBe(0);
    expect(preview.json()).toMatchObject({ activated: false, would: "activate", takes_default_route: false,
      default_route: { is_default: null, change_refusal: expect.stringContaining("withheld from this role") },
      warnings: expect.arrayContaining([expect.stringContaining("may become active without becoming the default")]) });
    expect((await cli(sb, args)).stdout).toContain("may become active without becoming the default");
    expect(writes()).toHaveLength(0);
    expect(harness.status).toBe("draft");

    const done = await cli(sb, [...args, "--confirm", "--json"]);
    expect(done.code).toBe(7);
    expect(done.json()).toMatchObject({ activated: true, took_default_route: false,
      default_route: { changed: false, is_default: null, error: { code: "forbidden", details: { sent: false } } } });
    expect(harness.status).toBe("active");
    expect(activations()).toHaveLength(1);
    expect(defaults()).toHaveLength(0);
  });

  it("reports a completed takeover when ownership flags are missing and the collection is unreadable", async () => {
    await withhold("default");
    server.state.singleHarnessWithoutDefault = true;
    server.state.readinessWithoutRouteEffect = true;
    server.state.activationRouteEffect = assignment;
    refuseCollection();
    const result = await cli(sb, ["activate", "--harness", solution().id, "--make-default", "--confirm", "--json"]);
    expect(result.code).toBe(0);
    expect(result.json()).toMatchObject({ activated: true, took_default_route: true, default_route: { is_default: true } });
    expect(activations()).toHaveLength(1);
    expect(defaults()).toHaveLength(0);
  });

  it.each([
    { name: "HTTP 204", status: 204, body: undefined },
    { name: "JSON null", status: 200, body: null },
    { name: "a null entry", status: 200, body: [null] },
    { name: "an unidentified owner", status: 200, body: [{ is_default: true }] },
  ])("retains the completed takeover when the follow-up collection returns $name", async ({ status, body }) => {
    await withhold("default");
    const harness = solution();
    server.state.singleHarnessWithoutDefault = true;
    server.state.harnessesWithoutDefault = true;
    server.state.readinessWithoutRouteEffect = true;
    server.state.activationRouteEffect = assignment;
    let followUpReads = 0;
    server.state.harnessListResponse = () => {
      if (harness.status !== "active") return undefined;
      followUpReads++;
      return { status, body };
    };
    const args = ["activate", "--harness", harness.id, "--make-default", "--json"];
    const preview = await cli(sb, args);
    expect(preview.code).toBe(0);
    expect(preview.json()).toMatchObject({ activated: false, warnings: expect.arrayContaining([expect.stringContaining("may become active without becoming the default")]) });
    expect(writes()).toHaveLength(0);

    const done = await cli(sb, [...args, "--confirm"]);
    expect(followUpReads).toBe(1);
    expect(activations()).toHaveLength(1);
    expect(defaults()).toHaveLength(0);
    expect(done.code).toBe(0);
    expect(done.json()).toMatchObject({ activated: true, took_default_route: true, default_route: { is_default: true, current: { id: harness.id } } });
  });

  it("status reports a known non-owner and withheld change when the current owner is unknown", async () => {
    await withhold("default");
    const harness = solution();
    harness.status = "active";
    harness.is_default = false;
    const other = server.state.harnesses.find(h => h.tenant_id === tenant && h.slug === "other")!;
    delete other.is_default;
    const init = await cli(sb, ["init", "--instance", server.url, "--tenant", tenant, "--harness", harness.slug]);
    expect(init.code).toBe(0);
    const status = await cli(sb, ["status", "--json"]);
    expect(status.code).toBe(0);
    expect.soft(status.json()).toMatchObject({ solution: { state: { default_route: {
      is_default: false, known: false, current: null, change_refusal: expect.stringContaining("withheld from this role"),
    } } } });
    const text = await cli(sb, ["status"]);
    expect(text.stdout).toMatch(/^default route:\s+no: .*unknown.*withheld from this role/m);
  });

  it("refuses a withheld default change when the item rules out ownership and the list is unreadable", async () => {
    await withhold("default");
    const harness = solution();
    harness.status = "active";
    harness.is_default = false;
    refuseCollection();
    const result = await cli(sb, ["activate", "--harness", harness.id, "--make-default", "--confirm", "--json"]);
    expect(result.code).toBe(7);
    expect(result.json()).toMatchObject({ error: { code: "forbidden", details: { sent: false, operation: "POST /api/v1/harnesses/{harness_id}/default" } } });
    expect(writes()).toHaveLength(0);
  });

  it.each(["unmarked", "unreadable"])("recognizes the item as default in both entry points with an %s collection", async collection => {
    await withhold("default");
    const harness = solution();
    harness.status = "active";
    harness.is_default = true;
    if (collection === "unreadable") refuseCollection();
    else server.state.harnessesWithoutDefault = true;
    const activate = await cli(sb, ["activate", "--harness", harness.id, "--make-default", "--confirm", "--json"]);
    expect.soft(activate.code).toBe(0);
    expect.soft(activate.json()).toMatchObject({ already_active: true, default_route: { is_default: true, current: { id: harness.id } } });
    const standalone = await cli(sb, ["harness", "default", harness.id, "--confirm", "--json"]);
    expect.soft(standalone.code).toBe(0);
    expect.soft(standalone.json()).toMatchObject({ changed: false, already_default: true, default_route: { id: harness.id } });
    expect(writes()).toHaveLength(0);
  });

  it("activates from the list count when the single read leaves channel_count null", async () => {
    server.state.singleHarnessWithoutChannelCount = true;
    const result = await cli(sb, ["activate", "--harness", "candidate", "--json"], { env: AGENT });
    expect(result.code, result.stdout + result.stderr).toBe(0);
    expect(result.json()).toMatchObject({ activated: true });
    const readiness = server.state.requests.findIndex((r) => r.path.endsWith("/readiness"));
    const list = server.state.requests.findIndex((r) => r.path === "/api/v1/harnesses");
    const activation = server.state.requests.findIndex((r) => r.path.endsWith("/activate"));
    expect(list).toBeGreaterThan(readiness);
    expect(activation).toBeGreaterThan(list);
    expect(activations()).toHaveLength(1);
    expect(activations()[0]!.body).toEqual({ force: false });
  });

  it("uses a count published on a single read without reading the list before activation", async () => {
    const result = await cli(sb, ["activate", "--harness", String(solution().id), "--json"], { env: AGENT });
    expect(result.json()).toMatchObject({ activated: true, reach: { channels: 0, triggers: [] }, takes_default_route: false, took_default_route: false });
    const activation = server.state.requests.findIndex((r) => r.path.endsWith("/activate"));
    expect(server.state.requests.slice(0, activation).some((r) => r.path === "/api/v1/harnesses")).toBe(false);
    expect(confirmations()).toHaveLength(0);
  });

  it("previews reached solutions using the matching list row's count", async () => {
    server.state.singleHarnessWithoutChannelCount = true;
    solution().channel_count = 2;
    const preview = await cli(sb, ["activate", "--harness", String(solution().id), "--json"], { env: AGENT });
    expect(preview.json()).toMatchObject({ activated: false, reach: { channels: 2 }, needs_person: "terminal", takes_default_route: false });
    expect(activations()).toHaveLength(0);
  });

  it.each(["unreadable", "unsupported", "missing row", "missing count"])("keeps list reach unknown when the list is %s", async (kind) => {
    server.state.singleHarnessWithoutChannelCount = true;
    if (kind === "unreadable") server.state.failures = [{ method: "GET", path: /^\/api\/v1\/harnesses$/, status: 403 }];
    if (kind === "unsupported") server.state.openapiWithout = ["GET /api/v1/harnesses"];
    if (kind === "missing row") server.state.harnessListOmitIds = [String(solution().id)];
    if (kind === "missing count") server.state.harnessListWithoutChannelCount = true;
    const preview = await cli(sb, ["activate", "--harness", "candidate", "--json"], { env: AGENT });
    expect(preview.json()).toMatchObject({ activated: false, reach: { channels: null }, needs_person: "terminal" });
    expect(activations()).toHaveLength(0);
  });

  it.each(["older schema", "omitted response"])("requires a person for an unknown route effect with %s", async (kind) => {
    if (kind === "older schema") server.state.activationRouteFields = false;
    else server.state.readinessWithoutRouteEffect = true;
    const preview = await cli(sb, ["activate", "--harness", "candidate", "--json"], { env: AGENT });
    expect(preview.json()).toMatchObject({ activated: false, reach: { channels: 0, triggers: [] }, takes_default_route: null, needs_person: "terminal" });
    const text = await cli(sb, ["activate", "--harness", "candidate"]);
    expect(text.stdout).toContain("does not say whether activation takes the tenant's default chat and widget route");
    expect(activations()).toHaveLength(0);
    const mcp = await mcpClient();
    try {
      const shown = await mcp.call({});
      const refused = await cli(sb, ["activate", "--harness", "candidate", "--confirm", shown.confirm_token, "--json"], { env: AGENT });
      expect(refused.code).toBe(5);
      expect(refused.json()).toMatchObject({ error: { code: "confirm_needs_person" } });
      expect(confirmations()).toHaveLength(0);
      const done = await mcp.call({ confirm: shown.confirm_token });
      expect(done).toMatchObject({ activated: true, takes_default_route: null, took_default_route: kind === "older schema" ? null : false });
      expect(mcp.asked).toHaveLength(1);
    } finally { await mcp.close(); }
  });

  it("requires a person when an active trigger reaches a solution with no channels or takeover", async () => {
    server.state.lr.triggers.push({ id: randomUUID(), tenant_id: tenant, slug: "nightly", name: "Nightly", harness_id: String(solution().id),
      trigger_type: "schedule", is_active: true, identity: { api_key_id: null, version: 1 }, required_solutions: [], loop: { iterations: 1 } });
    const result = await cli(sb, ["activate", "--harness", "candidate", "--json"], { env: AGENT });
    expect(result.json()).toMatchObject({ activated: false, needs_person: "terminal", takes_default_route: false, reach: { triggers: [{ slug: "nightly" }] } });
    expect(activations()).toHaveLength(0);
  });

  it.each([replacement, assignment])("requires the person's yes for the published route effect %j, preserving the server nonce", async (effect) => {
    server.state.readinessRouteEffect = effect;
    const text = await cli(sb, ["activate", "--harness", "candidate"]);
    expect(text.stdout).toContain(effect.takes_default_route_from ? "would replace Previous (previous)" : "would assign the tenant's unassigned default route");
    expect(text.stdout).toContain("This preview reserves no route state");
    const shown = await cli(sb, ["activate", "--harness", "candidate", "--json"], { env: AGENT });
    expect(shown.json()).toMatchObject({ activated: false, ...effect, needs_person: "terminal" });
    expect(activations()).toHaveLength(0);
    expect(confirmations()).toHaveLength(0);
    const mcp = await mcpClient();
    try {
      const preview = await mcp.call({});
      expect(preview).toMatchObject({ activated: false, ...effect, needs_person: "client", confirm_token: expect.any(String) });
      const refused = await cli(sb, ["activate", "--harness", "candidate", "--confirm", preview.confirm_token, "--json"], { env: AGENT });
      expect(refused.code).toBe(5);
      expect(activations()).toHaveLength(0);
      const done = await mcp.call({ confirm: preview.confirm_token });
      expect(done).toMatchObject({ activated: true, took_default_route: true, took_default_route_from: effect.takes_default_route_from,
        took_default_route_from_name: effect.takes_default_route_from_name, default_route: { is_default: true } });
      expect(mcp.asked).toHaveLength(1);
      expect(confirmations()).toHaveLength(1);
      expect(activations()[0]!.headers["x-cavelon-confirmation"]).toEqual(expect.any(String));
      expect(activations()[0]!.body).toEqual({ force: false });
    } finally { await mcp.close(); }
  });

  it("binds the confirm token to the published preview's route effect", async () => {
    server.state.readinessRouteEffect = replacement;
    const mcp = await mcpClient();
    try {
      const preview = await mcp.call({});
      server.state.readinessRouteEffect = assignment;
      const changed = await mcp.call({ confirm: preview.confirm_token });
      expect(changed).toMatchObject({ activated: false, token_mismatch: true, exit_code: 4, ...assignment });
      expect(mcp.asked).toHaveLength(0);
      expect(activations()).toHaveLength(0);
    } finally { await mcp.close(); }
  });

  it.each([noRouteChange, assignment])("reports the actual effect when route state changes after preview to %j", async (actual) => {
    server.state.readinessRouteEffect = replacement;
    const mcp = await mcpClient();
    try {
      const preview = await mcp.call({});
      server.state.activationRouteEffect = actual;
      const done = await mcp.call({ confirm: preview.confirm_token });
      expect(done).toMatchObject({ activated: true, ...replacement, took_default_route: actual.takes_default_route,
        took_default_route_from: null, took_default_route_from_name: null });
      expect(done.harness).toMatchObject({ took_default_route: actual.takes_default_route });
      expect(mcp.asked).toHaveLength(1);
      expect(activations()).toHaveLength(1);
    } finally { await mcp.close(); }
  });

  it("leaves a new route effect to the server's confirmation check when the preview promised none", async () => {
    server.state.activationRouteEffect = assignment;
    const result = await cli(sb, ["activate", "--harness", "candidate", "--json"], { env: AGENT });
    expect(result.code).toBe(5);
    expect(result.json()).toMatchObject({ error: { code: "confirmation_required" } });
    expect(confirmations()).toHaveLength(0);
    expect(solution().status).toBe("draft");
  });

  it("reports route previews in status text and JSON without reserving or changing state", async () => {
    await cli(sb, ["init", "--instance", server.url, "--tenant", "example", "--harness", "candidate"]);
    server.state.readinessRouteEffect = assignment;
    const status = await cli(sb, ["status", "--json"]);
    expect(status.json()).toMatchObject({ solution: { state: assignment } });
    const text = await cli(sb, ["status"]);
    expect(text.stdout).toContain("would assign the tenant's unassigned default route");
    expect(text.stdout).toContain("This preview reserves no route state");
    expect(solution().status).toBe("draft");
    expect(activations()).toHaveLength(0);
  });

  it("reports success text from the actual route effect", async () => {
    server.state.readinessRouteEffect = replacement;
    server.state.activationRouteEffect = assignment;
    const done = await cli(sb, ["activate", "--harness", "candidate", "--confirm"]);
    expect(done.code, done.stdout + done.stderr).toBe(0);
    expect(done.stdout).toContain("Activation assigned the tenant's unassigned default route to Candidate (candidate)");
    expect(done.stdout).not.toContain("replaced Previous");
  });

  it("refuses agent force activation instead of sending it", async () => {
    const result = await cli(sb, ["activate", "--harness", "candidate", "--force", "--json"], { env: AGENT });
    expect(result.code).toBe(2);
    expect(activations()).toHaveLength(0);
  });
});
