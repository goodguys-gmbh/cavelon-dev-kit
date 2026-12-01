import { runSession } from "./live-check-core.mjs";

try {
  await runSession();
} catch {
  process.stdout.write(JSON.stringify({ result: "Could not read the target record, open the private cache or clean it up." }) + "\n");
  process.exitCode = 1;
}
