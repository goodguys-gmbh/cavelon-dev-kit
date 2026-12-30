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
  const unknown = note?.test_result?.unknown;
  const passCodes = note?.test_result?.failures.map((failure) => failure.exit_code) ?? [];
  return worstExitCode([unknown?.exit_code ?? OPERATION_EXIT_CODES[op.status] ?? ExitCode.timeout, ...passCodes]);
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

const FINAL_ROUND_MS = 5000;
const MAX_IN_FLIGHT = 5;

interface Check {
  id: string;
  op?: Operation;
  note?: OperationNote;
  changed?: boolean;
  done?: boolean;
}

/** Keep the input order even when requests complete out of order. */
export async function waitFor(ctx: Context, client: ApiClient, ids: string[], options: WaitOptions) {
  const started = Date.now();
  const until = started + options.timeoutMs;
  const checks: Check[] = ids.map(id => ({ id }));
  let open = checks;

  async function read(check: Check, final: boolean) {
    const previous = check.op;
    const op = await getOperation(client, check.id, options.timeoutMs ? undefined : AbortSignal.timeout(1000));
    check.op = op;
    check.changed = !previous || previous.status !== op.status || previous.progress?.current !== op.progress?.current
      || previous.progress?.fraction !== op.progress?.fraction || previous.progress?.phase !== op.progress?.phase;
    const batch = op.kind === "test_run_batch" || op.result_ref?.type === "test_run_batch";
    if (!final && !isSettled(op) && !(batch && check.changed)) return;

    const note = await options.inspect(op);
    const result = note.test_result;
    // Keep failed passes even if the latest batch response omits them.
    if (result && check.note?.test_result?.failures.length) {
      const current = new Map(result.failures.map(failure => [failure.id, failure]));
      for (const prior of check.note.test_result.failures) {
        if (prior.exit_code === ExitCode.failure && !current.has(prior.id)) current.set(prior.id, prior);
      }
      result.failures = [...current.values()];
    }
    check.note = note;
    check.done = isSettled(op) && result?.unknown?.exit_code !== ExitCode.timeout;
  }

  async function round(final: boolean, deadline: number) {
    const queue = open.values();
    async function readNext() {
      for (const check of queue) {
        if (Date.now() >= deadline) return;
        try {
          await read(check, final);
        } catch (error) {
          if (!(error instanceof CavelonError)) throw error;
          if (error.exitCode === ExitCode.timeout) return;
          if (error.exitCode !== ExitCode.server || !check.note?.test_result?.failures.length) throw error;
          ctx.warn(`Could not refresh ${check.id} (${error.code}). Keeping the earlier test results.`);
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(MAX_IN_FLIGHT, open.length) }, readNext));
    for (const check of open) {
      if (check.changed && check.op) options.onChange?.(check.op);
      check.changed = false;
    }
    open = open.filter(check => !check.done);
  }

  if (options.timeoutMs) {
    await withRequestDeadline(until, async () => {
      let interval = options.intervalMs;
      while (open.length && Date.now() < until) {
        await round(false, until);
        const left = until - Date.now();
        if (!open.length || left <= 0) break;
        await ctx.io.sleep(Math.min(interval, left));
        interval = Math.min(Math.round(interval * 1.5), 5000);
      }
    });
  }

  // The final round shares one deadline across all IDs. Zero means a single snapshot.
  const deadline = options.timeoutMs ? until + (open.length ? FINAL_ROUND_MS : 0) : Infinity;
  await withRequestDeadline(deadline, async () => {
    if (open.length) await round(true, deadline);
    for (const { op, note } of checks) {
      if (Date.now() >= deadline) break;
      if (op && note) await options.details(op, note, deadline);
    }
  });
  const operations = checks.flatMap(check => check.op ?? []);
  const notes = checks.filter(check => check.op).map(check => check.note ?? {});
  const pending = open.map(check => check.id);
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
