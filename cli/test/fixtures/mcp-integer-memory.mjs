import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import process from "node:process";
import { Readable } from "node:stream";
import { setImmediate } from "node:timers/promises";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { COMMANDS } from "../../dist/commands/index.js";
import { createMcpServer } from "../../dist/mcp.js";

// Track only the request validator and its rejected data, without retaining either.
const validators = [];
const rejected = [];
const compile = Ajv2020.prototype.compile;
Ajv2020.prototype.compile = function (schema, ...args) {
  const validate = compile.call(this, schema, ...args);
  if (!schema.$ref?.endsWith("/DatabaseQueryTestRunRequest")) return validate;
  validators.push(new WeakRef(validate));
  return new Proxy(validate, {
    apply(check, context, args) {
      const ok = Reflect.apply(check, context, args);
      if (!ok) rejected.push(new WeakRef(args[0]));
      return ok;
    },
  });
};

const server = createMcpServer({
  cwd: process.env.HOME, env: process.env, stdin: Readable.from([]), stdout: process.stdout, stderr: process.stderr,
  now: () => new Date(), sleep: async () => {},
}, COMMANDS);
const client = new Client({ name: "test", version: "0" });
const [a, b] = InMemoryTransport.createLinkedPair();
await server.connect(b);
await client.connect(a);
const params = ["query_id=" + randomUUID()];
async function preview(body) {
  const result = await client.callTool({ name: "api", arguments: { operation: "test_run_database_query", params, body } });
  return result.content[0].text;
}

try {
  const id = "1234567890123456789";
  for (let i = 0; i < 100; ++i) {
    const text = await preview(`{"values":{"order_no":${id}}}`);
    assert(text.includes(id) && text.includes('"sent":false'), text.slice(0, 360));
  }
  for (const n of [id, "25", id, "25"]) {
    const failure = await preview(`{"values":{"order_no":${n}},"extra":"${"x".repeat(10000)}"}`);
    assert(failure.includes('"exit_code":3'));
  }
  assert.equal(rejected.length, 4);
  // A weak reference stays alive until at least the end of the current turn.
  await setImmediate();
  globalThis.gc();
  await setImmediate();
  globalThis.gc();
  const live = validators.map(ref => ref.deref()).filter(Boolean);
  assert(live.length <= 1, `${live.length} request validators are still reachable`);
  assert.equal(rejected.filter(ref => ref.deref()).length, 0);
  for (const check of live) assert.equal(check.errors, null);
} finally {
  await client.close();
  await server.close();
}
