import path from "node:path";
import { CavelonError, ExitCode } from "./errors.js";
import { realPath, solutionPath } from "./file-boundary.js";
import { git, uncommitted } from "./git.js";
import { contentDigest, fileDigest, readPulledFiles, writePulledFiles } from "./local-state.js";
import { contentPath, listFiles, type Layout, type WriteReport } from "./package-files.js";

interface FileState {
  target: string | undefined;
  digest: string | undefined;
}

/** Capture the files and the destinations of as yet missing files before asking for the export. */
export async function pullGuard(root: string, layout: Layout, force: boolean) {
  const known = await readPulledFiles(root);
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

  const digests = { ...known };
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
    throw new CavelonError(ExitCode.conflict, {
      code: "uncommitted_changes",
      message: `${what}: ${files.slice(0, 5).join(", ")}${files.length > 5 ? ` and ${files.length - 5} more` : ""}.${progress}`,
      hint: "Commit or back up your changes before retrying pull. Use --force to discard local changes.",
      details: { files, written, removed },
    });
  }

  return {
    digests,
    folders,
    inGit: false,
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
        else digests[file] = was.digest;
      }
      if (conflicts.size) conflict([...conflicts], dirty === undefined && !force
        ? "This folder is not in a git repository, and pull would overwrite or remove local changes"
        : "Pull found local changes");
    },
    async check(file: string, target: string | undefined, completed: WriteReport) {
      if ((target && target !== expected(file).target) || !await matches(file)) {
        if (completed.written.length || completed.removed.length) {
          for (const removed of completed.removed) delete digests[removed];
          await writePulledFiles(root, digests);
        }
        conflict([file], "File changed during pull", completed);
      }
    },
    written(file: string, content: string) {
      digests[file] = contentDigest(content);
    },
  };
}
