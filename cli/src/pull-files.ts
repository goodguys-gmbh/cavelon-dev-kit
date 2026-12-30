import path from "node:path";
import { CavelonError, ExitCode } from "./errors.js";
import { realPath, solutionPath } from "./file-boundary.js";
import { git, uncommitted } from "./git.js";
import { PULL_RECOVERY } from "./kit-codes.js";
import { contentDigest, fileDigest, readFileRecords, verifiedDigests, writePulledFiles } from "./local-state.js";
import { contentPath, listFiles, type ItemFiles, type Layout, type WriteReport } from "./package-files.js";

interface FileState {
  target: string | undefined;
  digest: string | undefined;
}

/** Capture the files and the destinations of as yet missing files before asking for the export. */
export async function pullGuard(root: string, layout: Layout, force: boolean, json: boolean) {
  const digests = await readFileRecords(root);
  const known = verifiedDigests(digests);
  const folders = [layout.package, ...Object.values(layout.items)];
  const before = new Map<string, FileState>();
  const sections = new Map<string, string>();
  const dirs = new Map<string, string>();
  const realRoot = await realPath(root);
  const read = async (file: string): Promise<FileState> => {
    const target = await contentPath(root, path.join(root, file));
    return { target, digest: target && await fileDigest(target) };
  };
  for (const folder of folders) {
    const itemSection = Object.entries(layout.items).find(([, dir]) => dir === folder)?.[0];
    const dir = path.join(root, folder);
    const relative = path.relative(root, dir).split(path.sep).join("/");
    dirs.set(relative, await solutionPath(root, dir));
    for (const name of await listFiles(dir)) {
      const file = path.posix.join(relative, name);
      before.set(file, await read(file));
      sections.set(file, itemSection ?? name.slice(0, -path.extname(name).length));
    }
  }

  const expected = (file: string): FileState => before.get(file) ?? {
    target: path.join(dirs.get(path.posix.dirname(file))!, path.posix.basename(file)), digest: undefined,
  };
  const matches = async (file: string) => {
    const was = expected(file);
    const now = await read(file);
    return was.target === now.target && was.digest === now.digest;
  };

  function conflict(files: string[], what: string, completed?: WriteReport): never {
    files.sort((a, b) => a.localeCompare(b, "en"));
    const written = completed?.written ?? [];
    const removed = completed?.removed ?? [];
    const progress = written.length || removed.length
      ? ` Already wrote ${written.length} and removed ${removed.length} files. Review these changes before retrying.` : "";
    const list = json ? "See error.details.files in this response for the full list. "
      : files.length > 5 ? "Repeat pull with the same scope without --force and add --json for the full list in error.details.files. " : "";
    throw new CavelonError(ExitCode.conflict, {
      code: "uncommitted_changes",
      message: `${what}: ${files.slice(0, 5).join(", ")}${files.length > 5 ? ` and ${files.length - 5} more` : ""}.${progress}`,
      hint: (files.some(file => typeof digests[file] === "string") ? "An older kit could not verify these files. " : "") +
        list + PULL_RECOVERY,
      details: { files, written, removed },
    });
  }

  function writeFailure(file: string, error: unknown, { written, removed }: WriteReport, hint: string): never {
    if (error instanceof CavelonError) throw error;
    throw new CavelonError(ExitCode.failure, {
      code: "output_write_failed",
      message: `Pull stopped at ${file} (${(error as NodeJS.ErrnoException)?.code ?? "file error"}). Already wrote ${written.length} and removed ${removed.length} files.`,
      hint, details: { files: [file], written, removed },
    });
  }

  async function saveProgress(completed: WriteReport, placed?: ItemFiles) {
    for (const name of completed.removed) delete digests[name];
    try {
      await writePulledFiles(root, digests, placed);
    } catch (error) {
      writeFailure(".cavelon/pulled-files.json", error, completed,
        "Pull could not record these changes. Check disk space and permissions, then review and back up the files before retrying.");
    }
  }

  return {
    saveProgress,
    digests,
    folders,
    inGit: false,
    verifyLegacy(file: string, render: () => string | undefined, source: "init" | "export" = "export") {
      const old = digests[file];
      // Reconstruct the exported bytes independently. A matching parsed value
      // alone would silently release comments, formatting and omitted fields.
      if (typeof old !== "string" || before.get(file)?.digest !== old) return;
      const content = render();
      if (content === undefined || contentDigest(content) !== old) return;
      digests[file] = { source, sha256: old };
      known[file] = old;
    },
    async preflight(files: string[], unchanged: string[], active: Set<string>) {
      // A clean status alone says nothing about ignored files. Only tracked files
      // checked by git (H) can be recovered, and a tracked link saves no target bytes.
      const dirty = await uncommitted(root, folders);
      this.inGit = dirty !== undefined;
      const tracked = dirty && !force ? await git(["ls-files", "-v", "-z", "--", ...folders], root) : undefined;
      const clean = new Set(tracked?.split("\0").filter(row => row.startsWith("H ")).map(row => row.slice(2)));
      for (const file of dirty ?? []) clean.delete(file);
      const conflicts = new Set<string>();
      // A deleted custom name can disappear from the plan when the exporter
      // supplies a replacement under a different name.
      const planned = new Set([...files, ...unchanged]);
      for (const [file, section] of sections) {
        if (active.has(section) && !planned.has(file) && !await matches(file)) conflicts.add(file);
      }
      for (const file of files) {
        const was = expected(file);
        if (!await matches(file)) conflicts.add(file);
        if (force) continue;
        if (!before.has(file)) {
          if (dirty?.includes(file)) conflicts.add(file);
        } else if (!was.digest || (was.digest !== known[file] && !(clean.has(file) && was.target === path.join(realRoot, file)))) {
          conflicts.add(file);
        }
      }
      for (const file of unchanged) {
        const was = before.get(file);
        if (!was?.digest || !await matches(file)) conflicts.add(file);
      }
      if (conflicts.size) conflict([...conflicts], dirty === undefined && !force
        ? "This folder is not in a git repository, and pull cannot verify the files it would overwrite or remove"
        : "Pull cannot verify these files");
    },
    async check(file: string, target: string | undefined, completed: WriteReport) {
      if ((target && target !== expected(file).target) || !await matches(file)) {
        conflict([file], "File changed during pull", completed);
      }
    },
    written(file: string, content: string) {
      digests[file] = { source: "pull", sha256: contentDigest(content) };
    },
    async failed(file: string, error: unknown, completed: WriteReport): Promise<never> {
      if (completed.written.length || completed.removed.length) await saveProgress(completed);
      writeFailure(file, error, completed, "Check disk space and permissions, review the completed changes and retry pull.");
    },
  };
}
