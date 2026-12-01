import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startFakeServer } from "./fake-server.js";
import { sandbox } from "./helpers.js";

const script = "../scripts/live-check-core.mjs";
const stores = "../dist/credentials.js";
const { cliEnvironment, openCliSession, liveCheck } = await import(script);
const { setKeyringFactoryForTests, readToken } = await import(stores);
const scripts = fileURLToPath(new URL("../scripts/", import.meta.url));
const origin = "https://fixture.invalid";
const release = "2026.01.01";
const node = promisify(execFile);
let sb: ReturnType<typeof sandbox>;
beforeEach(() => { sb = sandbox(); });
afterEach(() => {
  setKeyringFactoryForTests(undefined);
  vi.unstubAllGlobals();
  sb.cleanup();
});

it("preserves explicit file-only lookups in an empty profile", async () => {
  const getPassword = vi.fn(() => null);
  setKeyringFactoryForTests(() => ({ getPassword }));
  const env = cliEnvironment(sb.env);
  expect(env.CAVELON_CREDENTIAL_STORE).toBe("file");
  expect(await readToken(env, origin, "file")).toBeUndefined();
  expect(getPassword).not.toHaveBeenCalled();
  expect(cliEnvironment({ ...sb.env, CAVELON_CREDENTIAL_STORE: "unknown" })).not.toHaveProperty("CAVELON_CREDENTIAL_STORE");
});

it.each(["saved login rotates", "principal unavailable", "principal changes", "principal ID changes", "suite replaced"])(
  "holds the authenticated client and submits only the checked UUID (%s)", async change => {
    const server = await startFakeServer();
    try {
      const tenantId = server.addTenant("fixture");
      const harnessId = randomUUID();
      const id = randomUUID();
      const row = { id, harness_id: harnessId, name: "smoke", archived_at: null, tenant_id: tenantId };
      server.state.suites.push(row);
      server.state.capsPatch = { instance: { version: release } };
      server.state.features.operations_api_enabled = true;
      server.state.defaultSteps = ["succeeded"];
      const first = server.addToken({ kind: "key", tokenName: "devkit-cli", tenantIds: [tenantId] });
      const next = server.addToken({ kind: "pat", tenantIds: [tenantId] });
      const getPassword = vi.fn().mockReturnValueOnce(first).mockReturnValue(next);
      setKeyringFactoryForTests(() => ({ getPassword }));
      const fetch = globalThis.fetch;
      let listed = false;
      vi.stubGlobal("fetch", async (input: URL | string, init?: RequestInit) => {
        const url = new URL(input);
        expect(url.origin).toBe(origin);
        const response = await fetch(server.url + url.pathname + url.search, init);
        if (listed && change === "principal ID changes" && url.pathname === "/api/v1/meta/principal") {
          const principal = await response.json() as { api_key: { id: string } };
          principal.api_key.id = randomUUID();
          return Response.json(principal);
        }
        if (url.pathname === "/api/v1/test-suites") {
          listed = true;
          if (change === "principal unavailable") server.state.servePrincipal = false;
          if (change === "principal changes") server.state.tokens.get(first)!.tokenName = "another-key";
          if (change === "suite replaced") server.state.suites.splice(0, server.state.suites.length, { ...row, id: randomUUID(), name: id });
        }
        return response;
      });
      const env = { ...sb.env };
      delete env.CAVELON_CREDENTIAL_STORE;
      const io = { cwd: sb.home, env, now: () => new Date(), stdout: {}, stderr: {}, sleep: async () => {} };
      const record = { origin, tenantId, harnessId, release, suites: { smoke: { id, experience: "off" } } };
      const pin = createHash("sha256").update(JSON.stringify([origin, tenantId])).digest("hex");
      const receipt = await liveCheck({ record, pin, args: ["smoke"], cwd: sb.home, env, ready: async () => true,
        connect: (target: object) => openCliSession(io, target) });
      expect(getPassword).toHaveBeenCalledTimes(1);
      expect(server.state.requests.filter(r => r.path === "/api/v1/test-suites")).toHaveLength(1);
      const posts = server.state.requests.filter(r => r.method === "POST");
      if (change.startsWith("principal")) {
        expect(receipt.result).toContain("acting key");
        expect(posts).toHaveLength(0);
      } else {
        expect(posts.map(r => r.path)).toEqual([`/api/v1/test-suites/${id}/runs`]);
      }
      if (change === "saved login rotates") {
        expect(receipt).toMatchObject({ result: "passed", requested_experience: "off", observed_experience: "off", measurement: true });
        expect(server.state.runs.map(r => r.suite_id)).toEqual([id]);
        expect(posts.every(r => r.headers.authorization === "Bearer " + first)).toBe(true);
      } else {
        expect(receipt.result).not.toBe("passed");
        expect(server.state.runs).toHaveLength(0);
      }
    } finally { await server.close(); }
  });

