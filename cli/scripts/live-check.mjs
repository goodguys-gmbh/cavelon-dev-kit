// Contributor entry point. The package ships dist/ only.
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL, URL } from "node:url";
import { solutionPaths } from "../dist/file-boundary.js";
import { privateDirs } from "../dist/paths.js";
import { findProject, readEnvFile } from "../dist/project.js";
import { isUuid } from "../dist/session.js";
import { KIT_VERSION } from "../dist/version.js";

const kitRoot = fileURLToPath(new URL("../../", import.meta.url));
const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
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

// Only allowlisted fields cross the subprocess boundary into the issue receipt.
export async function liveCheck({ record, pin, args, cwd, env, invoke, ready }) {
  const receipt = { utc: new Date().toISOString(), target: "Kit shared Test", kit_version: KIT_VERSION, exit_codes: {} };
  try {
    const suite = checkRecord(record, pin, args);
    await checkWorkspace(record, cwd, env);
    const target = ["--instance", record.origin, "--tenant", record.tenantId, "--json"];
    const who = invoke(["whoami", ...target], 30_000);
    receipt.exit_codes.whoami = who.code;
    requireCheck(who.code === 0 && authenticated(who.data, record), "Test identity, permissions or live release could not be verified.");
    receipt.release = record.release;
    requireCheck(await ready(record.origin), "Test readiness failed.");
    const capabilities = invoke(["api", "read_capabilities", ...target], 30_000);
    receipt.exit_codes.capabilities = capabilities.code;
    requireCheck(capabilities.code === 0 && capabilities.data?.instance?.version === record.release &&
      capabilities.data?.features?.operations_api_enabled === true, "Cannot verify the deployed release and operations API.");
    // test run accepts a name as a fallback. Verify the immutable ID belongs to this harness before starting.
    const listing = invoke(["api", "list_suites", "-p", "harness_id=" + record.harnessId, "--limit", "0", ...target], 30_000);
    receipt.exit_codes.list_suites = listing.code;
    requireCheck(listing.code === 0 && Array.isArray(listing.data) &&
      listing.data.some(s => s?.id === suite.id && s.harness_id === record.harnessId && !s.archived_at),
    "Allowlisted suite is missing, archived or outside the fixture harness.");
    receipt.suite = args[0];
    receipt.experience = suite.experience;
    receipt.expected = "One settled suite with passing cases";
    const run = invoke(["test", "run", "--harness", record.harnessId, "--suite", suite.id, "--experience", suite.experience,
      "--idempotency-key", randomUUID(), "--wait", "--timeout", "5m", ...target], 330_000);
    receipt.exit_codes.test_run = run.code;
    const result = run.data?.runs?.[0];
    const op = run.data?.operations?.[0];
    const opId = op?.id ?? result?.operation_id;
    if (typeof opId === "string" && /^op_test_run_[a-f0-9]{32}$/i.test(opId)) receipt.operation_id = opId;
    if (uuid(result?.run_id)) receipt.run_id = result.run_id;
    receipt.passed = count(result?.summary?.passed);
    receipt.failed = count(run.data?.failed_cases);
    const stamp = result?.experience;
    if (stamp) {
      receipt.insights = {
        held: count(stamp.insights), waiting: count(stamp.waiting), stages: count(stamp.handed?.stages),
        handed: count(stamp.handed?.insights), handed_waiting: count(stamp.handed?.waiting),
      };
    }
    requireCheck(run.code === 0 && run.data?.settled === true && run.data.runs?.length === 1 &&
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

function cliEnvironment(cache) {
  const env = { CAVELON_CACHE_DIR: cache, CAVELON_NO_UPDATE_CHECK: "1", CAVELON_AGENT: "1" };
  // The CLI needs the person's normal login store. Do not copy tokens or Node startup hooks.
  for (const key of ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SystemRoot", "PATH", "XDG_CONFIG_HOME",
    "CAVELON_CONFIG_DIR", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "TMPDIR", "TEMP", "TMP"]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return env;
}

async function main() {
  const file = path.join(kitRoot, ".live-check.json");
  await solutionPaths(kitRoot, [file], privateDirs(process.env));
  const record = JSON.parse(await readFile(file, "utf8"));
  const cache = await mkdtemp(path.join(tmpdir(), "cavelon-live-check-"));
  try {
    const env = cliEnvironment(cache);
    const receipt = await liveCheck({
      record, pin: targetPin, args: process.argv.slice(2), cwd: process.cwd(), env: process.env,
      invoke(args, timeout) {
        const child = spawnSync(process.execPath, [cli, ...args], { env, encoding: "utf8", timeout, killSignal: "SIGKILL",
          stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1024 * 1024 });
        let data;
        try { data = JSON.parse(child.stdout); } catch { /* The child may have been interrupted. */ }
        return { code: child.status, data };
      },
      async ready(origin) {
        const response = await globalThis.fetch(origin + "/readyz", { redirect: "error", signal: globalThis.AbortSignal.timeout(10_000) });
        await response.body?.cancel();
        return response.status === 200;
      },
    });
    process.stdout.write(JSON.stringify(receipt, null, 2) + "\n");
    process.exitCode = receipt.result === "passed" ? 0 : 1;
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    await main();
  } catch {
    process.stderr.write("Unable to read .live-check.json, run the check or clean its temporary cache.\n");
    process.exitCode = 1;
  }
}
