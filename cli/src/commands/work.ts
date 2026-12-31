import { stringifyJson } from "../integer-json.js";
import { createHash } from "node:crypto";
import { downloadFile } from "../fsutil.js";
import { createReadStream, openAsBlob, promises as fs } from "node:fs";
import path from "node:path";
import {
  boolOption,
  CURSOR_OPTION,
  intOption,
  LIMIT_OPTION,
  listOption,
  pageOf,
  positional,
  stringOption,
  type CommandSpec,
  type Input,
  type Context,
} from "../command.js";
import { capacityCodeIn, capacityHint, noteLines, runCapacityNote, type CapacityNote } from "../capacity.js";
import { assertionCount, assertionLine, queryErrorCode, retrievalRows, retrievalView, searchPointers, spanAttributes, stepAssertions, suggestedSpan, toolCollectionNote, toolPointerNote, type RetrievalView } from "../trace-view.js";
import { CavelonError, ExitCode, usageError } from "../errors.js";
import { confirmation } from "../confirm-token.js";
import { confinedPath } from "../paths.js";
import { clip, keyValues, moreHint, table } from "../format.js";
import type { OpenApiDoc } from "../contracts.js";
import { callOperation, callStable, workflowOperation } from "../invoke.js";
import { deref, jsonBodySchema, type Operation } from "../openapi.js";
import { bindsNow, changedBy, limitError, limitsOrWarn, readLimits, type Limit, type PublishedLimits } from "../limits.js";
import { getOperation } from "../operations.js";
import { caseCounts, caseLabel, countsText, experienceLines, failedCase, caseKnowledgeOutcomes, measuredText, NOT_PASSED, readLinkedBatch, runExperience, runVerdict, testRunExperience, type TestResultState, type TestRunState as TestRun } from "../results.js";
import { isUuid } from "../session.js";
import { cavelonCommand } from "../printed.js";
import { readZipSummary, ZipError, type ZipSummary } from "../zip.js";
import { AS_CHAT_USER_OPTION, chatUserReader, chatUserReaderError } from "../chat-reader.js";
import { TIMEOUT_OPTION, timeoutMs, waitAndReport } from "./async.js";
import { getRun, stageErrors, stageErrorText, stepErrorLine, type AgentRunDetail, type StageError } from "./loops.js";
import { resolveHarnessId } from "../harness-ref.js";
import { profileTemplateNamed } from "../kb-order-support.js";

/** Seeding, testing and tracing: the commands that start work and read its result. */

const WAIT_OPTION = { type: "boolean" as const, description: "Wait for the work to finish (see `cavelon wait`).", cliOnly: true };

// ---------------------------------------------------------------------------
// kb upload
// ---------------------------------------------------------------------------

interface KnowledgeBase {
  id: string;
  name: string;
}

interface UploadedDocument {
  id: string;
  filename: string;
  status: string;
  operation_id?: string | null;
  file_sha256?: string | null;
  /** The documents this upload replaced, newest first; absent on an instance that does not report it. */
  replaced_document_ids?: string[] | null;
  /** created, replaced or deduplicated (identical content was already active); absent on an older instance. */
  upload_outcome?: string | null;
}

/** A document already in the knowledge base, as the instance lists it. */
interface ExistingDocument {
  id: string;
  filename: string;
  status?: string;
  is_active?: boolean;
  source_type?: string;
  parent_document_id?: string | null;
  created_at?: string;
  /** SHA-256 of the uploaded bytes, the value the upload's deduplication compares; null for a document that was no file or is older, absent on an older instance. */
  file_sha256?: string | null;
}

const fileCount = (n: number) => `${n} file${n === 1 ? "" : "s"}`;

/**
 * What the upload did with a file: the instance's `upload_outcome` where it
 * reports one. An older instance answers a file whose content is already an
 * active document of the knowledge base with that document, so an id the
 * knowledge base listed before the upload is a deduplicated file.
 */
function uploadOutcomeOf(d: UploadedDocument, before: ReadonlyMap<string, ExistingDocument>): string | null {
  if (typeof d.upload_outcome === "string" && d.upload_outcome) return d.upload_outcome;
  return before.has(d.id) ? "deduplicated" : null;
}

/** The documents' statuses now, after a wait: the upload's answer said "pending" for each. */
async function refreshStatuses(ctx: Context, kbId: string, documents: UploadedDocument[]): Promise<void> {
  try {
    const list = await callStable<ExistingDocument[]>(ctx, "GET", DOCUMENTS_ROUTE, "listing a knowledge base's documents", { params: { kb_id: [kbId] } });
    const byId = new Map((Array.isArray(list) ? list : []).map((d) => [d.id, d]));
    for (const d of documents) {
      const status = byId.get(d.id)?.status;
      if (typeof status === "string" && status) d.status = status;
    }
  } catch (error) {
    if (!(error instanceof CavelonError)) throw error;
    ctx.warn(`Could not read the documents' statuses after the wait (${error.message}); the operations above say how ingestion ended.`);
  }
}

const UPLOAD_ROUTE = "/api/v1/knowledge-bases/{kb_id}/documents/upload";
const DOCUMENTS_ROUTE = "/api/v1/knowledge-bases/{kb_id}/documents";
const ACTIVE_ROUTE = "/api/v1/knowledge-bases/{kb_id}/documents/active";

/**
 * How this instance's upload treats a file named like an existing document,
 * from the fields its upload form publishes: `replace_doc_ids` replaces the
 * documents it names once the new files are verified, and an instance that
 * offers `replace_existing` replaces a same-named active document by default.
 * An instance whose OpenAPI cannot be read is taken to do neither.
 */
interface ReplaceSupport {
  byIds: boolean;
  byName: boolean;
}

function replaceSupport(doc: OpenApiDoc | undefined, op: Operation): ReplaceSupport {
  const schema = op.requestBody?.content?.["multipart/form-data"]?.schema;
  const properties = doc && schema ? (deref(doc, schema) as { properties?: Record<string, unknown> } | undefined)?.properties : undefined;
  return { byIds: Boolean(properties?.replace_doc_ids), byName: Boolean(properties?.replace_existing) };
}

/**
 * What happens to an existing document named like a file: it stays active, the
 * instance replaces it by name or by the id the kit sends, or the kit
 * deactivates it after the upload.
 */
type ReplacePlan = "may_replace_by_name" | "stays_active" | "replaced_by_name" | "replace_by_id" | "deactivate" | "identical";
type ReplaceOutcome = "stays_active" | "replaced" | "replace_requested" | "deactivated" | "not_uploaded" | "upload_unconfirmed" | "upload_rejected" | "identical";

interface NameMatch {
  /** The local file, relative to the working folder. */
  file: string;
  filename: string;
  document_id: string;
  plan: ReplacePlan;
  outcome?: ReplaceOutcome;
  deactivation_warning?: string;
  reason?: string;
}

const shortId = (id: string) => `${id.slice(0, 8)}…`;

/** The active documents of the knowledge base; undefined, with a warning, when the instance does not list them here. */
async function existingDocuments(ctx: Context, kbId: string, replacing: boolean, publishesOpenApi: boolean): Promise<ExistingDocument[] | undefined> {
  try {
    const list = await callStable<ExistingDocument[]>(ctx, "GET", DOCUMENTS_ROUTE, "listing a knowledge base's documents", { params: { kb_id: [kbId] } });
    if (replacing && (!Array.isArray(list) || list.some(d => !d || typeof d.id !== "string" || typeof d.filename !== "string"))) {
      throw new CavelonError(ExitCode.server, {
        code: "invalid_document_list",
        message: "The instance did not return a usable document list. Check the knowledge base before uploading.",
      });
    }
    return (Array.isArray(list) ? list : []).filter((d) => d && d.is_active !== false && typeof d.filename === "string");
  } catch (error) {
    if (!(error instanceof CavelonError)) throw error;
    const unavailable = error.code === "operation_unavailable" || !publishesOpenApi && (error.status === 404 || error.status === 405);
    if (replacing && !unavailable) throw error;
    ctx.warn(`Could not list the knowledge base's documents (${error.message}); files named like an existing document are not reported.`);
    return undefined;
  }
}

/** A local file whose bytes are those of an active document: the instance would create nothing new for it. */
interface IdenticalFile {
  /** The local file, relative to the working folder. */
  file: string;
  document_id: string;
  /** The document's name, which may differ from the file's. */
  filename: string;
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

function uploadFileChanged(file: string, cwd: string): CavelonError {
  return new CavelonError(ExitCode.conflict, {
    code: "upload_file_changed",
    message: `"${path.relative(cwd, file)}" could not be verified against the upload preview. No further files were sent and no old documents were deactivated by the kit.`,
    hint: "Check the file and request a new preview before uploading.",
  });
}

async function uploadDigests(files: string[], cwd: string): Promise<string[]> {
  const digests = [];
  for (const file of files) digests.push(await sha256Of(file).catch(() => { throw uploadFileChanged(file, cwd); }));
  return digests;
}

async function verifyUploadFiles(files: string[], expected: ReadonlyMap<string, string>, cwd: string): Promise<void> {
  for (const file of files) {
    if (await sha256Of(file).catch(() => undefined) !== expected.get(file)) throw uploadFileChanged(file, cwd);
  }
}

/**
 * The files identical to an active document, by the `file_sha256` the instance
 * publishes on its documents. Undefined when the knowledge base has documents
 * and none carries a hash, as on an instance that does not publish it: then
 * nothing can be said about content. A document without a hash (not a file, or
 * older than the field) matches nothing.
 */
async function identicalFiles(files: string[], cwd: string, existing: ExistingDocument[]): Promise<IdenticalFile[] | undefined> {
  const hashed = existing.filter((d): d is ExistingDocument & { file_sha256: string } => typeof d.file_sha256 === "string" && d.file_sha256 !== "");
  if (existing.length && !hashed.length) return undefined;
  const byHash = new Map<string, ExistingDocument>();
  // The newest document of a content first, as the newest is the one a reader of the list sees.
  for (const d of [...hashed].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""))) {
    const key = d.file_sha256.toLowerCase();
    if (!byHash.has(key)) byHash.set(key, d);
  }
  const out: IdenticalFile[] = [];
  if (!byHash.size) return out;
  for (const file of files) {
    const document = byHash.get(await sha256Of(file));
    if (document) out.push({ file: path.relative(cwd, file) || file, document_id: document.id, filename: document.filename });
  }
  return out;
}

/**
 * Each active document named like a file to upload, with what this upload
 * does to it. With --replace the newest one of a name goes to the instance's
 * own replacement where it offers one; whatever it does not replace, the kit
 * deactivates after the upload.
 */
function nameMatches(files: string[], cwd: string, existing: ExistingDocument[], mode: "replace" | "keep-both" | "default", support: ReplaceSupport): NameMatch[] {
  const matches: NameMatch[] = [];
  const mapped = new Set<string>();
  for (const file of files) {
    const filename = path.basename(file);
    const same = existing.filter((d) => d.filename === filename).sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
    same.forEach((document, index) => {
      let plan: ReplacePlan = "stays_active";
      if (mode === "default" && support.byName) plan = "replaced_by_name";
      if (mode === "replace") plan = index === 0 && support.byIds && !mapped.has(filename) ? "replace_by_id" : "deactivate";
      matches.push({ file: path.relative(cwd, file) || file, filename, document_id: document.id, plan });
    });
    mapped.add(filename);
  }
  return matches;
}

/** One line per match, as the dry run and the preview say it. */
function plannedLine(match: NameMatch): string {
  const head = `${match.filename} exists (${shortId(match.document_id)})`;
  switch (match.plan) {
    case "stays_active":
      return `${head} and stays active`;
    case "may_replace_by_name":
      return `${head} and may be replaced by the upload (--keep-both keeps it)`;
    case "replaced_by_name":
      return `${head} and is replaced by the upload (--keep-both keeps it)`;
    case "replace_by_id":
      return `${head} and is replaced once the new file is verified`;
    case "deactivate":
      return `${head} and is deactivated only if the upload confirms its replacement`;
    case "identical":
      return `${head} and stays as it is: the file is identical to it`;
  }
}

function outcomeLine(match: NameMatch): string {
  const head = `${match.filename} exists (${shortId(match.document_id)})`;
  switch (match.outcome) {
    case "replaced":
      return `${head}: replaced`;
    case "replace_requested":
      return `${head}: replacement requested`;
    case "deactivated":
      return `${head}: deactivated`;
    case "not_uploaded":
      return `${head} and stays active: its new version was not uploaded`;
    case "upload_unconfirmed":
      return `${head}: the upload of its new version was not confirmed`;
    case "upload_rejected":
      return `${head}: the upload of its new version was refused`;
    default:
      return `${head} and stays active`;
  }
}

/** The hint after the lines, when a same-named document stays active without being asked to. */
function staysActiveHint(matches: NameMatch[], mode: "replace" | "keep-both" | "default"): string {
  return mode === "default" && matches.some((m) => (m.outcome ?? m.plan) === "stays_active")
    ? "Both versions answer. --replace replaces the existing document; --keep-both keeps both without this note."
    : "";
}

