import { promises as fs } from "node:fs";
import path from "node:path";
import type { CommandSpec, Context } from "./command.js";
import type { FileAction } from "./commands/init.js";
import { usageError, validationError } from "./errors.js";
import { solutionPath, solutionPaths } from "./file-boundary.js";
import { writeNewFile } from "./fsutil.js";
import { privateDirs } from "./paths.js";
import { invoiceApplication, invoiceTotalAmount, invoiceTotalCandidate } from "./invoice-application.js";

interface Invoice {
  reference: string;
  ordered: number;
  text: string;
  expected: number | null;
}

// Expected signed differences are independent of the text parser.
const cases: [number, string, number | null][] = [
  [98000, "980.00", 0], [154075, "1540.75", 0], [8910, "89.10", 0], [75005, "750.05", 0],
  [98000, "1080.00", 10000], [45290, "452.89", -1], [31400, "313.00", -100],
  [31200, "", null], [78000, "", null], [12345, "", null],
];
const invoices = cases.map(([ordered, amount, expected], index) => {
  const reference = "INV-" + String(index + 1).padStart(3, "0");
  const text = `# Invoice ${reference}\n${amount ? "Total EUR " + amount + "\n" : ""}Payment term 30 days`;
  return { reference, ordered, text, expected };
});
const marker = "framework/cavelon-invoices.json";
const fixtures = "framework/invoices.json";
const application = "framework/app.mjs";
const invoiceReviewNote = "Page coverage does not guarantee text or digit accuracy. The example never pays or approves invoices.";
const files = {
  // A retry can fill missing files after an interruption only with a complete marker.
  [marker]: '{"format":"cavelon-invoices-v1"}\n',
  [fixtures]: JSON.stringify(invoices, null, 2) + "\n",
  [application]: invoiceApplication,
  "framework/README.md": `# Invoice comparison example

Run \`cavelon framework test\` from the project root for the offline comparison.
The simulation uses the synthetic totals in \`invoices.json\`.

In a trusted Node.js backend, import \`checkInvoice\` from \`app.mjs\` and pass
the HTTPS origin, reference, ordered integer cents, document bytes and a scoped
key from your secret manager. Set \`documentType\` to \`pdf\`, \`png\`, \`jpg\`
or \`jpeg\` for paginated inputs. The default \`docx\` is for the controlled
invoice layout. Use a doc2md key for PDFs and DOCX or an OCR key for images.
The title and total lines may start with one to six Markdown heading markers
and a space. The parser needs exactly one total line beginning with
\`Total EUR\` after that optional prefix, with a readable amount and two
decimal places.

The application requests optional page diagnostics. PDF and image inputs
need a platform that returns complete and consistent diagnostics. Genuine
blank pages can be covered. Review \`manual\` cases against the source before
proceeding. A controlled DOCX also works with a legacy Markdown response
whose page count is null. Each comparison attempts conversion once.

Path B compares locally. To use path C, supply a synchronous review webhook's
trigger ID, secret and an immutable event ID for the invoice version. The
application sends only differences or missing amounts eligible for review.
Reconcile uncertain delivery before retrying with the same event ID.

${invoiceReviewNote}
`,
};

async function exists(file: string) {
  return fs.lstat(file).then(() => true, (e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return false;
    throw e;
  });
}

// Preflight before a combined init can create a draft. Never adopt an unrelated file.
export async function planFramework(ctx: Context, root: string) {
  const directory = await solutionPath(root, path.join(root, "framework"));
  if (await exists(directory) && !(await fs.stat(directory)).isDirectory()) {
    throw usageError("A file named framework already exists. Move it aside or choose a separate folder before running cavelon init --framework.");
  }
  const names = Object.keys(files);
  await solutionPaths(root, names, privateDirs(ctx.io.env));
  const owned = await exists(path.join(root, marker));
  if (owned) await checkMarker(root);
  const actions: FileAction[] = [];
  for (const file of names) {
    const present = await exists(path.join(root, file));
    if (present && !owned) throw usageError(`${file} already exists. Move it aside or choose a separate folder before running cavelon init --framework.`);
    actions.push({ file, action: present ? "unchanged" : "created" });
  }
  return async () => {
    await fs.mkdir(await solutionPath(root, path.join(root, "framework")), { recursive: true });
    for (const { file, action } of actions) {
      if (action === "created") await writeNewFile(await solutionPath(root, path.join(root, file)), files[file as keyof typeof files], 0o644);
    }
    return actions;
  };
}

