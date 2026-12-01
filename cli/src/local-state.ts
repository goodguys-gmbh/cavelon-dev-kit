import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { readJsonFile, readTextFile, writeFileAtomic } from "./fsutil.js";
import { solutionPath, solutionPaths } from "./file-boundary.js";

/**
 * `.cavelon/` in a solution folder: local state, never committed (it ignores
 * itself). The tenant's inventory from the last pull, the last pull itself,
 * and the open previews. A preview file holds the exact request it previewed,
 * so `apply --confirm <id>` imports what the person saw. Never a token.
 */

export const STATE_DIR = ".cavelon";

export interface PullRecord {
  at: string;
  instance: string;
  tenant_id: string | null;
  harness: { id: string; slug: string } | null;
  scope: string;
  package_version: string | null;
  files: { written: string[]; unchanged: string[]; removed: string[]; kept: string[] };
}

export interface ImportRequest {
  package: Record<string, unknown>;
  mode: "overwrite" | "replace";
  harness_id?: string;
  runtime_bindings?: Record<string, string>;
  /** Also import a solution package's tenant-wide sections (`apply --include-tenant-wide`), on an instance that takes it. */
  include_tenant_wide?: boolean;
}

export interface StoredPreview {
  preview_id: string;
  created_at: string;
  instance: string;
  tenant_id: string | null;
  env: string | null;
  /** `created` only in previews stored by kits up to 0.1.5, whose preview could create the solution. */
  harness: { id: string; slug: string; created?: boolean } | null;
  /** The package files' content when previewed, to tell when they changed since. */
  package_digest: string;
  /** Each package file's digest when previewed; absent in a preview an older kit stored. */
  file_digests?: Record<string, string>;
  request: ImportRequest;
  preview: Record<string, unknown>;
  /**
   * Why only a person may confirm it (it reaches live traffic, the whole
   * tenant, deletes, goes to env/prod, or writes database queries), or null when an agent may; absent
   * in a preview an older kit stored, which is held to a person.
   */
  person_reason?: string | null;
}

export function stateDir(root: string): string {
  return path.join(root, STATE_DIR);
}

/** State is solution-owned even when a directory or an individual file is linked. */
export async function statePath(root: string, name: string): Promise<string> {
  return solutionPath(root, path.join(stateDir(root), name));
}

/** Refuse linked state before a command can change the instance or other local files. */
export async function checkStatePaths(root: string): Promise<void> {
  const names = [".gitignore", "pull.json", "pulled-files.json", "inventory.md", "inventory.json", "database-queries.json", "retired-previews.json", "previews", "warnings"];
  await solutionPaths(root, names.map(name => path.join(STATE_DIR, name)));
  const dir = await statePath(root, "previews");
  const entries = await fs.readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  await solutionPaths(root, entries.map(name => path.join(STATE_DIR, "previews", name)));
}

/** Create `.cavelon/` with a `.gitignore` that ignores everything in it. */
export async function ensureStateDir(root: string): Promise<boolean> {
  const ignore = await statePath(root, ".gitignore");
  if ((await readTextFile(ignore)) !== undefined) return false;
  await writeFileAtomic(ignore, "# Local cavelon state; never committed.\n*\n");
  return true;
}

export async function writeState(root: string, name: string, content: string): Promise<void> {
  const file = await statePath(root, name);
  await ensureStateDir(root);
  await writeFileAtomic(file, content);
}

export async function readPull(root: string): Promise<PullRecord | undefined> {
  return readJsonFile<PullRecord>(await statePath(root, "pull.json"));
}

/** The package files' digests as the last pull or apply left them (the name is older than the apply). */
const PULLED_FILES = "pulled-files.json";

/** The SHA-256 of a file's bytes, through a symlink; undefined when there is no file. */
export async function fileDigest(file: string): Promise<string | undefined> {
  const bytes = await fs.readFile(file).catch(() => undefined);
  return bytes && createHash("sha256").update(bytes).digest("hex");
}

/** The digests of files in a solution folder, by their path relative to it; a missing file is left out. */
export async function fileDigests(root: string, files: string[]): Promise<Record<string, string>> {
  const digests: Record<string, string> = {};
  for (const file of files) {
    const value = await fileDigest(await solutionPath(root, path.join(root, file)));
    if (value) digests[file] = value;
  }
  return digests;
}

interface PulledFiles {
  digests?: Record<string, string>;
  /** Which file the last pull put each entry of a one-file-per-entry section in, by section and the entry's slug or name. */
  items?: Record<string, Record<string, string>>;
}

const readPulled = async (root: string) => (await readJsonFile<PulledFiles>(await statePath(root, PULLED_FILES))) ?? {};

/**
 * The package files as the last pull left them, by digest. Outside git, and
 * for files not committed yet, it is the only way to tell a local edit from
 * what the instance holds. `items` says which file holds which entry of a
 * section kept one file per entry, so the next pull writes it back there.
 */
export async function writePulledFiles(root: string, files: string[], items?: Record<string, Record<string, string>>): Promise<void> {
  const kept = items ?? (await readPulled(root)).items;
  await writeState(root, PULLED_FILES, JSON.stringify({ digests: await fileDigests(root, files), ...(kept ? { items: kept } : {}) }, null, 2));
}