/**
 * The outcome of each match from the upload's answer: an instance that reports
 * `replaced_document_ids` says what it replaced; an older one replaces the ids
 * the kit sent once the new files are verified, and replaces nothing by name.
 */
function settleMatches(matches: NameMatch[], uploaded: UploadedDocument[], uploadedFiles: Set<string>, freshFiles: Set<string>, failedFiles: Map<string, ReplaceOutcome>, deduplicatedUploads: Map<string, string>): void {
  const reported = uploaded.some((d) => Array.isArray(d.replaced_document_ids));
  const replaced = new Set(uploaded.flatMap((d) => (Array.isArray(d.replaced_document_ids) ? d.replaced_document_ids : [])));
  for (const match of matches) {
    if (!uploadedFiles.has(match.file)) match.outcome = failedFiles.get(match.file) ?? "not_uploaded";
    else if (replaced.has(match.document_id)) match.outcome = "replaced";
    else if (deduplicatedUploads.get(match.file) === match.document_id) match.outcome = "identical";
    else if (match.plan === "replace_by_id" && !reported && freshFiles.has(match.file)) match.outcome = "replace_requested";
    else if (match.plan === "deactivate" && freshFiles.has(match.file)) match.outcome = undefined;
    else {
      match.outcome = "stays_active";
      if (match.plan === "deactivate") {
        match.reason = ["The upload response did not confirm this file's replacement.", match.deactivation_warning].filter(Boolean).join(" ");
      }
    }
  }
}

/** A content hash can confirm the input even when a name could also come from another file. */
function confirmsUpload(file: string, fresh: UploadedDocument[], expectedHash: string | undefined, requiresHash: boolean): boolean {
  if (expectedHash && fresh.some(document => typeof document.file_sha256 === "string" && document.file_sha256.toLowerCase() === expectedHash)) return true;
  if (requiresHash) return false;
  const named = fresh.filter(document => document.filename === path.basename(file));
  // An instance-managed replacement may have no local digest to compare.
  return named.length === 1 && (!expectedHash || !named[0]?.file_sha256);
}

/** Deactivate the documents the kit replaces itself; undefined when all went, else the error. */
async function deactivate(ctx: Context, kbId: string, matches: NameMatch[]): Promise<CavelonError | undefined> {
  const due = matches.filter((m) => m.plan === "deactivate" && m.outcome === undefined);
  if (!due.length) return undefined;
  const ids = new Set(due.map(m => m.document_id));
  try {
    await callStable(ctx, "PATCH", ACTIVE_ROUTE, "deactivating a document", {
      params: { kb_id: [kbId] },
      body: { updates: [...ids].map(id => ({ id, is_active: false })) },
    });
    for (const m of due) m.outcome = "deactivated";
    for (const m of matches) {
      if (m.reason && ids.has(m.document_id)) m.reason += " The same old document was deactivated for another confirmed input.";
    }
    return undefined;
  } catch (error) {
    if (!(error instanceof CavelonError)) throw error;
    for (const m of due) m.outcome = "stays_active";
    return error;
  }
}

export async function resolveKbId(ctx: Context, ref: string): Promise<{ id: string; name?: string }> {
  if (isUuid(ref)) return { id: ref };
  const page = await callStable<{ items: KnowledgeBase[] }>(ctx, "GET", "/api/v1/knowledge-bases", "knowledge bases", {
    query: { search: ref, page_size: 100 },
  });
  const wanted = ref.toLowerCase();
  const hits = (page.items ?? []).filter((kb) => kb.name.toLowerCase() === wanted);
  if (hits.length === 1) return { id: hits[0]!.id, name: hits[0]!.name };
  // A recent instance hides a KB order profile's own template from the list; it changes only through the profile.
  const template = hits.length ? undefined : await profileTemplateNamed(ctx, ref);
  if (template) {
    throw new CavelonError(ExitCode.failure, {
      code: "kb_not_found",
      message: `The knowledge base "${ref}" is the template of KB order profile ${template.slug}, which the instance hides and keeps for the profile.`,
      hint: `Change it through the profile: \`${cavelonCommand("kb-order", "profile", template.slug)}\` reads it, and a person edits it in Settings → KB Order.`,
      details: { order_profile: template.slug, knowledge_base_id: template.knowledge_base_id },
    });
  }
  throw new CavelonError(ExitCode.failure, {
    code: hits.length ? "kb_ambiguous" : "kb_not_found",
    message: hits.length ? `${hits.length} knowledge bases are named "${ref}".` : `No knowledge base named "${ref}".`,
    hint: `Pass its id; \`${cavelonCommand("api", "list_knowledge_bases")}\` lists them.`,
  });
}

async function collectFiles(dir: string, recursive: boolean, extensions: string[]): Promise<string[]> {
  const out: string[] = [];
  const walk = async (current: string) => {
    const entries = (await fs.readdir(current, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (recursive) await walk(full);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).slice(1).toLowerCase();
        if (extensions.length === 0 || extensions.includes(ext)) out.push(full);
      }
    }
  };
  await walk(dir);
  return out;
}

type Reason =
  | "too_large"
  | "type_not_allowed"
  | "archive_not_expanded"
  | "not_a_zip"
  | "archive_too_many_files"
  | "archive_too_large_unpacked"
  | "archive_ratio_too_high";

interface Refusal {
  file: string;
  size_bytes: number;
  extension: string;
  reason: Reason;
  /** What a zip archive declares, for the archive reasons. */
  archive?: { files: number; unpacked_bytes: number; max_ratio: number | null; max_ratio_entry: string | null };
}

/** The published limits an upload is checked against; each is undefined when the instance does not publish it. */
interface UploadLimits {
  size?: Limit;
  types?: Limit;
  /**
   * kb_upload_archive_enabled: whether the tenant expands archives at all;
   * absent on an older instance, where an empty
   * list of formats says archives are off.
   */
  enabled?: Limit;
  /** kb_upload_archive_formats: the archive types the instance expands; absent on an older instance. */
  archives?: Limit;
  entries?: Limit;
  unpacked?: Limit;
  ratio?: Limit;
}

const MB = 1024 * 1024;
const mb = (bytes: number) => (bytes / MB).toFixed(1);
const fileWith = (r: Refusal, what: string) => `${r.file} (${what})`;
/** "kb_upload_max_file_size_mb, source tenant; a tenant admin changes upload_defaults.max_file_size_mb". */
const limitNote = (limit: Limit) => `${limit.key}, source ${limit.source}; ${changedBy(limit)} changes ${limit.setting}`;

/**
 * Whether the tenant has archive uploads off: the switch says so where the
 * instance publishes it, whatever the formats
 * list; an older instance says it with an empty list of formats.
 */
function archivesOff(limits: UploadLimits): boolean {
  if (typeof limits.enabled?.value === "boolean") return !limits.enabled.value;
  return !(Array.isArray(limits.archives?.value) && limits.archives.value.length);
}

/** The entry that refuses a zip: the switch while archives are off, else the formats. */
function archiveLimit(limits: UploadLimits): Limit | undefined {
  return archivesOff(limits) && limits.enabled ? limits.enabled : (limits.archives ?? limits.enabled);
}

function formatsText(limits: UploadLimits): string {
  if (archivesOff(limits)) return "has archive uploads turned off";
  const formats = Array.isArray(limits.archives?.value) ? limits.archives.value : [];
  return formats.length ? `expands only ${formats.join(", ")}` : "expands no archive type";
}

function disabledCode(limits: UploadLimits): string {
  return archivesOff(limits) ? "archive_uploads_disabled" : "archive_format_disabled";
}

interface ReasonSpec {
  /** The limit a refusal breaks. */
  limit: (limits: UploadLimits) => Limit | undefined;
  /** The instance's own code for the same refusal. */
  code: (limits: UploadLimits) => string;
  /** How a refusal reads: each file, the verb for one file and for several, and what they break. */
  item: (r: Refusal) => string;
  verb: [string, string];
  rest: (limit: Limit, limits: UploadLimits) => string;
}

/** Each refusal, in the order the error names them; the first one present gives the code. */
const REASONS: Record<Reason, ReasonSpec> = {
  too_large: {
    limit: (l) => l.size,
    code: () => "upload_file_too_large",
    item: (r) => fileWith(r, `${mb(r.size_bytes)} MB`),
    verb: ["is", "are"],
    rest: (l) => `larger than ${String(l.value)} MB (${limitNote(l)})`,
  },
  type_not_allowed: {
    limit: (l) => l.types,
    code: () => "upload_file_type_unsupported",
    item: (r) => fileWith(r, r.extension ? `.${r.extension}` : "no extension"),
    verb: ["has a type", "have types"],
    rest: (l) => `this tenant does not accept (${limitNote(l)})`,
  },
  archive_not_expanded: {
    limit: archiveLimit,
    code: disabledCode,
    item: (r) => r.file,
    verb: ["is a zip archive,", "are zip archives,"],
    rest: (l, limits) => `and this tenant ${formatsText(limits)} (${limitNote(l)})`,
  },
  not_a_zip: {
    limit: archiveLimit,
    code: () => "archive_magic_invalid",
    item: (r) => r.file,
    verb: ["is", "are"],
    rest: () => "not a zip archive, though named .zip",
  },
  archive_too_many_files: {
    limit: (l) => l.entries,
    code: () => "archive_entry_limit_exceeded",
    item: (r) => fileWith(r, `${r.archive?.files} files`),
    verb: ["holds", "hold"],
    rest: (l) => `more files than ${String(l.value)} (${limitNote(l)})`,
  },
  archive_too_large_unpacked: {
    limit: (l) => l.unpacked,
    code: () => "archive_uncompressed_size_exceeded",
    item: (r) => fileWith(r, `${mb(r.archive?.unpacked_bytes ?? 0)} MB unpacked`),
    verb: ["unpacks", "unpack"],
    rest: (l) => `to more than ${String(l.value)} MB (${limitNote(l)})`,
  },
  archive_ratio_too_high: {
    limit: (l) => l.ratio,
    code: () => "archive_compression_ratio_exceeded",
    item: (r) => fileWith(r, `${r.archive?.max_ratio_entry ?? "a file"} at ${r.archive?.max_ratio ?? "∞"}:1`),
    verb: ["compresses", "compress"],
    rest: (l) => `a file more than ${String(l.value)}:1 (${limitNote(l)})`,
  },
};

/** The published upload limits; a limit whose `binds_when` entry is off does not bind now, so it is left out. */
function uploadLimits(limits: PublishedLimits): UploadLimits {
  const binding = (key: string) => {
    const limit = limits.byKey.get(key);
    return limit && bindsNow(limit, limits) ? limit : undefined;
  };
  return {
    size: binding("kb_upload_max_file_size_mb"),
    types: binding("kb_upload_allowed_extensions"),
    enabled: binding("kb_upload_archive_enabled"),
    archives: binding("kb_upload_archive_formats"),
    entries: binding("kb_upload_archive_max_entries"),
    unpacked: binding("kb_upload_archive_max_total_uncompressed_mb"),
    ratio: binding("kb_upload_archive_max_compression_ratio"),
  };
}

const numeric = (limit: Limit | undefined): number | undefined => (typeof limit?.value === "number" ? limit.value : undefined);

/** Why a zip archive would be refused, checked as the instance checks it before expanding it. */
async function archiveRefusal(file: string, limits: UploadLimits, warn: (message: string) => void): Promise<Pick<Refusal, "reason" | "archive"> | undefined> {
  if (archivesOff(limits)) return { reason: "archive_not_expanded" };
  // With the switch on, the formats decide where the instance lists them.
  const formats = Array.isArray(limits.archives?.value) ? new Set(limits.archives.value.map((f) => f.toLowerCase().replace(/^\./, ""))) : undefined;
  if (formats && !formats.has("zip")) return { reason: "archive_not_expanded" };
  let summary: ZipSummary;
  try {
    summary = await readZipSummary(file);
  } catch (error) {
    if (error instanceof ZipError && error.notZip) return { reason: "not_a_zip" };
    warn(`Could not read the zip directory of ${path.basename(file)} (${error instanceof Error ? error.message : String(error)}); the instance checks it.`);
    return undefined;
  }
  const archive = {
    files: summary.files,
    unpacked_bytes: summary.uncompressedBytes,
    max_ratio: Number.isFinite(summary.maxRatio) ? Math.round(summary.maxRatio * 10) / 10 : null,
    max_ratio_entry: summary.maxRatioEntry,
  };
  const entries = numeric(limits.entries);
  const unpacked = numeric(limits.unpacked);
  const ratio = numeric(limits.ratio);
  if (entries !== undefined && summary.files > entries) return { reason: "archive_too_many_files", archive };
  if (unpacked !== undefined && summary.uncompressedBytes > unpacked * MB) return { reason: "archive_too_large_unpacked", archive };
  if (ratio !== undefined && summary.maxRatio > ratio) return { reason: "archive_ratio_too_high", archive };
  return undefined;
}

