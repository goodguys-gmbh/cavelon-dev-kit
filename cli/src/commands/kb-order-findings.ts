import { CURSOR_OPTION, intOption, stringOption, type CommandSpec } from "../command.js";
import { CavelonError, ExitCode, usageError } from "../errors.js";
import { keyValues, moreHint, table } from "../format.js";
import { callKbOrder, preparationHint, reprepareHint, requireKbOrder } from "../kb-order-support.js";
import { cavelonCommand } from "../printed.js";
import { collectionRef, findingCountHelp, findingCounts, operationsOf } from "./kb-orders.js";

interface FindingsPage {
  external_ref: string;
  counts: Record<string, number>;
  total: number;
  findings: Array<Record<string, unknown>>;
  next_cursor?: string | null;
}

export const kbOrderFindings: CommandSpec = {
  name: "kb-order findings",
  summary: "Read a page of preparation findings for an ordered collection by external reference.",
  description:
    "Counts cover the visible collection. Total counts matches across all pages. Continue with --cursor.\n" +
    findingCountHelp("counts") + "\nThe instance may refresh and store derived findings during this read.\n" +
    "Requires knowledge_bases.view (API key scope knowledge_bases.order).",
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_findings",
  operations: operationsOf("findings.list"),
  positionals: [{ name: "external-ref", description: "The collection's external reference.", required: true }],
  options: {
    state: { type: "string", value: "<state>", description: "active (default, includes harmless), open, unjudged, acknowledged, harmless, closed or all." },
    kind: { type: "string", value: "<kind>", description: "A finding kind published by the instance, for example reading_incomplete." },
    document: { type: "string", value: "<id>", description: "Manifest document_id or stored_document_id UUID." },
    limit: { type: "string", value: "<n>", description: "Findings per page (default 100, at most 500)." },
    cursor: CURSOR_OPTION,
  },
  examples: ["cavelon kb-order findings AZ-2026-17 --state open --limit 25", "cavelon kb-order findings AZ-2026-17 --document doc-1 --json"],
  async run(ctx, input) {
    const ref = collectionRef(input);
    const limit = intOption(input, "limit", { min: 1, max: 500, fallback: 100 })!;
    const after = stringOption(input, "cursor");
    if (after !== undefined && (!after || [...after].length > 4096)) throw usageError("Use the previous page's next_cursor (up to 4096 characters).");
    const document = stringOption(input, "document")?.trim();
    if (document !== undefined && (!document || [...document].length > 200)) throw usageError("Use a document ID of 1 to 200 characters.");
    const state = stringOption(input, "state") ?? "active";
    const kind = stringOption(input, "kind");
    const support = await requireKbOrder(ctx, "findings.list");
    const { findingFilters } = support;
    if (!findingFilters) {
      throw new CavelonError(ExitCode.failure, {
        code: "operation_unavailable",
        message: "The instance does not publish the state and kind choices for findings.",
        hint: preparationHint(support, ref),
        details: { operation: "findings.list", sent: false },
      });
    }
    if (!findingFilters.state.includes(state)) throw usageError(`Use --state with one of: ${findingFilters.state.join(", ")}.`);
    if (kind !== undefined && !findingFilters.kind.includes(kind)) throw usageError(`Use --kind with one of: ${findingFilters.kind.join(", ")}.`);
    const page = await callKbOrder<FindingsPage>(ctx, "findings.list", {
      params: { external_ref: [ref] }, query: { state, kind, document, after, limit },
    });
    const summary = keyValues([
      ["External ref", page.external_ref], ["Counts (visible collection)", findingCounts(page.counts)], ["Total matching", page.total],
    ]);
    const rows = table(page.findings, ["id", "kind", "category", "document_id", "short_place", "lifecycle", "judgement", "updated_at"]);
    const command = cavelonCommand("kb-order", "findings", ref, "--state", state,
      ...(kind ? ["--kind", kind] : []), ...(document ? ["--document", document] : []), "--limit", String(limit));
    return {
      data: page,
      text: [summary, rows || "No matching findings on this page.", findingCountHelp("counts"), reprepareHint(support)].join("\n\n") + moreHint(page.next_cursor, command),
    };
  },
};
