import { parseJson, stringifyJson } from "../integer-json.js";
import { capacityNotes, type CapacityNote } from "../capacity.js";
import { stringOption, parseDuration, type CommandSpec, type Context } from "../command.js";
import { CavelonError, ExitCode, usageError } from "../errors.js";
import { combinedExitCode, describe, exitCodeFor, getOperation, TERMINAL, waitFor, type Operation } from "../operations.js";
import { failureLines, readOperationTestResult, readResultDetails, unknownLine, type TestRunState } from "../results.js";
import { cavelonCommand } from "../printed.js";
import { readEvents } from "../sse.js";

/** Long-running work: bounded waits that resume, and a live stream. */

export const DEFAULT_WAIT = "90s";
/** An MCP tool that starts work never blocks; it returns the state at once. */
const MCP_TIMEOUT_MS = 0;
/**
 * Leave room for the final five-second round below the minute after which
 * MCP clients commonly give up on a request.
 */
export const MCP_MAX_WAIT_MS = 50_000;

export const TIMEOUT_OPTION = {
  type: "string" as const,
  value: "<duration>",
  description: `Stop waiting after this long (90s, 5m; default ${DEFAULT_WAIT}). The work goes on; run wait again to resume.`,
};

export function timeoutMs(ctx: Context, raw: string | undefined, fallback = DEFAULT_WAIT): number {
  if (ctx.mode === "mcp") return MCP_TIMEOUT_MS;
  return parseDuration(raw ?? fallback);
}

