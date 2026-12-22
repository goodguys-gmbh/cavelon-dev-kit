import { promises as fs, type Stats } from "node:fs";
import path from "node:path";
import { CavelonError, ExitCode } from "./errors.js";
import { cacheDir } from "./paths.js";

type Env = Record<string, string | undefined>;
type StopSignal = "SIGINT" | "SIGTERM";
const active = new Set<AbortController>();
let stopping: StopSignal | undefined;

function stop(signal: StopSignal) {
  stopping ??= signal;
  for (const controller of active) controller.abort(new CavelonError(ExitCode.failure, {
    code: "upload_interrupted",
    message: "The upload was interrupted. The last batch may have arrived.",
    hint: "Read the knowledge base before retrying.",
  }));
}

const interrupt = () => stop("SIGINT");
const terminate = () => stop("SIGTERM");

function track(controller: AbortController) {
  if (!active.size) {
    process.on("SIGINT", interrupt);
    process.on("SIGTERM", terminate);
  }
  active.add(controller);
  if (stopping) stop(stopping);
  return () => {
    active.delete(controller);
    if (active.size) return;
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
    const signal = stopping;
    stopping = undefined;
    // Let the command report its error, then preserve normal process shutdown
    // (also for an MCP server with stdin still open).
    if (signal) setImmediate(() => process.kill(process.pid, signal));
  };
}

function stagingRoot(env: Env): string {
  return path.resolve(cacheDir(env), "upload-staging");
}

function privateDirectory(info: Stats): boolean {
  return info.isDirectory() && (process.platform === "win32" ||
    (info.mode & 0o777) === 0o700 && info.uid === process.getuid?.());
}

function processGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    // A reused PID or a process we cannot inspect is kept conservatively.
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

export async function cleanUploadStaging(env: Env): Promise<void> {
  const root = stagingRoot(env);
  const info = await fs.lstat(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (!info || !privateDirectory(info)) return;
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    const owner = /^([1-9]\d*)-[A-Za-z0-9]{6}$/.exec(entry.name);
    if (!entry.isDirectory() || !owner || !processGone(Number(owner[1]))) continue;
    const directory = path.join(root, entry.name);
    const child = await fs.lstat(directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
    if (child && privateDirectory(child)) await fs.rm(directory, { recursive: true, force: true });
  }
}

export function stagingFailed(): CavelonError {
  return new CavelonError(ExitCode.failure, {
    code: "upload_staging_failed",
    message: "Could not stage the confirmed files in the private upload directory. Nothing was sent.",
    hint: "Check permissions and free space in the Cavelon cache directory.",
  });
}

export async function withUploadStaging<T>(env: Env, warn: (message: string) => void,
  run: (directory: string, signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const untrack = track(controller);
  let directory: string | undefined;
  try {
    try {
      const root = stagingRoot(env);
      await fs.mkdir(root, { recursive: true, mode: 0o700 });
      if (!privateDirectory(await fs.lstat(root))) throw stagingFailed();
      directory = await fs.mkdtemp(path.join(root, `${process.pid}-`));
    } catch {
      throw stagingFailed();
    }
    controller.signal.throwIfAborted();
    return await run(directory, controller.signal);
  } finally {
    try {
      if (directory) await fs.rm(directory, { recursive: true, force: true }).catch(() => {
        warn("Could not remove the temporary copy of the confirmed upload.");
      });
    } finally {
      untrack();
    }
    controller.signal.throwIfAborted();
  }
}
