// Contributor entry point. The package ships dist/ only.
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, URL } from "node:url";
import { cliEnvironment } from "./live-check-session.mjs";

const session = fileURLToPath(new URL("./live-check-session.mjs", import.meta.url));
const scratch = await mkdtemp(path.join(tmpdir(), "cavelon-live-check-"));
try {
  // Bound the entire session, including native store lookup, and remove its cache even if the child timed out.
  const child = spawnSync(process.execPath, [session, ...process.argv.slice(2)], {
    env: { ...cliEnvironment(process.env), TMPDIR: scratch, TMP: scratch, TEMP: scratch },
    stdio: ["ignore", "pipe", "ignore"], encoding: "utf8", timeout: 430_000, killSignal: "SIGKILL", maxBuffer: 16_384,
  });
  const receipt = JSON.parse(child.stdout);
  process.stdout.write(JSON.stringify(receipt, null, 2) + "\n");
  process.exitCode = child.status === 0 && receipt.result === "passed" ? 0 : 1;
} catch {
  process.stderr.write("The live check did not produce a receipt. Check the target record, CLI build and session timeout.\n");
  process.exitCode = 1;
} finally {
  await rm(scratch, { recursive: true, force: true });
}