/**
 * The files the instance's published upload limits refuse, checked as the
 * instance checks them: size in mebibytes, the extension after the last dot,
 * and for a zip archive whether the tenant expands archives and the file
 * count, unpacked size and compression ratio its directory declares (the
 * instance checks each file inside against the types itself). A limit the
 * instance does not publish is not checked; an instance that publishes no
 * archive rules gets the archive and decides.
 */
async function uploadRefusals(files: string[], cwd: string, published: PublishedLimits, warn: (message: string) => void): Promise<{ refusals: Refusal[]; limits: UploadLimits }> {
  const limits = uploadLimits(published);
  const size = numeric(limits.size);
  const check = {
    maxBytes: size === undefined ? undefined : size * MB,
    allowed: Array.isArray(limits.types?.value) ? new Set(limits.types.value.map((e) => e.toLowerCase().replace(/^\./, ""))) : undefined,
  };
  const refusals: Refusal[] = [];
  for (const file of files) {
    const refused = await refusalFor(file, cwd, limits, check, warn);
    if (refused) refusals.push(refused);
  }
  return { refusals, limits };
}

async function refusalFor(
  file: string,
  cwd: string,
  limits: UploadLimits,
  check: { maxBytes?: number; allowed?: Set<string> },
  warn: (message: string) => void,
): Promise<Refusal | undefined> {
  const name = path.basename(file);
  const dot = name.lastIndexOf(".");
  const extension = dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
  const bytes = (await fs.stat(file)).size;
  const base = { file: path.relative(cwd, file) || file, size_bytes: bytes, extension };
  if (check.maxBytes !== undefined && bytes > check.maxBytes) return { ...base, reason: "too_large" };
  if (extension === "zip") {
    const refused = limits.archives || limits.enabled ? await archiveRefusal(file, limits, warn) : undefined;
    return refused ? { ...base, ...refused } : undefined;
  }
  if (check.allowed && !check.allowed.has(extension)) return { ...base, reason: "type_not_allowed" };
  return undefined;
}

function clause(reason: Reason, list: Refusal[], limit: Limit, limits: UploadLimits): string {
  const { item, verb, rest } = REASONS[reason];
  const more = list.length > 5 ? ` and ${list.length - 5} more` : "";
  return `${list.slice(0, 5).map(item).join(", ")}${more} ${verb[list.length === 1 ? 0 : 1]} ${rest(limit, limits)}`;
}

function refusalError(found: { refusals: Refusal[]; limits: UploadLimits }, total: number) {
  const { refusals, limits } = found;
  const reasons = (Object.keys(REASONS) as Reason[]).filter((reason) => refusals.some((r) => r.reason === reason));
  const parts: string[] = [];
  const involved: Limit[] = [];
  for (const reason of reasons) {
    const limit = REASONS[reason].limit(limits)!;
    parts.push(clause(reason, refusals.filter((r) => r.reason === reason), limit, limits));
    if (!involved.includes(limit)) involved.push(limit);
  }
  return limitError({
    code: REASONS[reasons[0]!].code(limits),
    message: `${refusals.length} of ${total} files break this instance's upload limits, so nothing was sent: ${parts.join("; ")}.`,
    limits: involved,
    details: { refused: refusals },
    hint:
      "Leave those files out (--ext narrows the upload), or ask who can change the limit; a knowledge base may set lower limits of its own." +
      (reasons.includes("archive_not_expanded") && archivesOff(limits) && limits.enabled?.change
        ? ` A tenant admin turns archive uploads on with ${cavelonCommand("limits", "set", limits.enabled.key, "true")} (shows the change; --confirm sends it).`
        : ""),
  });
}

const BATCH_FILES = 20;
const BATCH_BYTES = 50 * 1024 * 1024;

