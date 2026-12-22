import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { COMMANDS } from "../src/commands/index.js";
import type { InStream } from "../src/io.js";
import { createMcpServer } from "../src/mcp.js";
import { startFakeServer, type FakeServer } from "./fake-server.js";
import { askingClient, cli, login, sandbox, type Sandbox } from "./helpers.js";

const route = "/api/v1/variables/{name}";
const name = "region";
const args = ["variables", "set", name, "new", "--json"];

describe.each(["CLI", "MCP"])("variable preconditions through %s", (surface) => {
  let server: FakeServer;
  let sb: Sandbox;
  let tenant: string;
  let client: ReturnType<typeof askingClient> | undefined;
  let revision: number;
  let supported: boolean;

  beforeEach(async () => {
    server = await startFakeServer();
    sb = sandbox();
    sb.env.CAVELON_SHELL = "posix";
    revision = 1;
    supported = true;
    // Keep both fixture variants independent of the bundled snapshot's release.
    server.state.openapiEdit = (doc) => {
      const put = doc.paths[route].put;
      put.parameters = put.parameters.filter((p: { in: string }) => p.in !== "header");
      delete put.responses["412"];
      if (!supported) return;
      put.parameters.push(
        { name: "if-none-match", in: "header", schema: { type: "string" } },
        { name: "if-match", in: "header", schema: { type: "string" } },
      );
      put.responses["412"] = { description: "Variable precondition failed" };
    };
    server.state.variableEtag = () => `"revision-${revision}"`;
    tenant = server.addTenant("team", "Team");
    await login(sb, server.url, server.addToken({ kind: "pat", tenantIds: [tenant], defaultTenant: tenant }));
    if (surface === "MCP") {
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await createMcpServer({
        stdout: { write: () => true }, stderr: { write: () => true },
        stdin: Readable.from([]) as unknown as InStream, env: sb.env, cwd: sb.home,
        now: () => new Date(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      }, COMMANDS).connect(serverSide);
      client = askingClient();
      await client.connect(clientSide);
    }
  });

  afterEach(async () => {
    await client?.close();
    client = undefined;
    sb.cleanup();
    await server.close();
  });

  async function set(confirm?: string) {
    if (client) {
      const result = await client.callTool({ name: "variables_set", arguments: { name, value: "new", confirm } });
      const data = JSON.parse((result.content as Array<{ text: string }>)[0]!.text);
      return { data, code: data.error?.exit_code ?? data.exit_code ?? 0, isError: result.isError };
    }
    const result = await cli(sb, [...args, ...(confirm ? ["--confirm", confirm] : [])]);
    return { data: result.json<Record<string, any>>(), code: result.code };
  }

  async function preview() {
    const shown = await set();
    expect(shown.data).toMatchObject({ would: "replace", changed: false });
    const token = client ? shown.data.confirm_token : shown.data.next_command.match(/--confirm ([0-9a-f]{12})/)?.[1];
    expect(token).toMatch(/^[0-9a-f]{12}$/);
    return token as string;
  }

  const writes = () => server.state.requests.filter((r) => r.method === "PUT" && r.path === `/api/v1/variables/${name}`);
  const current = () => server.state.values.get(tenant)!.variables;

  async function seed() {
    expect((await cli(sb, ["variables", "set", name, "original"])).code).toBe(0);
    server.state.requests.length = 0;
  }

  async function expectConflict(header: Record<string, string>, confirm?: string) {
    const refused = await set(confirm);
    expect(refused.code).toBe(4);
    if (client) expect(refused.isError).toBe(true);
    expect(refused.data).toMatchObject({ error: {
      code: "precondition_failed", status: 412, exit_code: 4,
      message: expect.stringMatching(/changed.*nothing was changed/i),
      hint: expect.stringMatching(/preview/i),
    } });
    expect(JSON.stringify(refused.data)).not.toContain("concurrent");
    expect(current().get(name)).toBe("concurrent");
    expect(writes().map((r) => r.headers)).toEqual([expect.objectContaining(header)]);
  }

  it("does not overwrite a concurrent creation", async () => {
    server.state.beforeVariablePut = (variables) => variables.set(name, "concurrent");
    await expectConflict({ "if-none-match": "*" });
  });

  it("refuses a stale ETag after confirmation with no second write", async () => {
    await seed();
    server.state.beforeVariablePut = (variables) => {
      variables.set(name, "concurrent");
      revision++;
    };
    await expectConflict({ "if-match": '"revision-1"' }, await preview());
  });

  it.each(["value", "ETag"])("refuses a confirmation after the previewed %s changes", async (changed) => {
    await seed();
    const token = await preview();
    if (changed === "value") current().set(name, "concurrent");
    revision++;
    const refused = await set(token);
    expect(refused.code).toBe(4);
    expect(refused.data).toMatchObject({ token_mismatch: true });
    expect(current().get(name)).toBe(changed === "value" ? "concurrent" : "original");
    expect(writes()).toHaveLength(0);
    expect(client?.asked ?? []).toHaveLength(0);
  });

  it("uses the published headers for a successful create and replacement", async () => {
    await seed();
    expect((await set(await preview())).data).toMatchObject({ name, value: "new", created: false, changed: true });
    expect(current().get(name)).toBe("new");
    expect(writes().map((r) => [r.headers["if-none-match"], r.headers["if-match"]])).toEqual([[undefined, '"revision-1"']]);
    current().delete(name);
    expect((await set()).data).toMatchObject({ name, created: true, changed: true });
    expect(writes().at(-1)?.headers["if-none-match"]).toBe("*");
  });

  it("leaves writes unconditional on an older instance", async () => {
    // Login may have cached the previous deployment's OpenAPI.
    supported = false;
    delete server.state.variableEtag;
    await seed();
    expect((await set(await preview())).data).toMatchObject({ name, value: "new", created: false, changed: true });
    current().delete(name);
    expect((await set()).data).toMatchObject({ name, created: true, changed: true });
    expect(writes().map((r) => [r.headers["if-none-match"], r.headers["if-match"]])).toEqual([[undefined, undefined], [undefined, undefined]]);
  });

  it.each([undefined, "*", 'W/"weak"'])("does not write with a missing or invalid ETag (%s)", async (etag) => {
    await seed();
    server.state.variableEtag = () => etag;
    const refused = await set();
    expect(refused.data).toMatchObject({ error: { code: "variable_etag_missing", message: expect.stringMatching(/ETag.*nothing was changed/i) } });
    expect(writes()).toHaveLength(0);
  });

  it.runIf(surface === "CLI")("does not treat a bare --confirm as an approved replacement or creation", async () => {
    await seed();
    const token = await preview();
    expect((await cli(sb, [...args, "--confirm"])).json()).toMatchObject({ token_required: true });
    expect(writes()).toHaveLength(0);
    current().delete(name);
    for (const confirm of [["--confirm"], ["--confirm", token]]) {
      const refused = await cli(sb, [...args, ...confirm]);
      expect(refused.code).toBe(4);
      expect(refused.json()).toMatchObject({ error: { code: "token_mismatch" } });
    }
    expect(writes()).toHaveLength(0);
  });

  it.runIf(surface === "CLI")("hands off the exact token when the person must supply stdin again", async () => {
    await seed();
    const streamed = ["variables", "set", name, "--stdin", "--json"];
    const stdin = "new\n";
    const result = await cli(sb, streamed, { stdin, env: { CAVELON_AGENT: "1" } });
    const { confirmation_hint } = result.json<{ confirmation_hint: string }>();
    const token = confirmation_hint.match(/--confirm ([0-9a-f]{12})/)?.[1];
    expect(token).toMatch(/^[0-9a-f]{12}$/);
    expect((await cli(sb, [...streamed, "--confirm", token!], { stdin })).json()).toMatchObject({ changed: true });
    expect(writes().at(-1)?.headers["if-match"]).toBe('"revision-1"');
  });
});