function intervalMs(ctx: Context): number {
  const fromEnv = Number(ctx.io.env.CAVELON_POLL_INTERVAL_MS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : 1000;
}

/**
 * How long `wait` waits. As the MCP tool `operation_status` it returns the
 * state at once unless given a timeout, and waits at most MCP_MAX_WAIT_MS.
 */
function waitTimeoutMs(ctx: Context, raw: string | undefined): number {
  if (ctx.mode !== "mcp") return parseDuration(raw ?? DEFAULT_WAIT);
  if (raw === undefined || raw === "") return 0;
  const asked = parseDuration(raw);
  if (asked > MCP_MAX_WAIT_MS) {
    ctx.warn(`operation_status waits at most ${MCP_MAX_WAIT_MS / 1000} s, not ${raw}; call it again to keep waiting.`);
    return MCP_MAX_WAIT_MS;
  }
  return asked;
}

/** Wait for operations and shape the answer every waiting command prints. */
export async function waitAndReport(ctx: Context, ids: string[], timeout: number, starts?: ReadonlyMap<string, TestRunState>, includeFailureTrace = true) {
  const client = await ctx.client();
  const progress = !ctx.json && ctx.io.stderr.isTTY && ctx.mode === "cli";
  const note = capacityNotes(ctx, client);
  const { operations, notes, pending, timedOut, waitedMs } = await waitFor(ctx, client, ids, {
    timeoutMs: timeout,
    intervalMs: intervalMs(ctx),
    inspect: async op => ({ test_result: await readOperationTestResult(ctx, op, starts?.get(op.id)) }),
    details: async (op, report, deadline) => {
      Object.assign(report, await note(op));
      if (report.test_result) await readResultDetails(ctx, report.test_result, deadline, !!starts);
    },
    onChange: progress ? (op) => ctx.io.stderr.write(`${ctx.style.dim(describe(op).split("\n")[0]!)}\n`) : undefined,
  });
  const resume = cavelonCommand("wait", ...pending);
  const exitCode = combinedExitCode(operations, notes) || (pending.length ? ExitCode.timeout : ExitCode.ok);
  const waits = notes.flatMap((n, i) => (n?.capacity_wait ? [{ operation_id: operations[i]!.id, ...n.capacity_wait }] : []));
  const refusals = notes.flatMap((n, i) => (n?.capacity_refusal ? [{ operation_id: operations[i]!.id, ...n.capacity_refusal }] : []));
  const failedResults = notes.flatMap((n, i) => (n.test_result?.failures ?? []).map((failure) => ({ operation_id: operations[i]!.id, ...failure })));
  const unknownResults = notes.flatMap((n, i) => n.test_result?.unknown ? [{ operation_id: operations[i]!.id, ...n.test_result.unknown }] : []);
  const data = {
    operations,
    settled: pending.length === 0,
    timed_out: timedOut,
    timeout_ms: timeout,
    waited_ms: waitedMs,
    ...(pending.length ? { pending, resume } : {}),
    ...(waits.length ? { capacity_waits: waits } : {}),
    ...(refusals.length ? { capacity_refusals: refusals } : {}),
    ...(failedResults.length ? { failed_results: failedResults } : {}),
    ...(unknownResults.length ? { unknown_results: unknownResults } : {}),
  };
  const lines = operations.map((op, i) => describe(op, notes[i], includeFailureTrace));
  // `body` leaves out the resume line, for a caller that ends its own output with one.
  const body = lines.join("\n");
  const checksPending = operations.length < ids.length || unknownResults.some(r => r.exit_code === ExitCode.timeout);
  const why = checksPending ? "Checks pending" : waits.length === pending.length ? "Waiting for run capacity" : "Still running";
  if (pending.length) {
    lines.push(
      timeout === 0 ? `${why}. Wait with: ${resume}` : `${why} after the timeout; resume with: ${resume}`,
    );
  }
  const testResults = new Map(operations.map((op, i) => [op.id, notes[i]?.test_result]));
  return { data, text: lines.join("\n"), exitCode, body, pending, why, checksPending, testResults, ...(unknownResults.length && { isError: true as const }) };
}

export const wait: CommandSpec = {
  name: "wait",
  summary: "Wait until operations finish, need a person, or the timeout passes.",
  description:
    "Exit 0 when all succeeded, 1 when one failed or was cancelled, 5 when one needs a person,\n" +
    "6 when work or checks remain pending. A positive timeout limits polling for all IDs together.\n" +
    "Then one final round checks open IDs, up to five at once, with up to 5 s extra shared across all IDs.\n" +
    "Optional details use time left after all verdict checks. --timeout 0 reads each state once.\n" +
    "A test run with failed cases counts as failed. Case details appear when available. A failed pass exits 1\n" +
    "even while the batch is running. The resume command includes pending and unchecked IDs.\n" +
    "An unreadable linked test verdict appears in unknown_results and exits with the read error code.\n" +
    "Missing verdicts and contradictory evidence of success also appear there and exit 1.\n" +
    "The latest valid verdict for each pass counts. A rounded pass rate cannot erase a known failure.\n" +
    "waited_ms includes the final round. A second `wait` resumes. As the MCP tool operation_status it\n" +
    `returns the state at once unless given a timeout, and waits at most ${MCP_MAX_WAIT_MS / 1000} s plus the final round.`,
  readOnly: true,
  idempotent: true,
  mcpTool: "operation_status",
  operations: ["GET /api/v1/operations/{operation_id}"],
  positionals: [{ name: "operation", description: "Operation ids (op_…).", required: true, variadic: true }],
  options: {
    timeout: {
      ...TIMEOUT_OPTION,
      description:
        `Stop waiting after this long (90s, 5m; default ${DEFAULT_WAIT}). The work goes on; run wait again to resume. ` +
        `MCP checks once by default and caps the timeout at ${MCP_MAX_WAIT_MS / 1000}s. Allow up to 5s extra for the final check.`,
    },
  },
  examples: ["cavelon wait op_test_run_0f…", "cavelon wait op_a op_b --timeout 5m --json"],
  async run(ctx, input) {
    const ids = (input.positionals.operation as string[]).filter(Boolean);
    return waitAndReport(ctx, [...new Set(ids)], waitTimeoutMs(ctx, stringOption(input, "timeout")));
  },
};

interface EndFrame {
  type: "end";
  reason: "terminal" | "lifetime" | "gone" | "error";
}

interface OperationFrame {
  type: "operation";
  operation?: Operation;
  [key: string]: unknown;
}

export const watch: CommandSpec = {
  name: "watch",
  mcpInstead: "wait",
  summary: "Stream an operation's changes until it ends (server-sent events).",
  description: "Prints one line per change (one JSON object per line with --json). A needs_action state is shown and the stream goes on. " +
    "An unreadable test verdict ends the stream with an unknown result and the read error code. " +
    "A succeeded batch missing a planned verdict ends with an unknown result and exits 1.",
  readOnly: true,
  idempotent: true,
  mcpTool: false,
  positionals: [{ name: "operation", description: "Operation id (op_…).", required: true }],
  options: {
    timeout: { ...TIMEOUT_OPTION, description: "Stop watching after this long (default 10m)." },
  },
  async run(ctx, input) {
    const id = (input.positionals.operation as string | undefined)!;
    if (!id) throw usageError("Missing <operation>.");
    const client = await ctx.client();
    const deadline = Date.now() + timeoutMs(ctx, stringOption(input, "timeout"), "10m");
    const note = capacityNotes(ctx, client);
    const emit = async (op: Operation) => {
      const extra: CapacityNote | undefined = await note(op);
      if (ctx.json) ctx.io.stdout.write(`${stringifyJson({ type: "operation", operation: op, ...extra })}\n`);
      else ctx.io.stdout.write(`${describe(op, extra)}\n`);
    };
    let last: Operation | undefined;
    let fallback = false;
    let failures = 0;
    while (Date.now() < deadline) {
      if (failures > 0) {
        // A dropped or empty stream: back off before reconnecting, and give up after a few in a row.
        if (failures > 5) {
          throw new CavelonError(ExitCode.server, {
            code: "stream_error",
            message: `The event stream of ${id} kept dropping.`,
            hint: `\`${cavelonCommand("wait", id)}\` polls instead.`,
          });
        }
        await ctx.io.sleep(Math.min(1000 * 2 ** (failures - 1), 10_000, Math.max(0, deadline - Date.now())));
        if (Date.now() >= deadline) break;
      }
      if (fallback) {
        const op = await getOperation(client, id);
        if (!last || last.status !== op.status || last.progress?.current !== op.progress?.current) await emit(op);
        last = op;
        if (TERMINAL.has(op.status)) break;
        await ctx.io.sleep(Math.min(intervalMs(ctx) * 2, Math.max(0, deadline - Date.now())));
        continue;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(0, deadline - Date.now()));
      let reason: EndFrame["reason"] | undefined;
      let changes = 0;
      try {
        const response = await client.fetchRaw("GET", `/api/v1/operations/${encodeURIComponent(id)}/events`, {
          accept: "text/event-stream",
          signal: controller.signal,
        });
        if (response.status === 404 || response.status === 406 || !response.body) {
          await response.body?.cancel();
          // No stream for this id or instance: read the state, then poll.
          last = await getOperation(client, id);
          await emit(last);
          if (TERMINAL.has(last.status)) break;
          fallback = true;
          continue;
        }
        if (!response.ok) {
          throw await client.refusal(response.status, await response.text(), `GET /api/v1/operations/${id}/events`);
        }
        for await (const event of readEvents(response.body)) {
          let frame: OperationFrame | EndFrame;
          try {
            frame = parseJson(event.data) as OperationFrame | EndFrame;
          } catch {
            continue;
          }
          if (frame.type === "end") {
            reason = frame.reason;
            break;
          }
          const op = (frame.operation ?? (frame as unknown as Operation)) as Operation;
          if (op?.id) {
            last = op;
            changes++;
            await emit(op);
          }
        }
      } catch (error) {
        if (controller.signal.aborted) break;
        // An answer from the instance (401, 500, …) is final; a broken connection is not.
        if (error instanceof CavelonError && error.status !== undefined) throw error;
        failures++;
        continue;
      } finally {
        clearTimeout(timer);
      }
      if (reason === "terminal" || (last && TERMINAL.has(last.status))) break;
      if (reason === "gone") {
        throw new CavelonError(ExitCode.failure, { code: "operation_gone", message: `Operation ${id} no longer exists.` });
      }
      if (reason === "error") {
        throw new CavelonError(ExitCode.server, { code: "stream_error", message: `The instance ended the stream of ${id} with an error.` });
      }
      // "lifetime" (or a stream that ended early): reconnect and keep watching.
      failures = reason === "lifetime" && changes > 0 ? 0 : failures + 1;
    }
    const streamed = !!last;
    if (!last) last = await getOperation(client, id);
    const settled = TERMINAL.has(last.status);
    // A terminal pass can fail before the batch operation finishes.
    const result = await readOperationTestResult(ctx, last);
    if (result) await readResultDetails(ctx, result);
    if (!streamed && result?.unknown) await emit(last);
    for (const failure of result?.failures ?? []) {
      if (ctx.json) ctx.io.stdout.write(`${stringifyJson({ type: "result", operation_id: id, result_failure: failure })}\n`);
      else ctx.io.stdout.write(`${failureLines(failure)}\n`);
    }
    if (result?.unknown) {
      const line = ctx.json ? stringifyJson({ type: "result", operation_id: id, ...result.unknown }) : unknownLine(result.unknown);
      ctx.io.stdout.write(`${line}\n`);
    }
    if (!settled) {
      const wait = (await note(last))?.capacity_wait;
      ctx.io.stderr.write(`Stopped watching; ${id} is still ${last.status}. Resume: ${cavelonCommand("watch", id)}\n${wait ? `  ${wait.note}\n` : ""}`);
    }
    // Lines were streamed already; print nothing more.
    return { data: undefined, text: "", exitCode: exitCodeFor(last, { test_result: result }) };
  },
};