export const kbUpload: CommandSpec = {
  name: "kb upload",
  summary: "Upload a folder's documents into a knowledge base; returns operation ids.",
  description:
    "Hidden files are skipped. Ingestion runs on the instance; `cavelon wait` follows it.\n" +
    "Files are checked against the instance's published upload limits first. A .zip goes only to a tenant that expands\n" +
    "archives, and only within its caps on file count, unpacked size and compression ratio.\n" +
    "The dry run lists same-named documents. Name-based replacement depends on document origin. Where the list\n" +
    "cannot establish eligibility, it reports a possible match. --keep-both keeps both. With --replace, the instance's\n" +
    "own replacement retires the old document when the upload is accepted. If\n" +
    "the kit must deactivate it separately, the upload response must confirm the new file. --wait delays that step until\n" +
    "successful processing. Separate deactivation needs the exact\n" +
    "preview token with --confirm, even in your own terminal. If files or the wait policy change, get a fresh preview.\n" +
    "--dry-run also names each file identical to an active document, which the upload would not create again, where the\n" +
    "instance publishes its documents' file hashes.",
  readOnly: false,
  mcpTool: "kb_upload",
  operations: ["POST /api/v1/knowledge-bases/{kb_id}/documents/upload"],
  positionals: [{ name: "dir", description: "Folder (or single file) to upload.", required: true }],
  options: {
    kb: { type: "string", value: "<kb>", description: "Knowledge base name or id (required)." },
    recursive: { type: "boolean", short: "r", description: "Include subfolders." },
    ext: { type: "string", multiple: true, value: "<ext>", description: "Only these file extensions (pdf, md, …)." },
    replace: { type: "boolean", description: "Replace active documents with the same file name." },
    "keep-both": { type: "boolean", description: "Keep active documents with the same file name next to the new ones." },
    confirm: { type: "boolean", mcpToken: true, requireConfirmToken: true, description: "With --replace, deactivate the old documents the instance does not replace itself; without confirmation nothing is sent." },
    "dry-run": { type: "boolean", description: "List what would be uploaded, replaced and found identical; upload nothing." },
    wait: WAIT_OPTION,
    timeout: TIMEOUT_OPTION,
  },
  examples: [
    "cavelon kb upload ./docs --kb FAQ",
    "cavelon kb upload ./docs/bergbahn-faq.md --kb FAQ --replace --dry-run",
    "cavelon kb upload ./manuals --kb FAQ -r --ext pdf --wait --timeout 5m",
  ],
  async run(ctx, input) {
    const dirArg = positional(input, "dir")!;
    const dir = await confinedPath(ctx, dirArg, "The folder");
    const kbRef = stringOption(input, "kb");
    if (!kbRef) throw usageError("Which knowledge base?", "Pass --kb <name-or-id>.");
    const mode = boolOption(input, "replace") ? "replace" : boolOption(input, "keep-both") ? "keep-both" : "default";
    if (mode === "replace" && boolOption(input, "keep-both")) throw usageError("--replace and --keep-both exclude each other.");
    const rawTimeout = ctx.mode === "cli" ? stringOption(input, "timeout") : undefined;
    const wait = boolOption(input, "wait") && ctx.mode === "cli";
    const waitMs = wait && mode === "replace" ? timeoutMs(ctx, rawTimeout) : undefined;
    const printedTimeout = rawTimeout ?? (waitMs !== undefined ? `${waitMs}ms` : undefined);
    const deactivation = wait ? "after_processing" : "after_upload";
    const timing = wait
      ? "The kit deactivates documents with confirmed replacements only after successful processing. Those documents stay active if processing cannot be verified. The instance handles its own replacements when it accepts the upload."
      : "The kit deactivates the old documents with confirmed replacements after upload, without waiting for processing.";
    const extensions = listOption(input, "ext").flatMap((e) => e.split(",")).map((e) => e.replace(/^\./, "").toLowerCase()).filter(Boolean);
    let stat;
    try {
      stat = await fs.stat(dir);
    } catch {
      throw usageError(`${dir} does not exist.`);
    }
    const files = stat.isFile() ? [dir] : await collectFiles(dir, boolOption(input, "recursive"), extensions);
    if (files.length === 0) throw usageError(`No files to upload in ${dir}.`, extensions.length ? `Only ${extensions.join(", ")} files were considered.` : undefined);
    // Checked before anything is sent, against the limits the instance publishes for this tenant.
    const published = await limitsOrWarn(ctx);
    if (published?.published) {
      const found = await uploadRefusals(files, ctx.io.cwd, published, (message) => ctx.warn(message));
      if (found.refusals.length) throw refusalError(found, files.length);
    }
    const kb = await resolveKbId(ctx, kbRef);
    const { doc, op } = await workflowOperation(ctx, "POST", UPLOAD_ROUTE, "document upload");
    const support = replaceSupport(doc, op);
    const existing = await existingDocuments(ctx, kb.id, mode === "replace", Boolean(doc));
    const matches = existing ? nameMatches(files, ctx.io.cwd, existing, mode, support) : [];
    const relative = (file: string) => path.relative(ctx.io.cwd, file) || file;
    const rel = files.map(relative);
    const nameCounts = new Map<string, number>();
    for (const file of files) {
      const name = path.basename(file);
      nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
    }
    const containsArchive = files.some(file => path.extname(file).toLowerCase() === ".zip");
    const requiresHash = (name: string) => containsArchive || (nameCounts.get(name) ?? 0) > 1;
    const deactivations = matches.filter(m => m.plan === "deactivate");
    for (const match of deactivations) {
      if (requiresHash(match.filename)) {
        const cause = containsArchive ? "The upload includes a ZIP archive." : "More than one input has this filename.";
        match.deactivation_warning = `${cause} Separate deactivation requires a matching file hash in the upload response.`;
      }
    }
    if (boolOption(input, "dry-run") && mode === "default" && support.byName) {
      // The list does not expose every ownership key used by name matching.
      const byId = new Map(existing?.map(d => [d.id, d]));
      for (const match of matches) {
        const d = byId.get(match.document_id);
        match.plan = d?.parent_document_id || (d?.source_type && d.source_type !== "upload") ? "stays_active" : "may_replace_by_name";
      }
    }
    const planned = matches.map(({ outcome: _outcome, ...m }) => m);
    const previewLines = (match: NameMatch) => [plannedLine(match),
      ...(match.deactivation_warning ? [`Warning: ${match.file}: ${match.deactivation_warning}`] : [])];
    if (boolOption(input, "dry-run")) {
      ctx.changePreview = {};
      const identical = existing ? await identicalFiles(files, ctx.io.cwd, existing) : undefined;
      // A same-named document the file is identical to is what the upload answers with: nothing of it is replaced or deactivated.
      const isIdentical = (m: NameMatch) => Boolean(identical?.some((i) => i.file === m.file && i.document_id === m.document_id));
      const differing = matches.filter((m) => !isIdentical(m));
      const dryHint = support.byName ? "" : staysActiveHint(differing, mode);
      const dryDeactivations = differing.filter((m) => m.plan === "deactivate");
      // A file identical to an active document creates nothing new, so the dry run does not count it as an upload.
      const same = new Set((identical ?? []).map((i) => i.file));
      const fresh = rel.filter((f) => !same.has(f));
      return {
        data: {
          kb: kbRef,
          files: rel,
          count: rel.length,
          new_files: fresh,
          dry_run: true,
          existing: planned.map((m, index) => (identical ? { ...m, identical: isIdentical(matches[index]!), ...(isIdentical(matches[index]!) ? { plan: "identical" } : {}) } : m)),
          content_compared: identical !== undefined,
          identical: identical ?? [],
          ...(dryDeactivations.length ? { deactivation, ...(waitMs !== undefined ? { timeout_ms: waitMs } : {}) } : {}),
        },
        text: [
          fresh.length ? `Would upload ${fileCount(fresh.length)}:` : "Nothing new to upload:",
          ...fresh,
          ...(identical ?? []).map(
            (i) =>
              `${i.file}: identical to the active document ${shortId(i.document_id)}${i.filename === path.basename(i.file) ? "" : ` (${i.filename})`}; nothing new would be created (deduplicated)`,
          ),
          ...differing.flatMap(previewLines),
          ...(dryHint ? [dryHint] : []),
          ...(dryDeactivations.length ? [timing, "Confirm the exact replacement preview before uploading."] : []),
        ].join("\n"),
      };
    }
    const suppliedToken = mode === "replace" && typeof input.options.confirm === "string" && input.options.confirm !== "";
    const digests = deactivations.length || suppliedToken ? await uploadDigests(files, ctx.io.cwd) : undefined;
    const gate = digests ? await confirmation(ctx, input, "kb_upload", {
      kb: kb.id, files: rel.map((file, index) => ({ file, sha256: digests[index] })), existing: planned,
      deactivation, ...(waitMs !== undefined ? { timeout_ms: waitMs } : {}),
    }, { requireToken: true, replay: { options: { timeout: printedTimeout } } }) : undefined;
    if (gate && !gate.confirmed) {
      const confirm = gate.confirm(cavelonCommand(
        "kb",
        "upload",
        dirArg,
        "--kb",
        kbRef,
        ...(boolOption(input, "recursive") ? ["--recursive"] : []),
        ...extensions.flatMap((e) => ["--ext", e]),
        "--replace",
        ...(wait ? ["--wait"] : []),
        ...(printedTimeout !== undefined ? ["--timeout", printedTimeout] : []),
        "--confirm",
      ));
      return {
        data: { kb: { id: kb.id, name: kb.name ?? null }, files: rel, count: rel.length, uploaded: false, existing: planned,
          deactivation, ...(waitMs !== undefined ? { timeout_ms: waitMs } : {}), confirm, ...gate.fields },
        text: [
          `--replace uploads ${fileCount(rel.length)} and plans separate deactivation for the following replacements:`,
          ...matches.flatMap(previewLines),
          timing,
          gate.where, ...(gate.mismatch ? [gate.mismatch] : []),
          `Nothing was sent. Confirm this plan with: ${confirm}`,
        ].join("\n"),
        ...(gate.exitCode ? { exitCode: gate.exitCode } : {}),
      };
    }
    const documents: UploadedDocument[] = [];
    const uploadedFiles = new Set<string>();
    const freshFiles = new Set<string>();
    const failedFiles = new Map<string, ReplaceOutcome>();
    const listed = new Map((existing ?? []).map(d => [d.id, d]));
    const outcomes = new Map<UploadedDocument, string | null>();
    const deduplicatedUploads = new Map<string, string>();
    const unattributed = new Set<string>();
    let failure: { error: CavelonError; notUploaded: string[]; unconfirmed: string[]; rejected: string[] } | undefined;
    const expected = digests ? new Map(files.map((file, index) => [file, digests[index]!] as const)) : undefined;
    const sendBatches = async () => {
      // Batches keep each request bounded in size and time.
      const batches: string[][] = [];
      let current: string[] = [];
      let bytes = 0;
      try {
        for (const file of files) {
          const { size } = await fs.stat(file).catch(error => {
            if (expected) throw uploadFileChanged(file, ctx.io.cwd);
            throw error;
          });
          if (current.length && (current.length >= BATCH_FILES || bytes + size > BATCH_BYTES)) {
            batches.push(current);
            current = [];
            bytes = 0;
          }
          current.push(file);
          bytes += size;
        }
        if (current.length) batches.push(current);
        if (expected) await verifyUploadFiles(files, expected, ctx.io.cwd);
      } catch (error) {
        if (!(error instanceof CavelonError) || error.code !== "upload_file_changed") throw error;
        failure = { error, notUploaded: rel, unconfirmed: [], rejected: [] };
        return;
      }
      const client = await ctx.client();
      for (const [index, batch] of batches.entries()) {
        const names = new Set(batch.map((f) => path.basename(f)));
        const replaceIds = Object.fromEntries(matches.filter((m) => m.plan === "replace_by_id" && names.has(m.filename)).map((m) => [m.filename, m.document_id]));
        const fields: Record<string, unknown> = {};
        if (Object.keys(replaceIds).length) fields.replace_doc_ids = stringifyJson(replaceIds);
        if (mode === "keep-both" && support.byName) fields.replace_existing = false;
        try {
          const uploads = await Promise.all(batch.map(async file => ({
            field: "files", path: file, content: expected ? await openAsBlob(file).catch(() => {
              throw uploadFileChanged(file, ctx.io.cwd);
            }) : undefined,
          })));
          if (expected) await verifyUploadFiles(batch, expected, ctx.io.cwd);
          const { data: uploaded, status } = await callOperation(ctx, client, doc, op, {
            params: { kb_id: [kb.id] },
            body: Object.keys(fields).length ? fields : undefined,
            files: uploads,
            timeoutMs: 300_000,
          });
          if (!Array.isArray(uploaded) ||
              uploaded.some(d => !d || typeof d.id !== "string" || typeof d.filename !== "string")) {
            throw new CavelonError(ExitCode.server, {
              code: "invalid_upload_response", status,
              message: "The instance reported success but returned an unusable document list for the batch.",
              hint: "Read the knowledge base before retrying.",
            });
          }
          const received = uploaded as UploadedDocument[];
          documents.push(...received);
          const fresh: UploadedDocument[] = [];
          const deduplicated: UploadedDocument[] = [];
          for (const document of received) {
            const outcome = uploadOutcomeOf(document, listed);
            outcomes.set(document, outcome);
            if (outcome === "deduplicated") deduplicated.push(document);
            else if (outcome === "created" || outcome === "replaced" || outcome === null) fresh.push(document);
          }
          const candidatesByFile = new Map<string, string[]>();
          const ambiguous = new Set<string>();
          const archive = batch.some(file => path.extname(file).toLowerCase() === ".zip");
          for (const file of batch) {
            uploadedFiles.add(relative(file));
            if (confirmsUpload(file, fresh, expected?.get(file), requiresHash(path.basename(file)))) freshFiles.add(relative(file));
          }
          const unresolved = archive ? batch : batch.filter(file => !freshFiles.has(relative(file)));
          for (const document of deduplicated) {
            // A deduplicated row names the stored document, not the input.
            // A checksum or a sole unidentified plain file can tie the row to its input.
            const hash = listed.get(document.id)?.file_sha256;
            const compareHash = !archive && typeof hash === "string" && hash.length > 0 && expected !== undefined;
            const candidates = compareHash ? unresolved.filter(file => expected.get(file) === hash.toLowerCase()) : unresolved;
            const file = candidates.length === 1 ? candidates[0] : undefined;
            if (file && !archive) {
              candidatesByFile.set(file, [...(candidatesByFile.get(file) ?? []), document.id]);
            } else {
              unattributed.add(document.id);
              for (const file of candidates.length ? candidates : unresolved) ambiguous.add(file);
            }
          }
          for (const [file, ids] of candidatesByFile) {
            if (ids.length === 1 && !ambiguous.has(file)) deduplicatedUploads.set(relative(file), ids[0]!);
            else for (const id of ids) unattributed.add(id);
          }
        } catch (error) {
          if (!(error instanceof CavelonError)) throw error;
          const unconfirmed = error.code === "network_error" || error.code === "request_timeout" ||
            error.status !== undefined && (error.status < 400 || error.status >= 500 || error.status === 408);
          const rejected = !unconfirmed && error.status !== undefined;
          if (!unconfirmed && !rejected && !documents.length && error.code !== "upload_file_changed") throw error;
          for (const file of batch) failedFiles.set(relative(file), unconfirmed ? "upload_unconfirmed" : rejected ? "upload_rejected" : "not_uploaded");
          failure = {
            error,
            notUploaded: batches.slice(unconfirmed || rejected ? index + 1 : index).flat().map(relative),
            unconfirmed: unconfirmed ? batch.map(relative) : [],
            rejected: rejected ? batch.map(relative) : [],
          };
          break;
        }
      }
    };
    await sendBatches();
    settleMatches(matches, documents, uploadedFiles, freshFiles, failedFiles, deduplicatedUploads);
    const deduplicated = documents.filter((d) => outcomes.get(d) === "deduplicated");
    const fresh = documents.filter((d) => !deduplicated.includes(d));
    // A deduplicated document answers with the operation that ingested it once; there is nothing new to wait for.
    const operationIds = fresh.map((d) => d.operation_id).filter((id): id is string => Boolean(id));
    const created = fresh.length;
    const summary = () => ({
      kb: { id: kb.id, name: kb.name ?? null },
      documents: documents.map((d) => ({
        id: d.id,
        filename: d.filename,
        status: d.status,
        operation_id: d.operation_id ?? null,
        upload_outcome: outcomes.get(d) ?? null,
        ...(Array.isArray(d.replaced_document_ids) ? { replaced_document_ids: d.replaced_document_ids } : {}),
      })),
      operation_ids: operationIds,
      existing: matches,
      ...(deduplicatedUploads.size ? { deduplicated_uploads: [...deduplicatedUploads].map(([file, document_id]) => ({ file, document_id })) } : {}),
      ...(unattributed.size ? { unattributed_deduplications: [...unattributed] } : {}),
    });
    const matchLines = () => {
      const note = unattributed.size ? "" : staysActiveHint(matches, mode);
      return [
        ...[...deduplicatedUploads].map(([file, id]) => `${file}: identical to the active document ${shortId(id)}; nothing new was created (deduplicated)`),
        ...(unattributed.size ? ["The instance reported deduplication without identifying the matching input. Old documents with an unconfirmed replacement stay active."] : []),
        ...matches.filter((m) => m.outcome !== "identical").map(m => m.reason
          ? `Warning: ${m.file}: ${m.reason} Check the knowledge base with ${cavelonCommand("kb", "documents", "--kb", kb.id)}.`
          : outcomeLine(m)),
        ...(note ? [note] : []),
      ];
    };
    const uploadedText = (where: string) =>
      created ? `Uploaded ${fileCount(created)}${where}.`
        : unattributed.size ? `Nothing new uploaded${where}.`
          : deduplicated.length ? `Nothing new uploaded${where}: the content of ${deduplicated.length === 1 ? "the file is" : "every file is"} already active.`
            : "The instance accepted the upload and returned no documents.";
    const held = () => documents.filter(d => d.status === "held");
    const privacyReview = () => held().length ? {
      held_documents: held().map(d => d.id),
      needs_person: "A person reviews and releases the held documents in the Admin; tokens cannot release them.",
    } : {};
    const heldLines = () => held().map(d => `${d.filename}: held for privacy review and unavailable for search or reading. A person reviews it in the Admin.`);
    const protectHeldReplacements = () => {
      if (!held().length) return false;
      for (const match of deactivations) {
        if (match.outcome !== undefined) continue;
        match.outcome = "stays_active";
        match.reason = "The old document stays active because the upload includes documents held for privacy review.";
      }
      return true;
    };
    if (operationIds.length < fresh.length) ctx.warn("The instance returned no operation id for some documents; it may be older than the operations API.");
    if (failure) {
      const hasHeld = protectHeldReplacements();
      const keepOld = hasHeld || wait || failure.unconfirmed.length > 0 || failure.error.code === "upload_file_changed";
      if (keepOld) for (const match of deactivations) if (match.outcome === undefined) match.outcome = "stays_active";
      const refused = keepOld ? undefined : await deactivate(ctx, kb.id, matches);
      if (refused) ctx.warn(`The old documents stay active: ${refused.message}`);
      const changed = failure.error.code === "upload_file_changed";
      return {
        data: { ...summary(), ...privacyReview(), error: failure.error.toJSON(), not_uploaded: failure.notUploaded,
          confirmed_uploads: [...uploadedFiles],
          ...(changed || failure.unconfirmed.length ? { unconfirmed_uploads: failure.unconfirmed } : {}),
          ...(failure.rejected.length ? { rejected_uploads: failure.rejected } : {}) },
        text: [
          `Upload confirmed (${uploadedFiles.size}): ${[...uploadedFiles].join(", ") || "none"}. ${failure.error.message}`,
          ...(failure.unconfirmed.length ? [`Upload receipt unconfirmed: ${failure.unconfirmed.join(", ")}. Read the knowledge base before retrying.`] : []),
          ...(failure.rejected.length ? [`Upload refused: ${failure.rejected.join(", ")}`] : []),
          ...(failure.notUploaded.length ? [`Not uploaded: ${failure.notUploaded.join(", ")}`] : []),
          ...matchLines(),
          ...heldLines(),
          ...(operationIds.length ? [`Wait for the uploaded ones with: ${cavelonCommand("wait", ...operationIds)}`] : []),
        ].join("\n"),
        exitCode: failure.error.exitCode,
        isError: true,
      };
    }
    if (waitMs !== undefined && operationIds.length < fresh.length && deactivations.some(match => match.outcome === undefined)) {
      protectHeldReplacements();
      for (const match of deactivations) if (match.outcome === undefined) match.outcome = "stays_active";
      return {
        data: { ...summary(), ...privacyReview(), settled: false },
        text: [uploadedText(""), "The old documents stay active: the instance did not identify every ingestion operation.", ...matchLines(), ...heldLines()].join("\n"),
        exitCode: ExitCode.needsAction,
      };
    }
    if (wait && operationIds.length) {
      const waited = await waitAndReport(ctx, operationIds, waitMs ?? timeoutMs(ctx, rawTimeout));
      await refreshStatuses(ctx, kb.id, documents);
      // The old documents keep answering until the new ones are ingested; a failed ingestion keeps them.
      const hasHeld = protectHeldReplacements();
      const ready = waited.exitCode === ExitCode.ok && !hasHeld;
      const refused = ready ? await deactivate(ctx, kb.id, matches) : undefined;
      if (!ready) for (const m of matches) if (m.outcome === undefined) m.outcome = "stays_active";
      if (refused) ctx.warn(`The old documents stay active: ${refused.message}`);
      return {
        data: { ...summary(), ...waited.data, ...privacyReview() },
        text: [uploadedText(""), ...matchLines(), waited.text, ...heldLines()].join("\n"),
        exitCode: waited.exitCode !== ExitCode.ok ? waited.exitCode : refused?.exitCode ?? (hasHeld ? ExitCode.needsAction : ExitCode.ok),
      };
    }
    if (protectHeldReplacements()) {
      return { data: { ...summary(), ...privacyReview() }, text: [uploadedText(` to ${kb.name ?? kb.id}`), ...matchLines(), ...heldLines()].join("\n"), exitCode: ExitCode.needsAction };
    }
    const refused = await deactivate(ctx, kb.id, matches);
    if (refused) ctx.warn(`The old documents stay active: ${refused.message}`);
    return {
      data: summary(),
      text: [
        uploadedText(` to ${kb.name ?? kb.id}`),
        ...matchLines(),
        ...(operationIds.length ? [`Operations: ${operationIds.length}`, `Wait with: ${cavelonCommand("wait", ...operationIds)}`] : []),
      ].join("\n"),
      exitCode: refused?.exitCode,
    };
  },
};