/** Which file the last pull put each entry of a one-file-per-entry section in; empty before the first pull. */
export async function readItemFiles(root: string): Promise<Record<string, Record<string, string>>> {
  const items = (await readPulled(root)).items;
  return items && typeof items === "object" && !Array.isArray(items) ? items : {};
}

/**
 * After an apply: the files whose bytes the instance now holds (`known`), so
 * a later pull may replace them like files it wrote, and the files it does
 * not hold as they are (`unknown`), so pull refuses to overwrite them.
 */
export async function rememberAppliedFiles(root: string, known: Record<string, string>, unknown: string[] = []): Promise<void> {
  const digests = { ...(await readPulledFiles(root)), ...known };
  for (const file of unknown) delete digests[file];
  const items = (await readPulled(root)).items;
  await writeState(root, PULLED_FILES, JSON.stringify({ digests, ...(items ? { items } : {}) }, null, 2));
}

/** The package files' digests as the last pull or apply left them. */
export async function readPulledFiles(root: string): Promise<Record<string, string>> {
  const stored = await readPulled(root);
  return stored.digests && typeof stored.digests === "object" ? stored.digests : {};
}

export function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** A file name for a preview id, whatever characters the instance put into it. */
async function previewFile(root: string, previewId: string): Promise<string> {
  const safe = /^[A-Za-z0-9._-]{1,100}$/.test(previewId) ? previewId : createHash("sha256").update(previewId).digest("hex").slice(0, 32);
  return statePath(root, path.join("previews", `${safe}.json`));
}

export async function savePreview(root: string, preview: StoredPreview): Promise<string> {
  const file = await previewFile(root, preview.preview_id);
  await ensureStateDir(root);
  await writeFileAtomic(file, JSON.stringify(preview, null, 2));
  return file;
}

/** A completed import cannot be replayed. Give each shortened result its own private copy of the warnings. */
export async function saveImportWarnings(root: string, warnings: string[]): Promise<string> {
  await ensureStateDir(root);
  const dir = await statePath(root, "warnings");
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const file = await statePath(root, path.join("warnings", `${randomUUID()}.json`));
  await fs.writeFile(file, JSON.stringify(warnings, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  return file;
}

export async function loadPreview(root: string, previewId: string): Promise<StoredPreview | undefined> {
  const stored = await readJsonFile<StoredPreview>(await previewFile(root, previewId));
  return stored?.preview_id === previewId ? stored : undefined;
}

export async function deletePreview(root: string, previewId: string): Promise<void> {
  await fs.rm(await previewFile(root, previewId), { force: true });
}

/** Why a preview can no longer be confirmed. */
export type RetiredReason = "applied" | "superseded" | "discarded" | "expired" | "stale";

/** A preview whose file is gone, kept so that a later confirm says why instead of "no open preview". */
export interface RetiredPreview {
  preview_id: string;
  reason: RetiredReason;
  at: string;
  /** For superseded: the preview whose import made this one stale. */
  by?: string;
}

const RETIRED_PREVIEWS = "retired-previews.json";
/** Enough for the previews a session leaves behind; the oldest go first. */
const RETIRED_KEPT = 200;

async function readRetired(root: string): Promise<RetiredPreview[]> {
  const stored = await readJsonFile<RetiredPreview[]>(await statePath(root, RETIRED_PREVIEWS));
  return Array.isArray(stored) ? stored.filter((r) => typeof r?.preview_id === "string") : [];
}

/** Remove previews and remember why each went. */
export async function retirePreviews(root: string, retired: RetiredPreview[]): Promise<void> {
  if (!retired.length) return;
  for (const r of retired) await deletePreview(root, r.preview_id);
  const ids = new Set(retired.map((r) => r.preview_id));
  const kept = (await readRetired(root)).filter((r) => !ids.has(r.preview_id));
  await writeState(root, RETIRED_PREVIEWS, JSON.stringify([...kept, ...retired].slice(-RETIRED_KEPT), null, 2));
}

/** Why a preview that is no longer stored went; undefined for an id this folder never stored, or one retired long ago. */
export async function retiredPreview(root: string, previewId: string): Promise<RetiredPreview | undefined> {
  return (await readRetired(root)).find((r) => r.preview_id === previewId);
}

/**
 * How long the kit keeps a preview confirmable. The instance publishes no
 * lifetime for its previews; a day bounds how old a preview a later agent
 * may find and confirm, while leaving a person the time to read it.
 */
export const PREVIEW_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** When a preview stops being confirmable; an unreadable creation time counts as expired. */
export function previewExpiry(createdAt: string, now: Date): { expires_at: string | null; expired: boolean } {
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return { expires_at: null, expired: true };
  const expires = created + PREVIEW_MAX_AGE_MS;
  return { expires_at: new Date(expires).toISOString(), expired: now.getTime() >= expires };
}

export type OpenPreview = Pick<StoredPreview, "preview_id" | "created_at" | "env" | "harness"> & { expires_at: string | null; expired: boolean };

/** The open previews, newest first, each with when it expires. */
export async function listPreviews(root: string, now: Date): Promise<OpenPreview[]> {
  const dir = await statePath(root, "previews");
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const name of names.filter((n) => n.endsWith(".json"))) {
    const stored = await readJsonFile<StoredPreview>(await statePath(root, path.join("previews", name)));
    if (stored?.preview_id) {
      out.push({ preview_id: stored.preview_id, created_at: stored.created_at, env: stored.env, harness: stored.harness, ...previewExpiry(stored.created_at, now) });
    }
  }
  return out.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}
