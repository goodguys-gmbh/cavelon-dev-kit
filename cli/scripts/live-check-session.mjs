// Keep the verified credential inside one CLI context until the waited result is available.
import { createContext } from "../dist/context.js";
import { processIo } from "../dist/io.js";
import { whoami } from "../dist/commands/session.js";
import { testRun } from "../dist/commands/work.js";
import { callStable } from "../dist/invoke.js";
import { readPrincipal } from "../dist/principal.js";
import { asCavelonError } from "../dist/errors.js";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL, URL } from "node:url";
import { solutionPaths } from "../dist/file-boundary.js";
import { privateDirs } from "../dist/paths.js";
import { findProject, readEnvFile } from "../dist/project.js";
import { isUuid } from "../dist/session.js";
import { KIT_VERSION } from "../dist/version.js";

const kitRoot = fileURLToPath(new URL("../../", import.meta.url));
// Pin the owner's exact [origin, tenantId] without publishing the tenant inventory.
const targetPin = "8607aa5758ccdc82bc1b5ec9c8c06c12b37caa12a5b6acb48129c2c49743b21b";
const uuid = value => typeof value === "string" && isUuid(value);
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

class Refusal extends Error {}
function requireCheck(ok, message) {
  if (!ok) throw new Refusal(message);
}

function checkRecord(record, pin, args) {
  const { origin, tenantId, harnessId, release, suites } = record;
  const digest = createHash("sha256").update(JSON.stringify([origin, tenantId])).digest("hex");
  requireCheck(digest === pin && uuid(tenantId) && new URL(origin).origin === origin && origin.startsWith("https://"),
    "The local origin and tenant must match the approved Test target.");
  requireCheck(uuid(harnessId) && typeof release === "string" && /^\d{4}\.\d{1,2}\.\d{1,2}$/.test(release),
    "The maintainer must supply the fixture harness ID and Hub release in .live-check.json.");
  requireCheck(args.length === 1 && /^[a-z][a-z0-9-]{0,39}$/.test(args[0]) && suites && Object.hasOwn(suites, args[0]),
    "Pass one suite alias from the maintainer's allowlist.");
  const suite = suites[args[0]];
  requireCheck(uuid(suite?.id) && ["on", "off", "waiting"].includes(suite.experience), "Invalid allowlisted suite ID or Experience mode.");
  return suite;
}

function checkTargets(map, record, source) {
  function check(value, expected, keys) {
    if (value === undefined) return;
    const refs = value && typeof value === "object" ? keys.filter(k => Object.hasOwn(value, k)).map(k => value[k]) : [value];
    requireCheck(refs.length && refs.every(ref => ref === expected), `Conflicting or unverifiable target in ${source}.`);
  }
  check(map.instance, record.origin, ["url"]);
  check(map.url, record.origin, []);
  check(map.tenant, record.tenantId, ["slug", "id"]);
  check(map.harness, record.harnessId, ["slug", "id"]);
}