// ---------------------------------------------------------------------------
// test run
// ---------------------------------------------------------------------------

interface Suite {
  id: string;
  name: string;
  harness_id?: string | null;
  archived_at?: string | null;
  tags?: string[] | null;
  /** What the suite is for, where the instance publishes it (a campaign's question check: "engagement_check"). */
  purpose?: string | null;
  /** Whether the suite's runs vote in the solution's readiness, where the instance publishes it. */
  counts_for_readiness?: boolean | null;
  /** The keys of the suite's run profiles, where the instance publishes them. */
  profiles?: string[] | null;
}

/** The tags that mark a campaign's question check on an instance that publishes neither purpose nor readiness vote. */
const ENGAGEMENT_TAG = "engagement";
const RULE_TAG_PREFIX = "rule:";

/**
 * A suite that never votes in readiness, such as a campaign's question check:
 * a content check for its author, not evidence of the solution's behaviour, so
 * a whole-solution run leaves it out. The instance's own mark decides where it
 * publishes one; an older instance's campaign checks carry the `engagement` tag
 * and a `rule:<id>` tag.
 */
function votesNot(suite: Suite): boolean {
  if (typeof suite.counts_for_readiness === "boolean") return !suite.counts_for_readiness;
  const tags = Array.isArray(suite.tags) ? suite.tags : [];
  return tags.includes(ENGAGEMENT_TAG) && tags.some((t) => typeof t === "string" && t.startsWith(RULE_TAG_PREFIX) && t.length > RULE_TAG_PREFIX.length);
}

/** A campaign's question check, by the instance's mark or, on an older instance, by its tags. */
function isQuestionCheck(suite: Suite): boolean {
  if (suite.purpose) return suite.purpose === "engagement_check";
  const tags = Array.isArray(suite.tags) ? suite.tags : [];
  return tags.includes(ENGAGEMENT_TAG);
}

type SkipReason = "not_in_readiness" | "no_profile";

/** A skipped suite as `test run` reports it. */
function skippedView(suite: Suite, reason: SkipReason = "not_in_readiness") {
  return { suite: suite.name, suite_id: suite.id, ...(suite.purpose ? { purpose: suite.purpose } : {}), reason };
}

/** The line that names the suites a whole-solution run left out, and how to run one. */
function skippedText(skipped: Suite[]): string {
  if (!skipped.length) return "";
  const names = skipped.map((s) => `"${s.name}"`).join(", ");
  // A suite a person keeps out of the vote is no question check; the line says why only when it knows.
  const why = skipped.every(isQuestionCheck) ? " (campaign question checks)" : "";
  return (
    `Skipped ${skipped.length === 1 ? "1 suite that does" : `${skipped.length} suites that do`} not vote in readiness${why}: ${names}. ` +
    `Run one with: ${cavelonCommand("test", "run", "--suite", skipped[0]!.name)}`
  );
}

/** The line that names the suites without the run profile asked for. */
function withoutProfileText(skipped: Suite[], profile: string): string {
  if (!skipped.length) return "";
  const names = skipped.map((s) => `"${s.name}"`).join(", ");
  return `Skipped ${skipped.length === 1 ? "1 suite" : `${skipped.length} suites`} without the run profile "${profile}": ${names}.`;
}

/** Whether a suite has the run profile, or undefined when the instance's listing does not say. */
function hasProfile(suite: Suite, profile: string): boolean | undefined {
  return Array.isArray(suite.profiles) ? suite.profiles.includes(profile) : undefined;
}

/** An instance whose run route does not take the field is older than run profiles; nothing is sent then. */
async function requireRunField(ctx: Context, field: "profile" | "tags" | "experience"): Promise<void> {
  const { doc, op } = await workflowOperation(ctx, "POST", "/api/v1/test-suites/{suite_id}/runs", "test runs");
  const schema = doc ? jsonBodySchema(op) : undefined;
  const properties = doc && schema ? (deref(doc, schema) as { properties?: Record<string, unknown> } | undefined)?.properties : undefined;
  if (properties && field in properties) return;
  throw new CavelonError(ExitCode.failure, {
    code: "operation_unavailable",
    message: `This instance's OpenAPI does not establish support for ${field} in test runs (POST /api/v1/test-suites/{suite_id}/runs), so nothing was sent.`,
    hint:
      field === "experience"
        ? `The instance may be older than Experience (agents that learn from earlier runs) or its request schema unavailable; without it, a test run is the usual one. \`${cavelonCommand("status")}\` shows its version.`
        : `The instance may be older than run profiles or its request schema unavailable. Restore its published contract, or run the whole suite instead. \`${cavelonCommand("status")}\` shows its version.`,
    details: { sent: false },
  });
}

/** What a run is waited for by: its batch when it is a pass of one, so --wait covers every pass. */
function waitIdOf(run: TestRun): string | null {
  return run.batch_operation_id ?? run.operation_id ?? null;
}

const EXPERIENCE_CHOICES = ["on", "off", "waiting"];

/** The line that says the runs are a measurement, not a verdict on the solution. */
function measurementText(experience: string | undefined): string {
  return experience === "off" || experience === "waiting" ? `These runs are ${measuredText(experience)}.` : "";
}

/** The counts of a test run's summary that it carries, and what kept it from passing. */
function summaryText(summary: Record<string, unknown>): string {
  const verdict = runVerdict(summary);
  const shown = ["passed", "failed", "errors"].filter((k) => k in summary).map((k) => k + " " + String(summary[k]));
  const others = Object.fromEntries(Object.entries(verdict.counts).filter(([k]) => !["failed", "errors"].includes(k)));
  if (Object.keys(others).length) shown.push(countsText(others));
  if ("pass_rate" in summary) shown.push(`pass_rate ${String(summary.pass_rate)}`);
  if (verdict.comparable === false) {
    shown.push(`not comparable${verdict.non_comparable_reasons.length ? ` (${verdict.non_comparable_reasons.join(", ")})` : ""}`);
  }
  return shown.join("  ");
}

/** The `skipped` entry of `test run`'s data: suites that do not vote, then suites without the profile. */
function skippedData(skipped: Suite[], withoutProfile: Suite[]) {
  const all = [...skipped.map((s) => skippedView(s)), ...withoutProfile.map((s) => skippedView(s, "no_profile"))];
  return all.length ? { skipped: all } : {};
}

/** `cavelon wait` for the runs still going, with the caller's timeout so each call fits the same shell limit. */
function resumeCommand(pending: string[], timeout: string | undefined): string {
  return cavelonCommand("wait", ...pending, ...(timeout ? ["--timeout", timeout] : []));
}

async function selectRunSuites(ctx: Context, input: Input, harnessRef: string | undefined, harnessId: string | undefined, profile: string | undefined) {
  const suites = await callStable<Suite[]>(ctx, "GET", "/api/v1/test-suites", "test suites", {
    query: { harness_id: harnessId },
  });
  const wanted = listOption(input, "suite");
  let chosen: Suite[];
  let skipped: Suite[] = [];
  let withoutProfile: Suite[] = [];
  if (wanted.length) {
    chosen = wanted.map((ref) => {
      const hit = suites.find((s) => s.id === ref) ?? suites.filter((s) => s.name.toLowerCase() === ref.toLowerCase());
      if (Array.isArray(hit)) {
        if (hit.length === 1) return hit[0]!;
        throw new CavelonError(ExitCode.failure, {
          code: hit.length ? "suite_ambiguous" : "suite_not_found",
          message: hit.length ? `${hit.length} suites are named "${ref}"; pass its id.` : `No test suite "${ref}"${harnessRef ? ` for ${harnessRef}` : ""}.`,
          hint: `\`${cavelonCommand("api", "list_suites")}\` lists the suites.`,
        });
      }
      return hit;
    });
    const lacking = profile === undefined ? undefined : chosen.find((s) => hasProfile(s, profile) === false);
    if (lacking) {
      throw new CavelonError(ExitCode.failure, {
        code: "profile_unknown",
        message: `The suite "${lacking.name}" has no run profile "${profile}", so nothing was sent.`,
        hint: `\`${cavelonCommand("api", "list_suites")}\` lists each suite's profiles.`,
        details: { sent: false },
      });
    }
  } else {
    const current = suites.filter((s) => !s.archived_at);
    skipped = current.filter(votesNot);
    chosen = current.filter((s) => !votesNot(s));
    if (profile !== undefined) {
      withoutProfile = chosen.filter((s) => hasProfile(s, profile) === false);
      chosen = chosen.filter((s) => hasProfile(s, profile) !== false);
    }
    if (chosen.length === 0 && withoutProfile.length) {
      throw new CavelonError(ExitCode.failure, {
        code: "no_suites",
        message: `${harnessRef ? `${harnessRef} has no test suites` : "This tenant has no test suites"} with the run profile "${profile}". ${withoutProfileText(withoutProfile, profile!)}`,
      });
    }
    if (chosen.length === 0) {
      throw new CavelonError(ExitCode.failure, {
        code: "no_suites",
        message:
          (harnessRef ? `${harnessRef} has no test suites` : "This tenant has no test suites") +
          (skipped.length ? ` that vote in readiness. ${skippedText(skipped)}` : "."),
      });
    }
  }
  return { chosen, skipped, withoutProfile };
}

