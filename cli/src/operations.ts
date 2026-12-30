import type { Context } from "./command.js";
import { CavelonError, ExitCode, type ExitCodeValue } from "./errors.js";
import { type ApiClient, withRequestDeadline } from "./http.js";
import { cavelonCommand } from "./printed.js";
import { failureLines, unknownLine, type OperationTestResult } from "./results.js";

/**
 * The instance's one resource for asynchronous work. Every kind reads as the
 * same Operation shape, and `needs_action` stops a wait with its own exit code
 * and the Admin link. A succeeded operation whose result says it did not pass
 * (a test run with failed or unmeasured cases, see results.ts) counts as
 * failed, or as needing a person when its answers wait for a verdict.
 */

export type OperationStatus = "queued" | "running" | "needs_action" | "succeeded" | "failed" | "cancelled";

export interface Operation {
  id: string;
  kind: string;
  status: OperationStatus;
  progress?: { phase?: string | null; current?: number | null; total?: number | null; fraction?: number | null };
  created_at?: string;
  started_at?: string | null;
  finished_at?: string | null;
  result_ref?: { type: string; id: string; href?: string | null } | null;
  error?: { code: string; message: string } | null;
  action?: { reason: string; admin_url: string } | null;
}

export const TERMINAL: ReadonlySet<string> = new Set(["succeeded", "failed", "cancelled"]);

export function isSettled(op: Operation): boolean {
  return TERMINAL.has(op.status) || op.status === "needs_action";
}

const OPERATION_EXIT_CODES: Record<OperationStatus, ExitCodeValue> = {
  queued: ExitCode.timeout,
  running: ExitCode.timeout,
  succeeded: ExitCode.ok,
  failed: ExitCode.failure,
  cancelled: ExitCode.failure,
  needs_action: ExitCode.needsAction,
};

export function exitCodeFor(op: Operation, note?: OperationNote): ExitCodeValue {
  if (note?.test_result?.unknown) return note.test_result.unknown.exit_code;
  const passCodes = note?.test_result?.failures.map((failure) => failure.exit_code) ?? [];
  return worstExitCode([OPERATION_EXIT_CODES[op.status] ?? ExitCode.timeout, ...passCodes]);
}

/** The worst exit code of several operations, in the order an agent must act on them. */
export function combinedExitCode(ops: Operation[], notes: Array<OperationNote | undefined> = []): ExitCodeValue {
  return worstExitCode(ops.map((op, i) => exitCodeFor(op, notes[i])));
}

function worstExitCode(codes: ExitCodeValue[]): ExitCodeValue {
  for (const code of [ExitCode.failure, ExitCode.unauthorized, ExitCode.server, ExitCode.validation, ExitCode.conflict,
    ExitCode.usage, ExitCode.needsAction, ExitCode.timeout] as const) if (codes.includes(code)) return code;
  return ExitCode.ok;
}

function operationsUnavailable(): CavelonError {
  return new CavelonError(ExitCode.failure, {
    code: "operations_unavailable",
    message: "This instance does not offer the operations API (/api/v1/operations).",
    hint: "It is turned on with OPERATIONS_API_ENABLED on the instance; ask its operator.",
  });
}

export async function getOperation(client: ApiClient, id: string, signal?: AbortSignal): Promise<Operation> {
  try {
    const response = await client.get<Operation>(`/api/v1/operations/${encodeURIComponent(id)}`, { signal });
    return response.data;
  } catch (error) {
    if (error instanceof CavelonError && error.status === 404) {
      if (!id.startsWith("op_")) {
        throw new CavelonError(ExitCode.usage, {
          code: "not_an_operation_id",
          message: `"${id}" is not an operation id (they start with op_).`,
          hint: `Commands that start work print the operation id; \`${cavelonCommand("status")}\` lists running ones.`,
        });
      }
      // Either the id is unknown, or the route is missing altogether.
      const probe = await client.get("/api/v1/operations", { query: { limit: 1 }, allow: [404], signal });
      if (probe.status === 404) throw operationsUnavailable();
      throw new CavelonError(ExitCode.failure, {
        code: "operation_not_found",
        status: 404,
        message: `No operation ${id} in this tenant.`,
        hint: `Operation ids are per tenant; check \`${cavelonCommand("whoami")}\`.`,
      });
    }
    throw error;
  }
}

