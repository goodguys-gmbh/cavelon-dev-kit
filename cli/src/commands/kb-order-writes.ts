import { parseJson, safeInteger } from "../integer-json.js";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";
import { parse as parseYaml } from "yaml";
import { intOption, listOption, positional, stringOption, type CommandResult, type CommandSpec, type Context, type Input, type OptionSpec } from "../command.js";
import { confirmation, PERSON_CONFIRMS_HELP, type Confirmation } from "../confirm-token.js";
import { CavelonError, ExitCode, usageError } from "../errors.js";
import { idempotencyKey, UUID_KEY_OPTION, withRetryKey } from "../features.js";
import { keyValues, moreHint, table } from "../format.js";
import { harnessNotFoundError, listHarnesses, lookupHarness } from "../harness-ref.js";
import {
  callKbOrder,
  callKbOrderResult,
  judgementHint,
  kbOrderSupport,
  kbOrderUnavailable,
  NO_PREPARATION,
  PROFILE_SLUG,
  offersCopySourceVersion,
  publishesSearchPointers,
  requireKbOrder,
  reprepareHint,
  warnMissingEffectiveDescriptions,
  type KbOrderKeptHarness,
  type KbOrderProfileDocument,
  type KbOrderProfileListEntry,
  type KbOrderProfileRemoval,
  type KbOrderRenames,
  type KbOrderSavedProfile,
  type KbOrderSupport,
} from "../kb-order-support.js";
import { validationNumbers } from "../validation-numbers.js";
import { isGenerated } from "../markers.js";
import { canonical } from "../package-format.js";
import { confinedPath, realPath } from "../paths.js";
import { cavelonCommand, fill, type Word } from "../printed.js";
import { isUuid } from "../session.js";
import { interruptedByOrder, preparationNote, preparationProgress, type PreparationProgress } from "./kb-order-preparation.js";
import { collectionRef, findingCountHelp, findingCounts, operationsOf, PROFILE_SAVE_GUIDANCE, profileListLines, profileSaveGuidance, writeSnapshot, type OrderSummary } from "./kb-orders.js";

/**
 * Changing KB order profiles, the order settings and the sign-in gate, and
 * reading how far an ordered collection is prepared.
 *
 * Every change is tenant-wide and live: source systems order with a profile
 * as soon as it exists, and the settings decide where orders are fetched
 * from, who is called back and who may chat. So each one is previewed first
 * and then confirmed by a person (`person`), never as routine work, in YOLO
 * mode as well. Where the instance offers it, the preview is its own
 * `dry_run`: the real write under the real locks, rolled back. An instance
 * without it gets a preview of what would be sent, and its effect shows only
 * after the change; the kit never sends `dry_run` to an instance that did not
 * promise it, as one that does not know it makes the change.
 *
 * The order settings are changed only through their own route, which a
 * recent instance offers in `/meta/capabilities` (`order_settings`). An older
 * instance keeps them in the tenant's settings: its PATCH replaces the whole
 * `kb_orders` section with what is sent, so the kit would have to read the
 * tenant (with its other settings) and write back a section it merged
 * itself, without a preview of the gate's effect and with a version check
 * the instance does not promise. The kit refuses there instead and points to
 * the Admin. Secrets (a callback's signing secret, a retrieval token) are
 * never taken: a person sets them in the Admin.
 */

type J = Record<string, unknown>;