async function readJson(root: string, name: string) {
  const file = await solutionPath(root, path.join(root, name));
  try {
    const stat = await fs.stat(file);
    if (stat.isFile() && stat.size <= 256 * 1024) return JSON.parse(await fs.readFile(file, "utf8")) as unknown;
  } catch { /* Parser messages can contain private text. */ }
  throw validationError(`Check ${name}. Restore a JSON file up to 256 KiB or run cavelon init --framework to recreate missing fixtures.`);
}

async function checkMarker(root: string) {
  const value = await readJson(root, marker) as { format?: unknown } | null;
  if (value?.format !== "cavelon-invoices-v1") throw validationError(`Unknown ${marker} format. Check the project version before updating the kit.`);
}

export async function frameworkInvoices(ctx: Context, root: string): Promise<Invoice[] | undefined> {
  if (!await exists(path.join(root, marker))) return undefined;
  await solutionPaths(root, Object.keys(files), privateDirs(ctx.io.env));
  await checkMarker(root);
  const app = await fs.stat(await solutionPath(root, path.join(root, application))).catch(() => undefined);
  if (!app?.isFile()) throw validationError("Missing framework/app.mjs. Run cavelon init --framework to restore the example.");
  const rows = await readJson(root, fixtures);
  if (!Array.isArray(rows) || !rows.length || rows.length > 100 || new Set(rows.map(r => r?.reference)).size !== rows.length ||
      rows.some(r => typeof r?.reference !== "string" || !/^INV-[0-9]{3}$/.test(r.reference) ||
        typeof r.text !== "string" || !Number.isSafeInteger(r.ordered) || r.ordered < 0 ||
        !(r.expected === null || Number.isSafeInteger(r.expected)))) {
    throw validationError(`Check ${fixtures}. Supply 1–100 unique INV-001 style references, text, nonnegative ordered cents and expected signed cents or null.`);
  }
  return rows;
}

function compare({ text, ordered, reference }: Invoice): number | null | "manual" {
  const title = text.trim().split(/\r?\n/, 1)[0]!.replace(/^#{1,6} /, "");
  if (title !== "Invoice " + reference || text.match(/\bINV-[0-9]+\b/g)?.length !== 1) return "manual";
  const [candidate, duplicate] = text.matchAll(invoiceTotalCandidate);
  const amount = !duplicate && candidate?.[0].match(invoiceTotalAmount);
  return amount ? Number(amount[1]) * 100 + Number(amount[2]) - ordered : null;
}

// Keep the offline command data-only. Never import or execute a project's code over MCP.
function simulate(mode: "A" | "B" | "C", rows: Invoice[]) {
  const events = new Map<string, ReturnType<typeof compare>>();
  const webhook = (row: Invoice, delta?: number | null) => {
    const id = mode + "-" + row.reference;
    if (!events.has(id)) events.set(id, delta === undefined ? compare(row) : delta);
    return events.get(id)!;
  };
  const decisions = rows.map(row => {
    let delta = mode === "A" ? webhook(row) : compare(row);
    if (mode === "C" && delta !== "manual" && delta !== 0) delta = webhook(row, delta);
    const decision = delta === "manual" ? "manual" : delta === null ? "missing" : delta === 0 ? "match" : "difference";
    return { reference: row.reference, decision, delta: delta === "manual" ? null : delta, correct: delta === row.expected };
  });
  const expectedRuns = mode === "A" ? rows.length : mode === "B" ? 0 : rows.filter(row => row.expected !== 0).length;
  const correct = decisions.filter(d => d.correct).length;
  return { mode, correct, total: rows.length, solution_runs: events.size, passed: correct === rows.length && events.size === expectedRuns, decisions };
}

export const frameworkTest: CommandSpec = {
  name: "framework test",
  summary: "Check synthetic invoices offline with simulated conversion and Solution runs.",
  description: "Runs the built-in comparison against framework/invoices.json. B uses application logic. With a Solution, A delegates every case and C only exceptions. No project code runs. " + invoiceReviewNote,
  readOnly: true, idempotent: true, mcpTool: "framework_test",
  async run(ctx) {
    const { project } = await ctx.session();
    const rows = await frameworkInvoices(ctx, project?.root ?? ctx.io.cwd);
    if (!rows) throw usageError("No Framework project here. Run cavelon init --framework in the project root first.");
    const results = project ? [simulate("A", rows), simulate("B", rows), simulate("C", rows)] : [simulate("B", rows)];
    const passed = results.every(r => r.passed);
    const lines = results.map(r => `${r.mode}  ${r.correct}/${r.total} correct, ${r.solution_runs} simulated Solution runs`);
    if (!passed) lines.push("Check references, totals and expected differences in framework/invoices.json. Use --json for individual decisions.");
    lines.push(invoiceReviewNote);
    return { data: { passed, simulated: true, results, note: invoiceReviewNote }, text: lines.join("\n"), exitCode: passed ? 0 : 3 };
  },
};
