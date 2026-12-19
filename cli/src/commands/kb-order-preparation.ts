import { CURSOR_OPTION, intOption, pageOf, positional, stringOption, type CommandSpec, type Input } from "../command.js";
import { usageError } from "../errors.js";
import { keyValues, moreHint, table } from "../format.js";
import { callKbOrder, PROFILE_SLUG } from "../kb-order-support.js";
import { cavelonCommand } from "../printed.js";
import { isUuid } from "../session.js";
import { operationsOf } from "./kb-orders.js";

const SLUG = { name: "slug", description: "The profile slug from kb-order profiles.", required: true };
const ACCESS = "Requires settings.manage (API key scope admin).";
const REVIEW = "Use Admin to review re-preparation or resume a stopped run.";
const LIST_HELP = "The instance returns the whole list. The kit pages it locally. Continue with --cursor. " + ACCESS;
const LIST_OPTIONS = {
  limit: { type: "string", value: "<n>", description: "Collections per page (default 25, at most 100)." },
  cursor: CURSOR_OPTION,
} as const;

function profileSlug(input: Input): string {
  const slug = positional(input, "slug")!;
  if (!PROFILE_SLUG.test(slug)) throw usageError("Use a profile slug from kb-order profiles.");
  return slug;
}

function listInput(input: Input) {
  const slug = profileSlug(input);
  const limit = intOption(input, "limit", { min: 1, max: 100, fallback: 25 })!;
  const cursor = stringOption(input, "cursor");
  if (cursor !== undefined && (!/^\d+$/.test(cursor) || !Number.isSafeInteger(Number(cursor)))) {
    throw usageError("Use the numeric next_cursor from the previous page.");
  }
  return { slug, limit, cursor };
}

interface Collection {
  external_ref: string;
  knowledge_base_id: string;
  documents: number;
  pages: number;
  profile_comparison: string;
  open_findings?: number;
  findings?: Record<string, number>;
}

interface Overview {
  profile_slug: string;
  collection_count: number;
  documents_total: number;
  open_findings?: number;
  collections: Collection[];
}

export const kbOrderCollections: CommandSpec = {
  name: "kb-order collections",
  summary: "List a profile's collections with document and page counts, profile comparison and finding counts.",
  description:
    "Totals cover the whole profile. The instance may refresh and store derived findings during this read.\n" +
    "Check run status separately with kb-order preparations. " + REVIEW + "\n" + LIST_HELP,
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_collections",
  operations: operationsOf("profile.collections"),
  positionals: [SLUG],
  options: LIST_OPTIONS,
  examples: ["cavelon kb-order collections court-files --limit 10"],
  async run(ctx, input) {
    const { slug, limit, cursor } = listInput(input);
    const overview = await callKbOrder<Overview>(ctx, "profile.collections", { params: { slug: [slug] } });
    const { items, next_cursor } = pageOf(overview.collections, limit, cursor);
    const totals = keyValues([
      ["Profile", overview.profile_slug], ["Collections", overview.collection_count],
      ["Documents", overview.documents_total], ["Open findings", overview.open_findings],
    ]);
    const rows = items.map((item) => ({
      ...item,
      findings: item.findings && Object.entries(item.findings).filter(([, n]) => n > 0).map(([key, n]) => `${key} ${n}`).join(", "),
    }));
    const columns = ["external_ref", "knowledge_base_id", "documents", "pages", "profile_comparison"];
    if (items.some((item) => item.open_findings !== undefined)) columns.push("open_findings");
    if (items.some((item) => item.findings)) columns.push("findings");
    const review = items.some((item) => ["older", "preparing", "stopped"].includes(item.profile_comparison)) ? REVIEW : "";
    return {
      data: { ...overview, collections: items, next_cursor, ...(review && { next: review }) },
      text: [totals, table(rows, columns, 60, ["external_ref", "findings"]) || "No collections on this page.", review].filter(Boolean).join("\n\n") +
        moreHint(next_cursor, cavelonCommand("kb-order", "collections", slug, "--limit", String(limit))),
    };
  },
};

interface Status {
  id: string;
  status: string;
  reason?: { code: string; message: string; count: number } | null;
}

export interface PreparationProgress extends Status {
  started_at: string;
  first_step: string;
  step: string;
  documents: number;
  completed_documents_by_step: Record<string, number>;
}