const obj = (value: unknown): J => (value && typeof value === "object" && !Array.isArray(value) ? (value as J) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

function plainNumberPrefix(profile: unknown): boolean | undefined {
  const value = obj(obj(profile).fetch).prefix_plain_numbers;
  return typeof value === "boolean" ? value : undefined;
}

function plainNumberPrefixLine(value: boolean | undefined): string | undefined {
  return value === undefined ? undefined : `fetch.prefix_plain_numbers=${value}.`;
}

function profileWarnings(limits: unknown): { profile_warnings?: unknown[] } {
  const warnings = list(obj(limits).warnings);
  return warnings.length ? { profile_warnings: warnings } : {};
}
const names = (items: unknown): string[] => list(items).map((item) => text(obj(item).name)).filter((n): n is string => n !== undefined);
const short = (version: string) => version.slice(0, 12);

const CONFIRM: OptionSpec = { type: "boolean", mcpToken: true, description: "Make the change; without it the command previews it and changes nothing." };

/** Said in each changing command's help: what the change reaches, and that a person confirms it. */
const TENANT_WIDE = "The change is tenant-wide and live, so a person confirms it, in YOLO mode too.\n" + PERSON_CONFIRMS_HELP;

const ACCESS_HELP =
  "Choose access for new collections: source_system (the source system's signed claim, with the KB order sign-in\n" +
  "gate), tenant (everyone in the tenant) or groups (named reader groups). Existing collections keep their stored\n" +
  "groups. On instances with reader assignment on KB routes, key-only reads retain the route's key access.";

const MANAGED_HELP = "A profile's template knowledge base and its step harnesses change only through the profile, never in Solutions.";

const DOCS_POINTER = "The instance's documentation explains profiles and orders: `cavelon docs search \"KB order\"`.";

/** Where the instance previewed the change itself, and where the kit can only show what it would send. */
type PreviewSource = "instance" | "local";

const LOCAL_PREVIEW = "This instance cannot preview this change (no dry_run): the preview shows what would be sent, and the effect shows after the change.";

/** A preview's answer: the data, the text, and the exit code a refused confirm gives. */
function previewResult(data: J, lines: Array<string | undefined>, gate: Confirmation, command: string, verb = "Make the change"): CommandResult {
  const confirm = gate.confirm(command);
  return {
    data: { ...data, changed: false, sent: false, confirm, ...gate.fields },
    text: [...lines.filter((l): l is string => l !== undefined && l !== ""), gate.where, ...(gate.mismatch ? [gate.mismatch] : []), `Nothing was changed. ${verb} with: ${confirm}`]
      .filter(Boolean)
      .join("\n"),
    ...(gate.exitCode ? { exitCode: gate.exitCode } : {}),
  };
}

/** `dry_run` as a query parameter, sent only where the instance promised it. */
const DRY_RUN = { dry_run: true } as const;

/** The plan of a profile preview: what happens to the template and to each step's harness. */
function plannedAction(action: unknown): string {
  switch (action) {
    case "created": return "would be created";
    case "kept": return "would be kept";
    case "deleted": return "would be deleted";
    case "released": return "would be released";
    case "adopted": return "would be adopted";
    default: return `planned action ${String(action)}`;
  }
}

function planLines(plan: J): string[] {
  const steps = Object.entries(obj(plan.steps)).map(([step, action]) => `${step} ${plannedAction(action)}`);
  const affected = list(plan.affected_collections).length;
  return [
    ...(text(plan.template) ? [`Template knowledge base: ${plannedAction(plan.template)}.`] : []),
    ...(steps.length ? [`Step harnesses: ${steps.join(", ")}.`] : []),
    ...(affected ? [`The plan lists ${affected} active collection(s) using this profile.`] : []),
  ];
}

function keptLines(kept: KbOrderKeptHarness[] | null | undefined): string[] {
  return list(kept).map((k) => {
    const h = k as KbOrderKeptHarness;
    return `Kept ${h.name} (${h.slug}) and released it to Solutions${h.reasons?.length ? `: still used by ${h.reasons.join(", ")}` : ""}.`;
  });
}

// --- access ---------------------------------------------------------------

const MODES = ["source_system", "tenant", "groups"] as const;
type Mode = (typeof MODES)[number];
interface AccessChoice {
  mode: Mode;
  groups?: string[];
}

function groupsOf(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((g) => g.trim())
    .filter(Boolean);
}

/** validate_profile_access's own rules, before anything is sent; the sign-in gate is the instance's to check. */
function accessChoice(mode: string | undefined, groupsRaw: string | undefined, flag: string): AccessChoice {
  if (!mode) throw usageError(`${flag} is required: source_system, tenant or groups.`, ACCESS_HELP.replace(/\n/g, " "));
  if (!(MODES as readonly string[]).includes(mode)) throw usageError(`${flag} must be source_system, tenant or groups, not "${mode}".`);
  const groups = groupsOf(groupsRaw);
  if (mode === "groups" && !groups.length) throw usageError(`Access groups needs its reader groups: --groups <a,b>.`);
  if (mode !== "groups" && groups.length) throw usageError(`Reader groups go with access groups only; ${mode} takes none.`);
  if (groups.length > 100 || groups.some((g) => g.length > 255) || new Set(groups).size !== groups.length) {
    throw usageError("Name up to 100 different reader groups of 1 to 255 characters.");
  }
  return groups.length ? { mode: mode as Mode, groups } : { mode: mode as Mode };
}

const accessText = (a: AccessChoice) => `${a.mode}${a.groups?.length ? ` (${a.groups.join(", ")})` : ""}`;

// --- profile create -------------------------------------------------------

async function copySource(ctx: Context, support: KbOrderSupport, slug: string, requested?: string) {
  const checked = support.fields.copy_of_version ||
    (support.operations["profile.schema"] && offersCopySourceVersion(await callKbOrder(ctx, "profile.schema")));
  if (!checked) {
    if (requested !== undefined) throw kbOrderUnavailable(support, "profile.create", "copy_of_version");
    ctx.warn("This instance does not check the source profile version. The source can change between preview and creation.");
  }
  // An explicit version may identify an earlier successful request. Let the
  // instance check for a replay before looking at today's source.
  const source = (checked && requested === undefined) || !support.offers.preview_create
    ? await callKbOrder<KbOrderProfileDocument>(ctx, "profile.read", { params: { slug: [slug] } })
    : undefined;
  const version = checked ? requested ?? text(source?.version) : undefined;
  if (checked && !version?.trim()) {
    throw new CavelonError(ExitCode.failure, {
      code: "profile_version_missing",
      message: `The instance returned no version for profile ${slug}. Cannot check the copy source.`,
    });
  }
  return { source, version };
}

export const kbOrderProfileCreate: CommandSpec = {
  name: "kb-order profile create",
  summary: "Create a KB order profile, empty or as a copy, with its access mode (preview first; a person confirms).",
  description:
    "An empty profile starts on the platform's defaults with reading off and the catch-all list key_statements (on an\n" +
    "instance that has it). --copy-of copies a profile with group and collection summaries off, cloning only its managed steps.\n" +
    "Review list sources and warnings in the preview's result.limits where available.\n" +
    "Where supported, the preview reads the source version. Keep --copy-of-version and --idempotency-key from the\n" +
    "preview for confirmation and retries. If the source changes, review a fresh preview. Older instances warn instead.\n" +
    `${ACCESS_HELP}\n` +
    "With --confirm a retry after a timeout sends the same Idempotency-Key where the instance offers it, so the profile\n" +
    `is not created twice. Then edit it with kb-order profile <slug> --output <file> and kb-order profile save. ${PROFILE_SAVE_GUIDANCE}\n` +
    `${TENANT_WIDE}`,
  readOnly: false,
  mcpTool: "kb_order_profile_create",
  operations: operationsOf("profile.create"),
  operationModes: { "with --copy-of": operationsOf("profile.read", "profile.schema") },
  positionals: [{ name: "slug", description: "The new profile's slug: letters, digits, - and _, starting with a letter or digit.", required: true }],
  options: {
    access: { type: "string", value: "<mode>", description: "Who reads its collections: source_system, tenant or groups (required)." },
    groups: { type: "string", value: "<a,b>", description: "The reader groups for --access groups, comma-separated." },
    name: { type: "string", value: "<name>", description: "The profile's name, which its template knowledge base takes (default: the slug)." },
    "copy-of": { type: "string", value: "<slug>", description: "Copy this profile instead of starting empty." },
    "copy-of-version": { type: "string", value: "<v>", description: "Require this exact source version with --copy-of. Refused if the instance cannot check it." },
    "idempotency-key": UUID_KEY_OPTION,
    confirm: CONFIRM,
  },
  examples: [
    "cavelon kb-order profile create manuals --access tenant",
    "cavelon kb-order profile create court-files-2 --copy-of court-files --access groups --groups judges --name \"Court files 2\"",
  ],
  async run(ctx, input) {
    const slug = positional(input, "slug")!;
    if (!PROFILE_SLUG.test(slug)) throw usageError(`"${slug}" is not a profile slug: 1 to 120 letters, digits, - or _, starting with a letter or digit.`);
    const name = (stringOption(input, "name") ?? slug).trim();
    if (!name || name.length > 255) throw usageError("--name must be 1 to 255 characters.");
    const access = accessChoice(stringOption(input, "access"), stringOption(input, "groups"), "--access");
    const copyOf = stringOption(input, "copy-of")?.trim();
    if (copyOf !== undefined && !PROFILE_SLUG.test(copyOf)) throw usageError("--copy-of must name an existing profile slug.");
    const requested = stringOption(input, "copy-of-version");
    if (requested !== undefined && (!copyOf || !requested.trim())) throw usageError("--copy-of-version requires --copy-of and a non-empty source version.");
    const given = stringOption(input, "idempotency-key") === undefined ? undefined : idempotencyKey(input);
    const support = await requireKbOrder(ctx, "profile.create");
    const copy = copyOf ? await copySource(ctx, support, copyOf, requested) : undefined;
    const version = copy?.version;
    const pin = version ? { copy_of_version: version } : {};
    const body: J = { slug, name, access, ...(copyOf ? { copy_of: copyOf } : {}), ...pin };
    const keyed = support.offers.idempotent_create;
    const previewKey = given ?? (version && keyed ? randomUUID() : undefined);
    const words: Word[] = [
      "kb-order", "profile", "create", slug, "--access", access.mode,
      ...(access.groups ? ["--groups", access.groups.join(",")] : []),
      ...(name !== slug ? ["--name", name] : []),
      ...(copyOf ? ["--copy-of", copyOf] : []),
      ...(version ? ["--copy-of-version", version] : []),
      ...(previewKey ? ["--idempotency-key", previewKey] : []),
      "--confirm",
    ];
    const header = (key: string | undefined) => (key && keyed ? { headers: { "Idempotency-Key": key } } : {});
    const sourceVersion = version ? `version ${version}` : "source version unchecked";
    const from = copyOf ? ` as a copy of ${copyOf} (${sourceVersion})` : "";
    const what = `Create the KB order profile ${slug} (${name})${from} with access ${accessText(access)}: source systems can order with it once it exists.`;
    const change = version && keyed ? { body, idempotency_key: previewKey } : { body };
    const gate = await confirmation(ctx, input, "kb_order_profile_create", change, {
      person: { what, words },
      replay: { options: { "copy-of-version": version, "idempotency-key": previewKey } },
      ...(version && {
        legacyClientConfirm: (token: string) => `Call ${cavelonCommand(...words, token)} to ask the person to approve this copy in the client dialog.`,
      }),
    });
    const key = keyed && (previewKey || gate.confirmed) ? previewKey ?? randomUUID() : undefined;
    let plan: J | undefined;
    let result: J | undefined;
    if (support.offers.preview_create && (!gate.confirmed || copyOf)) {
      const preview = await callKbOrder<J>(ctx, "profile.create", { query: DRY_RUN, body, ...header(key) });
      plan = obj(preview.plan);
      result = obj(preview.result);
    }
    // A copy inherits the source settings. Inspect the projected copy where available,
    // including replay detection so a retry still works after the source changes.
    if (copyOf && plan?.replayed !== true) {
      const source = result ?? copy?.source;
      if (obj(obj(source?.profile).condensing).levels === true) {
        throw usageError(`Profile ${copyOf} has group and collection summaries enabled. Choose a source profile with summaries in levels off.`);
      }
    }
    if (!gate.confirmed) {
      const catchAll = result ? names(list(obj(obj(result.profile).reading).lists).filter((l) => obj(l).catch_all === true)) : [];
      const lines = [
        what,
        ...(plan ? planLines(plan) : [LOCAL_PREVIEW]),
        plan?.replayed === true ? "This Idempotency-Key created it before: confirming returns that result and creates nothing." : undefined,
        catchAll.length ? `It starts with the catch-all reading list ${catchAll.join(", ")}.` : undefined,
        plainNumberPrefixLine(plainNumberPrefix((result ?? copy?.source)?.profile)),
        ...profileListLines(result?.limits),
        MANAGED_HELP,
      ];
      return previewResult({
        slug, name, access, copy_of: copyOf ?? null, ...pin, ...(key ? { idempotency_key: key } : {}),
        preview: (plan ? "instance" : "local") satisfies PreviewSource, plan: plan ?? null, result: result ?? null,
      }, lines, gate, cavelonCommand(...words), "Create it");
    }
    let answer;
    try {
      answer = await callKbOrderResult(ctx, "profile.create", { body, ...header(key) });
    } catch (error) {
      throw key ? withRetryKey(error, key, version) : error;
    }
    const doc = answer.data as KbOrderProfileDocument;
    const replayed = answer.headers?.get("idempotent-replayed") === "true";
    return {
      data: { slug, version: doc.version, ...pin, profile: doc.profile, limits: doc.limits, created: !replayed, replayed, changed: !replayed, sent: true, ...(key ? { idempotency_key: key } : {}) },
      text: [
        replayed ? `Profile ${slug} was created by an earlier request with this Idempotency-Key; nothing was created again.` : `Created KB order profile ${slug} (${name}), access ${accessText(access)}.`,
        `Version: ${doc.version}`,
        plainNumberPrefixLine(plainNumberPrefix(doc.profile)),
        ...profileListLines(doc.limits),
        `Edit it: ${cavelonCommand("kb-order", "profile", slug, "--output", fill("file"))}, then ${cavelonCommand("kb-order", "profile", "save", slug, fill("file"))}.`,
        profileSaveGuidance(support),
      ].filter(Boolean).join("\n"),
    };
  },
};

// --- research guide preview ------------------------------------------------

export const kbOrderGuidePreview: CommandSpec = {
  name: "kb-order guide-preview",
  summary: "Preview the research guide for an answering agent without saving the draft.",
  description:
    "Supply settings (the research_guide object), bindings (a list of built-in key and optional overrides), and optionally profile.\n" +
    "The instance chooses an available profile or a neutral example. Requires agents.view (API key scope admin).\n" +
    "Profile previews also need settings.manage. Compare standard descriptions with effective_descriptions, the text the agent receives.\n" +
    "Without effective_descriptions, binding additions and replacements are missing. Use --json for the full response.\n" +
    "Requires a read-only POST. For an unmarked preview, use api previewPreparedCollectionResearchGuide with personal approval.",
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_guide_preview",
  operations: operationsOf("guide.preview"),
  positionals: [
    { name: "agent-id", description: "The answering agent's UUID.", required: true },
    { name: "file", description: "A YAML or JSON draft inside the solution folder.", required: true },
  ],
  examples: ["cavelon kb-order guide-preview 38a3f07b-823d-470e-a211-02f573112713 guide.yaml"],
  async run(ctx, input) {
    const id = positional(input, "agent-id")!;
    if (!isUuid(id)) throw usageError("Use the answering agent's UUID.");
    const { doc } = await readOrderFile(ctx, positional(input, "file")!, "guide");
    if (!doc.settings || typeof doc.settings !== "object" || Array.isArray(doc.settings) || !Array.isArray(doc.bindings) ||
        doc.bindings.some(b => typeof obj(b).key !== "string" || Object.keys(obj(b)).some(k => k !== "key" && k !== "overrides")) ||
        Object.keys(doc).some(k => !["settings", "bindings", "profile"].includes(k))) {
      throw usageError("Supply settings, a bindings list of {key, overrides} and optionally profile.");
    }
    const data = await callKbOrder<J>(ctx, "guide.preview", { params: { agent_id: [id] }, body: doc });
    warnMissingEffectiveDescriptions(ctx, data);
    const descriptions = (heading: string, value: unknown) => {
      const rows = keyValues(Object.entries(obj(value)));
      return rows && `${heading}\n${rows}`;
    };
    return { data, text: [
      `Profile: ${data.profile ?? "neutral example"}`,
      data.mixed_labels ? "The bindings use different words for collections or documents." : "",
      data.guide || "No guide returned for these settings and bindings.",
      descriptions("Standard tool descriptions (before binding edits)", data.descriptions),
      descriptions("Effective tool descriptions (sent to the agent)", data.effective_descriptions),
    ].filter(Boolean).join("\n\n") };
  },
};

async function readOrderFile(ctx: Context, raw: string, kind: "guide" | "profile") {
  const guide = kind === "guide";
  const file = await confinedPath(ctx, raw, guide ? "The guide draft" : "The profile file", true);
  const target = await realPath(file);
  const bytes = await readFile(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    throw usageError(`${raw} does not exist.`, guide ? undefined : `Write it with ${cavelonCommand("kb-order", "profile", fill("slug"), "--output", raw)}.`);
  });
  const content = bytes.toString("utf8");
  const json = path.extname(target).toLowerCase() === ".json";
  let parsed: unknown;
  try {
    parsed = json ? parseJson(content) : parseYaml(content, { intAsBigInt: true, reviver: safeInteger });
  } catch (error) {
    throw usageError(`${raw} is not valid ${json ? "JSON" : "YAML"}: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
  }
  const doc = obj(parsed);
  if (!guide && !Object.keys(obj(doc.profile)).length) throw usageError(`${raw} has no profile: it holds the document under profile, as kb-order profile --output writes it.`);
  return { json, target, bytes, content, doc };
}

// --- profile save ---------------------------------------------------------

/**
 * `--rename old=new` for a column or a list (whichever the stored profile
 * has), `--rename <list>.<old>=<new>` for a field of a reading list as the
 * file names it, `columns:` or `lists:` before the old name where a column and
 * a list share it.
 */
export function renamesFrom(raw: string[], stored: J): KbOrderRenames | undefined {
  if (!raw.length) return undefined;
  const columns = names(obj(stored.metadata).columns);
  const lists = names(obj(stored.reading).lists);
  const out: Required<KbOrderRenames> = { columns: {}, lists: {}, fields: {} };
  for (const pair of raw) {
    const at = pair.indexOf("=");
    if (at < 1 || at === pair.length - 1) throw usageError(`--rename takes old=new, not "${pair}".`);
    let from = pair.slice(0, at);
    const to = pair.slice(at + 1);
    const prefixed = /^(columns|lists):(.+)$/.exec(from);
    let kind: "columns" | "lists";
    if (prefixed) {
      kind = prefixed[1] as "columns" | "lists";
      from = prefixed[2]!;
    } else if (from.includes(".")) {
      const dot = from.indexOf(".");
      const owner = from.slice(0, dot);
      (out.fields[owner] ??= {})[from.slice(dot + 1)] = to;
      continue;
    } else {
      const column = columns.includes(from);
      const isList = lists.includes(from);
      if (column && isList) throw usageError(`"${from}" is a column and a list; write columns:${from}=${to} or lists:${from}=${to}.`);
      if (!column && !isList) {
        throw usageError(`The stored profile has no column or list "${from}".`, `Its columns: ${columns.join(", ") || "none"}; its lists: ${lists.join(", ") || "none"}. A field of a list: --rename <list>.<old>=<new>.`);
      }
      kind = column ? "columns" : "lists";
    }
    out[kind][from] = to;
  }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => Object.keys(v).length)) as KbOrderRenames;
}

/** use.chat.harness_id given as a solution's slug or name: its id. A managed step harness is not listed, so it is not found. */
async function chatHarnessId(ctx: Context, profile: J): Promise<string | undefined> {
  const chat = obj(obj(profile.use).chat);
  const ref = text(chat.harness_id);
  if (!ref || isUuid(ref)) return undefined;
  const { harness, candidates } = await lookupHarness(ctx, ref);
  if (!harness) {
    const error = await harnessNotFoundError(ctx, ref, candidates, "use.chat.harness_id");
    throw new CavelonError(error.exitCode, {
      code: error.code,
      message: `${error.message} A profile's managed step harnesses cannot answer its chat and are not listed.`,
      hint: error.hint,
      details: error.details,
    });
  }
  return harness.id;
}