export const testRun = {
  name: "test run",
  summary: "Start test-suite runs; returns operation ids.",
  description:
    "Without --suite, runs every suite of the solution (--harness, or cavelon.yaml's harness), except suites that never\n" +
    "vote in readiness, such as a campaign's question checks: they are listed as skipped, and --suite runs one.\n" +
    "--profile runs one of each suite's run profiles, by its key, in place of the whole suite: without --suite, every\n" +
    "suite that has it, the others listed as skipped. Where a suite's gate names a profile, only a run of that profile\n" +
    "counts for publishing. --tags runs the cases carrying one of the tags. An instance older than run profiles refuses\n" +
    "both before anything is sent. An unavailable request schema also refuses both; whole-suite runs keep their fallback.\n" +
    "--experience off runs the cases without what the solution's agents learned from earlier runs (Experience);\n" +
    "--experience waiting hands them the insights that wait for review too. Such a run is a measurement: it votes for no\n" +
    "release gate or readiness and is no baseline. --experience on (the default) sends nothing. An instance older than\n" +
    "Experience refuses off and waiting before anything is sent. A waited run's result says what the agents held and\n" +
    "what the run's stages were handed.\n" +
    "With --wait, exits 1 when a case failed or a run measured nothing comparable (cases not run, technical errors),\n" +
    "5 when answers wait for a manual verdict or a value a case needs. A profile that repeats its cases as separate runs\n" +
    "starts a batch: --wait judges each finished pass. A known failure exits 1 even if the timeout leaves a later pass\n" +
    "running. Resume with the batch operation id. A corrected verdict replaces an earlier failure for that pass.\n" +
    "Failure counts take priority over rounded pass rates. A rate below 1 alone means failure with no exact count.\n" +
    "Missing verdicts and contradictory evidence of success give an unknown verdict (exit 1).\n" +
    "After a positive timeout, allow up to 5 s extra for one final check across all open IDs.\n" +
    "If the wait expires reading a succeeded operation's verdict, unknown_results records exit 6 and\n" +
    "start_status shows the earlier state. Optional case and Experience reads use only time left after verdict checks.\n" +
    "--as-chat-user chooses a Chat User reader for these runs only, for knowledge and identity-bound database queries;\n" +
    "it never edits a saved suite. Without the option, uses each suite's saved reader. Choose an id with\n" +
    "`cavelon api list_chat_users -p tenant_id=<tenant_id>`; check email_verified for email-bound queries.\n" +
    "Where the instance publishes the matching needs_a_person_when restriction, an API key cannot choose this reader\n" +
    "(exit 5, nothing sent): a person chooses it in the Admin or with their personal access token. A key with access to the run operation can use\n" +
    "a suite whose reader a person saved. Older instances that omit the restriction leave the decision to the server.\n" +
    "Chat and dialogue suites use the internal runner. Test signed corpus selection through the host application's end-user sign-in.",
  readOnly: false,
  mcpTool: "test_run",
  operations: ["POST /api/v1/test-suites/{suite_id}/runs"],
  options: {
    suite: { type: "string", multiple: true, value: "<suite>", description: "Suite name or id." },
    harness: { type: "string", value: "<harness>", description: "The solution to run against: its name, slug or id." },
    "as-chat-user": AS_CHAT_USER_OPTION,
    profile: { type: "string", value: "<profile>", description: "Run this run profile of each suite (its key), in place of the whole suite." },
    tags: { type: "string", multiple: true, value: "<tag>", description: "Run only the cases carrying one of these tags." },
    experience: {
      type: "string",
      value: "<mode>",
      description: "on (default), off (without what the agents learned) or waiting (with the insights that wait for review too); off and waiting measure, no gate vote.",
    },
    wait: WAIT_OPTION,
    timeout: TIMEOUT_OPTION,
    "idempotency-key": { type: "string", value: "<key>", description: "Send an Idempotency-Key with each start." },
  },
  examples: [
    "cavelon test run --suite smoke --wait --timeout 10m",
    "cavelon test run --harness support --json",
    "cavelon test run --profile s0 --wait",
    "cavelon test run --profile s2 --experience off --wait",
  ],
  // A contributor session can pass the UUID it already verified. CLI and MCP inputs always use normal selection.
  async run(ctx, input, approved?: { id: string; harness_id: string }) {
    const session = await ctx.session();
    const profile = stringOption(input, "profile");
    const tags = listOption(input, "tags");
    if (profile !== undefined && tags.length) throw usageError("Give --profile or --tags, not both.");
    if (profile !== undefined) await requireRunField(ctx, "profile");
    if (tags.length) await requireRunField(ctx, "tags");
    const experience = stringOption(input, "experience");
    if (experience !== undefined && !EXPERIENCE_CHOICES.includes(experience)) throw usageError("--experience takes on, off or waiting.");
    // "on" is what a test run does without the field, so it is not sent and works on any instance.
    const measuring = experience === "off" || experience === "waiting" ? experience : undefined;
    if (measuring) await requireRunField(ctx, "experience");
    const reader = await chatUserReader(ctx, input, "/api/v1/test-suites/{suite_id}/runs");
    const harnessRef = approved?.harness_id ?? stringOption(input, "harness") ?? session.project?.harness;
    const harnessId = harnessRef ? await resolveHarnessId(ctx, harnessRef) : undefined;
    const { chosen, skipped, withoutProfile } = approved
      ? { chosen: [approved], skipped: [], withoutProfile: [] }
      : await selectRunSuites(ctx, input, harnessRef, harnessId, profile);
    const key = stringOption(input, "idempotency-key");
    const runs: TestRun[] = [];
    for (const suite of chosen) {
      const body: Record<string, unknown> = { ...reader };
      if (harnessId) body.harness_id = harnessId;
      if (profile !== undefined) body.profile = profile;
      if (tags.length) body.tags = tags;
      if (measuring) body.experience = measuring;
      runs.push(
        await callStable<TestRun>(ctx, "POST", "/api/v1/test-suites/{suite_id}/runs", "test runs", {
          params: { suite_id: [suite.id] },
          body,
          headers: key ? { "Idempotency-Key": `${key}:${suite.id}` } : undefined,
        }).catch((error: unknown) => { throw chatUserReaderError(error, reader); }),
      );
    }
    const starts = new Map<string, TestRun>();
    for (const run of runs) {
      const id = waitIdOf(run);
      if (id) starts.set(id, run);
    }
    const operationIds = [...starts.keys()];
    const started = runs.map((r) => ({
      run_id: r.id,
      suite: r.suite_name ?? r.suite_id,
      status: r.status,
      operation_id: waitIdOf(r),
      ...(r.batch_id ? { batch_id: r.batch_id } : {}),
    }));
    if (boolOption(input, "wait") && ctx.mode === "cli" && operationIds.length) {
      const rawTimeout = stringOption(input, "timeout");
      const waited = await waitAndReport(ctx, operationIds, timeoutMs(ctx, rawTimeout), starts, false);
      // The operation says the run finished; the run's summary says whether its cases passed (the wait names them).
      const results = [];
      const counts = new Map<string, number | null>();
      for (const run of runs) {
        const result = waited.testResults.get(waitIdOf(run) ?? "");
        const batch = result?.batch;
        if (result?.unknown && !batch && !result.run) {
          results.push({ run_id: run.id, suite: run.suite_name ?? run.suite_id, start_status: run.status });
          continue;
        }
        const passes = batch?.runs ?? [result?.run ?? run];
        for (const [index, pass] of passes.entries()) {
          const summary = pass.summary ?? {};
          const { failed, errors } = caseCounts(summary);
          counts.set(pass.id, failed === null ? null : failed + errors);
          const exp = batch ? result.experiences?.get(pass.id) : runExperience("config" in pass ? pass.config : undefined);
          results.push({
            run_id: pass.id,
            suite: batch?.suite_name ?? result?.run?.suite_name ?? run.suite_name ?? run.suite_id,
            status: pass.status,
            summary,
            ...(exp ? { experience: exp } : {}),
            ...(batch ? { batch_id: batch.id, pass: index + 1, planned_passes: batch.repetitions } : {}),
          });
        }
      }
      // A later batch can omit a pass or its verdict. The wait retains the
      // last valid failure for each ID and drops it after a correction.
      for (const failure of waited.data.failed_results ?? []) {
        counts.set(failure.id, failure.failed_cases === null ? null : failure.failed_cases + failure.errored_cases);
      }
      const failedCases = [...counts.values()].reduce<number | null>((sum, count) =>
        sum === null || count === null ? null : sum + count, 0);
      // The bounded wait ended first: the last line is the one command that picks the runs up again.
      const resume = waited.pending.length ? resumeCommand(waited.pending, rawTimeout) : undefined;
      const traces = new Map(results.filter(r => "status" in r && ["completed", "failed", "degraded", "cancelled"].includes(r.status))
        .map(r => [r.run_id, cavelonCommand("trace", r.run_id)]));
      const text = [
        waited.body,
        "",
        ...results.flatMap((r) => {
          if (!("status" in r)) return [`${r.suite}: ${r.start_status} at start`];
          const planned = r.planned_passes ? ` of ${r.planned_passes}` : "";
          return [
            `${r.suite}${r.pass ? ` (pass ${r.pass}${planned})` : ""}: ${r.status}  ${summaryText(r.summary)}`,
            // The measurement line is said once for all runs below; each run's own lines say what its agents held.
            ...experienceLines(r.experience ? { ...r.experience, measured: null } : undefined).map((line) => `  ${line}`),
          ];
        }),
        ...traces.values(),
        ...(measuring ? ["", measurementText(measuring)] : []),
        ...(skipped.length ? ["", skippedText(skipped)] : []),
        ...(withoutProfile.length ? ["", withoutProfileText(withoutProfile, profile!)] : []),
        ...(resume ? ["", `${waited.why} after the timeout${waited.checksPending ? "" : "; the runs go on"}. Resume: ${resume}`] : []),
      ].join("\n");
      return {
        data: {
          runs: results,
          failed_cases: failedCases,
          ...waited.data,
          ...reader,
          ...(measuring ? { experience: measuring, measurement: true } : {}),
          ...skippedData(skipped, withoutProfile),
          ...(resume ? { resume } : {}),
        },
        text: reader ? `Reading as Chat User ${reader.reader_chat_user_id} for these runs only.\n${text}` : text,
        exitCode: waited.exitCode,
      };
    }
    return {
      data: {
        runs: started,
        operation_ids: operationIds,
        ...reader,
        ...(measuring ? { experience: measuring, measurement: true } : {}),
        ...skippedData(skipped, withoutProfile),
      },
      text:
        (reader ? `Reading as Chat User ${reader.reader_chat_user_id} for these runs only.\n` : "") +
        table(started, ["suite", "run_id", "status", "operation_id"]) +
        (measuring ? `\n\n${measurementText(measuring)}` : "") +
        (skipped.length ? `\n\n${skippedText(skipped)}` : "") +
        (withoutProfile.length ? `\n\n${withoutProfileText(withoutProfile, profile!)}` : "") +
        (operationIds.length ? `\n\nWait with: ${cavelonCommand("wait", ...operationIds)}` : ""),
    };
  },
} satisfies CommandSpec;

// ---------------------------------------------------------------------------
// trace
// ---------------------------------------------------------------------------

interface TraceSummary {
  id: string;
  conversation_id?: string | null;
  workflow_name?: string;
  status: string;
  duration_ms?: number | null;
  error_summary?: string | null;
  total_spans?: number;
  total_tool_calls?: number;
  total_llm_calls?: number;
  total_input_tokens?: number;
  total_output_tokens?: number;
  created_at?: string;
}

interface Span {
  id: string;
  parent_span_id?: string | null;
  span_type?: string;
  name?: string;
  agent_slug?: string | null;
  tool_name?: string | null;
  tool_type?: string | null;
  model?: string | null;
  status?: string;
  sequence?: number;
  duration_ms?: number | null;
  input_json?: unknown;
  output_json?: unknown;
  attributes_json?: unknown;
  token_usage_json?: unknown;
  error_json?: unknown;
}

type TraceKind = "trigger" | "test" | "conversation";

/** The id each kind's route takes, as a person or agent finds it in a listing. */
const KIND_ID: Record<TraceKind, string> = {
  trigger: "a trigger run id (a test case's run_id)",
  test: "a test run id (from `cavelon test run`)",
  conversation: "a conversation id (a test case's conversation_id, or a trace's)",
};

/**
 * The command that opens a test case's traces, with the id its route needs: a
 * case answered in a conversation has its traces there, a trigger case under
 * the run it started. Undefined when the instance recorded neither.
 */
function caseTraceCommand(r: TestResultState): { label: string; command: string } | undefined {
  if (r.conversation_id) return { label: "by its conversation id", command: cavelonCommand("trace", r.conversation_id, "--kind", "conversation") };
  if (r.agent_run_id) return { label: "by its trigger run id", command: cavelonCommand("trace", r.agent_run_id, "--kind", "trigger") };
  return undefined;
}

/** The command that shows one trace's spans: the route takes the id the list was read for, and the trace id. */
function spansCommand(owner: string, kind: TraceKind, traceId: string): string {
  return cavelonCommand("trace", owner, "--kind", kind, "--trace", traceId);
}

/** A detail route's 404: say which ids `--trace` needs, so a wrong one is not retried. */
function traceNotFound(id: string, kind: TraceKind | undefined, traceId: string, error: CavelonError): CavelonError {
  const tried = kind ? `${kind === "trigger" ? "trigger run" : "conversation"} ${id}` : `trigger run or conversation ${id}`;
  return new CavelonError(ExitCode.failure, {
    code: "trace_not_found",
    message: `No trace ${traceId} under ${tried} (${error.message}).`,
    hint:
      "<run> must be the id the trace was listed under: a trigger run id with --kind trigger, or a conversation id with --kind conversation " +
      "(a test case's traces are under its conversation_id; a test run id or an agent's run id does not work here). " +
      `--trace takes a trace_id from that list. List them with: ${cavelonCommand("trace", id)}`,
  });
}

function summarizeTrace(t: TraceSummary) {
  return {
    trace_id: t.id,
    workflow: t.workflow_name ?? null,
    status: t.status,
    duration_ms: t.duration_ms ?? null,
    spans: t.total_spans ?? null,
    llm_calls: t.total_llm_calls ?? null,
    tool_calls: t.total_tool_calls ?? null,
    tokens: (t.total_input_tokens ?? 0) + (t.total_output_tokens ?? 0),
    error: t.error_summary ?? null,
    conversation_id: t.conversation_id ?? null,
  };
}

/** The `knowledge_outcome` a span's attributes carry, if any. */
function outcomeOf(s: Span): string | null {
  const outcome = spanAttributes(s.attributes_json)?.knowledge_outcome;
  return typeof outcome === "string" && outcome ? outcome : null;
}

/**
 * What the agent recorded each knowledge search found, by span id. The
 * agent's outcome call leaves no span of its own: it writes
 * `knowledge_outcome` onto the search's retrieval span, so the search's tool
 * span above it shows the outcome too. An instance that records none leaves
 * this empty.
 */
function knowledgeOutcomes(spans: Span[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of spans) {
    const outcome = outcomeOf(s);
    if (!outcome) continue;
    out.set(s.id, outcome);
    if (s.span_type === "retrieval" && s.parent_span_id && !out.has(s.parent_span_id)) out.set(s.parent_span_id, outcome);
  }
  return out;
}

function summarizeSpan(s: Span, outcomes: Map<string, string>, searches: ReadonlySet<string | null | undefined>) {
  const error = s.error_json ? clip(typeof s.error_json === "string" ? s.error_json : stringifyJson(s.error_json), 200) : null;
  const code = queryErrorCode(s);
  const collection = s.span_type === "tool" ? toolCollectionNote(s.output_json) : undefined;
  const stats = s.span_type === "retrieval" ? searchPointers(spanAttributes(s.attributes_json)) : undefined;
  const search = (s.tool_name ?? s.name) === "search_documents" || searches.has(s.id);
  const pointers = s.span_type === "tool" ? toolPointerNote(s.output_json, search) : undefined;
  return {
    span_id: s.id,
    ...(stats && { search_pointers: stats }),
    ...(pointers && { reading_pointer_note: pointers }),
    ...(collection && { collection_note: collection }),
    seq: s.sequence ?? null,
    type: s.span_type ?? null,
    name: s.tool_name ?? s.name ?? null,
    agent: s.agent_slug ?? null,
    status: s.status ?? null,
    duration_ms: s.duration_ms ?? null,
    knowledge_outcome: outcomeOf(s) ?? outcomes.get(s.id) ?? null,
    ...(s.tool_type ? { tool_type: s.tool_type } : {}),
    ...(code ? { error_code: code } : {}),
    error,
  };
}