export interface WaitOptions {
  timeoutMs: number;
  intervalMs: number;
  onChange?(op: Operation): void;
  inspect(op: Operation): Promise<OperationNote>;
  details(op: Operation, report: OperationNote, deadline: number): Promise<void>;
}

/**
 * Read operations until all settle or the timeout passes. `timedOut` is true
 * only when it waited and the time ran out, never for a timeout of 0, which
 * reads the state once and returns it.
 */
export async function waitFor(
  ctx: Context,
  client: ApiClient,
  ids: string[],
  options: WaitOptions,
) {
  const started = Date.now();
  const deadline = options.timeoutMs ? started + options.timeoutMs : Infinity;
  const latest = new Map<string, Operation>();
  const reports = new Map<string, OperationNote>();
  let interval = options.intervalMs;
  // Leave part of the last interval for a final status and verdict read.
  const reserve = Math.min(100, Math.floor(options.timeoutMs / 4));
  let finalRound = options.timeoutMs === 0;
  await withRequestDeadline(deadline, async () => {
    try {
      for (;;) {
        for (const id of ids) {
          const previous = latest.get(id);
          if (previous && isSettled(previous)) continue;
          if (Date.now() >= deadline) return;
          const op = await getOperation(client, id, AbortSignal.timeout(options.timeoutMs ? 30_000 : 1000));
          if (!previous || previous.status !== op.status || previous.progress?.current !== op.progress?.current) options.onChange?.(op);
          latest.set(id, op);
          // Read settled results while there is time, even if another ID never settles.
          if (isSettled(op) || finalRound) reports.set(id, await options.inspect(op));
        }
        const open = [...latest.values()].some(op => !isSettled(op));
        if (!open || finalRound) {
          // A slow optional read must never prevent another operation's verdict.
          for (const op of latest.values()) {
            if (Date.now() >= deadline) break;
            await options.details(op, reports.get(op.id)!, deadline);
          }
          // A fast final read can leave a few milliseconds. Never report a timeout early.
          if (open && options.timeoutMs) {
            while (Date.now() < deadline) await ctx.io.sleep(deadline - Date.now());
          }
          return;
        }
        const left = deadline - Date.now();
        if (left <= 0) return;
        finalRound = left <= interval + reserve;
        if (left > reserve) await ctx.io.sleep(Math.min(interval, left - reserve));
        interval = Math.min(Math.round(interval * 1.5), 5000);
      }
    } catch (error) {
      if (!(error instanceof CavelonError && error.exitCode === ExitCode.timeout)) throw error;
    }
  });
  const operations = [...latest.values()];
  const notes = operations.map(op => reports.get(op.id) ?? {});
  const pending = ids.filter(id => {
    const op = latest.get(id);
    return !op || !isSettled(op) || !reports.has(id) || reports.get(id)?.test_result?.unknown?.exit_code === ExitCode.timeout;
  });
  return { operations, notes, pending, timedOut: options.timeoutMs > 0 && pending.length > 0, waitedMs: Date.now() - started };
}

/** What the kit adds to an operation: a capacity wait, the hint for a capacity refusal, or a result that failed. */
export interface OperationNote {
  capacity_wait?: { note: string };
  capacity_refusal?: { code: string; hint: string };
  test_result?: OperationTestResult;
}

export function describe(op: Operation, note?: OperationNote, includeTrace = true): string {
  const progress = op.progress;
  const parts = [`${op.id}  ${op.kind}  ${op.status}`];
  if (progress?.phase) parts.push(`phase ${progress.phase}`);
  if (progress?.current != null && progress?.total != null) parts.push(`${progress.current}/${progress.total}`);
  let line = parts.join("  ");
  if (note?.capacity_wait) line += `\n  ${note.capacity_wait.note}`;
  if (op.error) line += `\n  error ${op.error.code}: ${op.error.message}`;
  if (note?.capacity_refusal) line += `\n  ${note.capacity_refusal.code}: ${note.capacity_refusal.hint}`;
  for (const failure of note?.test_result?.failures ?? []) line += `\n${failureLines(failure, includeTrace)}`;
  if (note?.test_result?.unknown) line += `\n${unknownLine(note.test_result.unknown)}`;
  if (op.action) line += `\n  needs a person: ${op.action.reason}\n  ${op.action.admin_url}`;
  return line;
}