function schemaErrors(schema: J, body: unknown): Array<{ path: string; message: string }> {
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
  const validate = ajv.compile(validationNumbers(schema));
  if (validate(validationNumbers(body))) return [];
  const errors = (validate.errors ?? []) as ErrorObject[];
  const seen = new Set<string>();
  const out: Array<{ path: string; message: string }> = [];
  for (const e of errors) {
    const where = e.instancePath.replace(/^\//, "").replace(/\//g, ".") || "(document)";
    const detail = e.keyword === "additionalProperties" ? `${e.message} (${String((e.params as J).additionalProperty)})` : (e.message ?? "invalid");
    const line = `${where}: ${detail}`;
    if (seen.has(line)) continue;
    seen.add(line);
    out.push({ path: where, message: detail });
  }
  return out;
}

/** The top-level parts of the profile whose value differs from the stored one. */
function changedParts(stored: J, next: J): string[] {
  return [...new Set([...Object.keys(stored), ...Object.keys(next)])].filter((k) => canonical(stored[k] ?? null) !== canonical(next[k] ?? null));
}

function staleFile(slug: string, raw: string, version: string, current: string): CavelonError {
  return new CavelonError(ExitCode.conflict, {
    code: "profile_conflict",
    message: `Profile ${slug} changed since ${raw} was read (version ${short(version)}, now ${short(current)}); nothing was sent.`,
    hint: `Read it again with ${cavelonCommand("kb-order", "profile", slug, "--output", fill("file"))}, make the edit on what it shows, and save that file.`,
    details: { slug, version, current_version: current, sent: false },
  });
}

function preparationAdvice(collection: J, support: KbOrderSupport): string {
  if (Array.isArray(collection.changed_steps)) {
    const pinned = "Pinned. Saving leaves running and pending preparation unchanged.";
    if (interruptedByOrder(collection.preparation as PreparationProgress | undefined)) return pinned;
    switch (collection.profile_comparison) {
      case "older": return `${pinned} The pin differs from the current profile. ${reprepareHint(support)}`;
      case "preparing": return `${pinned} Follow the run in ${support.operations["preparations.list"] ? "kb-order preparations" : "Admin"}.`;
      case "stopped": return `${pinned} ${reprepareHint(support)}`;
      default: return pinned;
    }
  }
  if (support.preparationPins && !Object.hasOwn(collection, "changed_steps") && typeof collection.profile_comparison === "string") {
    return "Unpinned. Wait for reading to finish before saving, even after order completion. Re-preparation in place is unavailable.";
  }
  return "Pin unknown. Wait for reading to finish before saving.";
}

/** Sample one reference per open state. Completed orders can still be reading, so always include the general guidance. */
async function openOrderRefs(ctx: Context, support: KbOrderSupport, slug: string): Promise<string[]> {
  if (!support.operations["orders.list"]) return [];
  const refs = await Promise.all(["accepted", "in_progress"].map(async (state) => {
    try {
      const page = await callKbOrder<{ items: Array<Pick<OrderSummary, "profile_slug" | "external_ref">> }>(ctx, "orders.list", {
        query: { state, limit: 200 },
      });
      return page.items.find((order) => order.profile_slug === slug)?.external_ref;
    } catch (error) {
      // The order list needs a separate permission. The general preparation guidance still applies.
      if (!(error instanceof CavelonError)) throw error;
      return undefined;
    }
  }));
  return [...new Set(refs)].filter((ref): ref is string => !!ref);
}

async function saveWarnings(ctx: Context, support: KbOrderSupport, slug: string): Promise<string[]> {
  const refs = await openOrderRefs(ctx, support, slug);
  const warnings = await Promise.all(refs.map(async (ref) => {
    let collection: J = {};
    if (support.operations.preparation) {
      try {
        const page = await callKbOrder<J>(ctx, "preparation", { params: { external_ref: [ref] }, query: { limit: 1 } });
        if (page.profile_slug === slug) collection = obj(page.collection);
      } catch (error) {
        if (!(error instanceof CavelonError)) throw error;
      }
    }
    const order = support.operations.preparation ? cavelonCommand("kb-order", "preparation", ref) : ref;
    return `Open order (${order}). ${preparationAdvice(collection, support)}`;
  }));
  return [...warnings, profileSaveGuidance(support)];
}

export const kbOrderProfileSave: CommandSpec = {
  name: "kb-order profile save",
  summary: "Save a KB order profile from a file, with the version it was read at (preview first; a person confirms).",
  description:
    "The file is what kb-order profile <slug> --output wrote, edited: the whole document under profile, with its version\n" +
    "(or --version). When available, the kit checks the document shape against the instance's profile schema. The\n" +
    "instance's dry run performs full save validation and previews changes to steps, harnesses and collections. On\n" +
    "older instances, a local preview only shows what would be sent.\n" +
    "Where enforced, an index source must name a list the profile reads. Both preview and save refuse an unread list\n" +
    "with reason profile_index_invalid, even when the edit is to another setting. The refusal names the lists the profile reads.\n" +
    "reading.search_pointers (default false) stays local to the profile. A switch-only change affects indexes.\n" +
    "Review projected list sources and warnings where offered. Check plan.older_collections even when impact.changed_steps\n" +
    "is empty. Collection pins can differ from the proposed profile even when the compared steps match.\n" +
    "A renamed column, list or a list's field needs --rename old=new, or it counts as removed and added. At most one\n" +
    "reading list is the catch-all (catch_all: true, a list, not a single field): it takes what no other list does.\n" +
    "A profile changed since the file was read is refused; read it again. use.chat.harness_id may name the answering\n" +
    "solution by its slug. A successful save updates the snapshot only if the local file is unchanged. On a local conflict,\n" +
    "file_updated is false. Read the saved version into a new file to compare before editing again. When saving through\n" +
    "a link, the target file's extension determines the snapshot format.\n" +
    "Where readable, the preview checks preparation for one example per open order state. This sample can miss collections.\n" +
    `${PROFILE_SAVE_GUIDANCE} ${MANAGED_HELP}\n` +
    `${TENANT_WIDE}`,
  readOnly: false,
  mcpTool: "kb_order_profile_save",
  operations: operationsOf("profile.save"),
  operationModes: { preview: operationsOf("profile.read", "profile.schema") },
  positionals: [
    { name: "slug", description: "The profile's slug.", required: true },
    { name: "file", description: "The .yaml, .yml or .json file inside the solution folder.", required: true },
  ],
  options: {
    version: { type: "string", value: "<version>", description: "The version the file's edit started from, where the file does not carry it." },
    rename: {
      type: "string",
      value: "<old=new>",
      multiple: true,
      description: "A renamed column or list (old=new), or a list's field (<list>.<old>=<new>); columns: or lists: before old where both have it.",
    },
    confirm: CONFIRM,
  },
  examples: [
    "cavelon kb-order profile save court-files kb-orders/court-files.yaml",
    "cavelon kb-order profile save court-files kb-orders/court-files.yaml --rename az=aktenzeichen --rename parties.role=part",
  ],
  async run(ctx, input) {
    const slug = positional(input, "slug")!;
    const raw = positional(input, "file")!;
    const { content, doc, json, target, bytes } = await readOrderFile(ctx, raw, "profile");
    const fileSlug = text(doc.slug) ?? text(obj(doc.profile).slug);
    if (fileSlug && fileSlug !== slug) throw usageError(`${raw} holds profile ${fileSlug}, not ${slug}.`);
    const version = stringOption(input, "version") ?? text(doc.version);
    if (!version) throw usageError(`${raw} names no version; pass the version its edit started from with --version.`);
    const renameRaw = listOption(input, "rename");
    const support = await requireKbOrder(ctx, "profile.save", renameRaw.length ? ["renames"] : []);
    const current = await callKbOrder<KbOrderProfileDocument>(ctx, "profile.read", { params: { slug: [slug] } });
    if (current.version !== version) throw staleFile(slug, raw, version, current.version);
    const profile = structuredClone(obj(doc.profile));
    const chatId = await chatHarnessId(ctx, profile);
    if (chatId) obj(obj(profile.use).chat).harness_id = chatId;
    const renames = renamesFrom(renameRaw, current.profile);
    const body: J = { version, profile, ...(renames ? { renames } : {}) };
    let checked: "schema" | "none" = "none";
    const schema = support.offers.document_schema ? await callKbOrder<J>(ctx, "profile.schema") : undefined;
    const reading = obj(profile.reading);
    const requested = reading.search_pointers;
    if (requested !== undefined && !(schema ? publishesSearchPointers(schema) : support.searchPointers)) {
      throw new CavelonError(ExitCode.validation, {
        code: "profile_schema_invalid",
        message: "This instance does not publish reading.search_pointers. Nothing was sent.",
        hint: "Use a supporting instance or remove the setting from the snapshot.",
        details: { sent: false },
      });
    }
    if (schema) {
      const errors = schemaErrors(schema, body);
      if (errors.length) {
        throw new CavelonError(ExitCode.validation, {
          code: "profile_schema_invalid",
          message: `${raw} does not match the instance's profile schema; nothing was sent. ${errors.slice(0, 5).map((e) => `${e.path}: ${e.message}`).join("; ")}`,
          hint: `Each entry names the field. Start from what ${cavelonCommand("kb-order", "profile", slug, "--output", raw)} writes.`,
          details: { errors: errors.slice(0, 50), schema_version: text(schema["x-schema-version"]) ?? null, sent: false },
        });
      }
      checked = "schema";
    }
    const params = { slug: [slug] };
    const wasOn = obj(current.profile.reading).search_pointers === true;
    // Omission preserves a stored true. A GET omits false. Compare their effective
    // values without synthesizing a setting in the file or the request.
    const pointerChange = typeof requested === "boolean" && requested !== wasOn;
    const pointerAdvice = pointerChange
      ? [`reading.search_pointers=${requested} stays local to this profile. Saving starts no preparation. Review pinned collections separately. Re-preparing after this change alone refreshes the pointer index from retained reading.`]
      : [];
    const pointerData = typeof requested === "boolean" ? { search_pointers: { previous: wasOn, requested, packaged: false } } : {};
    const storedPrefix = plainNumberPrefix(current.profile);
    const prefix = storedPrefix === undefined ? undefined : plainNumberPrefix(profile) ?? storedPrefix;
    const fetch = obj(profile.fetch);
    // The server preserves an omitted prefix. Compare the effective setting and send the file as written.
    const parts = changedParts(
      { ...current.profile, reading: { search_pointers: false, ...obj(current.profile.reading) } },
      {
        ...profile,
        ...(profile.fetch && storedPrefix !== undefined ? { fetch: { prefix_plain_numbers: storedPrefix, ...fetch } } : {}),
        reading: { search_pointers: wasOn, ...reading },
      },
    );
    const words: Word[] = ["kb-order", "profile", "save", slug, raw, ...renameRaw.flatMap((r) => ["--rename", r]), ...(stringOption(input, "version") ? ["--version", version] : []), "--confirm"];
    const summary = `Save KB order profile ${slug} from ${raw}: ${parts.length ? `changes ${parts.join(", ")}` : "no setting changes"}${renames ? `; renames ${renameText(renames)}` : ""}.`;
    const what = [summary, plainNumberPrefixLine(prefix), ...pointerAdvice].filter(Boolean).join(" ");
    const gate = await confirmation(ctx, input, "kb_order_profile_save", { slug, body }, { person: { what, words } });
    if (!gate.confirmed) {
      let plan: J | undefined;
      let impact: J | undefined;
      let limits: unknown;
      let advice: string[] = [];
      if (support.offers.preview_update) {
        const preview = await callKbOrder<J>(ctx, "profile.save", { params, query: DRY_RUN, body });
        plan = obj(preview.plan);
        const result = obj(preview.result);
        impact = obj(result.impact);
        limits = result.limits;
        advice = profileListLines(limits);
        // MCP sends only JSON. Keep the save preview shape and its existing guidance.
        if (ctx.mode === "mcp") {
          for (const line of advice) ctx.warn(line);
        }
      }
      const warnings = await saveWarnings(ctx, support, slug);
      const lines = [
        what,
        ...(impact ? impactLines(impact) : [LOCAL_PREVIEW]),
        ...(plan ? planLines(plan) : []),
        ...olderCollectionLines(plan?.older_collections, support.preparationPins),
        ...advice,
        ...(checked === "schema" ? ["The file matches the instance's profile schema."] : []),
        plan ? "The instance completed the full save validation in its dry run." : "The instance runs full save validation on confirmation.",
        ...warnings,
      ];
      return previewResult(
        { slug, version, ...pointerData, prefix_plain_numbers: prefix, ...profileWarnings(limits), changed_parts: parts, renames: renames ?? null, checked, preview: (plan ? "instance" : "local") satisfies PreviewSource, plan: plan ?? null, impact: impact ?? null, warnings: [...warnings, ...pointerAdvice] },
        lines,
        gate,
        cavelonCommand(...words),
        "Save it",
      );
    }
    let saved: KbOrderSavedProfile;
    try {
      saved = await callKbOrder<KbOrderSavedProfile>(ctx, "profile.save", { params, body });
    } catch (error) {
      if (!(error instanceof CavelonError && error.status === 409 && error.code === "profile_conflict")) throw error;
      const reason = text(obj(error.details).reason_code);
      if (reason && reason !== "profile_conflict") throw error;
      // Read it again, so the refusal names the version the next edit starts from.
      const now = await callKbOrder<KbOrderProfileDocument>(ctx, "profile.read", { params }).catch(() => undefined);
      throw staleFile(slug, raw, version, now?.version ?? "unknown");
    }
    const guidance = profileSaveGuidance(support);
    const savedPrefix = plainNumberPrefix(saved.profile);
    let written = false;
    const snapshot = isGenerated(content);
    if (snapshot) {
      const check = async () => {
        const current = await confinedPath(ctx, raw, "The profile file", true);
        if (await realPath(current) !== target || !(await readFile(target)).equals(bytes)) throw new Error("Snapshot changed");
      };
      try {
        await check();
        await writeSnapshot(ctx, { file: target, json }, slug, saved, guidance, check);
        written = true;
      } catch {
        // The PUT succeeded. A local conflict must never invite a second PUT.
        ctx.warn(`Local snapshot conflict. ${raw} changed or could not be updated. Compare it with version ${saved.version} using ${cavelonCommand("kb-order", "profile", slug, "--output", fill("new-file"))}.`);
      }
    }
    return {
      data: { slug, version: saved.version, ...pointerData, prefix_plain_numbers: savedPrefix, ...profileWarnings(saved.limits), previous_version: version, impact: saved.impact, changed: saved.version !== version, sent: true, file_updated: written, ...(snapshot && !written ? { file_conflict: true } : {}) },
      text: [
        saved.version === version ? `Profile ${slug} already had these settings; nothing changed.` : `Saved KB order profile ${slug}: version ${short(version)} → ${short(saved.version)}.`,
        plainNumberPrefixLine(savedPrefix),
        ...impactLines(saved.impact as unknown as J),
        ...pointerAdvice,
        ...profileListLines(saved.limits),
        ...keptLines(saved.impact.kept_managed_harnesses),
        ...(written ? [`Updated ${raw} to version ${saved.version}.`] : [`The next save from ${raw} needs version ${saved.version}.`]),
        guidance,
      ].filter(Boolean).join("\n"),
    };
  },
};

function renameText(renames: KbOrderRenames): string {
  const pairs = (m: Record<string, string> | undefined, prefix = "") => Object.entries(m ?? {}).map(([a, b]) => `${prefix}${a} → ${b}`);
  return [
    ...pairs(renames.columns, "column "),
    ...pairs(renames.lists, "list "),
    ...Object.entries(renames.fields ?? {}).flatMap(([owner, fields]) => pairs(fields, `${owner}.`)),
  ].join(", ");
}

function olderCollectionLines(ids: unknown, pins: boolean): string[] {
  if (!Array.isArray(ids)) return [];
  const sample = ids.slice(0, 5).map(String);
  if (ids.length > sample.length) sample.push("… see --json");
  const examples = sample.length ? ` (${sample.join(", ")})` : "";
  const comparison = pins ? " The preview compares pins or, without a pin, recorded evidence." : "";
  return [
    `Older collections: ${ids.length}${examples}.${comparison}`,
    ...(ids.length ? ["Differences can predate this edit. They do not prove mixed results."] : []),
  ];
}

function impactLines(impact: J): string[] {
  const steps = Array.isArray(impact.changed_steps) ? impact.changed_steps.map(String) : undefined;
  const collections = Number(impact.collections ?? 0);
  const documents = Number(impact.documents ?? 0);
  const access = Number(impact.collections_with_different_access ?? 0);
  return [
    ...(steps?.length ? [`Preparation steps changed: ${steps.join(", ")}.`] : []),
    ...(steps?.length === 0 ? ["No differences in the steps compared by the save. Collection pins can still differ."] : []),
    ...(collections ? [`The save impact counts ${collections} collection(s) with ${documents} document(s).`] : []),
    ...(access ? [`${access} collection(s) have other reader groups than the profile now names; they keep theirs.`] : []),
  ];
}

// --- profile remove -------------------------------------------------------

/** The KB order settings' version, from their own route or, on an older instance, the tenant; undefined where neither says. */
async function settingsVersion(ctx: Context, support: KbOrderSupport): Promise<string | undefined> {
  if (support.operations["settings.read"]) return (await callKbOrder<{ kb_orders_version: string }>(ctx, "settings.read")).kb_orders_version;
  if (!support.operations["tenant-settings.read"]) return undefined;
  const tenantId = (await ctx.client()).target.tenantId;
  if (!tenantId) return undefined;
  try {
    const tenant = await callKbOrder<J>(ctx, "tenant-settings.read", { params: { tenant_id: [tenantId] } });
    return text(tenant.kb_orders_version);
  } catch {
    return undefined;
  }
}

export const kbOrderProfileRemove: CommandSpec = {
  name: "kb-order profile remove",
  summary: "Remove a KB order profile no collection or open order uses (preview first; a person confirms).",
  description:
    "Sends the profile's version and the order settings' version from the moment it read them, so a change made meanwhile\n" +
    "is refused instead of removed. A profile in use (an ordered collection, an unfinished order) is refused, as is one\n" +
    "whose step still runs. Check collections with `cavelon kb-order preparation` if available.\n" +
    "Its own template knowledge base is deleted with it; step harnesses used elsewhere are kept and\n" +
    "released to Solutions, and the result names them.\n" +
    `${TENANT_WIDE}`,
  readOnly: false,
  destructive: true,
  mcpTool: "kb_order_profile_remove",
  operations: operationsOf("profile.remove"),
  operationModes: { preview: operationsOf("profile.read", "settings.read") },
  positionals: [{ name: "slug", description: "The profile's slug.", required: true }],
  options: { confirm: CONFIRM },
  examples: ["cavelon kb-order profile remove old-manuals", "cavelon kb-order profile remove old-manuals --confirm"],
  async run(ctx, input) {
    const slug = positional(input, "slug")!;
    const support = await requireKbOrder(ctx, "profile.remove");
    const doc = await callKbOrder<KbOrderProfileDocument>(ctx, "profile.read", { params: { slug: [slug] } });
    const sectionVersion = await settingsVersion(ctx, support);
    if (!sectionVersion) ctx.warn("The order settings' version could not be read, so a change to them meanwhile is not checked; the profile's own version is.");
    const query = { profile_version: doc.version, ...(sectionVersion ? { kb_orders_version: sectionVersion } : {}) };
    const params = { slug: [slug] };
    const what = `Remove KB order profile ${slug} (version ${short(doc.version)}) and its own template knowledge base; step harnesses used elsewhere are kept.`;
    const words: Word[] = ["kb-order", "profile", "remove", slug, "--confirm"];
    const gate = await confirmation(ctx, input, "kb_order_profile_remove", { slug, ...query }, { person: { what, words } });
    if (!gate.confirmed) {
      let plan: J | undefined;
      let result: Partial<KbOrderProfileRemoval> | undefined;
      if (support.offers.preview_delete) {
        const preview = await callKbOrder<J>(ctx, "profile.remove", { params, query: { ...query, ...DRY_RUN } });
        plan = obj(preview.plan);
        result = obj(preview.result) as Partial<KbOrderProfileRemoval>;
      }
      const refs = plan ? [] : await openOrderRefs(ctx, support, slug);
      const warnings = plan ? [] : [
        refs.length ? `Open orders use this profile (${refs.join(", ")}).` : undefined,
        support.operations.preparation
          ? `Check collections that use this profile with ${cavelonCommand("kb-order", "preparation", fill("external-ref"))} before removing it.`
          : NO_PREPARATION,
      ].filter((line) => line !== undefined);
      const owned = Object.entries(obj(doc.limits.step_ownership)).filter(([, mine]) => mine === true).map(([step]) => step);
      const lines = [
        what,
        ...(plan ? planLines(plan) : [LOCAL_PREVIEW, ...(owned.length ? [`It manages the step harnesses of: ${owned.join(", ")}; those no other object uses would be deleted.`] : [])]),
        result?.default_profile_cleared ? "It is the tenant's default profile; the default would be cleared." : undefined,
        ...keptLines(result?.kept_managed_harnesses),
        ...warnings,
      ];
      return previewResult({ slug, profile_version: doc.version, kb_orders_version: sectionVersion ?? null, preview: (plan ? "instance" : "local") satisfies PreviewSource, plan: plan ?? null, result: result ?? null, warnings }, lines, gate, cavelonCommand(...words), "Remove it");
    }
    const removed = await callKbOrder<KbOrderProfileRemoval>(ctx, "profile.remove", { params, query });
    return {
      data: { ...removed, changed: true, sent: true },
      text: [
        `Removed KB order profile ${removed.removed}.`,
        removed.template_knowledge_base_deleted ? "Its template knowledge base was deleted." : removed.template_knowledge_base_id ? "Its template knowledge base was kept: something else uses it." : undefined,
        removed.deleted_managed_harnesses.length ? `Deleted ${removed.deleted_managed_harnesses.length} managed step harness(es).` : undefined,
        ...keptLines(removed.kept_managed_harnesses),
        removed.default_profile_cleared ? "It was the tenant's default profile; no default is set now." : undefined,
      ]
        .filter(Boolean)
        .join("\n"),
    };
  },
};

// --- profile propagate-schema ---------------------------------------------

interface Propagation {
  slug: string;
  dry_run: boolean;
  applied: number;
  skipped: number;
  documents: number;
  corpora: Array<{ knowledge_base_id: string; external_ref: string; name: string; documents: number; new_columns: string[]; changed: boolean }>;
}

export const kbOrderProfilePropagateSchema: CommandSpec = {
  name: "kb-order profile propagate-schema",
  summary: "Copy a profile's metadata schema to unpinned collections (preview first, a person confirms).",
  description:
    "Only legacy collections without a preparation snapshot are eligible. Pinned collections are skipped.\n" +
    "Only metadata settings (columns, document types, extractor) are copied. Extraction runs again using the tenant's\n" +
    "model budget and can trigger another read. Needs settings.manage and knowledge_bases.manage.\n" +
    `${TENANT_WIDE}`,
  readOnly: false,
  mcpTool: "kb_order_profile_propagate_schema",
  operations: operationsOf("profile.propagate-schema"),
  positionals: [{ name: "slug", description: "The profile's slug.", required: true }],
  options: { confirm: CONFIRM },
  examples: ["cavelon kb-order profile propagate-schema court-files"],
  async run(ctx, input) {
    const slug = positional(input, "slug")!;
    const params = { slug: [slug] };
    const plan = await callKbOrder<Propagation>(ctx, "profile.propagate-schema", { params, body: { dry_run: true } });
    const changed = plan.corpora.filter((c) => c.changed);
    const rows = changed.map((c) => ({ external_ref: c.external_ref, name: c.name, documents: c.documents, new_columns: c.new_columns.join(", ") }));
    if (!changed.length) {
      return {
        data: { slug, corpora: plan.corpora, changed: false, sent: false },
        text: `No metadata schema changes for profile ${slug} among ${plan.corpora.length} unpinned collection(s). Pinned collections are excluded.`,
      };
    }
    const what = `Copy only the metadata schema of profile ${slug} to ${changed.length} unpinned collection(s). The extractor reads their ${plan.documents} document(s) again.`;
    const words: Word[] = ["kb-order", "profile", "propagate-schema", slug, "--confirm"];
    const gate = await confirmation(ctx, input, "kb_order_profile_propagate_schema", { slug, corpora: changed.map((c) => [c.knowledge_base_id, c.new_columns]) }, { person: { what, words } });
    if (!gate.confirmed) {
      return previewResult({ slug, plan }, [what, table(rows, ["external_ref", "name", "documents", "new_columns"])], gate, cavelonCommand(...words), "Copy it");
    }
    const done = await callKbOrder<Propagation>(ctx, "profile.propagate-schema", { params, body: { dry_run: false } });
    return {
      data: { ...done, changed: done.applied > 0, sent: true },
      text: `Copied the metadata schema of profile ${slug} to ${done.applied} unpinned collection(s). The extractor reads ${done.documents} document(s) again.`,
    };
  },
};

// --- order settings -------------------------------------------------------

/** The settings' own route, or a refusal that says where an older instance's settings are changed. */
async function requireSettingsWrite(ctx: Context): Promise<KbOrderSupport> {
  const support = await kbOrderSupport(ctx);
  if (support.operations["settings.write"]) return support;
  const refusal = kbOrderUnavailable(support, "settings.write");
  throw new CavelonError(refusal.exitCode, {
    code: refusal.code,
    message: refusal.message,
    details: refusal.details,
    hint: "This instance keeps the KB order settings in the tenant's settings, which the kit does not change: a person changes them in the Admin (Settings → KB Order).",
  });
}

interface OrderSettings {
  retrieval_sources: Record<string, string> | null;
  callback_targets: Record<string, string> | null;
  default_profile: string | null;
  default_answer_harness: string | null;
  chat_external_ref_claim: string | null;
}
interface SettingsSnapshot {
  kb_orders_version: string;
  settings: OrderSettings;
  callback_secrets_set: Record<string, boolean> | null;
}

const SETTING_NAMES: Array<keyof OrderSettings> = ["retrieval_sources", "callback_targets", "default_profile", "default_answer_harness", "chat_external_ref_claim"];

/** The settings from their own route, or on an older instance from the tenant (read only, with a warning). */
async function readSettings(ctx: Context, support: KbOrderSupport): Promise<SettingsSnapshot & { source: "order-settings" | "tenant" }> {
  if (support.operations["settings.read"]) return { ...(await callKbOrder<SettingsSnapshot>(ctx, "settings.read")), source: "order-settings" };
  const tenantId = (await ctx.client()).target.tenantId;
  if (!support.operations["tenant-settings.read"] || !tenantId) throw kbOrderUnavailable(support, "settings.read");
  ctx.warn("This instance has no route of its own for the KB order settings; they were read from the tenant's settings. Changing them needs a newer instance or the Admin.");
  const tenant = await callKbOrder<J>(ctx, "tenant-settings.read", { params: { tenant_id: [tenantId] } });
  const section = obj(obj(tenant.settings).kb_orders);
  return {
    kb_orders_version: text(tenant.kb_orders_version) ?? "",
    settings: Object.fromEntries(SETTING_NAMES.map((k) => [k, section[k] ?? null])) as unknown as OrderSettings,
    callback_secrets_set: null,
    source: "tenant",
  };
}

const mapText = (m: Record<string, string> | null | undefined) =>
  Object.entries(m ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join(", ") || "none";

/** The default answer's solution by name, where the credential lists it. */
async function harnessNames(ctx: Context): Promise<Map<string, string>> {
  try {
    return new Map((await listHarnesses(ctx)).map((h) => [h.id, `${h.name} (${h.slug})`]));
  } catch {
    return new Map();
  }
}

function settingsLines(snap: SettingsSnapshot, harnesses: Map<string, string>): string[] {
  const s = snap.settings;
  const secrets = snap.callback_secrets_set;
  const targets = Object.entries(s.callback_targets ?? {}).map(([name, url]) => {
    const set = secrets ? (secrets[name] ? "signing secret set" : "no signing secret: a person sets it in the Admin") : "secret not shown by this instance";
    return `${name}=${url} (${set})`;
  });
  return [
    keyValues([
      ["Retrieval sources", mapText(s.retrieval_sources)],
      ["Callback targets", targets.join(", ") || "none"],
      ["Default profile", s.default_profile ?? "none"],
      ["Default answer", s.default_answer_harness ? (harnesses.get(s.default_answer_harness) ?? s.default_answer_harness) : "the tenant's default solution"],
      ["Sign-in gate", s.chat_external_ref_claim ? `on (claim ${s.chat_external_ref_claim})` : "off"],
      ["Version", snap.kb_orders_version || "not published by this instance"],
    ]),
  ];
}

export const kbOrderSettingsShow: CommandSpec = {
  name: "kb-order settings show",
  summary: "Show the KB order settings: retrieval sources, callback targets, defaults and the sign-in gate.",
  description:
    "Callback targets say whether their signing secret is set, never the secret. Needs settings.manage (an API key: the\n" +
    "admin scope). An instance without the settings' own route shows them from the tenant's settings.",
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_settings",
  operations: operationsOf("settings.read"),
  examples: ["cavelon kb-order settings show", "cavelon kb-order settings show --json"],
  async run(ctx) {
    const snap = await readSettings(ctx, await kbOrderSupport(ctx));
    return { data: { ...snap }, text: settingsLines(snap, await harnessNames(ctx)).join("\n") };
  },
};

/** `name=url` pairs onto a map, and names off it. */
function editMap(current: Record<string, string> | null, add: string[], remove: string[], flag: string): Record<string, string> | undefined {
  if (!add.length && !remove.length) return undefined;
  const next = { ...(current ?? {}) };
  for (const name of remove) {
    if (!(name in next)) throw usageError(`There is no ${flag} "${name}" to remove; set: ${Object.keys(next).join(", ") || "none"}.`);
    delete next[name];
  }
  for (const pair of add) {
    const at = pair.indexOf("=");
    if (at < 1 || at === pair.length - 1) throw usageError(`--${flag} takes <name>=<url>, not "${pair}".`);
    next[pair.slice(0, at)] = pair.slice(at + 1);
  }
  return next;
}

/** The default answer's id from a solution's slug, name or id; `none` clears it. */
async function answerId(ctx: Context, ref: string | undefined): Promise<string | null | undefined> {
  if (ref === undefined) return undefined;
  if (ref === "none") return null;
  const { harness, candidates } = await lookupHarness(ctx, ref);
  if (!harness) {
    const error = await harnessNotFoundError(ctx, ref, candidates, "--default-answer");
    throw new CavelonError(error.exitCode, {
      code: error.code,
      message: `${error.message} A profile's managed step harnesses cannot answer and are not listed.`,
      hint: error.hint,
      details: error.details,
    });
  }
  return harness.id;
}

/** The PATCH of the order settings, previewed by the instance where it offers it. */
async function settingsChange(
  ctx: Context,
  input: Input,
  support: KbOrderSupport,
  tool: string,
  body: J,
  what: string,
  words: Word[],
  extra: string[],
): Promise<CommandResult> {
  const gate = await confirmation(ctx, input, tool, body, { person: { what, words } });
  if (!gate.confirmed) {
    let plan: J | undefined;
    let result: SettingsSnapshot | undefined;
    if (support.offers.preview_order_settings) {
      const preview = await callKbOrder<J>(ctx, "settings.write", { query: DRY_RUN, body });
      plan = obj(preview.plan);
      result = preview.result as SettingsSnapshot;
    }
    const affected = Number(plan?.collections_affected_by_gate ?? 0);
    const lines = [
      what,
      ...(plan
        ? [
            `Settings that would change: ${list(plan.changed_settings).map(String).join(", ") || "none"}.`,
            ...(list(plan.profile_access).length ? [`Profiles whose access would be set with it: ${list(plan.profile_access).map(String).join(", ")}.`] : []),
            ...(affected ? [`${affected} ordered collection(s) would switch to the new sign-in rule at once.`] : []),
          ]
        : [LOCAL_PREVIEW]),
      ...extra,
    ];
    return previewResult({ request: body, preview: (plan ? "instance" : "local") satisfies PreviewSource, plan: plan ?? null, result: result ?? null }, lines, gate, cavelonCommand(...words));
  }
  const saved = await callKbOrder<SettingsSnapshot>(ctx, "settings.write", { body });
  return {
    data: { ...saved, changed: true, sent: true },
    text: ["Changed the KB order settings.", ...settingsLines(saved, await harnessNames(ctx)), ...extra].join("\n"),
  };
}

export const kbOrderSettingsSet: CommandSpec = {
  name: "kb-order settings set",
  summary: "Change the KB order settings: retrieval sources, callback targets and defaults (preview first; a person confirms).",
  description:
    "Changes only what is named and keeps the rest; sends the version the settings were read at, so a change made\n" +
    "meanwhile is refused. A person sets a callback target's signing secret in the Admin and supplies retrieval.token\n" +
    "in the source integration. --default-answer names a chat solution by slug; a profile's managed step harness\n" +
    "cannot answer. The sign-in gate changes with kb-order gate. Needs a recent instance (order_settings in its\n" +
    "capabilities); an older one keeps these settings in the tenant's, which the kit does not change.\n" +
    `${TENANT_WIDE}`,
  readOnly: false,
  mcpTool: "kb_order_settings_set",
  operations: operationsOf("settings.write"),
  operationModes: { preview: operationsOf("settings.read") },
  options: {
    "retrieval-source": { type: "string", value: "<name>=<url>", multiple: true, description: "Add or change a source the instance fetches ordered documents from." },
    "remove-retrieval-source": { type: "string", value: "<name>", multiple: true, description: "Remove a retrieval source." },
    "callback-target": { type: "string", value: "<name>=<url>", multiple: true, description: "Add or change a target the instance reports orders to." },
    "remove-callback-target": { type: "string", value: "<name>", multiple: true, description: "Remove a callback target." },
    "default-profile": { type: "string", value: "<slug|none>", description: "The profile an order without one uses; none clears it." },
    "default-answer": { type: "string", value: "<solution|none>", description: "The solution that answers a profile without its own; none: the tenant's default." },
    confirm: CONFIRM,
  },
  examples: [
    "cavelon kb-order settings set --retrieval-source dms=https://dms.example.com/files/",
    "cavelon kb-order settings set --default-profile court-files --default-answer court-chat",
  ],
  async run(ctx, input) {
    const support = await requireSettingsWrite(ctx);
    const current = await callKbOrder<SettingsSnapshot>(ctx, "settings.read");
    const s = current.settings;
    const changes: Partial<OrderSettings> = {};
    const sources = editMap(s.retrieval_sources, listOption(input, "retrieval-source"), listOption(input, "remove-retrieval-source"), "retrieval-source");
    const targets = editMap(s.callback_targets, listOption(input, "callback-target"), listOption(input, "remove-callback-target"), "callback-target");
    if (sources) changes.retrieval_sources = sources;
    if (targets) changes.callback_targets = targets;
    const profile = stringOption(input, "default-profile");
    if (profile !== undefined) changes.default_profile = profile === "none" ? null : profile;
    const answer = await answerId(ctx, stringOption(input, "default-answer"));
    if (answer !== undefined) changes.default_answer_harness = answer;
    if (!Object.keys(changes).length) {
      throw usageError("Name a change: --retrieval-source, --callback-target, --default-profile or --default-answer (or their --remove- forms).", `The sign-in gate changes with ${cavelonCommand("kb-order", "gate", "set", fill("claim"))}.`);
    }
    const changed = (Object.keys(changes) as Array<keyof OrderSettings>).filter((k) => canonical(changes[k] ?? null) !== canonical(s[k] ?? null));
    if (!changed.length) return { data: { ...current, changed: false, sent: false }, text: "The KB order settings already say this; nothing to change." };
    const settings = Object.fromEntries(changed.map((k) => [k, changes[k] ?? null]));
    const harnesses = await harnessNames(ctx);
    const show = (k: keyof OrderSettings, v: unknown) =>
      k === "retrieval_sources" || k === "callback_targets" ? mapText(v as Record<string, string> | null) : k === "default_answer_harness" && typeof v === "string" ? (harnesses.get(v) ?? v) : String(v ?? "none");
    const what = `Change the KB order settings: ${changed.map((k) => `${k} ${show(k, s[k])} → ${show(k, settings[k])}`).join("; ")}.`;
    const added = Object.keys(targets ?? {}).filter((name) => !(name in (s.callback_targets ?? {})));
    const dropped = Object.keys(s.callback_targets ?? {}).filter((name) => targets && !(name in targets) && current.callback_secrets_set?.[name]);
    const extra = [
      ...added.map((name) => `Callback target ${name} has no signing secret yet: a person sets it in the Admin (Settings → KB Order); the kit never takes it.`),
      ...dropped.map((name) => `Callback target ${name}'s signing secret stays stored; a person removes it in the Admin.`),
    ];
    const words: Word[] = [
      "kb-order", "settings", "set",
      ...listOption(input, "retrieval-source").flatMap((v) => ["--retrieval-source", v]),
      ...listOption(input, "remove-retrieval-source").flatMap((v) => ["--remove-retrieval-source", v]),
      ...listOption(input, "callback-target").flatMap((v) => ["--callback-target", v]),
      ...listOption(input, "remove-callback-target").flatMap((v) => ["--remove-callback-target", v]),
      ...(profile !== undefined ? ["--default-profile", profile] : []),
      ...(stringOption(input, "default-answer") !== undefined ? ["--default-answer", stringOption(input, "default-answer")!] : []),
      "--confirm",
    ];
    return settingsChange(ctx, input, support, "kb_order_settings_set", { kb_orders_version: current.kb_orders_version, settings }, what, words, extra);
  },
};

// --- sign-in gate ---------------------------------------------------------

/** The list publishes access on recent instances, including for blocked profiles. */
async function profileAccess(ctx: Context): Promise<{ read: Array<{ slug: string; mode: string; chosen: boolean }>; unread: string[] }> {
  const entries = await callKbOrder<KbOrderProfileListEntry[]>(ctx, "profiles.list");
  const read: Array<{ slug: string; mode: string; chosen: boolean }> = [];
  const unread: string[] = [];
  for (const entry of entries) {
    if (typeof entry.access_mode_chosen === "boolean") {
      read.push({ slug: entry.slug, mode: entry.access_mode ?? "", chosen: entry.access_mode_chosen });
      continue;
    }
    if (!entry.usable) {
      unread.push(entry.slug);
      continue;
    }
    try {
      const doc = await callKbOrder<KbOrderProfileDocument>(ctx, "profile.read", { params: { slug: [entry.slug] } });
      const access = obj(obj(doc.profile.use).access);
      read.push({ slug: entry.slug, mode: text(access.mode) ?? "", chosen: access.mode_chosen === true });
    } catch (error) {
      if (error instanceof CavelonError && error.exitCode === ExitCode.unauthorized) throw error;
      unread.push(entry.slug);
    }
  }
  return { read, unread };
}

/** `--profile <slug>=tenant` or `<slug>=groups:a,b`. */
function profileChoices(raw: string[]): Map<string, AccessChoice> {
  const out = new Map<string, AccessChoice>();
  for (const pair of raw) {
    const at = pair.indexOf("=");
    if (at < 1) throw usageError(`--profile takes <slug>=tenant or <slug>=groups:<a,b>, not "${pair}".`);
    const [mode, groups] = pair.slice(at + 1).split(/:(.*)/s);
    out.set(pair.slice(0, at), accessChoice(mode, groups, `--profile ${pair.slice(0, at)}`));
  }
  return out;
}

async function gateSwitch(ctx: Context, input: Input, claim: string | null, words: Word[], tool: string): Promise<CommandResult> {
  const support = await requireSettingsWrite(ctx);
  const current = await callKbOrder<SettingsSnapshot>(ctx, "settings.read");
  const before = current.settings.chat_external_ref_claim ?? null;
  if (before === claim) {
    return { data: { ...current, changed: false, sent: false }, text: `The sign-in gate is ${claim ? `on with claim ${claim}` : "off"} already; nothing to change.` };
  }
  const switching = (before === null) !== (claim === null);
  const access: Record<string, AccessChoice> = {};
  const extra: string[] = [];
  if (switching) {
    const { read, unread } = await profileAccess(ctx);
    const allowed = claim !== null ? ["source_system"] : ["tenant", "groups"];
    const choices = claim === null ? profileChoices(listOption(input, "profile")) : new Map<string, AccessChoice>();
    const fallback = claim === null && stringOption(input, "access") ? accessChoice(stringOption(input, "access"), stringOption(input, "groups"), "--access") : undefined;
    const missing: string[] = [];
    for (const p of read.filter((r) => r.chosen && !allowed.includes(r.mode))) {
      const choice = claim !== null ? { mode: "source_system" as const } : (choices.get(p.slug) ?? fallback);
      if (!choice) missing.push(p.slug);
      else access[p.slug] = choice;
    }
    for (const [slug, choice] of choices) if (!access[slug] && read.some((r) => r.slug === slug)) access[slug] = choice;
    if (missing.length) {
      throw usageError(
        `With the gate off, profile(s) ${missing.join(", ")} need another access than source_system; nothing was sent.`,
        "Name it for all with --access tenant (or --access groups --groups <a,b>), or per profile with --profile <slug>=tenant or --profile <slug>=groups:<a,b>.",
      );
    }
    const follow = read.filter((r) => !r.chosen).map((r) => r.slug);
    if (follow.length) extra.push(`Profile(s) without a chosen access follow the gate: ${follow.join(", ")}.`);
    if (unread.length) extra.push(`Could not read the access of profile(s) ${unread.join(", ")}; the instance refuses the switch if one of them needs a mode.`);
  }
  const accessLine = Object.entries(access).map(([slug, a]) => `${slug} → ${accessText(a)}`);
  const what =
    `Switch the KB order sign-in gate ${claim ? `on with claim ${claim}` : "off"}${before && claim ? ` (was ${before})` : ""}: ` +
    (claim ? "signed readers need the matching source-system claim for the ordered collection." : "reader access follows the collection's stored groups again.") +
    (accessLine.length ? ` Profile access: ${accessLine.join(", ")}.` : "");
  const body = { kb_orders_version: current.kb_orders_version, settings: { chat_external_ref_claim: claim }, ...(Object.keys(access).length ? { profile_access: access } : {}) };
  return settingsChange(ctx, input, support, tool, body, what, words, extra);
}

const GATE_HELP =
  "The tenant-wide gate selects the ordered collection from the source system's signed claim. It applies to Chat and,\n" +
  "on instances with reader assignment on KB routes, to signed readers of those routes. Key-only reads retain the\n" +
  "route's key access. Tenant end-user sign-in enforcement is a separate setting. The kit sends the gate and compatible\n" +
  "access modes for chosen profiles in one write. The preview says how many ordered collections switch.\n" +
  `${TENANT_WIDE}`;

export const kbOrderGateSet: CommandSpec = {
  name: "kb-order gate set",
  summary: "Switch the KB order sign-in gate on with a claim path; chosen profiles move to source_system (preview first; a person confirms).",
  description: GATE_HELP,
  readOnly: false,
  mcpTool: "kb_order_gate_set",
  operations: operationsOf("settings.write"),
  operationModes: { preview: operationsOf("settings.read", "profiles.list"), "older instances": operationsOf("profile.read") },
  positionals: [{ name: "claim", description: "Where the signed sign-in carries the collection's external reference (a claim path).", required: true }],
  options: { confirm: CONFIRM },
  examples: ["cavelon kb-order gate set external_refs"],
  async run(ctx, input) {
    const claim = positional(input, "claim")!.trim();
    if (!claim) throw usageError("Name the claim path.");
    return gateSwitch(ctx, input, claim, ["kb-order", "gate", "set", claim, "--confirm"], "kb_order_gate_set");
  },
};

export const kbOrderGateOff: CommandSpec = {
  name: "kb-order gate off",
  summary: "Switch the KB order sign-in gate off; profiles on source_system take the access you name (preview first; a person confirms).",
  description: GATE_HELP,
  readOnly: false,
  mcpTool: "kb_order_gate_off",
  operations: operationsOf("settings.write"),
  operationModes: { preview: operationsOf("settings.read", "profiles.list"), "older instances": operationsOf("profile.read") },
  options: {
    access: { type: "string", value: "<mode>", description: "The access chosen profiles take: tenant or groups." },
    groups: { type: "string", value: "<a,b>", description: "The reader groups for --access groups." },
    profile: { type: "string", value: "<slug>=<mode>", multiple: true, description: "One profile's access: <slug>=tenant or <slug>=groups:<a,b>." },
    confirm: CONFIRM,
  },
  examples: ["cavelon kb-order gate off --access tenant", "cavelon kb-order gate off --profile court-files=groups:judges --access tenant"],
  async run(ctx, input) {
    const words: Word[] = [
      "kb-order", "gate", "off",
      ...(stringOption(input, "access") ? ["--access", stringOption(input, "access")!] : []),
      ...(stringOption(input, "groups") ? ["--groups", stringOption(input, "groups")!] : []),
      ...listOption(input, "profile").flatMap((p) => ["--profile", p]),
      "--confirm",
    ];
    return gateSwitch(ctx, input, null, words, "kb_order_gate_off");
  },
};

// --- preparation ----------------------------------------------------------

type Stage = { state?: string; reason?: string | null };

const COMPARISON: Record<string, string> = {
  current: "matches the current profile",
  older: "differs from the current profile. This alone does not prove mixed results",
  unknown: "the comparison is unavailable",
  preparing: "re-preparation is in progress",
  stopped: "re-preparation stopped",
};

const counts = (stage: J) =>
  Object.entries(obj(stage.counts))
    .map(([k, v]) => `${k} ${String(v)}`)
    .join(", ");

function preparationDocument(value: unknown) {
  const stage = (s: unknown) => {
    const v = obj(s) as Stage;
    return `${v.state ?? "?"}${v.reason ? ` (${v.reason})` : ""}`;
  };
  const doc = obj(value);
  const reading = obj(doc.reading);
  const details = obj(doc.details);
  const readingProgress = obj(details.reading);
  const sections = typeof reading.sections_total === "number" ? ` ${String(reading.sections_read ?? 0)}/${String(reading.sections_total)}` : "";
  return {
    document_id: doc.document_id,
    open_findings: doc.open_findings,
    reading: `${stage(reading)}${sections}`,
    condensing: stage(doc.condensing),
    indexes: stage(doc.indexes),
    gaps: list(reading.gaps).length || "",
    ingestion: obj(details.ingestion).status,
    sections_failed: readingProgress.sections_failed,
    sections_pending: readingProgress.sections_pending,
  };
}

function preparationTable(documents: unknown[], include: string[]): string {
  const rows = documents.map(preparationDocument);
  const columns = ["document_id", "reading", "condensing", "indexes", "gaps"];
  if (rows.some((row) => row.open_findings !== undefined)) columns.push("open_findings");
  if (include.includes("documents")) columns.push("ingestion", "sections_failed", "sections_pending");
  return table(rows, columns);
}

export const kbOrderPreparation: CommandSpec = {
  name: "kb-order preparation",
  summary: "Read preparation evidence: reading and condensing per document, and indexes for the collection.",
  description:
    "One page of the accepted order's documents (in document_id order) with reading and condensing states and reasons\n" +
    "where recorded. The summary compares the pin or, for unpinned collections, recorded results with the current profile.\n" +
    "With --include documents, request document progress and reading evidence for this page. With --include indexes, request\n" +
    "entry counts and register coverage for the collection. Repeat --include for multiple parts. Use --json for details.\n" +
    "Where published, source and source_reason describe the list producer. counts_source identifies what was counted.\n" +
    "Where offered, --include findings adds finding counts. Review changed steps and any stopped run.\n" +
    "Continue with --cursor. If the order changes between pages, start again. Needs knowledge_bases.view (API key scope\n" +
    `knowledge_bases.order). Use kb-order order for fetch attempts and kb documents for document status. ${DOCS_POINTER}`,
  readOnly: true,
  idempotent: true,
  mcpTool: "kb_order_preparation",
  operations: operationsOf("preparation"),
  positionals: [{ name: "external-ref", description: "The collection's external reference.", required: true }],
  options: {
    limit: { type: "string", value: "<n>", description: "Documents per page (default 100, at most 500)." },
    cursor: { type: "string", value: "<cursor>", description: "The next_cursor of the previous page." },
    include: { type: "string", value: "<part>", multiple: true, description: "Request a published part (documents, indexes or findings where offered)." },
  },
  examples: ["cavelon kb-order preparation AZ-2026-17", "cavelon kb-order preparation AZ-2026-17 --include documents --include indexes --json"],
  async run(ctx, input) {
    const ref = collectionRef(input);
    const after = stringOption(input, "cursor");
    if (after !== undefined && (!after || [...after].length > 120)) throw usageError("Use the previous page's next_cursor (up to 120 characters).");
    const limit = intOption(input, "limit", { min: 1, max: 500, fallback: 100 })!;
    const include = [...new Set(listOption(input, "include"))];
    const support = await requireKbOrder(ctx, "preparation");
    const unsupported = include.filter((part) => !support.preparationIncludes.includes(part));
    if (unsupported.length) {
      throw new CavelonError(ExitCode.failure, {
        code: "operation_unavailable",
        message: `The preparation route does not publish --include ${unsupported.join(", ")}. Available parts: ${support.preparationIncludes.join(", ") || "none"}.`,
        details: { sent: false },
      });
    }
    const page = await callKbOrder<J>(ctx, "preparation", {
      params: { external_ref: [ref] },
      query: { limit, after, include: include.length ? include : undefined },
    });
    const collection = obj(page.collection);
    const indexes = obj(collection.indexes);
    const comparison = text(collection.profile_comparison) ?? "unknown";
    const head = keyValues([
      ["External ref", page.external_ref ?? ref],
      ["Profile", page.profile_slug ?? null],
      ["Documents", collection.documents],
      ["Collection open_findings", collection.open_findings],
      ["Collection findings", findingCounts(obj(collection.findings)) || undefined],
      ["Compared with the profile", `${comparison}: ${COMPARISON[comparison] ?? ""}`],
      ["Changed steps", Array.isArray(collection.changed_steps) ? collection.changed_steps.join(", ") || "none" : undefined],
      ["First changed step", collection.first_changed_step],
      ["Profile save", preparationAdvice(collection, support)],
      ["Reading", `${text(obj(collection.reading).state) ?? "?"}${counts(obj(collection.reading)) ? ` (${counts(obj(collection.reading))})` : ""}`],
      ["Condensing", obj(collection.condensing).enabled === false ? "off" : `${text(obj(collection.condensing).state) ?? "?"} (${counts(obj(collection.condensing))})`],
      [
        "Indexes",
        indexes.enabled === false ? "none defined" : `${text(indexes.state) ?? "?"}${list(indexes.missing).length ? `, missing ${list(indexes.missing).map(String).join(", ")}` : ""}`,
      ],
    ]);
    const documents = preparationTable(list(page.documents), include);
    const coverage = obj(collection.index_details);
    const lists = list(coverage.lists).map(obj);
    const provenance = ["source", "source_reason", "counts_source"].filter(key => lists.some(row => text(row[key])));
    const listCoverage = table(lists, ["name", ...provenance, "entries", "verified_entries", "unverified_entries"]);
    const registerCoverage = table(list(coverage.registers).map(obj), ["name", "built", "current", "rows", "verified_entry_references", "unverified_entry_references"]);
    const next = text(page.next_cursor) ?? null;
    const run = collection.preparation as PreparationProgress | undefined;
    const progress = preparationProgress(run);
    const readingHint = documents ? "\nReading gaps and fingerprints are in --json." : "";
    return {
      data: { ...page, preparation_note: preparationNote(run) },
      text: [head, progress, documents || "No documents in the accepted order yet.", listCoverage, registerCoverage,
        include.includes("findings") && findingCountHelp("collection.findings"),
        include.includes("findings") && judgementHint(support, ref)].filter(Boolean).join("\n\n") +
        moreHint(next, cavelonCommand("kb-order", "preparation", ref, ...include.flatMap((part) => ["--include", part]))) +
        (include.length ? "\nFull evidence is in --json." : readingHint),
    };
  },
};