async function checkout() {
  const root = path.join(sb.home, "checkout");
  const dir = path.join(root, "cli", "scripts");
  await mkdir(dir, { recursive: true });
  await symlink(path.resolve(scripts, "../dist"), path.resolve(dir, "../dist"), "junction");
  for (const name of ["live-check.mjs", "live-check-session.mjs", "live-check-core.mjs"]) await copyFile(path.join(scripts, name), path.join(dir, name));
  return { root, dir, entry: path.join(dir, "live-check.mjs") };
}

async function execute(entry: string) {
  try {
    return { ...await node(process.execPath, [entry, "smoke"], { cwd: sb.home, env: { ...sb.env, SystemRoot: process.env.SystemRoot, TMPDIR: sb.home, TMP: sb.home, TEMP: sb.home }, timeout: 15_000 }), code: 0 };
  } catch (error) {
    return error as { code: number; stdout: string; stderr: string };
  }
}

it("returns a nonzero result through direct and linked executable paths without a record", async () => {
  const { dir, entry } = await checkout();
  const linkedDir = path.join(sb.home, "linked");
  await symlink(dir, linkedDir, "junction");
  const paths = [entry, path.join(linkedDir, "live-check.mjs")];
  // File symlinks require a Windows privilege. Directory junctions exercise the same lexical mismatch there.
  if (process.platform !== "win32") {
    const file = path.join(sb.home, "linked.mjs");
    await symlink(entry, file);
    paths.push(file);
  }
  const results = await Promise.all(paths.map(execute));
  for (const result of results) {
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout).result).toContain("target record");
  }
});

it("rejects a real loopback readiness redirect in the executable", async () => {
  const { root, dir, entry } = await checkout();
  const tenantId = randomUUID();
  const readyPaths: string[] = [];
  const http = createServer((req, res) => {
    readyPaths.push(req.url!);
    if (req.url === "/readyz") res.writeHead(302, { location: "/elsewhere" });
    res.end();
  });
  await new Promise<void>(resolve => http.listen(0, "127.0.0.1", resolve));
  try {
    const loopback = "http://127.0.0.1:" + (http.address() as AddressInfo).port;
    const record = { origin, tenantId, release, harnessId: randomUUID(), suites: { smoke: { id: randomUUID(), experience: "off" } } };
    await writeFile(path.join(root, ".live-check.json"), JSON.stringify(record));
    const pin = createHash("sha256").update(JSON.stringify([origin, tenantId])).digest("hex");
    const session = path.join(dir, "live-check-core.mjs");
    const source = await readFile(session, "utf8");
    // Only the disposable checkout recognizes this synthetic pair. Keep the executable's actual readiness options.
    await writeFile(session, 'import "./transport.mjs";\n' + source.replace(/const targetPin = "[a-f0-9]{64}"/, `const targetPin = "${pin}"`));
    await writeFile(path.join(dir, "transport.mjs"), `
      import { setKeyringFactoryForTests } from "../dist/credentials.js";
      setKeyringFactoryForTests(() => ({ getPassword: () => "cbp_only_a_fixture" }));
      const network = globalThis.fetch;
      globalThis.fetch = (input, options) => {
        const url = new URL(input);
        if (url.origin !== ${JSON.stringify(origin)}) throw Error("Unexpected origin");
        if (url.pathname === "/readyz") return network(${JSON.stringify(loopback)} + url.pathname, options);
        if (url.pathname === "/api/v1/meta/principal") return Response.json({
          kind: "api_key", tenant_id: ${JSON.stringify(tenantId)}, mode: "tenant", tenant: {id: ${JSON.stringify(tenantId)}, slug: "fixture", name: "Fixture"},
          api_key: { name: "devkit-cli", scopes: ["admin"] }, permissions: ["playground.use"], needs_a_person: [],
        });
        if (url.pathname === "/api/v1/meta/capabilities") return Response.json({ instance: { version: ${JSON.stringify(release)} }, features: {} });
        return Response.json({}, {status: 404});
      };
    `);
    delete sb.env.CAVELON_CREDENTIAL_STORE;
    const result = await execute(entry);
    expect(result.code).toBe(1);
    expect(result.stdout, result.stderr).not.toBe("");
    const receipt = JSON.parse(result.stdout);
    expect(receipt.exit_codes, receipt.result).toEqual({ whoami: 0 });
    expect(readyPaths).toEqual(["/readyz"]);
  } finally {
    http.closeAllConnections();
    await new Promise<void>(resolve => http.close(() => resolve()));
  }
});