interface Preparation {
  external_ref: string;
  knowledge_base_id: string;
  changed_steps: string[];
  progress?: PreparationProgress | null;
  batch?: Status | null;
}

function statusLine(label: string, { id, status, reason }: Status): string {
  const affected = reason?.count ? ` (${reason.count} affected documents)` : "";
  return `${label} ${id} ${status}` + (reason ? ` — ${reason.code}${affected} ${reason.message}` : "");
}

export function preparationProgress(run?: PreparationProgress | null): string {
  if (!run) return "";
  const counts = Object.entries(run.completed_documents_by_step ?? {}).map(([step, count]) => `${step} ${count}/${run.documents}`);
  return [
    statusLine("Run", run),
    `Started ${run.started_at} at ${run.first_step}, current step ${run.step}`,
    counts.length ? `Completed documents by step: ${counts.join(", ")}` : "",
  ].filter(Boolean).join("\n");
}

export const kbOrderPreparations: CommandSpec = {
  name: "kb-order preparations",
  summary: "List profile differences, preparation runs, batches and reasons for stops or refusals.",
  description: "Includes collections with run or batch history even when no steps differ. " + REVIEW + "\n" + LIST_HELP,
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_preparations",
  operations: operationsOf("preparations.list"),
  positionals: [SLUG],
  options: LIST_OPTIONS,
  examples: ["cavelon kb-order preparations court-files --json"],
  async run(ctx, input) {
    const { slug, limit, cursor } = listInput(input);
    const rows = await callKbOrder<Preparation[]>(ctx, "preparations.list", { params: { slug: [slug] } });
    const page = pageOf(rows, limit, cursor);
    const entries = page.items.map((row) => [
      `${row.external_ref} (${row.knowledge_base_id})`,
      `Changed steps: ${row.changed_steps.join(", ") || "none"}`,
      preparationProgress(row.progress),
      row.batch && statusLine("Batch", row.batch),
    ].filter(Boolean).join("\n"));
    return {
      data: { profile_slug: slug, ...page, ...(entries.length > 0 && { next: REVIEW }) },
      text: (`Profile ${slug}, ${page.total} collections with differences or preparation history\n\n` +
        (entries.length ? [...entries, REVIEW].join("\n\n") : "No preparations on this page.")) +
        moreHint(page.next_cursor, cavelonCommand("kb-order", "preparations", slug, "--limit", String(limit))),
    };
  },
};

interface AffectedDocuments {
  count: number;
  documents: Array<{ id: string; name: string }>;
  next_cursor: string | null;
}

export const kbOrderAffectedDocuments: CommandSpec = {
  name: "kb-order affected-documents",
  summary: "Recheck which documents block preparation of one collection.",
  description: "Each page checks current inputs again. Continue with --cursor. Review blockers in Admin. " + ACCESS,
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_affected_documents",
  operations: operationsOf("preparations.affected"),
  positionals: [SLUG, { name: "knowledge-base-id", description: "The collection UUID from kb-order collections.", required: true }],
  options: {
    limit: { type: "string", value: "<n>", description: "Documents per page (default 25, at most 100)." },
    cursor: CURSOR_OPTION,
  },
  examples: ["cavelon kb-order affected-documents court-files 12345678-1234-4123-8123-123456789abc"],
  async run(ctx, input) {
    const slug = profileSlug(input);
    const id = positional(input, "knowledge-base-id")!;
    if (!isUuid(id)) throw usageError("Use the knowledge base UUID from kb-order collections.");
    const after = stringOption(input, "cursor");
    if (after !== undefined && !isUuid(after)) throw usageError("Use the previous page's next_cursor UUID.");
    const limit = intOption(input, "limit", { min: 1, max: 100, fallback: 25 })!;
    const page = await callKbOrder<AffectedDocuments>(ctx, "preparations.affected", {
      params: { slug: [slug], knowledge_base_id: [id] }, query: { after, limit },
    });
    return {
      data: page,
      text: [`Affected documents: ${page.count}`, table(page.documents, ["id", "name"]), page.count ? "Review blockers in Admin." : ""]
        .filter(Boolean).join("\n") + moreHint(page.next_cursor, cavelonCommand("kb-order", "affected-documents", slug, id, "--limit", String(limit))),
    };
  },
};