/** Why `trace` suggests this span first. */
function spanPick(s: Span): string {
  if (s.error_json || s.status === "error" || s.status === "errored") return "the one that failed";
  if (s.span_type === "llm") return "the last model call";
  if (s.span_type === "retrieval") return "the knowledge search";
  return s.span_type ?? "a span";
}

function pointerSummary(stats: RetrievalView["search_pointers"]) {
  return stats && Object.entries(stats).map(([key, value]) => `${key} ${value}`).join(", ");
}

/** A knowledge search's span as a person reads it: the query, the outcome, and the hits as a table. */
function retrievalText(data: { span_id: string; name: string | null; agent: string | null; status: string | null; error: unknown }, view: RetrievalView): string {
  const head = keyValues([
    ["span", `${data.span_id} (retrieval${data.name ? `, ${data.name}` : ""}${data.agent ? `, agent ${data.agent}` : ""})`],
    ["status", data.status],
    ["query", view.query ?? "not recorded"],
    ["knowledge_outcome", view.knowledge_outcome ?? "not classified by the agent"],
    ["hits", view.sources_total ?? view.source_count ?? (view.search_pointers ? undefined : view.sources.length)],
    ["Reading pointers", pointerSummary(view.search_pointers)],
    ["retrieval_status", view.retrieval_status ?? undefined],
    ["error", data.error ? stringifyJson(data.error) : undefined],
  ]);
  const rows = retrievalRows(view);
  const hits = rows.length ? `\n\n${table(rows, ["rank", "title", "score", "citable", ...(rows.some((r) => r.cited) ? ["cited"] : []), "document_id"])}` : "";
  const more = view.sources_total && view.sources_total > rows.length ? `\n… ${view.sources_total - rows.length} more hits than the trace keeps` : "";
  const outcome = view.knowledge_outcome ? `\n\nWhat it means: ${cavelonCommand("explain", view.knowledge_outcome)}` : "";
  return `${head}${hits}${more}${outcome}\n\nEverything the span recorded: --json`;
}

function detailOf(value: unknown, full: boolean): unknown {
  if (full || value === null || value === undefined) return value ?? null;
  const text = typeof value === "string" ? value : stringifyJson(value);
  return text.length > 2000 ? clip(text, 2000) : value;
}

async function tryTraces(ctx: Context, kind: TraceKind, id: string): Promise<TraceSummary[] | undefined> {
  const template = kind === "trigger" ? "/api/v1/triggers/runs/{run_id}/traces" : "/api/v1/conversations/{conversation_id}/traces";
  const param = kind === "trigger" ? "run_id" : "conversation_id";
  try {
    return await callStable<TraceSummary[]>(ctx, "GET", template, "traces", { params: { [param]: [id] } });
  } catch (error) {
    if (error instanceof CavelonError && (error.status === 404 || error.status === 422)) return undefined;
    throw error;
  }
}

/** Run statuses before a run starts, when it has no traces yet. */
const NOT_STARTED = new Set(["queued", "pending"]);

/**
 * A trigger run without traces, as the run says it: one not started yet, one
 * refused for capacity, or one that ended without a trace (a loop's iteration
 * child), with its error and the stages that
 * recorded one. Undefined when the id is no trigger run.
 */
async function untracedRun(ctx: Context, id: string): Promise<{ run: AgentRunDetail; note?: CapacityNote; stages: StageError[] } | undefined> {
  if (!isUuid(id)) return undefined;
  let run: AgentRunDetail;
  try {
    run = await getRun(ctx, id);
  } catch (error) {
    if (error instanceof CavelonError && (error.status === 404 || error.status === 422)) return undefined;
    throw error;
  }
  const note = await runCapacityNote(ctx, run);
  const stages = NOT_STARTED.has(run.status) ? [] : await stageErrors(ctx, id);
  return { run, note, stages };
}

function untracedText(id: string, untraced: { run: AgentRunDetail; note?: CapacityNote; stages: StageError[] }): string {
  const { run, note, stages } = untraced;
  const why = [run.error_summary, ...stages.map(stageErrorText)].filter(Boolean).map((line) => `\n  ${line}`);
  return `Run ${id} is ${run.status} and has no traces${NOT_STARTED.has(run.status) || run.status === "running" ? " yet" : ""}.${noteLines(note)}${why.join("")}${stepErrorLine(run)}`;
}

/** The hint for a capacity refusal any of these errors names, as a line after the table. */
async function capacityFooter(ctx: Context, errors: Array<string | null | undefined>): Promise<string> {
  const code = capacityCodeIn(...errors);
  if (!code) return "";
  return `\n\n${code}: ${capacityHint(code, await readLimits(ctx).catch(() => undefined))}`;
}

/** A step's answer, shortened, on one line; a passed step's shorter still. */
const ANSWER_CHARS = 300;
const PASSED_ANSWER_CHARS = 150;

/** The step's assertions and its answer, as lines under its case. */
function stepLines(r: TestResultState, full: boolean, answerChars = ANSWER_CHARS): string[] {
  const assertions = stepAssertions(r.judge_breakdown, full);
  const count = assertionCount(assertions);
  const lines = assertions.length ? [`    Assertions${count ? ` (${count})` : ""}:`, ...assertions.map((a) => `      ${assertionLine(a)}`)] : [];
  if (r.generated_answer) lines.push(`    Answer: ${clip(r.generated_answer.replace(/\s+/g, " ").trim(), full ? Number.MAX_SAFE_INTEGER : answerChars)}`);
  return lines;
}

/** What the instance recorded for a case that did not pass: its error and the judge's reasoning, whole with --full. */
function notPassedLines(r: TestResultState, max: number, full: boolean): string[] {
  const c = failedCase(r, max);
  const lines = [`  ${caseLabel(c)}  ${c.status}`];
  if (c.reason) lines.push(`    ${c.reason}`);
  // Without an error the reason above is the judge's reasoning already; show it once.
  if (r.llm_judge_reasoning && r.error_message && r.llm_judge_reasoning !== r.error_message) lines.push(`    Judge: ${clip(r.llm_judge_reasoning, max)}`);
  // A case that failed because the knowledge base lacks the answer shows it here, before its spans are opened.
  const knowledge = caseKnowledgeOutcomes(r);
  if (knowledge) lines.push(`    Knowledge: ${knowledge.join(", ")}`);
  lines.push(...stepLines(r, full));
  // Whether the right agent answered is often why a routing assertion failed.
  if (r.agent_slug) lines.push(`    Answered by: ${r.agent_slug}`);
  const open = caseTraceCommand(r);
  if (open) lines.push(`    Its traces (${open.label}): ${open.command}`);
  return lines;
}

/** A step that did not fail, as the judge saw it (a low-scoring pass is read, not only counted), with its assertions and answer. */
function judgedLines(r: TestResultState, max: number, full: boolean): string[] {
  const score = r.llm_judge_score === null || r.llm_judge_score === undefined ? "" : `  score ${r.llm_judge_score}`;
  return [
    `  ${caseLabel(failedCase(r))}  ${r.status}${score}`,
    ...(r.llm_judge_reasoning ? [`    Judge: ${clip(r.llm_judge_reasoning, max)}`] : []),
    ...stepLines(r, full, PASSED_ANSWER_CHARS),
  ];
}

/** A test run's results: one line per case, then each case that did not pass with the reasons the instance recorded. */
async function testRunView(ctx: Context, id: string, results: TestResultState[], options: { limit: number; cursor?: string; full: boolean }) {
  const max = options.full ? Number.MAX_SAFE_INTEGER : 1000;
  const page = pageOf(results, options.limit, options.cursor);
  const items = page.items.map((r) => ({
    case: r.test_case_name ?? r.id,
    step: r.step_order ?? null,
    status: r.status,
    score: r.llm_judge_score ?? null,
    // The agent that answered the step: on recent instances the one that made its last model call.
    agent: r.agent_slug ?? null,
    conversation_id: r.conversation_id ?? null,
    run_id: r.agent_run_id ?? null,
    error: r.error_message ? clip(r.error_message, 200) : null,
    // What the step answered, and each assertion with its verdict: the judge's text alone hides how many there were.
    answer: r.generated_answer ? clip(r.generated_answer, options.full ? max : ANSWER_CHARS) : null,
    assertions: stepAssertions(r.judge_breakdown, options.full),
    judge_reasoning: r.llm_judge_reasoning ? clip(r.llm_judge_reasoning, max) : null,
    knowledge_outcomes: caseKnowledgeOutcomes(r),
    trace_command: caseTraceCommand(r)?.command ?? null,
    // judge_breakdown is an open object in the OpenAPI; it is passed on as the instance sends it.
    ...(NOT_PASSED.has(r.status) ? { reason: failedCase(r, max).reason, judge_breakdown: detailOf(r.judge_breakdown, options.full) } : {}),
  }));
  const notPassed = page.items.filter((r) => NOT_PASSED.has(r.status));
  // An older instance, or one that keeps the reasoning of failures only, sends none for a pass; a step with
  // assertions or an answer is shown all the same.
  const judged = page.items.filter(
    (r) => !NOT_PASSED.has(r.status) && (r.llm_judge_reasoning || stepAssertions(r.judge_breakdown).length || r.generated_answer),
  );
  const byConversation = page.items.find((r) => r.conversation_id);
  const byRun = page.items.find((r) => !r.conversation_id && r.agent_run_id);
  const where = [
    byConversation ? `A case's traces, by the conversation_id in its row: ${caseTraceCommand(byConversation)!.command}` : "",
    byRun ? `A trigger case's traces, by the run_id in its row: ${caseTraceCommand(byRun)!.command}` : "",
  ].filter(Boolean);
  const experience = await testRunExperience(ctx, id);
  const said = experienceLines(experience);
  return {
    data: { kind: "test", run_id: id, ...(experience ? { experience } : {}), results: { ...page, items } },
    text:
      (said.length ? `${said.join("\n")}\n\n` : "") +
      table(items, ["case", "step", "status", "score", ...(items.some((r) => r.agent) ? ["agent"] : []), ...(items.some((r) => r.run_id) ? ["run_id"] : []), "conversation_id"]) +
      moreHint(page.next_cursor, cavelonCommand("trace", id, "--kind", "test")) +
      (notPassed.length ? `\n\nDid not pass:\n${notPassed.flatMap((r) => notPassedLines(r, max, options.full)).join("\n")}` : "") +
      (judged.length ? `\n\nPassed:\n${judged.flatMap((r) => judgedLines(r, options.full ? max : 300, options.full)).join("\n")}` : "") +
      `\n\n${where.length ? where.join("\n") : "The instance recorded no conversation or run for these results, so they have no trace to open."}` +
      (await capacityFooter(ctx, items.map((r) => r.error))),
  };
}

const TRACE_EXPORT = "/api/v1/conversations/{conversation_id}/traces/{trace_id}/export";

async function exportTrace(ctx: Context, conversation: string, traceId: string, raw: string) {
  const output = await confinedPath(ctx, raw, "The trace export", true);
  const { doc, op } = await workflowOperation(ctx, "GET", TRACE_EXPORT, "conversation trace exports");
  // This newer operation must be advertised; a missing contract is not evidence of support.
  if (!doc) throw new CavelonError(ExitCode.failure, { code: "operation_unavailable", message: "The instance does not publish an OpenAPI contract for conversation trace exports." });
  let manifest: Record<string, unknown> | undefined;
  const body = await downloadFile(output, raw, async () => {
    const response = await callOperation(ctx, await ctx.client(), doc, op, { params: { conversation_id: [conversation], trace_id: [traceId] }, preserveBytes: true });
    const data = response.data as { trace?: unknown; manifest?: unknown } | null;
    if (!data || typeof data !== "object" || !data.trace || typeof data.trace !== "object" || Array.isArray(data.trace) || !data.manifest || typeof data.manifest !== "object" || Array.isArray(data.manifest) || !response.bytes) {
      throw new CavelonError(ExitCode.failure, { code: "invalid_trace_export", message: "The instance did not return a JSON trace and manifest; no export was kept." });
    }
    manifest = data.manifest as Record<string, unknown>;
    return response.bytes;
  });
  return {
    data: { conversation_id: conversation, trace_id: traceId, written: raw, bytes: body.length, file_sha256: createHash("sha256").update(body).digest("hex"), manifest, signature_verified: false },
    text: `Wrote ${body.length} original bytes to ${raw}. The instance's manifest is preserved; its signature has not been verified locally.`,
  };
}

