import { promises as fs, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkNewFile, writeNewFile, writeFileAtomic } from "../src/fsutil.js";

const nativeProcess = process;
const rename = fs.rename.bind(fs);
let directory: string;
let file: string;

beforeEach(() => {
  directory = mkdtempSync(path.join(os.tmpdir(), "cavelon-atomic-"));
  file = path.join(directory, "openapi.json.meta.json");
  writeFileSync(file, "old complete metadata", { mode: 0o600 });
  vi.stubGlobal("process", Object.create(nativeProcess, { platform: { value: "win32" } }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  rmSync(directory, { recursive: true, force: true });
});

it.each(["EPERM", "EOPNOTSUPP", "ENOTSUP", "ENOSYS", "EISDIR"])("creates a complete new file without hard links on Windows (%s)", async code => {
  vi.spyOn(fs, "link").mockRejectedValue(Object.assign(new Error(), { code }));
  const target = path.join(directory, "new");
  await writeNewFile(target, async () => Buffer.from("complete"));
  expect(readFileSync(target, "utf8")).toBe("complete");
  await expect(writeNewFile(file, "other")).rejects.toMatchObject({ code: "EEXIST" });
  expect(readFileSync(file, "utf8")).toBe("old complete metadata");
});

it.each(["EACCES", "ENOSPC", "EISDIR"])("does not bypass unrelated link errors on Unix (%s)", async code => {
  vi.stubGlobal("process", Object.create(nativeProcess, { platform: { value: "linux" } }));
  const error = Object.assign(new Error(), { code });
  vi.spyOn(fs, "link").mockRejectedValue(error);
  await expect(writeNewFile(path.join(directory, "new"), "content")).rejects.toBe(error);
  expect(readdirSync(directory)).toEqual([path.basename(file)]);
});

it("does not clean up a probe name taken by another writer before exclusive open", async () => {
  vi.spyOn(fs, "link").mockRejectedValue(Object.assign(new Error(), { code: "ENOTSUP" }));
  const open = fs.open;
  let probe = "";
  vi.spyOn(fs, "open").mockImplementation(async (name, flags, mode) => {
    if (String(name).endsWith(".probe")) {
      probe = String(name);
      writeFileSync(probe, "other writer");
    }
    return open(name, flags, mode);
  });
  await expect(checkNewFile(path.join(directory, "new"))).rejects.toMatchObject({ code: "EEXIST" });
  expect(readFileSync(probe, "utf8")).toBe("other writer");
});

it.each(["original", "same", "missing", "changed"])("never unlinks a failed fallback destination with %s file IDs", async ids => {
  vi.spyOn(fs, "link").mockRejectedValue(Object.assign(new Error(), { code: "ENOTSUP" }));
  const target = path.join(directory, "new");
  const open = fs.open;
  const stats = await fs.lstat(file, { bigint: true });
  const ino = ids === "missing" ? 0n : 33n;
  const current = vi.spyOn(fs, "lstat").mockResolvedValue(Object.assign(stats, { ino: ids === "changed" ? 34n : ino }));
  vi.spyOn(fs, "open").mockImplementation(async (name, flags, mode) => {
    const handle = await open(name, flags, mode);
    if (name === target) {
      vi.spyOn(handle, "stat").mockResolvedValue(Object.assign(await handle.stat({ bigint: true }), { ino }));
      vi.spyOn(handle, "writeFile").mockImplementation(async () => {
        if (ids !== "original") {
          await fs.rename(target, target + ".old");
          writeFileSync(target, "other writer");
        }
        throw Object.assign(new Error(), { code: "ENOSPC" });
      });
    }
    return handle;
  });
  await expect(writeNewFile(target, "content")).rejects.toMatchObject({
    code: "output_write_failed", message: expect.stringContaining(target + " may be incomplete"),
  });
  expect(current).not.toHaveBeenCalled();
  expect(readFileSync(target, "utf8")).toBe(ids === "original" ? "" : "other writer");
});

it.skipIf(nativeProcess.platform === "win32")("does not follow a dangling link when hard links are unavailable", async () => {
  vi.spyOn(fs, "link").mockRejectedValue(Object.assign(new Error(), { code: "EPERM" }));
  const target = path.join(directory, "new");
  await fs.symlink("missing", target);
  await expect(writeNewFile(target, "content")).rejects.toMatchObject({ code: "EEXIST" });
  expect(await fs.readlink(target)).toBe("missing");
  expect(readdirSync(directory)).not.toContain("missing");
});

it.each(["EPERM", "EACCES", "EBUSY"])("retries a transient Windows target lock (%s) without deleting the old file", async code => {
  const heldOpen = Object.assign(new Error("Synthetic target is held open"), { code });
  const calls = vi.spyOn(fs, "rename").mockImplementationOnce(async () => {
    expect(readFileSync(file, "utf8")).toBe("old complete metadata");
    throw heldOpen;
  }).mockImplementation(rename);
  await writeFileAtomic(file, "new complete metadata", 0o600);
  expect(calls).toHaveBeenCalledTimes(2);
  expect(readFileSync(file, "utf8")).toBe("new complete metadata");
  expect(readdirSync(directory)).toEqual([path.basename(file)]);
});

it("bounds Windows lock retries and preserves the old file when the lock stays held", async () => {
  const heldOpen = Object.assign(new Error("Synthetic permanent target lock"), { code: "EPERM" });
  const calls = vi.spyOn(fs, "rename").mockRejectedValue(heldOpen);
  await expect(writeFileAtomic(file, "unpublished metadata", 0o600)).rejects.toBe(heldOpen);
  expect(calls).toHaveBeenCalledTimes(6);
  expect(readFileSync(file, "utf8")).toBe("old complete metadata");
  expect(readdirSync(directory)).toEqual([path.basename(file)]);
});

it.each(["win32", "linux"])("does not retry an unrelated rename error on %s, and removes its temporary copy", async platform => {
  vi.stubGlobal("process", Object.create(nativeProcess, { platform: { value: platform } }));
  const failure = Object.assign(new Error("Synthetic invalid rename"), { code: "EINVAL" });
  const calls = vi.spyOn(fs, "rename").mockRejectedValue(failure);
  await expect(writeFileAtomic(file, "unpublished metadata", 0o600)).rejects.toBe(failure);
  expect(calls).toHaveBeenCalledTimes(1);
  expect(readFileSync(file, "utf8")).toBe("old complete metadata");
  expect(readdirSync(directory)).toEqual([path.basename(file)]);
});

it("does not reinterpret a Unix permission error as a Windows sharing lock", async () => {
  vi.stubGlobal("process", Object.create(nativeProcess, { platform: { value: "linux" } }));
  const failure = Object.assign(new Error("Synthetic Unix permission error"), { code: "EPERM" });
  const calls = vi.spyOn(fs, "rename").mockRejectedValue(failure);
  await expect(writeFileAtomic(file, "unpublished metadata", 0o600)).rejects.toBe(failure);
  expect(calls).toHaveBeenCalledTimes(1);
  expect(readFileSync(file, "utf8")).toBe("old complete metadata");
});