async function checkWorkspace(record, cwd, env) {
  checkTargets({ instance: env.CAVELON_URL, tenant: env.CAVELON_TENANT }, record, "CAVELON_URL or CAVELON_TENANT");
  const excluded = privateDirs(env);
  const project = await findProject(cwd, excluded);
  if (project) checkTargets(project.raw, record, "cavelon.yaml");
  const root = project?.root ?? cwd;
  const dir = path.join(root, "env");
  await solutionPaths(root, [dir], excluded);
  let entries;
  try {
    entries = await readdir(dir);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  await Promise.all(entries.filter(name => name.endsWith(".yaml")).map(async entry => {
    const file = await readEnvFile({ root }, entry.slice(0, -5), excluded);
    checkTargets(file.raw, record, "env/*.yaml");
  }));
}

function authenticated(identity, record) {
  const { instance, tenant, credential } = identity ?? {};
  return instance?.url === record.origin && instance.version === record.release && !instance.version_cached_at &&
    tenant?.id === record.tenantId && tenant.mode === "tenant" &&
    credential?.published === true && credential.source === "login" && credential.kind === "api_key" && credential.name === "devkit-cli" &&
    Array.isArray(credential.scopes) && credential.scopes.length === 1 && credential.scopes[0] === "admin" &&
    Array.isArray(credential.permissions) && credential.permissions.includes("playground.use");
}

// Keep credential resolution inside the CLI context. Every operation shares its memoized client.
export function openCliSession(io, target) {
  const ctx = createContext(io, { ...target, json: true });
  let verifiedKeyId;
  return {
    async identify() {
      const identity = await whoami.run(ctx, { positionals: {}, options: {} });
      verifiedKeyId = identity.apiKeyId;
      return identity;
    },
    capabilities: async () => (await ctx.contracts()).liveCapabilities(),
    suites: harnessId => callStable(ctx, "GET", "/api/v1/test-suites", "test suites", { query: { harness_id: harnessId } }),
    async principal() {
      const principal = await readPrincipal(await ctx.client(), { sendTenant: false });
      return uuid(verifiedKeyId) && principal?.api_key?.id === verifiedKeyId ? principal : undefined;
    },
    start: (approved, experience) => testRun.run(ctx, {
      positionals: {}, options: { experience, wait: true, timeout: "5m", "idempotency-key": randomUUID() },
    }, approved),
  };
}

async function readiness(origin) {
  const response = await globalThis.fetch(origin + "/readyz", { redirect: "error", signal: globalThis.AbortSignal.timeout(10_000) });
  await response.body?.cancel();
  return response.status === 200;
}

export async function liveCheck({ record, pin, args, cwd, env, connect, ready = readiness }) {
  const receipt = { utc: new Date().toISOString(), target: "Kit shared Test", kit_version: KIT_VERSION, exit_codes: {} };
  // A thrown CLI error has an exit code too. Its diagnostic can contain private text.
  async function step(name, perform) {
    try {
      const result = await perform();
      receipt.exit_codes[name] = (name === "whoami" || name === "test_run") && Number.isInteger(result?.exitCode)
        ? result.exitCode : 0;
      return result;
    } catch (error) {
      receipt.exit_codes[name] = asCavelonError(error).exitCode;
      throw new Refusal(`Test ${name} failed.`);
    }
  }
  try {
    const suite = checkRecord(record, pin, args);
    await checkWorkspace(record, cwd, env);
    const session = connect({ instance: record.origin, tenant: record.tenantId });
    const who = await step("whoami", session.identify);
    requireCheck(receipt.exit_codes.whoami === 0 && authenticated(who.data, record), "Test identity, permissions or live release could not be verified.");
    receipt.release = record.release;
    requireCheck(await ready(record.origin), "Test readiness failed.");
    const caps = await step("capabilities", session.capabilities);
    requireCheck(caps?.instance?.version === record.release && caps.features?.operations_api_enabled === true,
      "Cannot verify the deployed release and operations API.");
    const listing = await step("list_suites", () => session.suites(record.harnessId));
    requireCheck(Array.isArray(listing) && listing.some(s => s?.id === suite.id && s.harness_id === record.harnessId && !s.archived_at),
      "Allowlisted suite is missing, archived or outside the fixture harness.");
    // API keys act in their own tenant. Demand the server's current principal without a tenant header or a local fallback.
    const principal = await step("principal", session.principal);
    const key = principal?.api_key;
    requireCheck(principal?.kind === "api_key" && principal.mode === "tenant" && principal.tenant_id === record.tenantId &&
      key?.name === who.data.credential.name && Array.isArray(key.scopes) && key.scopes.length === 1 && key.scopes[0] === "admin" &&
      Array.isArray(principal.permissions) && principal.permissions.includes("playground.use"),
      "Could not verify the acting key and tenant before starting the suite.");
    receipt.suite = args[0];
    receipt.requested_experience = suite.experience;
    receipt.expected = "One settled suite with passing cases";
    const run = await step("test_run", () => session.start({ id: suite.id, harness_id: record.harnessId }, suite.experience));
    const result = run.data?.runs?.[0];
    const op = run.data?.operations?.[0];
    const opId = op?.id ?? result?.operation_id;
    if (typeof opId === "string" && /^op_test_run_[a-f0-9]{32}$/i.test(opId)) receipt.operation_id = opId;
    if (uuid(result?.run_id)) receipt.run_id = result.run_id;
    receipt.passed = count(result?.summary?.passed);
    receipt.failed = count(run.data?.failed_cases);
    const stamp = result?.experience;
    receipt.measurement = typeof run.data?.measurement === "boolean" ? run.data.measurement : null;
    receipt.observed_experience = ["off", "waiting", "on"].includes(stamp?.measured) ? stamp.measured : null;
    if (stamp) {
      receipt.insights = {
        held: count(stamp.insights), waiting: count(stamp.waiting), stages: count(stamp.handed?.stages),
        handed: count(stamp.handed?.insights), handed_waiting: count(stamp.handed?.waiting),
      };
    }
    requireCheck(receipt.exit_codes.test_run === 0 && run.data?.settled === true && run.data.runs?.length === 1 &&
      run.data.operations?.length === 1 && op?.status === "succeeded" && receipt.operation_id &&
      result?.status === "completed" && receipt.run_id && receipt.passed > 0 && receipt.failed === 0,
    "Suite did not produce a verified passing result. Check existing run history before another start.");
    receipt.result = "passed";
  } catch (error) {
    // YAML, CLI and network errors can contain private text.
    receipt.result = error instanceof Refusal ? error.message : "Could not read the target, fixture, CLI result or Test readiness.";
  }
  return receipt;
}

export function cliEnvironment(source) {
  const env = { CAVELON_NO_UPDATE_CHECK: "1", CAVELON_AGENT: "1" };
  for (const key of ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SystemRoot", "PATH", "XDG_CONFIG_HOME", "XDG_CACHE_HOME",
    "CAVELON_CONFIG_DIR", "CAVELON_CACHE_DIR", "CAVELON_URL", "CAVELON_TENANT", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"]) {
    if (source[key] !== undefined) env[key] = source[key];
  }
  if (source.CAVELON_CREDENTIAL_STORE === "file") env.CAVELON_CREDENTIAL_STORE = "file";
  return env;
}

async function main() {
  const file = path.join(kitRoot, ".live-check.json");
  await solutionPaths(kitRoot, [file], privateDirs(process.env));
  const record = JSON.parse(await readFile(file, "utf8"));
  const cache = await mkdtemp(path.join(tmpdir(), "contracts-"));
  try {
    const io = { ...processIo(), env: { ...cliEnvironment(process.env), CAVELON_CACHE_DIR: cache } };
    const receipt = await liveCheck({
      record, pin: targetPin, args: process.argv.slice(2), cwd: io.cwd, env: process.env,
      connect: target => openCliSession(io, target),
    });
    process.stdout.write(JSON.stringify(receipt, null, 2) + "\n");
    process.exitCode = receipt.result === "passed" ? 0 : 1;
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(await realpath(process.argv[1])).href === import.meta.url) {
  try {
    await main();
  } catch {
    process.stderr.write("Unable to read .live-check.json, run the check or clean its temporary cache.\n");
    process.exitCode = 1;
  }
}