export const trace: CommandSpec = {
  name: "trace",
  summary: "Summarise the traces of a run, with a command for each span's detail.",
  description:
    "<run> is a trigger run id, a test run id, a conversation id or an operation id (op_…).\n" +
    "A test run batch operation lists its passes with a trace command for each.\n" +
    "Without --kind, checks the possible ID types. A forbidden type probe does not prevent finding an accessible trace or test result.\n" +
    "Retrieval spans show ranked and shown reading pointer counts and incomplete status when recorded.\n" +
    "A visible reading pointer in a tool preview leads to the original. Check read_document before citing it.\n" +
    "Without --trace: one line per trace (or per test result). With --trace: its spans. With --span: one span in full.\n" +
    "With --kind conversation --trace <id> --export <file>: save the instance's original JSON export and integrity manifest inside the solution. Needs conversations.view and conversations.export. Signatures remain unverified locally.",
  readOnly: false,
  mcpEffect: "With export, writes a new local file. The instance is unchanged.",
  mcpTool: "trace",
  operationModes: {
    "test results": ["GET /api/v1/test-runs/{run_id}/results"],
    "test run batch passes": ["GET /api/v1/test-suites/{suite_id}/batches/{batch_id}"],
    "trigger traces": ["GET /api/v1/triggers/runs/{run_id}/traces"],
    "trigger span details": ["GET /api/v1/triggers/runs/{run_id}/traces/{trace_id}"],
    "conversation traces": ["GET /api/v1/conversations/{conversation_id}/traces"],
    "conversation span details": ["GET /api/v1/conversations/{conversation_id}/traces/{trace_id}"],
    "a conversation trace export": [`GET ${TRACE_EXPORT}`],
  },
  positionals: [{ name: "run", description: "Run, conversation or operation id.", required: true }],
  options: {
    kind: { type: "string", value: "<kind>", description: "trigger, test or conversation (default: found out)." },
    trace: { type: "string", value: "<trace_id>", description: "Show this trace's spans." },
    span: { type: "string", value: "<span_id>", description: "Show one span's input, output and error (needs --trace)." },
    full: { type: "boolean", description: "Do not shorten span input and output." },
    export: { type: "string", value: "<file>", description: "Save the original trace export to a new file inside the solution (needs --kind conversation and --trace; excludes --span and --full)." },
    limit: LIMIT_OPTION,
    cursor: CURSOR_OPTION,
  },
  examples: ["cavelon trace op_test_run_…", "cavelon trace <run> --trace <trace_id>", "cavelon trace <run> --trace <trace_id> --span <span_id>"],
  async run(ctx, input) {
    let id = positional(input, "run")!;
    let kind = stringOption(input, "kind") as TraceKind | undefined;
    if (kind && !["trigger", "test", "conversation"].includes(kind)) throw usageError("--kind must be trigger, test or conversation.");
    const limit = intOption(input, "limit", { min: 1, max: 500, fallback: 20 })!;
    const cursor = stringOption(input, "cursor");
    const output = stringOption(input, "export");
    if (output !== undefined) {
      const traceId = stringOption(input, "trace");
      if (!output || kind !== "conversation" || !traceId || id.startsWith("op_") || stringOption(input, "span") || boolOption(input, "full") || cursor) {
        throw usageError("--export needs a conversation id, --kind conversation and --trace <trace_id>; it cannot be combined with --span, --full or --cursor.");
      }
      return exportTrace(ctx, id, traceId, output);
    }
    if (id.startsWith("op_")) {
      const op = await getOperation(await ctx.client(), id);
      const ref = op.result_ref;
      if (!ref) throw new CavelonError(ExitCode.failure, { code: "no_result", message: `${id} has no result yet (${op.status}).` });
      if (ref.type === "test_run_batch") {
        if (stringOption(input, "trace") || stringOption(input, "span")) throw usageError("Choose a pass from the batch before opening its traces.");
        const batch = await readLinkedBatch(ctx, ref);
        const passes = pageOf(batch.runs.map((r, i) => ({ pass: i + 1, run_id: r.id, status: r.status, trace_command: cavelonCommand("trace", r.id) })), limit, cursor);
        return {
          data: { kind: "test_run_batch", batch_id: batch.id, planned_passes: batch.repetitions, passes },
          text: `Batch ${batch.id}${batch.repetitions ? ` (${batch.repetitions} planned passes)` : ""}\n` +
            table(passes.items, ["pass", "status", "trace_command"], 60, ["trace_command"]) + moreHint(passes.next_cursor, cavelonCommand("trace", id)),
        };
      }
      // A trigger run (what `loop start` starts) has traces of its own; a test run, its results'.
      const triggerRun = ref.type === "agent_run" || Boolean(ref.href?.startsWith("/api/v1/triggers/runs/"));
      if (ref.type !== "test_run" && !triggerRun) {
        throw new CavelonError(ExitCode.failure, {
          code: "no_trace",
          message: `${id} is a ${op.kind}; its result is a ${ref.type}, which has no trace.`,
        });
      }
      id = ref.id;
      kind = triggerRun ? "trigger" : "test";
    }
    const traceId = stringOption(input, "trace");
    const spanId = stringOption(input, "span");
    if (spanId && !traceId) throw usageError("--span needs --trace <trace_id>.");

    if (traceId) {
      const detailKind = kind ?? "trigger";
      if (detailKind === "test") throw usageError("A test run's traces belong to its conversations: pass --kind conversation <conversation_id>.");
      const template =
        detailKind === "trigger" ? "/api/v1/triggers/runs/{run_id}/traces/{trace_id}" : "/api/v1/conversations/{conversation_id}/traces/{trace_id}";
      const owner = detailKind === "trigger" ? "run_id" : "conversation_id";
      const notFound = (error: unknown): error is CavelonError => error instanceof CavelonError && (error.status === 404 || error.status === 422);
      let detail: TraceSummary & { spans?: Span[] };
      try {
        detail = await callStable(ctx, "GET", template, "traces", { params: { [owner]: [id], trace_id: [traceId] } });
      } catch (error) {
        if (kind && notFound(error)) throw traceNotFound(id, kind, traceId, error);
        const probeRefusal = !kind && error instanceof CavelonError && error.status === 403 ? error : undefined;
        if (!probeRefusal && !notFound(error)) throw error;
        try {
          detail = await callStable(ctx, "GET", "/api/v1/conversations/{conversation_id}/traces/{trace_id}", "traces", {
            params: { conversation_id: [id], trace_id: [traceId] },
          });
        } catch (second) {
          throw notFound(second) ? (probeRefusal ?? traceNotFound(id, undefined, traceId, second)) : second;
        }
      }
      const spans = (detail.spans ?? []).slice().sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
      const outcomes = knowledgeOutcomes(spans);
      // A custom search tool name can still be identified by its retrieval child.
      const searches = new Set(spans.filter(s => s.span_type === "retrieval").map(s => s.parent_span_id));
      if (spanId) {
        const span = spans.find((s) => s.id === spanId);
        if (!span) throw new CavelonError(ExitCode.failure, { code: "span_not_found", message: `No span ${spanId} in trace ${traceId}.` });
        const full = boolOption(input, "full");
        // Attributes that arrive as a JSON string, even one encoded twice, are read as the object they hold.
        const attributes = spanAttributes(span.attributes_json) ?? span.attributes_json;
        const retrieval = span.span_type === "retrieval" ? retrievalView(spanAttributes(span.attributes_json)) : undefined;
        const data = {
          ...summarizeSpan(span, outcomes, searches),
          model: span.model ?? null,
          parent_span_id: span.parent_span_id ?? null,
          input: detailOf(span.input_json, full),
          output: detailOf(span.output_json, full),
          attributes: detailOf(attributes, full),
          ...(retrieval ? { retrieval } : {}),
          tokens: span.token_usage_json ?? null,
          error: span.error_json ?? null,
        };
        const code = queryErrorCode(span);
        const meaning = code ? `\n\nThe query answered the model with ${code}. What it means: ${cavelonCommand("explain", code)}` : "";
        return { data, text: retrieval ? retrievalText(data, retrieval) : stringifyJson(data, null, 2) + meaning };
      }
      const page = pageOf(
        spans.map((s) => summarizeSpan(s, outcomes, searches)),
        limit,
        cursor,
      );
      const words = ["trace", id, ...(kind ? ["--kind", kind] : []), "--trace", traceId];
      const base = cavelonCommand(...words);
      // A query call that answered with an error code is the one that failed, though its span completed.
      const open = suggestedSpan(spans.map((s) => (queryErrorCode(s) ? { ...s, status: "error" } : s)));
      const pointers = page.items.some(s => s.reading_pointer_note);
      const codes = page.items.some((s) => "error_code" in s);
      return {
        data: { trace: summarizeTrace(detail), spans: page },
        text:
          `${keyValues(Object.entries(summarizeTrace(detail)))}\n\n` +
          table(page.items, ["seq", "type", "name", "status", ...(outcomes.size ? ["knowledge_outcome"] : []), ...(codes ? ["error_code"] : []), ...(pointers ? ["reading_pointer_note"] : []), "duration_ms", "span_id"]) +
          page.items.map(s => s.search_pointers ? `\n${s.span_id}  Reading pointers: ${pointerSummary(s.search_pointers)}` : "").join("") +
          page.items.map(s => s.collection_note ? `\n${s.span_id}  ${s.collection_note}` : "").join("") +
          moreHint(page.next_cursor, base) +
          (open ? `\n\nOne span in full (${spanPick(open)}), by the span_id in its row: ${cavelonCommand(...words, "--span", open.id)}` : ""),
      };
    }

    // A run: try what the id can be, unless --kind says. Some routes answer an
    // unknown id with an empty list, so when guessing, an empty answer means "not this".
    const order: TraceKind[] = kind ? [kind] : ["trigger", "test", "conversation"];
    let probeRefusal: CavelonError | undefined;
    const probe = async <T>(read: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await read();
      } catch (error) {
        if (kind || !(error instanceof CavelonError && error.status === 403)) throw error;
        probeRefusal ??= error;
        return undefined;
      }
    };
    for (const candidate of order) {
      if (candidate === "test") {
        let results: TestResultState[] | undefined;
        try {
          results = await probe(() => callStable<TestResultState[]>(ctx, "GET", "/api/v1/test-runs/{run_id}/results", "test results", { params: { run_id: [id] } }));
        } catch (error) {
          if (!(error instanceof CavelonError && (error.status === 404 || error.status === 422))) throw error;
        }
        if (!results || (!kind && results.length === 0)) continue;
        return testRunView(ctx, id, results, { limit, cursor, full: boolOption(input, "full") });
      }
      const traces = candidate === "trigger" ? await probe(() => tryTraces(ctx, candidate, id)) : await tryTraces(ctx, candidate, id);
      if (candidate === "trigger" && !traces?.length && !probeRefusal) {
        // A run waiting for run capacity, or refused for it, has no traces yet;
        // a loop's iteration child is a trigger run too, found without --kind.
        const untraced = await probe(() => untracedRun(ctx, id));
        if (untraced) {
          const { run, note, stages } = untraced;
          return {
            data: {
              kind: "trigger",
              id,
              run: { status: run.status, steps_with_error: run.steps_with_error, error: run.error_summary ?? null, ...note, ...(stages.length ? { stage_errors: stages } : {}) },
              traces: { items: [], next_cursor: null },
            },
            text: untracedText(id, untraced),
          };
        }
      }
      if (!traces || (!kind && traces.length === 0)) continue;
      const page = pageOf(
        traces.map((t) => ({ ...summarizeTrace(t), spans_command: spansCommand(id, candidate, t.id) })),
        limit,
        cursor,
      );
      return {
        data: { kind: candidate, id, traces: page },
        text:
          (table(page.items, ["trace_id", "workflow", "status", "duration_ms", "spans", "error"]) || "No traces recorded.") +
          moreHint(page.next_cursor, cavelonCommand("trace", id, "--kind", candidate)) +
          (page.items.length
            ? `\n\nSpans of a trace, by the ${candidate === "trigger" ? "trigger run" : "conversation"} id and the trace_id in its row: ${page.items[0]!.spans_command}`
            : "") +
          (await capacityFooter(ctx, page.items.map((t) => t.error))),
      };
    }
    if (probeRefusal) throw probeRefusal;
    if (kind) {
      throw new CavelonError(ExitCode.failure, {
        code: "run_not_found",
        message: `No ${kind === "trigger" ? "trigger run" : kind === "test" ? "test run" : "conversation"} ${id} in this tenant.`,
        hint: `--kind ${kind} takes ${KIND_ID[kind]}. Without --kind, \`${cavelonCommand("trace", id)}\` finds out what the id is.`,
      });
    }
    throw new CavelonError(ExitCode.failure, {
      code: "run_not_found",
      message: `No trigger run, test run or conversation ${id} with results or traces in this tenant.`,
      hint:
        `<run> takes ${KIND_ID.trigger}, ${KIND_ID.test} or ${KIND_ID.conversation}; a trace id goes after --trace. ` +
        "Name the kind with --kind trigger|test|conversation to see an empty one.",
    });
  },
};
