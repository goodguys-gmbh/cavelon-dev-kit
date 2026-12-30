import { promises as fs } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { CavelonError, ExitCode, usageError } from "./errors.js";

type NewContent = string | Uint8Array | (() => Promise<Uint8Array>);

// The destination may change owners after open. File IDs cannot make a
// subsequent unlink safe, so leave a failed exclusive write for review.
async function exclusiveWrite(handle: fs.FileHandle, bytes: string | Uint8Array, destination?: string) {
  try {
    try { await handle.writeFile(bytes); }
    finally { await handle.close(); }
  } catch (error) {
    if (!destination) throw error;
    throw new CavelonError(ExitCode.failure, {
      code: "output_write_failed", message: `${destination} may be incomplete. Check it before use.`,
    });
  }
}

async function removeProbes(files: string[]) {
  const failed: string[] = [];
  for (const file of files) {
    try { await fs.unlink(file); }
    catch { failed.push(file); }
  }
  if (failed.length) throw new CavelonError(ExitCode.failure, {
    code: "output_write_failed", message: `Could not remove the probe file${failed.length > 1 ? "s" : ""} ${failed.join(", ")}. Nothing was sent.`,
    hint: "Check the files and directory permissions before retrying.",
    details: { sent: false, probe: failed[0], probes: failed },
  });
}

/** Check publication on random siblings, then check the actual name just before sending. */
export async function checkNewFile(file: string): Promise<void> {
  await publishNewFile(file, "", 0o600, "probe");
  const existing = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (existing) throw Object.assign(new Error(), { code: "EEXIST" });
}

type Preserve = (error: unknown, complete: string) => Error;

export async function writeNewFile(file: string, content: NewContent, mode = 0o600, preserve?: Preserve): Promise<void> {
  await publishNewFile(file, content, mode, preserve);
}

async function publishNewFile(file: string, content: NewContent, mode: number, action?: "probe" | Preserve) {
  const tmp = path.join(path.dirname(file), `.cavelon-${randomBytes(12).toString("hex")}.tmp`);
  const handle = await fs.open(tmp, "wx", mode);
  let keep = false;
  let probe: string | undefined;
  try {
    let bytes: string | Uint8Array;
    try {
      bytes = typeof content === "function" ? await content() : content;
      await handle.writeFile(bytes);
    } finally {
      await handle.close();
    }
    const target = action === "probe" ? tmp + ".probe" : file;
    try {
      const fallback = await fs.link(tmp, target).catch((error: NodeJS.ErrnoException) => {
        // libuv maps Windows ERROR_INVALID_FUNCTION to EISDIR.
        if (!["EPERM", "EOPNOTSUPP", "ENOTSUP", "ENOSYS"].includes(error.code ?? "") &&
          !(process.platform === "win32" && error.code === "EISDIR")) throw error;
        return fs.open(target, "wx", mode);
      });
      // Only a successful link or exclusive open gives us a probe to remove.
      if (action === "probe") probe = target;
      if (fallback) await exclusiveWrite(fallback, bytes, probe ? undefined : file);
    } catch (error) {
      if (typeof action !== "function") throw error;
      keep = true;
      throw action(error, tmp);
    }
  } finally {
    if (action === "probe") await removeProbes(probe ? [probe, tmp] : [tmp]);
    else if (!keep) await fs.unlink(tmp).catch(() => undefined);
  }
}

export async function downloadFile(file: string, raw: string, read: () => Promise<Uint8Array>): Promise<Uint8Array> {
  const exists = () => usageError(`The output file ${raw} already exists.`, "Choose a new output path.");
  if (await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  })) throw exists();
  let bytes: Uint8Array;
  await writeNewFile(file, async () => (bytes = await read())).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "EEXIST") throw exists();
    throw error;
  });
  return bytes!;
}

export async function readJsonFile<T>(file: string, parse: (text: string) => unknown = JSON.parse): Promise<T | undefined> {
  try {
    return parse(await fs.readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

export async function readTextFile(file: string): Promise<string | undefined> {
  try {
    return await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * `text` without the UTF-8 byte-order mark that Windows PowerShell 5.1 and older
 * Notepad put first: the YAML parser takes it only before a mapping, JSON never.
 * Only for text the kit parses; a customer's file it rewrites keeps its bytes.
 */
export function withoutBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Write a file in one step (temp file, then rename), so a crash never leaves
 * half a file. `mode` applies before any content is written. Permissions only
 * ever narrow: a new file gets `mode` less the umask, and a file that is
 * replaced keeps no more than both its own mode and `mode`.
 */
export async function writeFileAtomic(file: string, content: string, mode = 0o644, dirMode = 0o755, beforeReplace?: () => Promise<void>): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: dirMode });
  const tmp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    const handle = await fs.open(tmp, "w", mode);
    try {
      await handle.writeFile(content, "utf8");
    } finally {
      await handle.close();
    }
    const existing = await fs.stat(file).then((st) => st.mode & 0o777, () => undefined);
    if (existing !== undefined) await fs.chmod(tmp, existing & mode).catch(() => undefined);
    for (let attempt = 0; ; attempt++) {
      if (beforeReplace) await beforeReplace();
      try {
        await fs.rename(tmp, file);
        break;
      } catch (error) {
        // Windows readers can hold a target briefly; never unlink it to replace it.
        const code = (error as NodeJS.ErrnoException).code;
        if (process.platform !== "win32" || attempt >= 5 || !["EPERM", "EACCES", "EBUSY"].includes(code ?? "")) throw error;
        await delay(10 * 2 ** attempt);
      }
    }
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}

/**
 * Write a file only its owner may read (0600) in folders only its owner may
 * enter (0700), from `base` down. `mkdir` gives its mode only to a folder it
 * creates, so a folder an earlier version left 0755 is narrowed here, on the
 * next write; owner bits stay as they are. Where the file system has no such
 * modes (Windows), nothing changes.
 */
export async function writePrivateFile(base: string, file: string, content: string): Promise<void> {
  await writeFileAtomic(file, content, 0o600, 0o700);
  const root = path.resolve(base);
  for (let dir = path.dirname(path.resolve(file)); ; dir = path.dirname(dir)) {
    const rel = path.relative(root, dir);
    if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) break;
    const mode = await fs.stat(dir).then((st) => st.mode & 0o777, () => undefined);
    if (mode !== undefined && mode & 0o077) await fs.chmod(dir, mode & 0o700).catch(() => undefined);
    if (rel === "") break;
  }
}
