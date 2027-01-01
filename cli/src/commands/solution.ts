import { ATTACHED_CLAMPED_CODE, ATTACHED_IGNORED_CODE } from "../attached-documents.js";
import { integerDocument } from "../integer-yaml.js";
import { mayBeRounded, possibleRounding, roundingMessage, roundingHint, type RoundingCheck } from "../integer-rounding.js";
import { canAsk } from "../prompt.js";
import { stringifyJson } from "../integer-json.js";
import { replayChange } from "../change-output.js";
import { frameworkInvoices } from "../framework-project.js";
import { CERTIFICATE_ADMIN, certificateReferences, listCertificates } from "../client-certificates.js";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { CAPACITY_CONCEPT_PAGE, CAPACITY_TUTORIAL_PAGE, capacityCodeIn, capacityHint, MODEL_ENDPOINT_BUSY } from "../capacity.js";
import { boolOption, intOption, positional, stringOption, type CommandSpec, type Context } from "../command.js";
import type { WarningEntry } from "../context.js";
import { Contracts, type CachedContract, type Capabilities, type ErrorCatalog, type OpenApiDoc, type PackageSchema } from "../contracts.js";
import { CavelonError, ExitCode, usageError, type ExitCodeValue } from "../errors.js";
import { drivenByAgent } from "../agent-env.js";
import { confirmation, confirmInTerminal, confirmTokenRequired, PERSON_CONFIRMS_HELP, personApproves, personRoute, shellTokenRequired } from "../confirm-token.js";
import { actingTarget, targetLine, targetText } from "../acting.js";
import { clip, importWarningLines, keyValues } from "../format.js";
import { readTextFile, writeFileAtomic } from "../fsutil.js";
import { cacheDir, realPath, within } from "../paths.js";
import { pullGuard } from "../pull-files.js";
import { requiredFields, sectionContent, sectionFields, yamlComments } from "../package-format.js";
import { solutionPath } from "../file-boundary.js";
import { callStable, workflowOperation } from "../invoke.js";
import { deref, jsonBodySchema, operationAt, type Operation } from "../openapi.js";
import { harnessNotFoundError, hasFullSolutionVisibility, listHarnesses, lookupHarness, SLUG } from "../harness-ref.js";
import { DEFAULT_ROUTE, defaultChangeLine, defaultCommands, defaultRouteFor, named, setDefaultRoute } from "../default-route.js";
import { ceilingHint, EXPIRED_SOLUTION_LICENCE, LIMIT_ABOVE_CEILING, parseLimits, readLimits, SOLUTION_LICENCE_CAP, solutionLicenceExpired, type PublishedLimits } from "../limits.js";
import {
  contentDigest,
  digest,
  fileDigests,
  listPreviews,
  loadPreview,
  previewExpiry,
  readItemFiles,
  readPull,
  readPulledFiles,
  rememberFiles,
  retiredPreview,
  retirePreviews,
  savePreview,
  writeState,
  type ImportRequest,
  type PullRecord,
  type RetiredPreview,
  type StoredPreview,
} from "../local-state.js";
import { catalogEntry, checkPackage, formatLevelProblem, hasLocalPointers, LOCAL_POINTER_NOTE, hasReasoningMarker, KIT_CODES, requiredPackageLevel, packageVersionOf, SCHEMA_CODE } from "../package-check.js";
import { WRITE_PATH_HINT } from "../database-write-paths.js";
import { checkEdges, edgeWarnings, nodeInventoryDigest, OPEN_ENDPOINT } from "../graph-references.js";
import { applyQueryNotes, connectorOffer, importWritesQueries, NEEDS_SUPERADMIN_CODE, queryBlockedHint, queryChanges, queryTools, readQueryBaseline, rememberQueries, schemaKnowsWrites, type QueryConnection } from "../database-queries.js";
import { yoloAllows } from "../automation-policy.js";
import { cliFix, similarCodes } from "../code-hints.js";
import { KIT_ERROR_CODES, PROFILE_OUTPUT_HINT } from "../kit-codes.js";
import { confirmationPointer } from "../change-confirmation.js";
import { pairOrderHint, pairOrderPointer } from "../pair-order.js";
import { locate, readPackage, targetSolutionSkips, tenantWideSections, writePackage, type Finding, type ItemFiles, type PackageOnDisk, type WriteOptions } from "../package-files.js";
import { blockerDetails, blockerLines, changeLines, locateBlockers, notApplied, notAppliedLines, readChanges, tenantWideReport } from "../preview-report.js";
import { readPrincipal } from "../principal.js";
import { hasManagedFields, packageToSend, packageToWrite, type ManagedFields, type SentPackage } from "../managed-fields.js";
import { liveFields, previewLiveFields, ruleFields, rulesChange, rulesChangeLines, rulesWarning, type RulesChange } from "../engagement.js";
import type { ProjectConfig } from "../project.js";
import { CASE_STATUSES, caseStatus, TESTING_PAGE, type CaseStatus } from "../results.js";
import { KNOWLEDGE_OUTCOME_AREA, KNOWLEDGE_OUTCOME_PAGE, KNOWLEDGE_OUTCOMES, knowledgeOutcome, type KnowledgeOutcome } from "../trace-view.js";
import { ApiClient } from "../http.js";
import { isUuid, knownTenantId, requireInstance, type Session } from "../session.js";
import { listedPages } from "./docs.js";
import { readInventory, readInventoryKinds, writeInventory, type InventoryKind } from "./inventory.js";
import { checkedBy, MODEL_UNKNOWN_CODE, missingInventory, REFERENCE_UNKNOWN_CODE } from "../package-references.js";
import { cavelonCommand, personCommand, printedCommand, spoken } from "../printed.js";
import { secretStep, variableSetCommand } from "./values.js";
import { maySetSecrets, SECRET_SETTER, SECRET_SETTER_IN_ADMIN, secretsInAdminOnly, VARIABLE_SETTER } from "../secret-access.js";
import { publicationNotice } from "./publication.js";
import { ACTIVATOR, accessFor, accessOf, mayActivate, operationAccess, principalOf, withheldRefusal, type CredentialAccess } from "../access.js";

/**
 * The repository loop (plan 04, "Working with a coding agent"): `pull` brings
 * the instance's package into the files, `validate` checks them offline,
 * `apply` previews them and imports exactly a confirmed preview, `activate`
 * goes through the readiness gate. The commands wrap the few stable
 * operations the plan names (export, preview, import, readiness, activate).
 */

const HARNESS_OPTION = { type: "string" as const, value: "<harness>", description: "The solution (harness): its name, slug or id; default: env file, then cavelon.yaml." };
const ENV_OPTION = { type: "string" as const, value: "<name>", description: "Use env/<name>.yaml: its tenant, solution and runtime bindings." };

interface Harness {
  id: string;
  slug: string;
  name: string;
  status: string;
  channel_count?: number | null;
  is_default?: boolean;
}

/** The solution folder a command needs; without one, the `init` that makes it, in the tenant this command was given. */
export function requireSolution(session: Session, harness?: string): ProjectConfig {
  if (!session.project) {
    throw new CavelonError(ExitCode.usage, {
      code: "no_solution",
      message: "This folder is not a Cavelon solution (no cavelon.yaml here or above).",
      hint: harness
        ? `Make it the folder of that solution first: ${cavelonCommand("init", "--harness", harness)}, then run this command again.`
        : `Run \`${cavelonCommand("init")}\`: it asks which solution, or a new one, on a terminal. \`${cavelonCommand("harness", "list")}\` shows the solutions.`,
    });
  }
  return session.project;
}

/** The harness slug or id to work on: option, env file, cavelon.yaml. */
function harnessRef(session: Session, input: Parameters<CommandSpec["run"]>[1]): { ref?: string; source?: string } {
  const option = stringOption(input, "harness");
  if (option) return { ref: option, source: "option" };
  if (session.envFile?.harness) return { ref: session.envFile.harness, source: `env/${session.envFile.name}.yaml` };
  if (session.project?.harness) return { ref: session.project.harness, source: "cavelon.yaml" };
  return {};
}

async function findHarness(ctx: Context, ref: string, source?: string): Promise<Harness> {
  const { harness, candidates } = await lookupHarness<Harness>(ctx, ref);
  if (!harness) throw await harnessNotFoundError(ctx, ref, candidates, source);
  return harness;
}

/** Which copy of the package schema a command checked against. */
export interface SchemaUsed {
  /** The package format the schema describes. */
  package_version: string | null;
  source: "cache" | "instance" | "none";
  /** The instance version the copy was cached under. */
  instance_version: string | null;
  fetched_at: string | null;
  etag: string | null;
  sha256: string | null;
  /** A development build's copy past its time-to-live, used because the instance was not asked or could not answer. */
  stale: boolean;
}

/**
 * A contract file as `validate` reads it: the cached copy while it is trusted
 * (a release's, or a development build's within its time-to-live), else the
 * instance's, else the stale copy with a warning. Never the network when
 * offline.
 */
async function cachedFirst<T>(
  ctx: Context,
  what: string,
  cached: CachedContract<T> | undefined,
  offline: boolean,
  fetch: () => Promise<T | null>,
): Promise<{ value: T | null; source: "cache" | "instance" | "none" }> {
  if (cached && (offline || !cached.stale)) return { value: cached.value, source: "cache" };
  if (offline) return { value: null, source: "none" };
  try {
    const value = await fetch();
    // An instance that publishes nothing now (or not without a tenant) leaves the copy it published before.
    if (value === null && cached) return { value: cached.value, source: "cache" };
    return { value, source: "instance" };
  } catch (error) {
    if (!cached) throw error;
    ctx.warn(
      `Could not read the ${what} again from the instance (${error instanceof Error ? error.message : String(error)}); ` +
        `using the copy cached at ${cached.fetched_at ?? "an unknown time"} for ${Contracts.isDevelopment(cached.version) ? "development build" : "release"} ${cached.version}.`,
    );
    return { value: cached.value, source: "cache" };
  }
}

// Even constructing the online client can look up a tenant slug or check an API key.
async function validationContracts(ctx: Context, offline: boolean) {
  if (!offline) return ctx.contracts();
  const session = await ctx.session();
  const target = { url: requireInstance(session), token: session.token, tenantId: knownTenantId(session, ctx.io.now()) };
  return new Contracts(new ApiClient(target, ctx.io.env), ctx.io.env, ctx.io.now);
}

/**
 * The package schema for a version: cached, else from the instance unless
 * offline. A development build keeps its version while its schema changes, so
 * its copy is read again once past the time-to-live.
 */
export async function schemaFor(ctx: Context, version: string | undefined, offline: boolean, verifyRelease = false) {
  const contracts = await validationContracts(ctx, offline);
  // Online, the capabilities TTL determines which release owns the cached schema.
  const caps = offline
    ? (await contracts.cachedOnly<Capabilities>("capabilities.json"))?.value
    : await (verifyRelease ? contracts.liveCapabilities() : contracts.capabilities()).catch(() => undefined);
  const wanted = version ?? caps?.contracts?.package_versions?.current;
  const cached = wanted ? await contracts.cachedOnly<PackageSchema>(Contracts.packageSchemaFile(wanted)) : undefined;
  // A capabilities outage leaves the release unknown. Read the schema directly before falling back to an old copy.
  const legacy = caps === null && contracts.capabilitiesNotFound;
  const uncached = !offline && !caps && !legacy;
  if (uncached && cached) cached.stale = true;
  const { value: schema, source } = await cachedFirst(ctx, "package schema", cached, offline, () => contracts.packageSchema(wanted, { uncached }));
  const copy = source === "instance" && schema && !uncached ? await contracts.cachedOnly<PackageSchema>(Contracts.packageSchemaFile(wanted ?? "current")) : source === "cache" ? cached : undefined;
  const schemaLevel = offline || source === "instance" || !copy?.stale ? schema?.["x-format-level"] : undefined;
  const declared = caps?.contracts?.package_versions?.format_level;
  const nativeLevel = caps || legacy ? declared ?? 0 : undefined;
  return {
    schema, caps,
    // At a send boundary the live answer also wins when the release name was reused across a rollback.
    formatLevel: (verifyRelease ? nativeLevel : declared) ?? schemaLevel ?? nativeLevel,
    used: {
      package_version: schema?.["x-package-version"] ?? wanted ?? null,
      source: schema ? source : "none",
      instance_version: copy?.version ?? null,
      fetched_at: copy?.fetched_at ?? null,
      etag: copy?.etag ?? null,
      sha256: copy?.sha256 ?? null,
      stale: copy?.stale ?? false,
    } satisfies SchemaUsed,
  };
}

/** The instance's error catalog: the cached one first, else fetched; null when it publishes none. */
export async function catalogFor(ctx: Context, offline: boolean): Promise<ErrorCatalog | null> {
  const contracts = await validationContracts(ctx, offline);
  const cached = await contracts.cachedOnly<ErrorCatalog>("error-catalog.json");
  return (await cachedFirst(ctx, "error catalog", cached, offline, () => contracts.errorCatalog()).catch(() => ({ value: null }))).value;
}

/** Warnings about what the import preview blocks on: a name it cannot resolve on the instance. */
const BLOCKING_WARNINGS = new Set([REFERENCE_UNKNOWN_CODE, MODEL_UNKNOWN_CODE, "client_certificate_not_found", "tool_call_database_query_missing"]);

function findingLine(f: Finding): string {
  const where = f.file ? `${f.file}${f.line ? `:${f.line}` : ""}` : "";
  const at = f.path ? ` ${f.path}` : "";
  return `${f.severity} ${f.code}  ${where}${at}: ${f.message}`;
}

// ---------------------------------------------------------------------------
// pull
// ---------------------------------------------------------------------------

/** Set one key of cavelon.yaml, keeping its comments and everything else. */
export async function setProjectKey(project: ProjectConfig, key: string, value: string): Promise<void> {
  const text = (await readTextFile(project.file)) ?? "";
  const doc = integerDocument(text);
  if (doc.get(key) === value) return;
  doc.set(key, value);
  await writeFileAtomic(project.file, doc.toString({ lineWidth: 0 }));
}

/** Missing sections can mean deletion. Establish the export's identity before planning any writes. */
function checkExport(pkg: Record<string, unknown>, scope: string, schema: PackageSchema | null): void {
  const manifest = (pkg.manifest ?? {}) as Record<string, unknown>;
  const fields = sectionFields(schema, "manifest");
  const required = requiredFields(schema, "manifest") ?? ["package_version", "exported_at", "source_tenant_id"];
  const version = packageVersionOf(pkg);
  const declared = schema?.["x-package-version"] ?? fields?.package_version?.const;
  const actualScope = manifest.scope === undefined ? fields?.scope?.default ?? "agent_graph" : manifest.scope;
  const missing = required.some(key => {
    const value = manifest[key];
    return value == null || ((!fields || fields[key]?.type === "string") && (typeof value !== "string" || !value.trim()));
  });
  const hasContent = Object.keys(pkg).some(key => key !== "manifest" && (!schema?.properties || Object.hasOwn(schema.properties, key)));
  if (!version?.trim() || (declared && version !== declared) || scope !== actualScope || missing || !hasContent) {
    throw new CavelonError(ExitCode.server, {
      code: "export_invalid",
      message: `The instance returned an incomplete package or the wrong scope for ${scope}. No files were changed.`,
      hint: "Check the export on the instance and retry pull.",
    });
  }
}

const EXPORT_ROUTE = "/api/v1/agent-graph/export";
const PREVIEW_ROUTE = "/api/v1/agent-graph/import/preview";
const IMPORT_ROUTE = "/api/v1/agent-graph/import";
/** The flag, on the export's query and the import's body, that takes a solution's tenant-wide sections along. */
const INCLUDE_TENANT_WIDE = "include_tenant_wide";

/**
 * Whether this instance's export (a query parameter) or import (a request
 * field) takes `include_tenant_wide`. An instance that does carries a
 * solution's tenant-wide sections only when asked; an older one exports and
 * imports them with every solution. An OpenAPI that cannot be read takes
 * neither, so nothing it might not know is sent.
 */
async function takesTenantWide(ctx: Context, where: "export" | "import"): Promise<boolean> {
  if (where === "export") {
    const { doc, op } = await workflowOperation(ctx, "GET", EXPORT_ROUTE, "exporting packages");
    return Boolean(doc) && op.parameters.some((p) => p.name === INCLUDE_TENANT_WIDE);
  }
  const { doc, op } = await workflowOperation(ctx, "POST", PREVIEW_ROUTE, "previewing imports");
  return Boolean(doc && tenantWideParameter(doc, op));
}

function tenantWideParameter(doc: OpenApiDoc, op: Operation) {
  const body = deref(doc, jsonBodySchema(op)) as { properties?: Record<string, unknown> } | undefined;
  return deref(doc, body?.properties?.[INCLUDE_TENANT_WIDE]) as { default?: unknown } | undefined;
}

async function canPreviewStoredReasoning(ctx: Context, disk: PackageOnDisk, errors: Finding[]): Promise<boolean> {
  const rows = disk.package.model_registry;
  if (!Array.isArray(rows)) return false;
  for (const error of errors) {
    const match = /^model_registry\[(\d+)\]\.reasoning_config(?:\.|\[|$)/.exec(error.path ?? "");
    if (error.code !== SCHEMA_CODE || !match) return false;
    const config = rows[Number(match[1])]?.reasoning_config;
    if (!config || typeof config !== "object" || Array.isArray(config)) return false;
  }
  // Only the target can distinguish an unchanged legacy mapping from a new invalid write.
  // Check its current read-repair contract before deferring these findings to its preview.
  const doc = await (await ctx.contracts()).openapi({ refresh: true }).catch(() => undefined);
  const schemas = doc?.components?.schemas as Record<string, { properties?: Record<string, unknown> }> | undefined;
  return Boolean(schemas?.ModelResponse?.properties?.reasoning_invalid);
}

type ImportScope = "solution" | "solution-with-tenant-wide" | "tenant";

/** Sections kept by the target can stay in the request so it can report them under left_out. */
async function importLevelContent(ctx: Context, pkg: Record<string, unknown>, version: string | undefined, ceiling: number | undefined, scope: ImportScope, route: string, schema: PackageSchema | null) {
  const manifest = pkg.manifest as { scope?: unknown; format_level?: number } | null;
  if (scope === "tenant" || (manifest?.scope ?? "agent_graph") !== "agent_graph") return pkg;
  const supported = ceiling ?? 0;
  if (requiredPackageLevel(pkg) <= supported) return pkg;

  // The instance checks the manifest before deciding which sections to apply.
  const omitsKbOrders = (manifest?.format_level ?? 0) <= supported && targetSolutionSkips(schema).has("kb_orders");
  const content = omitsKbOrders ? { ...pkg, kb_orders: undefined } : pkg;
  if (scope !== "solution" || !hasReasoningMarker(content) || requiredPackageLevel(content) <= supported) return content;

  // Either contract can change under the same release name. Only an explicit current
  // scope marker and a current default-false opt-in establish that the receiver skips the registry.
  const contracts = await ctx.contracts();
  const [currentSchema, doc] = await Promise.all([
    contracts.packageSchema(version, { refresh: true }).catch(() => null),
    contracts.openapi({ refresh: true }).catch(() => undefined),
  ]);
  if (currentSchema?.properties?.model_registry?.["x-cavelon-scope"] !== "tenant") return content;
  const op = doc && operationAt(doc, "POST", route);
  if (!doc || !op || tenantWideParameter(doc, op)?.default !== false) return content;
  return { ...content, model_registry: undefined };
}

/**
 * The export's `<list>_kinds` for each list of the persona whose kinds
 * cavelon.yaml's managed_kinds names, where the export takes it: the instance
 * then exports only those kinds. An older export carries them all, and pull
 * keeps only the managed ones itself.
 */
async function exportKindsQuery(ctx: Context, managed: ManagedFields): Promise<Record<string, string[]>> {
  const lists = Object.entries(managed.kinds).filter(([pointer]) => /^\/persona\/[^/]+$/.test(pointer) && !managed.unmanaged.includes(pointer));
  if (!lists.length) return {};
  const { doc, op } = await workflowOperation(ctx, "GET", EXPORT_ROUTE, "exporting packages");
  if (!doc) return {};
  const query: Record<string, string[]> = {};
  for (const [pointer, kinds] of lists) {
    const name = `${pointer.slice("/persona/".length)}_kinds`;
    if (op.parameters.some((p) => p.name === name)) query[name] = kinds;
  }
  return query;
}

/** The package file each section is read from, relative to the solution folder. */
function sectionFiles(disk: PackageOnDisk, sections: string[]): string[] {
  return sections.flatMap((section) => {
    const source = disk.sources[section];
    return (Array.isArray(source) ? source : source ? [source] : []).map((s) => s.file);
  });
}

export const pull: CommandSpec = {
  name: "pull",
  summary: "Write the instance's package into package/ (split along the schema's sections) and the inventory into .cavelon/.",
  description:
    "With a solution (--harness, or cavelon.yaml's harness), exports that solution; without one, the tenant's full configuration.\n" +
    "A file whose content did not change keeps its bytes, so `git diff` shows what changed on the instance; a field the export\n" +
    "spells out that the file leaves out (an empty list, a default) is no change. A test suite goes back to the file it was\n" +
    "pulled into or applied from, whatever its name. Files of sections the schema does not know are kept byte for byte.\n" +
    "A solution's pull leaves the tenant-wide sections (the tenant's settings, its model list) out of the folder, unless\n" +
    "--include-tenant-wide. Pull checks the manifest and scope, and keeps an existing single file of test suites.\n" +
    "Before replacing or removing a file, pull checks for a clean tracked copy or a digest verified by pull or apply.\n" +
    "This includes ignored files. Digests from 0.5.0 or earlier need verification. --force discards existing edits.\n" +
    "Changes during the export or write can stop the pull. Review completed writes and removals before retrying.",
  readOnly: false,
  destructive: true,
  mcpEffect:
    "Reads the instance and changes nothing there. Writes the package files and .cavelon/ in the solution folder; refuses to " +
    "overwrite or remove a package file that changed since the last pull or apply and is not committed, unless force.",
  idempotent: true,
  mcpTool: "pull",
  operations: [`GET ${EXPORT_ROUTE}`],
  options: {
    harness: { type: "string", value: "<harness>", description: "The solution to export, by name, slug or id; its slug is recorded in cavelon.yaml when it names none." },
    force: { type: "boolean", description: "Overwrite package files that have uncommitted changes since the last pull or apply." },
    "format-level": {
      type: "string", value: "<n>",
      description: "Ask the exporter to write for a target that reads up to this package format level (0 or higher). Omit for a full-fidelity export. Pull reports what the exporter left out.",
    },
    "include-tenant-wide": {
      type: "boolean",
      formerly: "tenant-wide",
      description:
        "With a solution, also write the tenant-wide sections (tenant_settings, model_registry, …): asked of the export where the instance takes include_tenant_wide. Only `apply --include-tenant-wide` sends them back, for the whole tenant.",
    },
  },
  examples: ["cavelon pull --harness support", "cavelon pull --include-tenant-wide", "cavelon pull && git status --short -- package tests"],
  async run(ctx, input) {
    if (stringOption(input, "format-level")?.trim() === "") throw usageError("--format-level needs a whole number from 0.");
    const formatLevel = intOption(input, "format-level", { min: 0 });
    const session = await ctx.session();
    const explicitHarness = stringOption(input, "harness");
    const project = requireSolution(session, explicitHarness);
    const url = requireInstance(session);
    const force = boolOption(input, "force");
    const guard = await pullGuard(project.root, project.layout, force, ctx.json);
    const { ref } = harnessRef(session, input);
    let harness: Harness | undefined;
    if (ref) {
      harness = await findHarness(ctx, ref);
    }
    const scope = harness ? "agent_graph" : "full_config";
    const tenantWide = boolOption(input, "include-tenant-wide");
    if (tenantWide && !harness) ctx.warn("--include-tenant-wide applies to a solution's pull; the tenant's full configuration carries the tenant-wide sections anyway.");
    // A recent instance's export carries a solution's tenant-wide sections only when asked.
    const askTenantWide = Boolean(harness) && tenantWide && (await takesTenantWide(ctx, "export"));
    const retry = (level?: number) => cavelonCommand(
      "pull", ...(explicitHarness ? ["--harness", explicitHarness] : []),
      ...(tenantWide ? ["--include-tenant-wide"] : []),
      ...(level === undefined ? [] : ["--format-level", String(level)]),
    );
    let publishedMax: number | undefined;
    if (formatLevel !== undefined) {
      const { doc, op } = await workflowOperation(ctx, "GET", EXPORT_ROUTE, "exporting packages");
      const parameter = op.parameters.find(p => p.in === "query" && p.name === "format_level");
      if (!doc || !parameter) {
        throw new CavelonError(ExitCode.failure, {
          code: "operation_unavailable",
          message: doc ? "This instance's export does not take format_level." : "Could not verify format_level support from the instance's OpenAPI.",
          hint: `Run \`${retry()}\` for the source instance's native export, or use an exporter that publishes format_level.`,
        });
      }
      const schema = deref(doc, parameter.schema) as { maximum?: number; anyOf?: { maximum?: number }[] } | undefined;
      publishedMax = schema?.maximum ?? schema?.anyOf?.find(branch => typeof branch.maximum === "number")?.maximum;
    }
    const kindsQuery = await exportKindsQuery(ctx, project.managed);
    const exported = await callStable<Record<string, unknown>>(ctx, "GET", EXPORT_ROUTE, "exporting packages", {
      query: { scope, harness_id: harness?.id, format_level: formatLevel, ...(askTenantWide ? { [INCLUDE_TENANT_WIDE]: true } : {}), ...kindsQuery },
      timeoutMs: 120_000,
    }).catch((error: unknown) => {
      if (!(error instanceof CavelonError) || error.status !== 422 || formatLevel === undefined) throw error;
      // The exporter refuses to omit review history with a text detail, separate from query validation.
      if (!Array.isArray(error.details)) {
        const required = /Export at package format level (\d+) or later\./.exec(error.message);
        if (!required) throw error;
        throw new CavelonError(error.exitCode, {
          ...error, message: error.message,
          hint: `Upgrade the target to an instance that reads package format level ${required[1]} or later, then pull at that level.`,
        });
      }
      const bound = error.details.find(entry => entry?.type === "less_than_equal" && Array.isArray(entry.loc) &&
        entry.loc.length === 2 && entry.loc[0] === "query" && entry.loc[1] === "format_level");
      if (!bound) throw error;
      const max = bound.ctx?.le ?? publishedMax;
      const retryLevel = Number.isSafeInteger(max) && max >= 0 && max < formatLevel ? max : undefined;
      throw new CavelonError(error.exitCode, {
        code: error.code, status: error.status, details: error.details,
        message: `Requested package format level ${formatLevel}. ${error.message}`,
        hint: `Retry with \`${retry(retryLevel)}\`${retryLevel === undefined ? " for the native export." : "."}`,
      });
    });
    if (!exported || typeof exported !== "object" || Array.isArray(exported) || !packageVersionOf(exported)?.trim()) {
      throw new CavelonError(ExitCode.server, {
        code: "export_invalid", message: "The instance did not return a versioned package.",
        hint: "Check the export on the instance and retry pull.",
      });
    }
    const omissions = (exported.manifest as { left_out?: unknown } | null)?.left_out;
    const leftOut = Array.isArray(omissions) ? omissions.filter((item): item is string => typeof item === "string") : [];
    const version = packageVersionOf(exported);
    const { schema } = await schemaFor(ctx, version, false);
    checkExport(exported, scope, schema);
    if (!schema) ctx.warn("The instance does not publish its package schema; every top-level key became a file of its own.");
    // A solution's folder holds the solution; the tenant's settings travel with it only when asked.
    const shared = tenantWideSections(schema);
    const skip = harness && !tenantWide ? shared : new Set<string>();
    const placed: ItemFiles = {};
    const options: WriteOptions = { guard, skip, itemFiles: await readItemFiles(project.root), placed };
    const client = await ctx.client();
    if (typeof guard.digests[`${project.layout.package}/manifest.yaml`] === "string" && !await readPull(project.root)) {
      options.initTenantId = client.target.tenantId;
    }
    // Fields cavelon.yaml leaves to the Admin stay out of the folder: the next apply then leaves them alone.
    const folderPackage = packageToWrite(exported, project.managed, schema);
    const report = await writePackage(project.root, project.layout, folderPackage, schema, options);
    await guard.saveProgress(report, placed);
    await rememberQueries(project.root, exported, schema, "pull", ctx.io.now());

    if (harness && !project.harness) await setProjectKey(project, "harness", harness.slug);
    if (version && project.packageVersion !== version) await setProjectKey(project, "package_version", version);

    const inventory = await writeInventory(ctx, project.root, ctx.io.now());
    const record: PullRecord = {
      node_inventory_digest: harness && formatLevel === undefined ? nodeInventoryDigest(exported, harness.slug) : undefined,
      at: ctx.io.now().toISOString(),
      instance: url,
      tenant_id: client.target.tenantId ?? null,
      harness: harness ? { id: harness.id, slug: harness.slug } : null,
      scope,
      package_version: version ?? null,
      files: report,
    };
    await writeState(project.root, "pull.json", JSON.stringify(record, null, 2));
    // Sections the instance does not apply in an import into one solution, include_tenant_wide or not.
    const skipped = harness ? targetSolutionSkips(schema) : new Set<string>();
    for (const file of report.kept) {
      const section = path.posix.basename(file).replace(/\.(ya?ml|json)$/i, "");
      ctx.warn(
        skipped.has(section) && report.tenant_wide.includes(section)
          ? `Kept ${file} as it is: it holds ${section}, a tenant-wide section the instance does not apply in an import into one solution, also not with \`apply --include-tenant-wide\`; remove the file.`
          : report.tenant_wide.includes(section)
            ? `Kept ${file} as it is: it holds a tenant-wide section, which pull leaves out of a solution's folder. apply leaves it out too, and \`apply --include-tenant-wide\` sends it for the whole tenant; remove the file unless you mean that.`
            : `Kept ${file}: its section is not in this instance's package schema.`,
      );
    }
    for (const section of report.refused) ctx.warn(`Did not write section ${JSON.stringify(section)}: its name is not a plain file name.`);
    // What --include-tenant-wide brought, so an export without any says so instead of writing nothing silently.
    // A section the export carries empty ([], {} or null) holds nothing of the tenant's, so it is not named.
    const pulledShared = harness && tenantWide ? Object.keys(exported).filter((section) => shared.has(section) && !emptyValue(exported[section])) : undefined;
    const pulledSkipped = (pulledShared ?? []).filter((section) => skipped.has(section));

    const rewritten = report.written.length + report.removed.length;
    const lines = [
      `Pulled ${harness ? `solution ${harness.name} (${harness.slug})` : "the tenant's full configuration"} into ${project.layout.package}/` +
        (Object.keys(project.layout.items).length ? ` and ${Object.values(project.layout.items).join("/, ")}/` : "") +
        ` (format ${version ?? "unknown"}).`,
      ...leftOut.map((sentence) => `Left out: ${sentence}`),
      ...report.written.map((f) => `written    ${f}`),
      ...report.removed.map((f) => `removed    ${f}`),
      `${report.unchanged.length} file${report.unchanged.length === 1 ? "" : "s"} unchanged.`,
      ...(hasManagedFields(project.managed) ? [managedPullLine(project.managed)] : []),
      ...(report.tenant_wide.length
        ? [`Left out the tenant-wide section${report.tenant_wide.length === 1 ? "" : "s"} ${report.tenant_wide.join(", ")} (--include-tenant-wide writes them).`]
        : []),
      ...(pulledShared
        ? [
            pulledShared.length
              ? `Tenant-wide: ${pulledShared.join(", ")} (shared by every solution of the tenant; only \`apply --include-tenant-wide\` sends them back).` +
                (pulledSkipped.length
                  ? ` The instance does not apply ${pulledSkipped.join(", ")} in an import into one solution, so this solution's apply leaves ${pulledSkipped.length === 1 ? "it" : "them"} out.`
                  : "")
              : Object.keys(exported).some((section) => shared.has(section))
                ? "The export's tenant-wide sections are empty: the tenant has none of their settings yet."
                : `The export carries no tenant-wide sections${askTenantWide ? "" : " (this instance's export does not take include_tenant_wide)"}, so --include-tenant-wide wrote none.`,
          ]
        : []),
      `Inventory: ${inventory.file} (${inventory.counts.map((c) => `${c.count} ${c.label}`).join(", ")})`,
      // `git diff` alone shows nothing for a file git does not track yet, as every file of a first pull is.
      !rewritten
        ? "Nothing changed on the instance since the last pull."
        : !guard.inGit
          ? "See what changed: the files listed above (this folder is not in a git repository)."
          : `See what changed: git status --short -- ${guard.folders.join(" ")} (new files), then git diff -- ${guard.folders.join(" ")}`,
    ];
    return { data: { ...record, inventory, left_out: leftOut, ...(pulledShared ? { tenant_wide_pulled: pulledShared } : {}) }, text: lines.join("\n") };
  },
};

/** What pull left to the Admin, as cavelon.yaml says. */
function managedPullLine(managed: ManagedFields): string {
  const parts = [
    ...(managed.unmanaged.length ? [`${managed.unmanaged.join(", ")} (unmanaged)`] : []),
    ...Object.entries(managed.kinds).map(([pointer, kinds]) => `${pointer} beyond ${kinds.join(", ")} (managed_kinds)`),
  ];
  return `Left to the Admin, as cavelon.yaml says: ${parts.join("; ")}.`;
}

// ---------------------------------------------------------------------------
// validate
// ---------------------------------------------------------------------------

/** A check validate could not make, and why. */
interface SkippedCheck {
  check: string;
  kind: InventoryKind | "client_certificates";
  reason: string;
}

/**
 * The tenant's lists validate checks references against, read now for the
 * kinds the package needs and no pull or `models list` has read yet; never
 * offline. What still lacks a list is a check skipped, and said.
 */
async function inventoryFor(ctx: Context, project: ProjectConfig, disk: PackageOnDisk, offline: boolean, schema: PackageSchema) {
  let inventory = await readInventory(project.root);
  const missing = missingInventory(disk, inventory, schema);
  let failed = missing;
  if (missing.length && !offline) {
    failed = await readInventoryKinds(ctx, project.root, missing, ctx.io.now());
    inventory = await readInventory(project.root);
  }
  const skipped: SkippedCheck[] = failed.map((kind) => ({
    check: checkedBy(kind),
    kind,
    reason: offline
      ? `--offline, and no list of the tenant's ${kind.replace("_", " ")} is cached; \`cavelon ${kind === "models" ? "models list" : "pull"}\` reads it`
      : `the tenant's ${kind.replace("_", " ")} could not be read`,
  }));
  return { inventory, skipped };
}

async function hasCompleteNodeList(ctx: Context, project: ProjectConfig, disk: PackageOnDisk, offline: boolean) {
  const session = await ctx.session();
  const solution = session.envFile?.harness ?? project.harness;
  if (!solution) return false;
  const inventory = nodeInventoryDigest(disk.package, solution);
  if (!inventory) return false;
  const pull = await readPull(project.root);
  if (!pull?.tenant_id || pull.instance !== session.url || pull.harness?.slug !== solution || pull.node_inventory_digest !== inventory) return false;
  const tenant = offline ? knownTenantId(session, ctx.io.now()) : (await ctx.optionalClient()).target.tenantId;
  return pull.tenant_id === tenant;
}

export async function validatePackage(
  ctx: Context,
  project: ProjectConfig,
  offline: boolean,
  importScope?: ImportScope,
) {
  const forImport = importScope !== undefined;
  const disk = await readPackage(project.root, project.layout);
  const version = packageVersionOf(disk.package) ?? project.packageVersion;
  // Pre-level importers can store unknown fields. Verify the release before sending content that needs a specific level.
  const verifyImportLevel = forImport && requiredPackageLevel(disk.package) > 0;
  let metadata = await schemaFor(ctx, version, offline, verifyImportLevel);
  const catalog = await catalogFor(ctx, offline);
  // A transient capabilities failure can recover before an import.
  if (verifyImportLevel && metadata.caps === undefined) metadata = await schemaFor(ctx, version, offline, true);
  const { schema, used, caps, formatLevel } = metadata;
  if (!schema) {
    throw new CavelonError(ExitCode.failure, {
      code: "package_schema_unavailable",
      message: `No package schema${version ? ` for format ${version}` : ""} is cached for ${requireInstance(await ctx.session())}.`,
      hint: offline
        ? "Run `cavelon validate` once without --offline (or `cavelon pull`) while the instance is reachable."
        : "The instance does not publish its package schema (/api/v1/meta/package-schema).",
    });
  }
  const { inventory, skipped } = await inventoryFor(ctx, project, disk, offline, schema);
  let queryConnections: QueryConnection[] | undefined;
  if (!offline && schemaKnowsWrites(schema) && queryTools(disk.package).some(t => (t.tool.database_query as Record<string, unknown> | undefined)?.kind === "write")) {
    try {
      queryConnections = await callStable(ctx, "GET", "/api/v1/database-connectors/connections", "checking write-query connections");
    } catch {
      ctx.warn("The write-query connection check was skipped: the instance's connections could not be read, so allows_writes is unknown.");
    }
  }
  // Local advisory checks can still use the tenant's last published limits and accepted versions during an outage.
  const cachedCaps = !offline && caps === undefined ? await (await ctx.contracts()).cachedOnly<Capabilities>("capabilities.json") : undefined;
  if (cachedCaps) ctx.warn(`Using this tenant's capabilities cached at ${cachedCaps.fetched_at ?? "an unknown time"} for limits and accepted package versions.`);
  const advisoryCaps = caps ?? cachedCaps?.value;
  const versions = advisoryCaps?.contracts?.package_versions;
  const findings = checkPackage(disk, {
    completeNodeList: !forImport && await hasCompleteNodeList(ctx, project, disk, offline),
    schema,
    catalog,
    accepted: versions?.accepted,
    formatLevel: formatLevel ?? null,
    formatPackage: importScope ? await importLevelContent(ctx, disk.package, version, formatLevel, importScope, PREVIEW_ROUTE, schema) : undefined,
    forImport,
    limits: advisoryCaps ? parseLimits(advisoryCaps) : undefined,
    inventory,
    solution: project.harness,
    queryBaseline: await readQueryBaseline(project.root),
    queryConnections,
    managed: project.managed,
  });
  // apply gets the authoritative needs from the same preview that checks the import.
  const refs = forImport ? [] : certificateReferences(disk.package);
  if (refs.length && !findings.some(f => f.severity === "error")) {
    let names: Set<string> | undefined;
    if (!offline) {
      try {
        names = new Set((await listCertificates(ctx)).map(cert => cert.name));
      } catch {
        // Missing permissions or an older instance leave existence unknown.
      }
    }
    if (names) {
      for (const { name, pointer } of refs) {
        if (!names.has(name)) findings.push({
          code: "client_certificate_not_found", severity: "warning", ...locate(disk, pointer),
          message: `The target lacks client certificate "${name}". A person adds it and its allowed hosts in ${CERTIFICATE_ADMIN}.`,
        });
      }
    } else {
      skipped.push({ kind: "client_certificates", check: "client_certificate_not_found",
        reason: offline ? "--offline skips the tenant's client certificate list" : "the tenant's client certificate list could not be read" });
    }
  }
  return { disk, findings, schema, caps, schemaVersion: schema["x-package-version"] ?? version ?? null, used, skipped };
}

/** For --verbose: which copy of the schema validate checked against. */
function schemaUsedLine(used: SchemaUsed, ttlSeconds: (version: string) => number): string {
  const from = used.source === "instance" ? "read from the instance now" : `cached at ${used.fetched_at ?? "an unknown time"}`;
  const instance = used.instance_version ? `, instance ${used.instance_version}` : "";
  const id = [used.sha256 ? `sha256 ${used.sha256}` : "", used.etag ? `ETag ${used.etag}` : ""].filter(Boolean).join(", ");
  const kept =
    used.instance_version && Contracts.isDevelopment(used.instance_version)
      ? used.etag
        ? `; a development build: checked with its ETag after ${ttlSeconds(used.instance_version)} s`
        : `; a development build: read again after ${ttlSeconds(used.instance_version)} s`
      : "";
  const stale = used.stale ? " (past its time-to-live; the instance was not read)" : "";
  return `Schema: package format ${used.package_version ?? "?"}, ${from}${instance}${id ? ` (${id})` : ""}${kept}${stale}.`;
}

export const validate: CommandSpec = {
  name: "validate",
  summary: "Check local Framework fixtures and any Solution package against its published schema.",
  description:
    "Checks published max_pointer_results bounds on bindings and agent and skill tool assignments. The effective limit\n" +
    "is capped by max_results on the same binding. reading.search_pointers is local to the profile.\n" +
    "Uses the schema and error catalog cached by init, pull or apply; fetches them only when none is cached or a development\n" +
    "build's copy is past its time-to-live, and never with --offline. A development build keeps one version while its schema\n" +
    "changes, so its copy is read again after a minute (CAVELON_CONTRACT_TTL_SECONDS), or checked with the ETag the instance\n" +
    "sent with it; --verbose says which copy was used.\n" +
    "Warns (never fails) when a fan-out or Map loop's max_concurrency is above the instance's branch width, and when the\n" +
    "tenant runs fan-outs and Map loops in sequence, from the limits the instance last published for the tenant.\n" +
    "References to skills, tools, knowledge bases, solutions and models outside the package are checked against the tenant's\n" +
    "lists in .cavelon/inventory.json (pull, models list); a list no command has read yet is read now, unless --offline, and a\n" +
    "check that cannot be made is named (`skipped` in --json). A reference that is in neither is a warning, as it may be created\n" +
    "on the instance before the import; the import preview blocks it otherwise, so validate does not say \"Valid\" then, and\n" +
    "--strict fails on every warning (exit 3).\n" +
    "Even --strict cannot prove that every edge resolves. The apply preview checks open endpoints against the target export.\n" +
    "Checks outbound client certificate names against tenant metadata unless --offline. A missing name identifies the Admin setup step.\n" +
    "For write queries, reads connections now unless --offline and warns only on explicit allows_writes: false; an\n" +
    "omitted flag or unreadable list stays unknown. Warns when a direct query node requires confirmation it cannot collect.\n" +
    "Each finding carries a code: `cavelon explain <code>` says more. The import preview checks everything again on the server.\n\n" +
    "With --json, `warnings` is always a list of `{code, message}` objects: the warning findings (at most --limit), then the\n" +
    "warnings about the run, such as a stale copy of the schema, with code null. `warning_count` counts them all and\n" +
    "`error_count` the errors (`errors` is the same number); `findings` has each finding's file, line and hint; `blocking_count`\n" +
    "counts the warnings the import preview blocks on. notice_count counts advisory findings that never fail validation.",
  readOnly: true,
  idempotent: true,
  mcpTool: "validate",
  options: {
    offline: { type: "boolean", description: "Never contact the instance, even when nothing is cached." },
    limit: { type: "string", value: "<n>", description: "Print at most n findings (default 50). When truncated, show errors first, then warnings and notices." },
    verbose: { type: "boolean", description: "Also say which copy of the package schema was used: cached or read now, when, and its hash." },
    strict: { type: "boolean", description: "Fail (exit 3) on warnings too, such as a reference the import preview will block unless it exists by then." },
  },
  async run(ctx, input) {
    const session = await ctx.session();
    const rows = await frameworkInvoices(ctx, session.project?.root ?? ctx.io.cwd);
    const framework = rows ? { invoices: rows.length } : undefined;
    const frameworkLine = `Valid Framework fixtures (${rows?.length} invoices). Run cavelon framework test.`;
    const limit = intOption(input, "limit", { min: 1, max: 1000, fallback: 50 })!;
    const strict = boolOption(input, "strict");
    if (rows && !session.project) {
      const warnings = ctx.warnings.map(message => ({ code: null, message }));
      return {
        data: { valid: true, framework, strict, warnings, warning_count: warnings.length, error_count: 0,
          errors: 0, blocking_count: 0, notice_count: 0, findings: [], more: 0, skipped: [] },
        text: frameworkLine,
      };
    }
    const project = requireSolution(session);
    requireInstance(session);
    const offline = boolOption(input, "offline");
    const { disk, findings, schemaVersion, used, skipped } = await validatePackage(ctx, project, offline);
    const pointerNote = hasPointerOverride(disk.package)
      ? "Where supported, max_results on each search binding caps the effective max_pointer_results. A higher pointer limit adds no result slots."
      : undefined;
    const errors = findings.filter((f) => f.severity === "error");
    const warnings = findings.filter((f) => f.severity === "warning");
    const notices = findings.filter((f) => f.severity === "notice");
    const blocking = warnings.filter((f) => BLOCKING_WARNINGS.has(f.code));
    const failed = errors.length > 0 || (strict && warnings.length > 0);
    if (disk.empty) ctx.warn(`No package files in ${project.layout.package}/ yet; \`cavelon pull\` brings an existing solution.`);
    const contracts = await validationContracts(ctx, offline);
    const shown = findings.length > limit ? [...errors, ...warnings, ...notices].slice(0, limit) : findings;
    // One shape whether or not a warning about the run fires: the package's warnings with their codes, then the run's.
    const listed: WarningEntry[] = [
      ...warnings.slice(0, limit).map((f) => ({ code: f.code, message: f.message })),
      ...ctx.warnings.map((message) => ({ code: null, message })),
    ];
    const data = {
      valid: !failed,
      ...(framework ? { framework } : {}),
      ...(pointerNote && { pointer_limit_note: pointerNote }),
      strict,
      schema_version: schemaVersion,
      schema: used,
      sections: Object.keys(disk.package).length,
      error_count: errors.length,
      warning_count: warnings.length + ctx.warnings.length,
      notice_count: notices.length,
      blocking_count: blocking.length,
      // Kept for readers written before error_count.
      errors: errors.length,
      warnings: listed,
      findings: shown,
      more: Math.max(0, findings.length - shown.length),
      skipped,
    };
    const counts = `${errors.length} error${errors.length === 1 ? "" : "s"}, ${warnings.length} warning${warnings.length === 1 ? "" : "s"}`;
    const verdict = errors.length
      ? `${counts}. \`cavelon explain <code>\` says more.`
      : strict && warnings.length
        ? `${counts}; --strict fails on warnings. \`cavelon explain <code>\` says more.`
        : blocking.length
          ? `No errors against package schema ${schemaVersion ?? "?"} (${data.sections} sections), but ${blocking.length === 1 ? "one reference" : `${blocking.length} references`} ` +
            `the import preview will block unless ${blocking.length === 1 ? "it exists" : "they exist"} on the instance by then (${counts}; --strict fails on warnings).`
          : `Valid against package schema ${schemaVersion ?? "?"} (${data.sections} sections${warnings.length ? `, ${warnings.length} warning${warnings.length === 1 ? "" : "s"}` : ""}).`;
    const text = [
      ...(boolOption(input, "verbose") ? [schemaUsedLine(used, (v) => contracts.ttlSeconds(v))] : []),
      ...(pointerNote ? [pointerNote] : []),
      ...shown.map(findingLine),
      ...(data.more ? [`… and ${data.more} more (--limit).`] : []),
      ...skipped.map((s) => `Not checked: ${s.check} (${s.reason}).`),
      ...(notices.length ? [`${notices.length} graph notice${notices.length === 1 ? "" : "s"}. Check the references before importing.`] : []),
      ...(framework ? [frameworkLine] : []),
      verdict,
    ].join("\n");
    return { data, text, exitCode: failed ? ExitCode.validation : ExitCode.ok };
  },
};

// ---------------------------------------------------------------------------
// apply
// ---------------------------------------------------------------------------

interface Preview {
  ready: boolean;
  preview_id?: string;
  mode?: string;
  summary?: { creates?: Record<string, number>; updates?: Record<string, number>; deletes?: Record<string, number>; references?: Record<string, number> };
  warnings?: string[];
  left_out_edges?: string[];
  blockers?: string[];
  /** Recent instances: each blocker with its code, package path and hint. */
  blocker_details?: unknown;
  /** Recent instances: the per-field diff. */
  changes?: unknown;
  /** `not_applied` (recent instances): fields the import leaves as they are, with how to set them. */
  ignored?: { sections?: string[]; fields?: string[]; count?: number; not_applied?: unknown };
  impact?: {
    changed_tools?: string[];
    changed_knowledge_bases?: string[];
    /** Recent instances: they follow skills, guardrails, new bindings, workflow steps and web sources to the solutions they reach. */
    changed_skills?: string[];
    changed_guardrails?: string[];
    active_harnesses?: Array<{
      harness_slug?: string;
      name?: string;
      tools?: string[];
      knowledge_bases?: string[];
      skills?: string[];
      guardrails?: string[];
      /** The published workflow steps that name one of the entry's tools or knowledge bases. */
      nodes?: string[];
      sandboxes?: string[];
    }>;
    sandbox_writers?: Array<{ name?: string; sandbox_id?: string; writer_expires_at?: string }>;
  };
  loop_budgets?: Array<{ node_slug?: string; harness_slug?: string; iteration_harness_id?: string | null; limits?: Record<string, unknown>; worst_case_cost?: unknown }>;
  target_needs?: {
    secrets?: Array<ValueNeed | string>;
    variables?: Array<ValueNeed | string>;
    client_certificates?: Array<{ name: string; references?: string[]; admin_path?: string; message?: string }>;
    oauth_grants?: Array<{ kind?: string; tool_slug?: string | null; capability?: string }>;
    runtime_bindings?: Array<{ key?: string; kind?: string; label?: string }>;
    trigger_identities?: Array<{ trigger_slug?: string; harness_slug?: string; problems?: string[]; admin_path?: string }>;
  };
  [key: string]: unknown;
}

/** A secret or variable the target has no value for (declared by the package, or named as a placeholder in it). */
interface ValueNeed {
  name?: string;
  declared?: boolean;
  description?: string | null;
  references?: string[];
  redacted_on_export?: boolean;
}

function valueNeeds(list: Array<ValueNeed | string> | undefined): ValueNeed[] {
  return (list ?? []).map((n) => (typeof n === "string" ? { name: n } : n)).filter((n) => typeof n.name === "string" && n.name !== "");
}

/**
 * The commands that set what the target still lacks: a person runs the secret
 * ones, never the agent; where only a person signed in to the Admin sets a
 * secret (`inAdmin`), each names the Admin page instead.
 */
function setCommands(preview: Preview, env?: string | null, inAdmin = false): { secrets: string[]; variables: string[] } {
  const needs = preview.target_needs ?? {};
  return {
    secrets: valueNeeds(needs.secrets).map((n) => secretStep(n.name!, inAdmin, env)),
    variables: valueNeeds(needs.variables).map((n) => variableSetCommand(n.name!, env)),
  };
}

function needLines(needs: ValueNeed[], command: (name: string) => string, more: string): string {
  const shown = needs.slice(0, 10).map((n) => {
    const about = n.description ? ` (${clip(n.description, 80)})` : "";
    return `\n  - ${n.name}${about}: ${command(n.name!)}`;
  });
  return shown.join("") + (needs.length > 10 ? `\n  … ${needs.length - 10} more: ${more}` : "");
}

/** Each line on its own, indented under a key. */
function indented(lines: string[]): string {
  return lines.map((line) => "\n  " + line).join("");
}

function counts(map: Record<string, number> | undefined): string {
  const entries = Object.entries(map ?? {}).filter(([, n]) => n);
  return entries.length ? entries.map(([k, n]) => `${n} ${k}`).join(", ") : "";
}

function list(items: string[], max = 10): string {
  return items.length > max ? `${items.slice(0, max).join(", ")} and ${items.length - max} more` : items.join(", ");
}

/** What the target still needs, one line per kind, with the command or the Admin path that provides it. */
function needsLines(needs: NonNullable<Preview["target_needs"]>, access?: CredentialAccess): Array<[string, unknown]> {
  const lines: Array<[string, unknown]> = [];
  const secrets = valueNeeds(needs.secrets);
  if (secrets.length) {
    const inAdmin = secretsInAdminOnly(access?.principal) === true;
    const each = needLines(secrets, (name) => secretStep(name, inAdmin), cavelonCommand("secrets", "list", "--missing"));
    const who = inAdmin ? "a person sets them, signed in to the Admin; never the agent" : "a person runs these in a terminal, or sets them in the Admin; never the agent";
    lines.push(["needs secrets", `${each}\n  (${who})`]);
  }
  const variables = valueNeeds(needs.variables);
  if (variables.length) {
    const each = needLines(variables, (name) => variableSetCommand(name), cavelonCommand("variables", "list"));
    // A role that may not manage the tenant's settings (a Builder's) hears who sets them, as for secrets.
    const who = operationAccess(access, "PUT /api/v1/variables/{name}").allowed === false ? `\n  (this credential may not set variables. ${VARIABLE_SETTER})` : "";
    lines.push(["needs variables", each + who]);
  }
  const certs = needs.client_certificates ?? [];
  if (certs.length) {
    const rows = certs.slice(0, 10).map(cert => {
      const step = cert.message || `A person adds it in ${CERTIFICATE_ADMIN}.`;
      const path = cert.admin_path ? ` (${cert.admin_path})` : "";
      const row = `- ${cert.name}: ${step}${path}`;
      return cert.references?.length ? row + "\n    referenced by: " + list(cert.references) : row;
    });
    if (certs.length > rows.length) rows.push(`… ${certs.length - rows.length} more`);
    lines.push(["needs client certificates", indented(rows)]);
  }
  const grants = (needs.oauth_grants ?? []).map((g) => [g.kind, g.tool_slug, g.capability].filter(Boolean).join(" "));
  if (grants.length) lines.push(["needs grants", `${list(grants)} (a person connects them in the Admin)`]);
  const bindings = (needs.runtime_bindings ?? []).map((b) => `${b.key}${b.kind ? ` (${b.kind})` : ""}`);
  if (bindings.length) lines.push(["needs bindings", `${list(bindings)} (runtime_bindings in env/<name>.yaml)`]);
  const triggers = (needs.trigger_identities ?? []).map((t) => `${t.harness_slug}/${t.trigger_slug}: ${(t.problems ?? []).join(", ")}${t.admin_path ? ` → ${t.admin_path}` : ""}`);
  if (triggers.length) lines.push(["needs identities", triggers.map((t) => `\n  - ${t}`).join("")]);
  return lines;
}

/** What `apply` reads beside the preview: the package files, for the file and line of a blocker, and the solution. */
interface PreviewContext {
  disk?: PackageOnDisk;
  sent?: SentPackage;
  harness?: string;
  /** What the credential may do, where the instance says: hints suggest only that. */
  access?: CredentialAccess;
  /** The persona fields this import changes that reach visitors at once, as JSON pointers. */
  live?: string[];
  /** What the import does to the persona's engagement rules, rule by rule. */
  rules?: RulesChange[];
}

function emptyValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === "object" && Object.keys(value).length === 0;
}

/**
 * The sections the preview says change: those its summary counts or its
 * field diff names. Undefined when it may change them without saying so by
 * section (its counts name other kinds only), so the kit cannot tell.
 */
function sectionsChanging(p: Preview, sections: string[]): string[] | undefined {
  if (changesNothing(p)) return [];
  const s = p.summary ?? {};
  const counted = new Set([s.creates, s.updates, s.deletes].flatMap((map) => Object.entries(map ?? {}).filter(([, n]) => n > 0).map(([kind]) => kind)));
  const diff = readChanges(p.changes).sections;
  const found = sections.filter((section) => counted.has(section) || diff.has(section));
  return found.length ? found : undefined;
}

/**
 * A preview that would change nothing: its summary counts nothing to create,
 * update or delete, and it lists no object or field change. An instance whose preview
 * publishes no summary is taken to change something.
 */
function changesNothing(p: Preview): boolean {
  if (importWritesQueries(p)) return false;
  const s = p.summary;
  if (!s || typeof s !== "object") return false;
  return !counts(s.creates) && !counts(s.updates) && !counts(s.deletes) && !readChanges(p.changes).sections.size;
}

/** A whole-solution seed collects even ignored files, so only store reports outside the solution. */
async function saveImportWarnings(ctx: Context, root: string, warnings: string[]): Promise<string | undefined> {
  // POSIX mode bits cannot restrict a Windows file's inherited ACL.
  if (process.platform === "win32") return undefined;
  const dir = path.join(await realPath(cacheDir(ctx.io.env)), "import-warnings");
  if (within(await realPath(root), dir, true)) return undefined;
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await lstat(dir);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0) return undefined;
  const file = path.join(dir, `${randomUUID()}.json`);
  await writeFile(file, stringifyJson(warnings, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  return file;
}

async function humanImportWarnings(ctx: Context, root: string, warnings?: string[]): Promise<string | undefined> {
  if (!warnings?.length) return undefined;
  const { text, shortened } = importWarningLines(warnings);
  if (ctx.json || !shortened) return text;
  const file = await saveImportWarnings(ctx, root, warnings).catch(() => undefined);
  if (file) return `${text}\n  Full warnings: open ${file}`;
  // A completed import cannot be replayed to recover its warnings.
  return warnings.map(warning => `\n  - ${warning}`).join("");
}

export function previewText(p: Preview, context: PreviewContext = {}, warnings = p.warnings?.length ? importWarningLines(p.warnings).text : undefined): string {
  const lines: Array<[string, unknown]> = [["ready", p.ready ? "yes" : "no"]];
  const publication = publicationNotice(p.publication, context.live);
  if (publication) lines.push(["publication", publication]);
  else if (context.live?.length) lines.push(["live", liveText(context.live)]);
  const s = p.summary ?? {};
  for (const [label, map] of [["creates", s.creates], ["updates", s.updates], ["deletes", s.deletes]] as const) {
    const text = counts(map);
    if (text) lines.push([label, text]);
  }
  const changes = readChanges(p.changes);
  if (lines.length === 1) lines.push(["changes", changes.sections.size ? list([...changes.sections]) : "none"]);
  if (changes.fields.length) lines.push(["field changes", changeLines(changes.fields)]);
  for (const rules of context.rules ?? []) lines.push([rules.pointer.split("/").pop()!.replace(/_/g, " "), rulesChangeLines(rules)]);
  const details = blockerDetails(p.blocker_details, context.disk);
  if (details.length) lines.push(["blockers", blockerLines(details)]);
  else if (p.blockers?.length) lines.push(["blockers", p.blockers.map((b) => `\n  - ${clip(b, 300)}`).join("")]);
  lines.push(["warnings", warnings]);
  const ignored = [...(p.ignored?.sections ?? []), ...(p.ignored?.fields ?? [])];
  if (ignored.length) lines.push(["ignored", list(ignored)]);
  const skipped = notApplied(p.ignored?.not_applied, context.disk?.package, context.harness, mayActivate(context.access));
  if (skipped.length) lines.push(["not applied", notAppliedLines(skipped)]);
  const impact = p.impact ?? {};
  const active = (impact.active_harnesses ?? []).map((h) => {
    const via = [...(h.tools ?? []), ...(h.knowledge_bases ?? []), ...(h.skills ?? []), ...(h.guardrails ?? []), ...(h.sandboxes ?? [])];
    const steps = h.nodes?.length ? `; workflow step${h.nodes.length === 1 ? "" : "s"} ${list(h.nodes, 5)}` : "";
    return `${h.name ?? h.harness_slug} (${h.harness_slug})${via.length ? ` through ${list(via, 5)}` : ""}${steps}`;
  });
  // Tenant rows every solution that uses them shares: they change at once, also when the import only adds a draft.
  const changed = [
    ["tools", impact.changed_tools],
    ["knowledge bases", impact.changed_knowledge_bases],
    ["skills", impact.changed_skills],
    ["guardrails", impact.changed_guardrails],
  ].filter((entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].length > 0);
  if (changed.length) lines.push(["changes shared", changed.map(([what, names]) => `${what} ${list(names, 5)}`).join("; ")]);
  if (active.length) lines.push(["reaches active", active.map((a) => `\n  - ${a}`).join("")]);
  if (impact.sandbox_writers?.length) lines.push(["busy sandboxes", list(impact.sandbox_writers.map((w) => w.name ?? w.sandbox_id ?? "?"))]);
  // Only the instance can confirm the resolved ID. An older preview can omit the whole row.
  const loopLabel = (node?: string, harness?: string) => `loop ${node}${harness && harness !== context.harness ? ` (${harness})` : ""}`;
  const nodes = (context.sent?.package.registry_entities as { orchestration_nodes?: unknown } | undefined)?.orchestration_nodes;
  const loops = Array.isArray(nodes) ? nodes.filter(node => node?.node_type === "masterloop") : [];
  const reported = new Set<string>();
  for (const budget of p.loop_budgets ?? []) {
    const matches = budget.harness_slug ? [] : loops.filter(node => node.slug === budget.node_slug);
    const ambiguous = matches.length > 1;
    const label = loopLabel(budget.node_slug, budget.harness_slug || (matches.length === 1 ? matches[0].harness_slug : undefined));
    if (!ambiguous) reported.add(label);
    const id = budget.iteration_harness_id;
    const limits = Object.entries(budget.limits ?? {}).map(([k, v]) => `${k} ${v}`).join(", ");
    const cost = budget.worst_case_cost != null ? `worst case ${stringifyJson(budget.worst_case_cost)}` : "";
    lines.push([label, [ambiguous && "ambiguous solution", id && isUuid(id) ? `iteration ${id}` : "iteration ID not reported", limits, cost].filter(Boolean).join(", ")]);
  }
  for (const node of loops) {
    const label = loopLabel(node.slug, node.harness_slug);
    if (!reported.has(label)) lines.push([label, "iteration ID not reported"]);
  }
  lines.push(...needsLines(p.target_needs ?? {}, context.access));
  return keyValues(lines);
}

/** The structured parts of a preview, read once for --json and the MCP tool's result; empty on an instance without them. */
function previewReport(p: Preview, context: PreviewContext): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const details = blockerDetails(p.blocker_details, context.disk);
  if (details.length) out.blocker_details = details;
  const changes = readChanges(p.changes).fields;
  if (changes.length) out.field_changes = changes;
  const skipped = notApplied(p.ignored?.not_applied, context.disk?.package, context.harness, mayActivate(context.access));
  if (skipped.length) out.not_applied = skipped;
  if (context.rules?.length) out.engagement_rules = context.rules;
  return out;
}

/** The live persona fields an import changes, in words. */
function liveText(live: string[]): string {
  return `${list(live, 10)} reach${live.length === 1 ? "es" : ""} visitors at once on an active solution, without a publication`;
}

/** The persona as the solution holds it now, for its engagement rules; undefined when it cannot be read. */
async function currentPersona(ctx: Context, harness: Harness | undefined): Promise<Record<string, unknown> | undefined> {
  try {
    const persona = await callStable<unknown>(ctx, "GET", "/api/v1/bot-persona", "reading the persona", { query: { harness_id: harness?.id } });
    return persona && typeof persona === "object" && !Array.isArray(persona) ? (persona as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What the import does to each list of engagement rules the package sends,
 * against the rules the solution holds now: one read of the persona, only
 * when the package carries a list. A solution the import creates has none.
 */
async function engagementChanges(ctx: Context, sent: Record<string, unknown>, schema: PackageSchema | null, harness: Harness | undefined): Promise<RulesChange[]> {
  const persona = sent.persona && typeof sent.persona === "object" && !Array.isArray(sent.persona) ? (sent.persona as Record<string, unknown>) : undefined;
  if (!persona) return [];
  const fields = ruleFields(schema).filter((f) => Array.isArray(persona[f.field]));
  if (!fields.length) return [];
  const current = await currentPersona(ctx, harness);
  return fields.map((f) => {
    const kinds = persona[`${f.field}_kinds`];
    const held = current?.[f.field];
    return rulesChange(
      schema,
      f,
      current ? (Array.isArray(held) ? held : []) : undefined,
      persona[f.field] as unknown[],
      Array.isArray(kinds) ? kinds.filter((k): k is string => typeof k === "string") : undefined,
    );
  });
}

/** The fields apply left out, as cavelon.yaml says, in warnings. */
function managedWarnings(sent: SentPackage): string[] {
  const out: string[] = [];
  const unmanaged = sent.left_out.filter((pointer) => !sent.kinds.some((k) => k.pointer === pointer));
  if (unmanaged.length) out.push(`Left out ${unmanaged.join(", ")}: cavelon.yaml lists ${unmanaged.length === 1 ? "it" : "them"} as unmanaged, so the instance keeps its own value.`);
  for (const k of sent.kinds) {
    if (!k.sent) out.push(`Left out ${k.pointer}: ${k.reason}; the solution keeps all of its entries. Remove it from managed_kinds in cavelon.yaml to send the whole list.`);
    else if (k.other_kinds_left_out.length) out.push(`Left out ${k.other_kinds_left_out.join(", ")} from ${k.pointer}: of kinds cavelon.yaml's managed_kinds does not list (${k.kinds.join(", ")}).`);
  }
  return out;
}

/** The package files a package on disk was read from, relative to the solution folder. */
function sourceFiles(disk: PackageOnDisk): string[] {
  return Object.values(disk.sources).flatMap((source) => (Array.isArray(source) ? source : [source]).map((s) => s.file));
}

function previewIdOption(input: Parameters<CommandSpec["run"]>[1]): string | undefined {
  const id = stringOption(input, "confirm");
  if (id !== undefined && !id.trim()) throw usageError(`--confirm needs the preview id that \`${cavelonCommand("apply")}\` printed.`);
  return id?.trim();
}

function previewUnknown(previewId: string): CavelonError {
  return new CavelonError(ExitCode.usage, {
    code: "preview_unknown",
    message: `No open preview ${previewId} in this solution.`,
    hint: `Run \`${cavelonCommand("apply")}\` (with the same --env or --harness) for a new preview and confirm its id; \`${cavelonCommand("status")}\` lists the open ones.`,
  });
}

/** The instance's code for an import whose target changed since its preview (in its error catalog). */
const PREVIEW_STALE = "import_preview_stale";

/**
 * A confirm of a preview this folder no longer holds, saying why it went: a
 * stale preview (exit 4), as the confirm of one still stored but stale is.
 */
function previewRetired(retired: RetiredPreview, again: string): CavelonError {
  const id = retired.preview_id;
  const fresh = `Run \`${again}\` for a new preview, show it, and confirm its id.`;
  const details = { preview_id: id, reason: retired.reason, at: retired.at, ...(retired.by ? { superseded_by: retired.by } : {}) };
  switch (retired.reason) {
    case "applied":
      return new CavelonError(ExitCode.conflict, {
        code: "preview_applied",
        message: `Preview ${id} was imported already (${retired.at}); nothing was imported again.`,
        hint: `To import the files as they are now: ${fresh}`,
        details,
      });
    case "superseded":
      return new CavelonError(ExitCode.conflict, {
        code: "preview_superseded",
        message: `Preview ${id} was superseded: preview ${retired.by ?? "another one"} was imported after it (${retired.at}), so what it showed is no longer what an import would do; nothing was imported.`,
        hint: fresh,
        details,
      });
    case "discarded":
      return new CavelonError(ExitCode.conflict, {
        code: "preview_discarded",
        message: `Preview ${id} was discarded (${retired.at}); nothing was imported.`,
        hint: fresh,
        details,
      });
    case "expired":
      return new CavelonError(ExitCode.conflict, {
        code: "preview_expired",
        message: `Preview ${id} expired and was removed (${retired.at}); nothing was imported.`,
        hint: fresh,
        details,
      });
    case "stale":
      return new CavelonError(ExitCode.conflict, {
        code: PREVIEW_STALE,
        message: `Preview ${id} was refused earlier because its target changed since (${retired.at}); nothing was imported.`,
        hint: fresh,
        details,
      });
  }
}

/** `apply --discard <id|all>`: forget stored previews, so no later agent confirms one nobody looks at any more. */
async function discardPreviews(ctx: Context, project: ProjectConfig, which: string) {
  const open = await listPreviews(project.root, ctx.io.now());
  const chosen = which === "all" ? open : open.filter((p) => p.preview_id === which);
  if (which !== "all" && chosen.length === 0) throw previewUnknown(which);
  const at = ctx.io.now().toISOString();
  await retirePreviews(project.root, chosen.map((p) => ({ preview_id: p.preview_id, reason: "discarded" as const, at })));
  const ids = chosen.map((p) => p.preview_id);
  return {
    data: { discarded: ids, count: ids.length },
    text: ids.length ? `Discarded ${ids.length === 1 ? "preview" : `${ids.length} previews`}: ${ids.join(", ")}. Nothing changed on the instance.` : "No open previews to discard.",
  };
}

/** The package files that differ from what a preview read: changed, added or removed since. */
function filesChangedSince(stored: StoredPreview, now: Record<string, string>): string[] {
  if (!stored.file_digests) return [];
  const previewed = stored.file_digests;
  const files = new Set([...Object.keys(previewed), ...Object.keys(now)]);
  return [...files].filter((file) => previewed[file] !== now[file]).sort((a, b) => a.localeCompare(b, "en"));
}

/** Preview digests detect stale edits. Only the target export can verify a whole file, including unmanaged fields. */
async function rememberImported(
  ctx: Context, project: ProjectConfig, stored: StoredPreview, disk: PackageOnDisk, confirmed: Record<string, string>,
  schema: PackageSchema | null, report: ReturnType<typeof tenantWideReport>,
): Promise<void> {
  if (!stored.file_digests) return;
  const previous = await readPulledFiles(project.root);
  const changed = new Set(filesChangedSince(stored, confirmed));
  const skipped = solutionTarget(stored) ? targetSolutionSkips(schema) : new Set<string>();
  for (const section of report?.left_out ?? []) skipped.add(section);
  const candidates = sectionFiles(disk, Object.keys(stored.request.package).filter(section => !skipped.has(section)));
  const verify = candidates.filter(file => confirmed[file] !== previous[file] || changed.has(file));
  if (!verify.length) return;
  const holds = await instanceHolds(ctx, project, stored).catch((error: unknown) => {
    ctx.warn(`Could not read what the instance holds after the import (${error instanceof Error ? error.message : String(error)}); pull treats ${list(verify, 5)} as local changes.`);
    return undefined;
  });
  const known: Record<string, string> = {};
  const unknown: string[] = [];
  for (const file of verify) {
    if (!holds?.has(file)) {
      if (changed.has(file)) unknown.push(file);
      continue;
    }
    const text = await readTextFile(await solutionPath(project.root, path.join(project.root, file))).catch(() => undefined);
    if (text === undefined || contentDigest(text) !== confirmed[file]) continue;
    // The target only received the parsed value. Keep local notes protected,
    // except for the persona template the kit itself can reproduce.
    if (!/\.json$/i.test(file) && yamlComments(text).length) {
      const persona = disk.sources.persona;
      if (!persona || Array.isArray(persona) || persona.file !== file || text !== sectionContent("persona", disk.package.persona, schema, false)) continue;
    }
    known[file] = confirmed[file]!;
  }
  await rememberFiles(project.root, "apply", known, unknown);
}

function solutionTarget(stored: StoredPreview): string | undefined {
  return (stored.request.package.manifest as { scope?: string } | undefined)?.scope === "full_config" ? undefined : stored.request.harness_id;
}

/** The package files whose content the instance's export holds as they are; undefined when there is nothing to export to compare. */
async function instanceHolds(ctx: Context, project: ProjectConfig, stored: StoredPreview): Promise<Set<string> | undefined> {
  const harnessId = solutionTarget(stored);
  const scope = harnessId ? "agent_graph" : ((stored.request.package.manifest as Record<string, unknown> | undefined)?.scope as string | undefined);
  if (scope !== "agent_graph" && scope !== "full_config") return undefined;
  if (scope === "agent_graph" && !harnessId) return undefined;
  // The tenant-wide sections this import sent are compared too, so their files count as the instance holds them.
  const shared = stored.request[INCLUDE_TENANT_WIDE] === true && scope === "agent_graph" && (await takesTenantWide(ctx, "export"));
  const exported = await callStable<Record<string, unknown>>(ctx, "GET", EXPORT_ROUTE, "exporting packages", {
    query: { scope, harness_id: harnessId, ...(shared ? { [INCLUDE_TENANT_WIDE]: true } : {}) },
    timeoutMs: 120_000,
  });
  if (!exported || typeof exported !== "object" || Array.isArray(exported)) return undefined;
  const { schema } = await schemaFor(ctx, packageVersionOf(exported), false);
  checkExport(exported, scope, schema);
  const planned = await writePackage(project.root, project.layout, exported, schema, { dryRun: true });
  return new Set(planned.unchanged);
}

/** The confirm a person runs in their own terminal, in the solution folder, for a preview an agent may not confirm. */
function personApplyCommand(stored: Pick<StoredPreview, "preview_id" | "env">): string {
  return personCommand("apply", ...(stored.env ? ["--env", stored.env] : []), "--confirm", stored.preview_id);
}

const IMPORT_OPERATION = `POST ${IMPORT_ROUTE}`;

/** The published restriction belongs to this credential, not to every token on the instance. */
function importRefusal(access: CredentialAccess | undefined, mark = operationAccess(access, IMPORT_OPERATION)): CavelonError | undefined {
  const withheld = withheldRefusal(access, IMPORT_OPERATION, mark);
  if (withheld) return withheld;
  const { person } = mark;
  if (!person) return undefined;
  return new CavelonError(ExitCode.needsAction, {
    code: "import_needs_a_person",
    message: "This credential cannot import the package here; nothing was imported.",
    hint: `A person imports it in the Admin or with their own personal access token. The instance says: ${person}.`,
    details: { credential: access?.kind ?? null, needs_a_person: true, reason: person },
  });
}

/** Share the target export between graph diagnostics and the check for old rounded values. */
async function previewTarget(ctx: Context, request: ImportRequest) {
  const scope = (request.package.manifest as { scope?: string } | undefined)?.scope ?? "agent_graph";
  const harness = scope === "full_config" ? undefined : request.harness_id;
  const shared = harness && request.include_tenant_wide && await takesTenantWide(ctx, "export");
  return callStable<Record<string, unknown>>(ctx, "GET", EXPORT_ROUTE, "checking the preview against the target", {
    query: { scope, harness_id: harness, ...(shared ? { [INCLUDE_TENANT_WIDE]: true } : {}) },
    timeoutMs: Math.min(Number(ctx.io.env.CAVELON_HTTP_TIMEOUT_MS) || 10_000, 10_000),
  }).catch(() => undefined);
}

function compareIntegers(
  disk: PackageOnDisk, request: ImportRequest, exported: Record<string, unknown> | undefined, schema: PackageSchema | null, preview: Preview,
): RoundingCheck {
  const scope = (request.package.manifest as { scope?: string })?.scope ?? "agent_graph";
  const shared = request.harness_id && scope !== "full_config" ? tenantWideSections(schema) : new Set<string>();
  const included = tenantWideReport(preview.tenant_wide)?.imports;
  const content = (pkg: Record<string, unknown>) => Object.fromEntries(Object.entries(pkg).filter(([key]) =>
    !shared.has(key) || (Object.hasOwn(request.package, key) && (!included || included.includes(key)))));
  const sent = content(request.package);
  if (!mayBeRounded(sent)) return [];
  if (!exported || !schema) return null;
  try {
    checkExport(exported, scope, schema);
  } catch {
    return null;
  }
  const target = content(exported);
  if (request.mode === "overwrite") {
    // Omitted sections survive overwrite. Each registry list is a separate
    // section, even when its siblings are sent in the same file.
    for (const key of Object.keys(target)) if (!Object.hasOwn(sent, key)) delete target[key];
    const registry = target.registry_entities;
    if (registry && typeof registry === "object") {
      target.registry_entities = Object.fromEntries(Object.entries(registry).filter(([key]) => Object.hasOwn(sent.registry_entities ?? {}, key)));
    }
  }
  return possibleRounding(disk, sent, target);
}

function roundingConflict(locations: RoundingCheck, hint: string, command?: string) {
  return new CavelonError(ExitCode.conflict, {
    code: "possible_integer_rounding",
    message: roundingMessage(locations) + " Nothing was imported.",
    hint: command ? hint + " To accept the risk in your own terminal, run " + command : hint,
    details: { possible_rounding: locations, sent: false, ...(command && { person_command: command }) },
  });
}

async function confirmPreview(ctx: Context, project: ProjectConfig, previewId: string, allowStale: boolean, automatic?: { notices: Finding[] }) {
  const stored = await loadPreview(project.root, previewId);
  const session = await ctx.session();
  if (!stored) {
    const retired = await retiredPreview(project.root, previewId);
    throw retired ? previewRetired(retired, cavelonCommand("apply")) : previewUnknown(previewId);
  }
  const now = ctx.io.now().toISOString();
  const retire = (reason: RetiredPreview["reason"]) => retirePreviews(project.root, [{ preview_id: stored.preview_id, reason, at: now }]);
  const expiry = previewExpiry(stored.created_at, ctx.io.now());
  if (expiry.expired) {
    await retire("expired");
    throw new CavelonError(ExitCode.conflict, {
      code: "preview_expired",
      message: `Preview ${previewId} was made at ${stored.created_at} and expired${expiry.expires_at ? ` at ${expiry.expires_at}` : ""}; nothing was imported.`,
      hint: `Run \`${previewAgain(stored)}\` again, show the new preview, and confirm its id.`,
      details: { preview_id: stored.preview_id, created_at: stored.created_at, expires_at: expiry.expires_at },
    });
  }
  if (requireInstance(session) !== stored.instance) {
    throw new CavelonError(ExitCode.conflict, {
      code: "preview_other_instance",
      message: `Preview ${previewId} was made on ${stored.instance}, not ${session.url}.`,
      hint: "Confirm it with the instance it was made on, or preview again here.",
    });
  }
  const client = await ctx.client();
  // A tenant API key acts in its own tenant, which the instance names: a key of another tenant never confirms this preview.
  const keyTenant = session.tokenKind === "api_key" ? (await actingTarget(ctx)).tenant?.id : undefined;
  const actsIn = client.target.tenantId ?? keyTenant;
  if (stored.tenant_id && actsIn && actsIn !== stored.tenant_id) {
    throw new CavelonError(ExitCode.conflict, {
      code: "preview_other_tenant",
      message: `Preview ${previewId} was made for tenant ${stored.tenant_id}, but this command acts in ${actsIn}.`,
      hint: "Run the confirm command the preview printed; it names the preview's --env and --tenant. Or preview again here.",
    });
  }
  if (stored.tenant_id && session.tokenKind !== "api_key") client.target.tenantId = stored.tenant_id;
  const refusal = importRefusal(accessOf(await readPrincipal(client).catch(() => undefined)));
  if (refusal) throw refusal;
  const driven = drivenByAgent(ctx);
  // The preview's query writes are guarded even on a draft; only the person's yes permits asking for the instance's nonce.
  const queries = importWritesQueries(stored.preview);
  const guarded = queries || stored.request[INCLUDE_TENANT_WIDE] === true || (stored.request.package.manifest as Record<string, unknown> | undefined)?.scope === "full_config";
  const acting = await actingTarget(ctx);
  const disk = await readPackage(project.root, project.layout);
  const confirmed = stored.file_digests ? await fileDigests(project.root, sourceFiles(disk)) : {};
  const changed = filesChangedSince(stored, confirmed);
  if (digest(disk.package) !== stored.package_digest) {
    if (!allowStale) {
      throw new CavelonError(ExitCode.conflict, {
        code: "preview_files_changed",
        message: `The package files changed since preview ${previewId}${changed.length ? ` (${list(changed, 5)})` : ""}; nothing was imported.`,
        hint:
          `Run \`${previewAgain(stored)}\` for a preview of the files as they are now, show it, and confirm its id. ` +
          `To import what preview ${previewId} showed instead, add --allow-stale to the confirm.`,
        details: { preview_id: stored.preview_id, files: changed },
      });
    }
    ctx.warn(
      `The package files changed since this preview${changed.length ? ` (${list(changed, 5)})` : ""}; importing what the preview showed (--allow-stale). ` +
        `The files keep their changes, which the instance does not hold; run \`${cavelonCommand("apply")}\` to preview them.`,
    );
  }
  let checkedSchema: PackageSchema | null | undefined;
  // A saved preview can outlive a release at this URL. Check the package that confirmation actually sends.
  if (requiredPackageLevel(stored.request.package) > 0) {
    const version = packageVersionOf(stored.request.package);
    const { formatLevel, schema } = await schemaFor(ctx, version, false, true);
    checkedSchema = schema;
    const shared = tenantWideReport(stored.preview.tenant_wide);
    const scope = !stored.request.harness_id ? "tenant" :
      stored.request.include_tenant_wide || shared?.imports.includes("model_registry") ? "solution-with-tenant-wide" : "solution";
    const content = await importLevelContent(ctx, stored.request.package, version, formatLevel, scope, IMPORT_ROUTE, schema);
    const message = formatLevelProblem(content, formatLevel);
    if (message) throw new CavelonError(ExitCode.validation, { code: "package_schema_invalid", message });
  }
  // Compare the saved request even with --allow-stale. A terminal confirmation
  // covers only the risks already shown when this preview was made.
  let rounding: RoundingCheck = [];
  if (mayBeRounded(stored.request.package)) {
    checkedSchema ??= (await schemaFor(ctx, packageVersionOf(stored.request.package), false)).schema;
    rounding = compareIntegers(disk, stored.request, await previewTarget(ctx, stored.request), checkedSchema, stored.preview as Preview);
  }
  const warning = roundingMessage(rounding);
  const personalReplay = () => replayChange(ctx, {
    target: acting, token: previewId, terminal: true, options: { env: stored.env ?? undefined, ...(warning && { json: false }) },
  });
  if (warning) {
    const hint = roundingHint(project, stored, acting, rounding);
    if (stringifyJson(rounding) !== stringifyJson(stored.possible_rounding)) {
      throw roundingConflict(rounding, "This warning was absent or different. Run a new preview before confirming. " + hint);
    }
    const personal = driven ? personRoute(ctx, driven) === "client" : canAsk(ctx) && !/^(1|true|yes)$/i.test(ctx.io.env.CI ?? "");
    if (automatic || !personal) throw roundingConflict(rounding, hint, personalReplay().person_command);
    ctx.warn(warning);
  }
  // Do not interrupt the person for a preview already known to be stale.
  // An older kit could record a routine decision without accounting for shared writes.
  const savedReason = stored.person_reason === null
    ? importWriteReason(stored.preview as Preview, stored.request.package, stored.request.mode) ?? null
    : stored.person_reason;
  if (driven && (queries || savedReason !== null || warning)) {
    const into = stored.harness ? `solution ${stored.harness.slug}` : "the tenant";
    const reason = savedReason ?? (queries ? QUERY_IMPORT_REASON : warning ? "may overwrite exact integers" : "was stored by an older cavelon, which did not record whether it needs a person");
    const replay = personalReplay();
    await personApproves(ctx, driven, {
      tool: "apply", what: `Import preview ${stored.preview_id} into ${into}: it ${reason}.${warning ? " " + warning : ""}`,
      command: ctx.invocation ? replay.person_command : personApplyCommand(stored), instruction: replay.instruction, guarded,
    });
  } else if (!driven && !automatic) ctx.approved = { guarded };
  try {
    const result = await callStable<Record<string, unknown>>(ctx, "POST", IMPORT_ROUTE, "importing packages", {
      body: { ...stored.request, preview_id: stored.preview_id },
      timeoutMs: 300_000,
    });
    // Every other open preview was made against the state this import changed.
    const others = (await listPreviews(project.root, ctx.io.now())).filter((p) => p.preview_id !== stored.preview_id);
    await retirePreviews(project.root, [
      { preview_id: stored.preview_id, reason: "applied", at: now },
      ...others.map((p) => ({ preview_id: p.preview_id, reason: "superseded" as const, at: now, by: stored.preview_id })),
    ]);
    // Remember the query definitions only once their import succeeded.
    const importedSchema = (await schemaFor(ctx, packageVersionOf(stored.request.package), false)).schema;
    await rememberQueries(project.root, stored.request.package, importedSchema, "apply", ctx.io.now());
    const importedLive = previewLiveFields(stored.preview as Preview, liveFields(importedSchema).fields)?.pointers ?? [];
    const summary = (result.summary ?? {}) as Preview["summary"];
    const still = setCommands(stored.preview as Preview, stored.env ?? undefined, secretsInAdminOnly((await accessFor(client))?.principal) === true);
    // The tenant-wide sections this import took along: as its result says on a recent instance, else as its preview reported them.
    const sharedSent = stored.request[INCLUDE_TENANT_WIDE] === true;
    const resultReport = tenantWideReport(result.tenant_wide);
    const sharedReport = resultReport ?? (sharedSent ? tenantWideReport((stored.preview as Preview).tenant_wide) : undefined);
    await rememberImported(ctx, project, stored, disk, confirmed, importedSchema, resultReport ?? tenantWideReport(stored.preview.tenant_wide));
    const sharedImported = sharedReport ? sharedReport.imports : [];
    const sharedReaches = sharedReport?.reaches_active_solutions ?? [];
    const sharedText =
      sharedSent || sharedImported.length
        ? `${sharedImported.length ? sharedImported.join(", ") : resultReport ? "none" : "the package's tenant-wide sections"}` +
          (sharedImported.length || !resultReport ? ", for every solution of the tenant" : "") +
          (sharedReaches.length ? ` (active: ${list(sharedReaches, 10)})` : "")
        : undefined;
    const { edges, notices } = edgeWarnings(result.left_out_edges, automatic?.notices ?? [], stored.request.package);
    const text = keyValues([
      ["applied", `preview ${stored.preview_id}${stored.harness ? ` to ${stored.harness.slug}` : ""}${stored.env ? ` (env ${stored.env})` : ""}`],
      ["acted on", targetText(acting)],
      ["publication", publicationNotice(result.publication, importedLive)],
      ["tenant-wide", sharedText],
      ["created", counts(summary?.creates) || undefined],
      ["updated", counts(summary?.updates) || undefined],
      ["deleted", counts(summary?.deletes) || undefined],
      ["warnings", await humanImportWarnings(ctx, project.root, [...edges, ...(Array.isArray(result.warnings) ? result.warnings : [])])],
      ["set secrets", still.secrets.length ? indented(still.secrets) + "\n  (a person runs these; never the agent)" : undefined],
      ["set variables", still.variables.length ? indented(still.variables) : undefined],
    ]);
    const data: Record<string, unknown> = { applied: true, preview_id: stored.preview_id, env: stored.env, harness: stored.harness, target: acting, result };
    if (edges.length) data.warnings = edges;
    if (automatic && notices.length) {
      data.notices = notices.slice(0, 50);
      data.notice_count = notices.length;
    }
    if (sharedSent || sharedImported.length) {
      data.tenant_wide = {
        applied: resultReport ? resultReport.applied : true,
        sections: sharedReport?.sections ?? null,
        imported: sharedReport ? sharedImported : null,
        left_out: sharedReport ? sharedReport.left_out : null,
        reaches_active_solutions: sharedReaches,
        reported_by: resultReport ? "import" : sharedReport ? "preview" : "kit",
      };
    }
    if (still.secrets.length || still.variables.length) data.set_commands = still;
    return { data, text: automatic ? [...notices.slice(0, 20).map(findingLine), text].join("\n") : text };
  } catch (error) {
    if (error instanceof CavelonError && error.code === REQUIREMENTS_CHANGED && (error.blockers?.length || error.blockerDetails?.length)) {
      await retire("stale");
      throw requirementsChanged(error, stored, session, await catalogFor(ctx, false), disk);
    }
    // A refused import with structured blockers: each with its package file and line, as a preview shows them.
    if (error instanceof CavelonError && error.blockerDetails?.length) throw withBlockersLocated(error, disk, stored);
    if (error instanceof CavelonError && (error.code === "import_preview_stale" || (error.status === 409 && /preview/i.test(error.message)))) {
      await retire("stale");
      // What changed, where the instance still knows what the preview was made over; an older one says nothing more.
      const said = (error.details as { changed?: unknown } | undefined)?.changed;
      const changed = Array.isArray(said) ? said.filter((c): c is string => typeof c === "string") : [];
      throw new CavelonError(ExitCode.conflict, {
        code: error.code === "conflict" ? "import_preview_stale" : error.code,
        status: 409,
        message: `The target changed since preview ${stored.preview_id}${changed.length ? `: ${changed.join("; ")}` : ""}; nothing was imported.`,
        hint: `Run \`${previewAgain(stored)}\` again, show the new preview, and confirm its id.`,
        docs: error.docs,
        ...(changed.length ? { details: { preview_id: stored.preview_id, changed } } : {}),
      });
    }
    throw error;
  }
}

const REQUIREMENTS_CHANGED = "package_requirements_changed";

/**
 * The import's own check, re-run when it applies, found what the preview did
 * not: the refusal names each blocker, worded as a
 * preview words it, and the kit adds its hint for a code it knows. An instance
 * without `blockers` reads as a stale preview.
 */
function requirementsChanged(error: CavelonError, stored: StoredPreview, session: Session, catalog: ErrorCatalog | null, disk: PackageOnDisk): CavelonError {
  const details = locateBlockers(error.blockerDetails ?? [], disk);
  const blockers = error.blockers?.length ? error.blockers : details.map((b) => b.message);
  const known = new Map<string, string>();
  for (const blocker of blockers) {
    const pair = pairOrderHint(catalog, [blocker]);
    if (pair && !known.has(pair.code)) known.set(pair.code, pair.hint);
  }
  if (details.some((b) => b.code === NEEDS_SUPERADMIN_CODE)) known.set(NEEDS_SUPERADMIN_CODE, queryBlockedHint(sectionFiles(disk, ["tools"])));
  return new CavelonError(ExitCode.conflict, {
    code: error.code,
    status: error.status,
    message: `The import's requirements changed since preview ${stored.preview_id}; nothing was imported; preview again.`,
    hint: [...known.values(), `Run \`${previewAgain(stored)}\` again, show the new preview, and confirm its id.`].join(" "),
    docs: error.docs,
    blockers,
    blockerDetails: details.length ? details : undefined,
  });
}

/** The same refusal, its structured blockers located in the package files. */
function withBlockersLocated(error: CavelonError, disk: PackageOnDisk, stored: StoredPreview): CavelonError {
  return new CavelonError(error.exitCode, {
    code: error.code,
    message: `The import's own check refused preview ${stored.preview_id} when it applied; nothing was imported.`,
    hint: error.hint ?? `Fix what each blocker names, run \`${previewAgain(stored)}\` again, show the new preview, and confirm its id.`,
    docs: error.docs,
    status: error.status,
    details: error.details,
    blockers: error.blockers,
    blockerDetails: locateBlockers(error.blockerDetails ?? [], disk),
  });
}

/** The `apply` that previews the same target again, in the same tenant. */
function previewAgain(stored: StoredPreview): string {
  return printedCommand(["apply", ...(!stored.env && stored.harness ? ["--harness", stored.harness.slug] : [])], { env: stored.env });
}

/**
 * The solution an apply imports into. A preview changes nothing, so it never
 * creates one: a slug an env file names that is not on the instance yet gets
 * the command that creates it as a draft (`init` does the same when it is
 * given the solution).
 */
async function applyTarget(
  ctx: Context,
  session: Session,
  input: Parameters<CommandSpec["run"]>[1],
  pkg: Record<string, unknown>,
): Promise<Harness | undefined> {
  const { ref, source } = harnessRef(session, input);
  if (!ref) return undefined;
  const { harness: found, candidates } = await lookupHarness<Harness>(ctx, ref);
  if (found) return found;
  if (!source || source === "option" || isUuid(ref) || !SLUG.test(ref) || !(await hasFullSolutionVisibility(ctx))) {
    throw await harnessNotFoundError(ctx, ref, candidates, source);
  }
  const name = packageHarnessName(pkg, ref) ?? ref;
  // In the tenant the preview was for: a --tenant given here goes into the command, or the draft lands in another one.
  const create = cavelonCommand("harness", "new", ref, ...(name !== ref ? ["--name", name] : []));
  throw new CavelonError(ExitCode.failure, {
    code: "solution_not_found",
    message: `Solution ${ref}, which ${source} names, is not on the instance yet; apply previews into an existing solution and creates none.`,
    hint: `Create it as a draft: ${create}, then run \`${cavelonCommand("apply")}\` again.`,
    details: { slug: ref, name, create },
  });
}

/**
 * The name the package gives the solution: its harnesses entry with that
 * slug. None when no entry has the slug, so a copied package never names
 * someone else's solution.
 */
function packageHarnessName(pkg: Record<string, unknown>, slug: string): string | undefined {
  const entries = (Array.isArray(pkg.harnesses) ? pkg.harnesses : []).filter(
    (h): h is Record<string, unknown> => Boolean(h) && typeof h === "object" && !Array.isArray(h),
  );
  const entry = entries.find((h) => h.slug === slug);
  const name = typeof entry?.name === "string" ? entry.name.trim() : "";
  return name ? name.slice(0, 255) : undefined;
}

const QUERY_IMPORT_REASON = "creates or changes database queries, whose SQL can read or change rows in the tenant's database";

/** Only an explicit, scoped, versioned instance report establishes isolation from live graph traffic. */
function graphDraftTarget(preview: Preview, harness: Harness | undefined): boolean {
  const p = preview.publication as Record<string, unknown> | null | undefined;
  return Boolean(harness && p?.target === "draft" && p.harness_id === harness.id &&
    Number.isSafeInteger(p.published_version) && (p.published_version as number) >= 0 &&
    Number.isSafeInteger(p.draft_revision) && (p.draft_revision as number) >= 0 &&
    Array.isArray(preview.impact?.active_harnesses));
}

function hasPointerOverride(pkg: Record<string, unknown>): boolean {
  const bound = (rows: unknown) => Array.isArray(rows) && rows.some(row => row?.config_overrides?.max_pointer_results !== undefined);
  return bound(pkg.tool_bindings) || [pkg.agents, pkg.skills].some(rows => Array.isArray(rows) && rows.some(row => bound(row?.tool_assignments)));
}

const SHARED_ROWS = ["skills", "guardrails", "tools", "knowledge_bases", "tool_bindings", "web_sources"] as const;

/** A recent active-solution report follows skills, guardrails, bindings, workflow steps and web sources. */
function importWriteReason(preview: Preview, pkg: Record<string, unknown>, mode: string): string | undefined {
  const impact = preview.impact;
  const summary = preview.summary;
  const changes = readChanges(preview.changes);
  const deletes = changes.deletes || Boolean(counts(summary?.deletes));
  const deletion = deletes || mode === "replace" ? "deletes" : undefined;
  if (Array.isArray(impact?.active_harnesses) && Array.isArray(impact.changed_skills) && Array.isArray(impact.changed_guardrails)) return deletion;

  const countMaps = [summary?.creates, summary?.updates, summary?.deletes];
  const rows = SHARED_ROWS.filter((section) => {
    if (changes.sections.has(section) || countMaps.some(map => (map?.[section] ?? 0) > 0)) return true;
    if (section === "web_sources") return Array.isArray(pkg.web_sources) && pkg.web_sources.length > 0;
    return section !== "tool_bindings" && Boolean(impact?.[`changed_${section}`]?.length);
  });
  const hasEvidence = rows.length > 0;
  // The instance caps its change list. An unrelated listed write cannot fill in a missing count map.
  if (!hasEvidence && countMaps.some(map => !map)) {
    rows.push(...SHARED_ROWS.filter(section => Array.isArray(pkg[section]) && pkg[section].length > 0));
  }
  if (!rows.length) return deletion;
  const labels = rows.map((s) => s.replace(/_/g, " "));
  const named = labels.length > 1 ? `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}` : labels[0];
  const reason = `${hasEvidence ? "changes" : "may change"} ${named} that other solutions may use, and this instance's preview does not say which active solutions that reaches`;
  if (deletes) return `deletes rows and ${reason}`;
  if (mode === "replace") return `may delete rows in replace mode and ${reason}`;
  return reason;
}

/**
 * Whether a preview needs a person's look before it is confirmed, and why; naming the active solutions it reaches. Tenant-wide
 * sections it imports come first: they change every solution of the tenant, active or not.
 */
function personReason(
  preview: Preview,
  harness: Harness | undefined,
  env: string | undefined,
  shared: string[] = [],
  sharedReaches: string[] = [],
  live: string[] = [],
  writeReason?: string,
): string | undefined {
  if (shared.length) {
    const reaching = sharedReaches.length ? `, reaching the active solution${sharedReaches.length === 1 ? "" : "s"} ${list(sharedReaches, 5)}` : "";
    return `changes what the whole tenant shares (${list(shared, 5)})${reaching}`;
  }
  const active = (preview.impact?.active_harnesses ?? []).map((h) => h.harness_slug ?? h.name).filter((n): n is string => Boolean(n));
  if (harness?.status === "active" && !graphDraftTarget(preview, harness) && !active.includes(harness.slug)) active.unshift(harness.slug);
  if (active.length) return `reaches the active solution${active.length === 1 ? "" : "s"} ${list(active, 5)}`;
  // A graph draft keeps live traffic on the published version; these persona fields do not wait for a publication.
  if (live.length && harness?.status === "active") return `changes ${list(live, 5)}, which visitors of the active solution ${harness.slug} see at once, without a publication`;
  if (preview.impact?.active_harnesses?.length) return "reaches an active solution";
  if (writeReason) return writeReason;
  if (env === "prod") return "goes to env/prod";
  if (importWritesQueries(preview)) return QUERY_IMPORT_REASON;
  return undefined;
}

export const apply: CommandSpec = {
  name: "apply",
  summary: "Preview the package files against the instance and print a preview id; --confirm <id> imports exactly that preview.",
  description:
    "Without --confirm, shows a preview. With --yolo, an eligible routine draft is previewed and imported in one call.\n" +
    "For unresolved graph edges, the preview reads the target export once. Review any notices before confirming.\n" +
    "An active solution qualifies only where the instance explicitly reports an isolated graph draft; publish stays a separate person-reviewed step.\n" +
    "The preview shows what changes, which active solutions it reaches, what the target\n" +
    "still needs (secrets and variables with the command that sets each, client certificates with their Admin setup step, grants, runtime bindings, trigger identities), loop\n" +
    "budgets and ignored sections, and is stored in .cavelon/. A preview needs an existing, accessible solution. When the\n" +
    "credential can see every solution, the kit can suggest creating a draft for a missing configured solution. A person sets the\n" +
    "secrets (`cavelon secrets set <name>`, or in the Admin where the instance lets no token set one), never the agent.\n" +
    "Where the instance says this credential cannot import (needs_a_person), it still previews but prints no confirm\n" +
    "command: a person imports in the Admin or with their own personal access token. --confirm refuses before sending (exit 5).\n" +
    "A role-withheld import stays previewable. Manual and automatic import refuse it before sending (exit 7).\n" +
    "Follow the preview's show_to_person and needs_person requirements. Routine isolated-draft previews may be confirmed within the requested work.\n" +
    "Tenant-wide changes, active effects without explicit draft isolation, deletions, env/prod and database query writes need a person.\n" +
    "Over MCP the client asks the person; from an agent's shell the person runs the confirm in their own terminal. A stale preview exits 4 and\n" +
    "imports nothing: one whose target changed on the instance since, one whose package files changed since (what they\n" +
    "hold, not their formatting; --allow-stale imports what the preview showed anyway), and one older than a day. So does\n" +
    "an import its own check refuses when it applies, naming each blocker. --discard <id|all> forgets stored previews;\n" +
    "`cavelon status` lists them with when each expires.\n" +
    "A solution's import leaves the package's tenant-wide sections (tenant_settings, model_registry, …) out; --include-tenant-wide\n" +
    "imports them, for every solution of the tenant. An instance that does not publish include_tenant_wide imports them with\n" +
    "every solution's package, and apply says so. The instance does not apply kb_orders in an import into one solution:\n" +
    "a solution's apply leaves it out, also with --include-tenant-wide, and says so.\n" +
    LOCAL_POINTER_NOTE,
  readOnly: false,
  destructive: true,
  mcpTool: "apply",
  operationModes: { preview: [`POST ${PREVIEW_ROUTE}`], "import confirmation": [IMPORT_OPERATION] },
  options: {
    env: ENV_OPTION,
    harness: HARNESS_OPTION,
    confirm: { type: "string", value: "<preview-id>", description: "Import exactly this stored preview." },
    "allow-stale": {
      type: "boolean",
      description: "With --confirm: import what the preview showed although the package files changed since it.",
    },
    discard: { type: "string", value: "<preview-id|all>", description: "Forget this stored preview, or all of them; changes nothing on the instance." },
    mode: { type: "string", value: "<mode>", description: "overwrite (default) or replace (deletes what the package does not hold)." },
    "include-tenant-wide": {
      type: "boolean",
      formerly: "tenant-wide",
      description:
        "With a solution, also import the package's tenant-wide sections (tenant_settings, model_registry, …): they change for every solution of the tenant, so a person sees the preview first.",
    },
  },
  examples: [
    "cavelon apply --env test",
    "cavelon apply --confirm <preview-id>",
    "cavelon apply --env test --include-tenant-wide",
    "cavelon apply --env prod --json",
    "cavelon apply --discard all",
  ],
  async run(ctx, input) {
    const session = await ctx.session();
    const project = requireSolution(session, stringOption(input, "harness"));
    const url = requireInstance(session);
    const confirm = previewIdOption(input);
    const discard = stringOption(input, "discard")?.trim();
    const allowStale = boolOption(input, "allow-stale");
    if (discard !== undefined && confirm) throw usageError("Pass --confirm or --discard, not both.");
    if (allowStale && !confirm) throw usageError("--allow-stale only applies to --confirm <preview-id>.");
    if (discard !== undefined) {
      if (!discard) throw usageError("--discard needs a preview id, or all.", "`cavelon status` lists the open previews.");
      return discardPreviews(ctx, project, discard);
    }
    if (confirm) return confirmPreview(ctx, project, confirm, allowStale);

    const envFile = session.envFile;
    if (envFile?.tenant && session.tenantSource !== `env/${envFile.name}.yaml`) {
      ctx.warn(`${session.tenantSource} names tenant "${session.tenant}" and takes precedence over ${envFile.name}.yaml's "${envFile.tenant}".`);
    }
    const mode = (stringOption(input, "mode") ?? envFile?.mode ?? "overwrite") as ImportRequest["mode"];
    if (mode !== "overwrite" && mode !== "replace") throw usageError(`--mode must be overwrite or replace, got "${mode}".`);

    const tenantWide = boolOption(input, "include-tenant-wide");
    const importScope = !harnessRef(session, input).ref ? "tenant" : tenantWide ? "solution-with-tenant-wide" : "solution";
    const { disk, findings, schema, caps } = await validatePackage(ctx, project, false, importScope);
    if (disk.empty) throw usageError(`No package files in ${project.layout.package}/.`, "Run `cavelon pull --harness <name or slug>` first (`cavelon harness list` shows them), or write the package files.");
    const errors = findings.filter((f) => f.severity === "error");
    if (errors.length && !(await canPreviewStoredReasoning(ctx, disk, errors))) {
      return {
        data: { previewed: false, errors: errors.length, findings: errors.slice(0, 50) },
        text: [...errors.slice(0, 20).map(findingLine), `${errors.length} error(s); fix them first (\`cavelon validate\`).`].join("\n"),
        exitCode: ExitCode.validation,
      };
    }

    for (const finding of findings) {
      if (finding.code === ATTACHED_CLAMPED_CODE || finding.code === ATTACHED_IGNORED_CODE) ctx.warn(findingLine(finding));
    }
    const harness = await applyTarget(ctx, session, input, disk.package);
    const scope = ((disk.package.manifest as Record<string, unknown> | undefined)?.scope as string | undefined) ?? "agent_graph";
    if (harness && scope === "full_config") ctx.warn("The package is a full configuration; the instance imports it tenant-wide, whatever the solution.");

    // What cavelon.yaml leaves to the Admin stays out of the import, so the instance keeps it.
    const sent = packageToSend(disk.package, project.managed, schema);
    if (hasLocalPointers(schema) && ("kb_orders" in disk.package || hasPointerOverride(sent.package))) ctx.warn(LOCAL_POINTER_NOTE);
    for (const warning of managedWarnings(sent)) ctx.warn(warning);
    const request: ImportRequest = { package: sent.package, mode };
    if (harness) request.harness_id = harness.id;
    if (envFile && Object.keys(envFile.runtimeBindings).length) request.runtime_bindings = envFile.runtimeBindings;

    // A solution's import leaves the sections the whole tenant shares out unless asked; an older instance imports them always.
    const solutionImport = Boolean(harness) && scope !== "full_config";
    if (tenantWide && !solutionImport) ctx.warn("--include-tenant-wide applies to a solution's import; this one goes to the whole tenant anyway.");
    // Let an instance with schema markers report its omissions. For older
    // instances, omit the sections the kit already knows cannot be applied.
    const targetSkips = solutionImport ? targetSolutionSkips(schema) : new Set<string>();
    const publishedSkips = targetSolutionSkips(schema, false);
    const skipped = [...targetSkips].filter((section) => section in sent.package && !publishedSkips.has(section));
    for (const section of skipped) delete sent.package[section];
    if (skipped.length) {
      const files = sectionFiles(disk, skipped).join(", ") || skipped.join(", ");
      const them = skipped.length === 1 ? "it" : "them";
      ctx.warn(
        `${files} ${skipped.length === 1 ? "holds" : "hold"} ${skipped.join(", ")}, which the instance does not apply in an import into one solution: ` +
          `this import leaves ${them} out, also with --include-tenant-wide. Remove the file, or apply ${them} in an import without a target solution (a folder without a solution).`,
      );
    }
    const shared = solutionImport ? [...tenantWideSections(schema)].filter((section) => section in disk.package && !targetSkips.has(section)) : [];
    const takes = solutionImport && (tenantWide || shared.length > 0) && (await takesTenantWide(ctx, "import"));
    if (tenantWide && takes) request[INCLUDE_TENANT_WIDE] = true;
    if (tenantWide && solutionImport && !shared.length && ![...targetSkips].some((section) => section in disk.package)) {
      ctx.warn("--include-tenant-wide: the package holds no tenant-wide section, so this import changes nothing the whole tenant shares.");
    }

    // Query tools: what the instance offers this credential, said before the preview blocks on it.
    const baseline = await readQueryBaseline(project.root);
    const currentCaps = await (await ctx.contracts()).capabilities();
    if (!caps && currentCaps) {
      // Capabilities recovered after the schema was read without an instance version.
      const ceiling = currentCaps.contracts?.package_versions?.format_level ?? 0;
      const version = packageVersionOf(sent.package) ?? project.packageVersion;
      const content = await importLevelContent(ctx, sent.package, version, ceiling, importScope, PREVIEW_ROUTE, schema);
      const message = formatLevelProblem(content, ceiling);
      if (message) throw new CavelonError(ExitCode.validation, { code: "package_schema_invalid", message });
    }
    const queries = applyQueryNotes(
      disk.package,
      baseline ? queryChanges(disk.package, schema, baseline) : [],
      connectorOffer(currentCaps),
    );
    for (const warning of queries.warnings) ctx.warn(warning);

    const client = await ctx.client();
    const preview = await callStable<Preview>(ctx, "POST", PREVIEW_ROUTE, "previewing imports", {
      body: request,
      timeoutMs: 120_000,
    });
    const target = harness ? { id: harness.id, slug: harness.slug } : null;
    // Where the import would go, also for a tenant API key, whose tenant only the instance knows.
    const acting = await actingTarget(ctx);
    const data: Record<string, unknown> = { previewed: true, ...preview, env: envFile?.name ?? null, harness: target, target: acting };
    // Keep this advisory read out of the stored request and the instance's confirmation.
    const openEdges = findings.some(f => f.code === OPEN_ENDPOINT);
    const checkIntegers = mayBeRounded(sent.package);
    const exported = openEdges || checkIntegers ? await previewTarget(ctx, request) : undefined;
    const rounding = checkIntegers ? compareIntegers(disk, request, exported, schema, preview) : [];
    const warning = roundingMessage(rounding);
    const destination = { instance: url, tenant_id: client.target.tenantId ?? acting.tenant?.id ?? null, harness: target, request };
    if (warning) {
      data.possible_rounding = rounding;
      ctx.warn(warning + " " + roundingHint(project, destination, acting, rounding));
    }
    const local = openEdges ? checkEdges({ ...disk, package: sent.package }, { solution: harness?.slug, target: exported, replace: mode === "replace" }) : [];
    const { edges, notices } = edgeWarnings(preview.left_out_edges, local, sent.package);
    if (edges.length) data.warnings = [...edges, ...(preview.warnings ?? [])];
    if (openEdges) {
      data.notice_count = notices.length;
      data.notices = notices.slice(0, 50);
    }
    if (hasManagedFields(project.managed)) data.managed = { left_out: sent.left_out, kinds: sent.kinds };
    if (skipped.length) data.target_solution_skips = { sections: skipped, files: sectionFiles(disk, skipped), sent: false };
    // Persona widget fields reach visitors at once: as the instance reports them, else as its diff names live fields.
    const live = liveFields(schema);
    const reportedLive = previewLiveFields(preview, live.fields);
    const sentPersona = (sent.package.persona && typeof sent.package.persona === "object" ? sent.package.persona : {}) as Record<string, unknown>;
    const livePointers = reportedLive?.pointers ?? live.fields.filter((f) => f in sentPersona).map((f) => `/persona/${f}`);
    if (livePointers.length) data.live_fields = { pointers: livePointers, reported_by: reportedLive?.reported_by ?? "kit", marked_by_schema: live.marked };
    const rules = await engagementChanges(ctx, sent.package, schema, harness);
    for (const change of rules) {
      const warning = rulesWarning(change);
      if (warning) ctx.warn(warning);
    }
    if (queries.data) {
      const reported = preview.database_queries;
      data.database_queries = { ...queries.data, ...(reported && typeof reported === "object" && !Array.isArray(reported) ? reported : {}) };
    }
    // The instance's own report wins where it sends one: it decides what it leaves out, and knows the active solutions it reaches.
    const reported = solutionImport ? tenantWideReport(preview.tenant_wide) : undefined;
    const sections = reported?.sections ?? shared;
    const applied = reported ? reported.applied : tenantWide || !takes;
    const sharedImported = reported ? reported.imports : applied ? sections : [];
    const sharedLeftOut = reported ? reported.left_out : applied ? [] : sections;
    const optInLeftOut = sharedLeftOut.filter((section) => !targetSkips.has(section));
    const reaches = reported?.reaches_active_solutions ?? [];
    // A tenant-wide section equal to the instance's changes nothing, so it is only sent, never announced as a change.
    const sharedChanging = sharedImported.length ? sectionsChanging(preview, sharedImported) : [];
    const sharedSame = sharedImported.length > 0 && sharedChanging !== undefined && !sharedChanging.length;
    if (sharedImported.length && !sharedSame) {
      const files = sectionFiles(disk, sharedImported).join(", ") || sharedImported.join(", ");
      const what = sharedChanging?.length
        ? `this import changes ${sharedChanging.join(", ")} for every solution of the tenant`
        : `this import sends ${sharedImported.join(", ")}, and what in ${sharedImported.length === 1 ? "it" : "them"} differs from the instance changes for every solution of the tenant`;
      ctx.warn(
        `${files} ${sharedImported.length === 1 ? "holds a section" : "hold sections"} the whole tenant shares: ${what}` +
          (takes ? "." : " (this instance does not publish include_tenant_wide and imports them with every solution's package); remove the file unless that is meant."),
      );
    }
    if (sections.length || tenantWide) {
      // Nothing is applied by a preview: what the confirm would import is would_import.
      data.tenant_wide = {
        sections,
        applied: false,
        would_import: sharedImported,
        left_out: sharedLeftOut,
        changing: sharedImported.length ? (sharedChanging ?? null) : [],
        reaches_active_solutions: reaches,
        reported_by: reported ? "instance" : "kit",
      };
    }
    const reachText = reaches.length ? `the active solution${reaches.length === 1 ? "" : "s"} ${list(reaches, 10)}` : "";
    const sharedLine = sharedSame
      ? `tenant-wide: ${sharedImported.join(", ")} sent as the instance holds ${sharedImported.length === 1 ? "it" : "them"}; nothing changes for the tenant's solutions`
      : sharedImported.length
        ? `tenant-wide: ${sharedChanging?.length ? sharedChanging.join(", ") : sharedImported.join(", ")} change for every solution of the tenant${reachText ? `, reaching ${reachText}` : ""}`
        : optInLeftOut.length
          ? `tenant-wide: ${optInLeftOut.join(", ")} left out (\`${cavelonCommand("apply", "--include-tenant-wide")}\` imports them, for every solution of the tenant${reachText ? `; they would reach ${reachText}` : ""})`
          : undefined;
    const access = await accessFor(await ctx.client());
    const mark = operationAccess(access, IMPORT_OPERATION);
    const refusal = importRefusal(access, mark);
    if (refusal) {
      data.import_access = { allowed: false, ...(mark.person && { needs_a_person: mark.person }), ...(mark.withheld && { reason: mark.withheld }), hint: refusal.hint };
    }
    const refusalLines = refusal ? [...(mark.withheld ? [refusal.message] : []), refusal.hint] : [];
    const commands = setCommands(preview, undefined, secretsInAdminOnly(access?.principal) === true);
    if (commands.secrets.length || commands.variables.length) data.set_commands = commands;
    const context: PreviewContext = { disk, sent, harness: harness?.slug, access, live: livePointers, rules };
    const describePreview = async () => [
      previewText(preview, context, await humanImportWarnings(ctx, project.root, [...edges, ...(preview.warnings ?? [])])),
      ...notices.slice(0, 20).map(findingLine),
      ...(notices.length > 20 ? [`… and ${notices.length - 20} more graph notices.`] : []),
    ].join("\n");
    Object.assign(data, previewReport(preview, context));
    ctx.changePreview = { status: "Preview — nothing was imported." };
    // A blocked preview has no id on recent instances: its blockers come first, never a call to update the instance.
    if (!preview.ready) {
      // A Masterloop pair applied out of order: say which step, and the order.
      const pair = pairOrderHint(await catalogFor(ctx, false), [
        ...(preview.blockers ?? []),
        ...blockerDetails(preview.blocker_details).map((b) => `${b.code ?? ""}: ${b.message}`),
      ]);
      if (pair) data.hint = pair.hint;
      // The instance checks a tenant-wide section it leaves out of the import, so a blocker there needs the file gone or fixed.
      const blockedShared = sharedLeftOut.filter((section) =>
        blockerDetails(preview.blocker_details).some((b) => b.path === section || b.path?.startsWith(`${section}.`) || b.path?.startsWith(`${section}[`)),
      );
      const sharedHint = blockedShared.length
        ? `A blocker is in ${sectionFiles(disk, blockedShared).join(", ")}, which this import leaves out (tenant-wide); the instance checks it anyway: remove the file, or fix it.`
        : undefined;
      if (sharedHint) data.tenant_wide_hint = sharedHint;
      // A query this credential may not write stops the whole import, unless it stays as the instance holds it.
      const queryBlocked = blockerDetails(preview.blocker_details).some((b) => b.code === NEEDS_SUPERADMIN_CODE);
      const queryHint = queryBlocked ? queryBlockedHint(sectionFiles(disk, ["tools"])) : undefined;
      if (queryHint) data.database_query_hint = queryHint;
      return {
        data,
        text: [
          await describePreview(),
          ...(sharedLine ? [sharedLine] : []),
          "",
          ...(pair ? [`hint: ${pair.hint}`] : []),
          ...(sharedHint ? [`hint: ${sharedHint}`] : []),
          ...(queryHint ? [`hint: ${queryHint}`] : []),
          ...refusalLines,
          `The preview has blockers; fix them and run \`${cavelonCommand("apply")}\` again.`,
        ].join("\n"),
        exitCode: ExitCode.validation,
      };
    }
    // Nothing to confirm: no preview is stored, so no later agent finds one to import.
    if (changesNothing(preview)) {
      data.nothing_to_import = true;
      delete data.preview_id;
      const unchanged = sharedLeftOut.length || skipped.length
        ? "Nothing to import. The sections included in the preview already match the instance. No preview was stored."
        : "Nothing to import: the instance already holds what the package files say. No preview was stored.";
      return {
        data,
        text: [
          `Preview of ${project.layout.package}/ for ${harness ? `solution ${harness.slug}${harness.status ? ` (${harness.status})` : ""}` : "the tenant"}${envFile ? ` [env ${envFile.name}]` : ""}:`,
          await describePreview(),
          ...(sharedLine ? [sharedLine] : []),
          "",
          edges.length || notices.length ? "The preview lists no changes. Check the unresolved edges. No preview was stored." : unchanged,
        ].join("\n"),
      };
    }
    if (!preview.preview_id) {
      ctx.warn("This instance's preview returns no preview id, so `apply --confirm` cannot import exactly it; update the instance.");
    }
    // A later successful comparison can clear this warning without clearing other approval requirements.
    const reason = personReason(preview, harness, envFile?.name, sharedImported, reaches, livePointers, importWriteReason(preview, sent.package, mode));
    const needsPerson = reason ?? (warning ? "may overwrite exact integers with rounded values" : undefined);
    if (preview.preview_id) {
      const stored: StoredPreview = {
        preview_id: preview.preview_id,
        created_at: ctx.io.now().toISOString(),
        ...destination,
        env: envFile?.name ?? null,
        package_digest: digest(disk.package),
        file_digests: await fileDigests(project.root, sourceFiles(disk)),
        preview,
        person_reason: reason ?? null,
        possible_rounding: rounding,
      };
      await savePreview(project.root, stored);
      // An expired preview can no longer be confirmed; it would only pile up for a later agent to find.
      const at = ctx.io.now().toISOString();
      const expired = (await listPreviews(project.root, ctx.io.now())).filter((old) => old.expired);
      await retirePreviews(project.root, expired.map((old) => ({ preview_id: old.preview_id, reason: "expired" as const, at })));
    }
    if (warning && ctx.globals.yolo) {
      const replay = preview.preview_id && !refusal ? replayChange(ctx, { target: acting, token: preview.preview_id, terminal: true, options: { json: false } }) : undefined;
      throw roundingConflict(rounding, roundingHint(project, destination, acting, rounding), replay?.person_command);
    }
    // The preview must positively describe the scope. Older/partial previews
    // remain a review step even when they have no known person-only reason.
    const queryEffectsKnown = !queryTools(disk.package).length ||
      Array.isArray((preview.database_queries as { would_write?: unknown } | undefined)?.would_write);
    if (preview.preview_id && !needsPerson && !refusal && (harness?.status === "draft" || graphDraftTarget(preview, harness)) &&
        scope === "agent_graph" && queryEffectsKnown && preview.summary && Array.isArray(preview.impact?.active_harnesses) &&
        await yoloAllows(ctx, harness)) {
      const applied = await confirmPreview(ctx, project, preview.preview_id, false, { notices: local });
      ctx.changePreview = undefined;
      return {
        ...applied,
        data: { ...applied.data, approval: { source: "yolo", reason: "routine draft import" } },
        text: applied.text + "\nYOLO: validated and previewed the routine draft change.",
      };
    }
    data.show_to_person = Boolean(needsPerson || refusal);
    // An agent may not confirm what the person has to see: the client asks them, or they confirm in their own terminal.
    const driven = drivenByAgent(ctx);
    const route = !refusal && driven && needsPerson && preview.preview_id ? personRoute(ctx, driven) : undefined;
    if (route) data.needs_person = route;
    const approvedId = refusal ? undefined : preview.preview_id;
    ctx.changePreview = {
      ...(approvedId ? replayChange(ctx, { target: acting, token: approvedId, terminal: route === "terminal", options: warning ? { json: false } : undefined }) : {}),
      status: preview.preview_id ? "Preview — nothing was imported. The preview was saved locally." : "Preview — nothing was imported.",
    };
    const { person_command, next_command } = ctx.changePreview;
    const confirmLine = person_command ? confirmInTerminal(person_command)
      : route === "client" && next_command ? `${next_command}; the client then asks the person to approve it` : next_command;
    const text = [
      `Preview of ${project.layout.package}/ for ${harness ? `solution ${harness.slug}${harness.status ? ` (${harness.status})` : ""}` : "the tenant"}${envFile ? ` [env ${envFile.name}]` : ""}:`,
      await describePreview(),
      ...(sharedLine ? [sharedLine] : []),
      "",
      targetLine(acting),
      ...(preview.preview_id ? [`preview id: ${preview.preview_id}`] : []),
      ...(needsPerson && !mark.withheld ? [`This ${needsPerson}: show this preview to a person before confirming.`] : []),
      ...(confirmLine ? [`Import exactly this: ${confirmLine}`] : []),
      ...refusalLines,
    ].join("\n");
    return { data, text };
  },
};

// ---------------------------------------------------------------------------
// explain
// ---------------------------------------------------------------------------

/** The refusal of new work at the monthly Processing Step cap. */
const PROCESSING_STEP_CAP_CODE = "PROCESSING_STEP_CAP_REACHED";
const INGESTION_BUDGET_HINT = "If an order status shows preparation_hold, raising or resetting the budget does not restart that preparation. Once budget is available, review kb-order findings and use kb-order reprepare-findings where supported.";

/**
 * A code as people and refusals spell it: in any case, or without its last
 * word (`processing_step_cap` for `PROCESSING_STEP_CAP_REACHED`), when exactly
 * one catalog code matches.
 */
function looseEntry(catalog: ErrorCatalog | null | undefined, code: string): ReturnType<typeof catalogEntry> {
  const wanted = code.toLowerCase();
  const all = [...(catalog?.rule_codes ?? []), ...(catalog?.api_error_codes ?? [])].map((e) => e.code);
  const same = all.filter((c) => c.toLowerCase() === wanted);
  const prefixed = all.filter((c) => c.toLowerCase().startsWith(`${wanted}_`));
  const hit = same.length === 1 ? same[0] : same.length === 0 && prefixed.length === 1 ? prefixed[0] : undefined;
  return hit ? catalogEntry(catalog, hit) : undefined;
}

/** Which cap stopped new work, its use this month, and who raises it, from the published quota. */
function processingStepCapHint(limits: PublishedLimits | undefined): string {
  const cap = limits?.tenantQuotas?.values.find((v) => v.key === "monthly_processing_step_cap");
  const raise = "A Tenant Owner raises or removes it with `cavelon limits set monthly_processing_step_cap <n|none> --confirm` (settings.manage), or in the Admin; started work finishes.";
  if (!cap) return `New work starts again when the billing month resets. ${raise}`;
  const value = cap.value === null ? "no cap" : `${cap.value} Processing Steps`;
  const used = cap.used === null ? "" : `, ${cap.used} used${cap.period ? ` in ${cap.period.key}` : ""}`;
  const resets = cap.period ? ` It resets at ${cap.period.resets_at}.` : "";
  return `monthly_processing_step_cap is ${value}${used} (state: ${cap.state}).${resets} ${raise}`;
}

/** What a test-case status that is neither pass nor fail means, and what to do next. */
async function caseStatusAnswer(ctx: Context, status: CaseStatus) {
  const instance = (await ctx.session().catch(() => undefined))?.url;
  const page = `/docs/${TESTING_PAGE}#${status.section}`;
  const data = {
    code: status.status,
    kind: "test_case_status",
    message: status.meaning,
    hint: spoken(status.next),
    summary_counts: status.counts,
    docs: instance ? `${instance}${page}` : page,
    read: [{ page: TESTING_PAGE, command: cavelonCommand("docs", "get", TESTING_PAGE) }],
  };
  return {
    data,
    text: keyValues([
      ["code", status.status],
      ["kind", "test-case status (neither pass nor fail)"],
      ["meaning", status.meaning],
      ["next", data.hint],
      ["counted as", status.counts.join(", ")],
      ["docs", data.docs],
      ["read", data.read[0]!.command],
    ]),
  };
}

/**
 * A `knowledge_outcome` value on an instance whose catalog does not list it:
 * what the kit knows from the instance's regression-testing docs.
 */
async function knowledgeOutcomeAnswer(ctx: Context, outcome: KnowledgeOutcome) {
  const instance = (await ctx.session().catch(() => undefined))?.url;
  const page = `/docs/${KNOWLEDGE_OUTCOME_PAGE}`;
  const data = {
    code: outcome.value,
    kind: "knowledge_outcome",
    message: outcome.message,
    hint: spoken(outcome.hint),
    ...(outcome.recorded_as ? { recorded_as: outcome.recorded_as } : {}),
    docs: instance ? `${instance}${page}` : page,
    read: [{ page: KNOWLEDGE_OUTCOME_PAGE, command: cavelonCommand("docs", "get", KNOWLEDGE_OUTCOME_PAGE) }],
  };
  return {
    data,
    text: keyValues([
      ["code", outcome.value],
      ["kind", OUTCOME_KIND],
      ["meaning", outcome.message],
      ["next", data.hint],
      ["recorded as", outcome.recorded_as],
      ["docs", data.docs],
      ["read", data.read[0]!.command],
    ]),
  };
}

const OUTCOME_KIND = "knowledge outcome (what a knowledge search found, as its retrieval span's knowledge_outcome says)";

export const explain: CommandSpec = {
  name: "explain",
  tenantless: true,
  summary: "Look a code up in the instance's error catalog: what it means and how to fix it.",
  description:
    "Rule codes come from the package and graph checks, API error codes from failed requests; cavelon's own codes (validate's\n" +
    "findings, and errors the CLI raises itself, such as operation_not_found or uncommitted_changes) are known too. Uses the\n" +
    "cached catalog first. Where the instance's fix names an API route, the command that does the same is added. An unknown\n" +
    "code gets the closest known ones (a typo away, the same start).\n" +
    `Also explains the test-case statuses that are neither pass nor fail: ${CASE_STATUSES.map((s) => s.status).join(", ")};\n` +
    `and the values of a retrieval span's knowledge_outcome (${KNOWLEDGE_OUTCOMES.map((o) => o.value).join(", ")}), from the\n` +
    "instance's catalog (area knowledge_outcome) where it lists them.",
  readOnly: true,
  idempotent: true,
  mcpTool: "explain",
  positionals: [{ name: "code", description: "The code, e.g. from `cavelon validate` or an error's code, or a test-case status.", required: true }],
  async run(ctx, input) {
    const code = positional(input, "code")!.trim();
    const status = caseStatus(code);
    const outcome = knowledgeOutcome(code);
    // A test-case status or a knowledge outcome needs no instance; a catalog that lists the same name still wins.
    let catalog = status || outcome ? await catalogFor(ctx, false).catch(() => null) : await catalogFor(ctx, false);
    let entry = catalogEntry(catalog, code) ?? looseEntry(catalog, code);
    if (!entry && outcome && catalog) {
      // A newer instance may list the outcomes the cached catalog does not.
      catalog = await (await ctx.contracts()).errorCatalog({ refresh: true }).catch(() => catalog);
      entry = catalogEntry(catalog, outcome.value);
    }
    if (!entry && status) return caseStatusAnswer(ctx, status);
    if (!entry && outcome) return knowledgeOutcomeAnswer(ctx, outcome);
    if (!entry || entry.kind === "kit" || entry.kind === "cli") {
      // A newer instance may know a code the cached catalog does not.
      catalog = await (await ctx.contracts()).errorCatalog({ refresh: true }).catch(() => catalog);
      entry = catalogEntry(catalog, code) ?? looseEntry(catalog, code) ?? entry;
    }
    if (!catalog && !entry) {
      throw new CavelonError(ExitCode.failure, {
        code: "error_catalog_unavailable",
        message: "This instance does not publish its error catalog (/api/v1/meta/error-catalog).",
        hint: "Try `cavelon docs search <code>`.",
      });
    }
    if (!entry) {
      const all = [
        ...(catalog?.rule_codes ?? []),
        ...(catalog?.api_error_codes ?? []),
        ...KIT_CODES,
        ...KIT_ERROR_CODES,
        ...CASE_STATUSES.map((s) => ({ code: s.status })),
        ...KNOWLEDGE_OUTCOMES.map((o) => ({ code: o.value })),
      ].map((e) => e.code);
      const similar = similarCodes(code, all);
      throw new CavelonError(ExitCode.failure, {
        code: "code_unknown",
        message: `"${code}" is neither in this instance's error catalog nor one of cavelon's own codes.`,
        hint: similar.length ? `Similar codes: ${similar.join(", ")}.` : `Try \`cavelon docs search ${code}\`.`,
        details: { similar },
      });
    }
    if (entry.code === "license_limit_reached") {
      const limits = await readLimits(ctx).catch(() => undefined);
      if (solutionLicenceExpired(limits?.byKey.get(SOLUTION_LICENCE_CAP))) entry = { ...entry, ...EXPIRED_SOLUTION_LICENCE };
    }
    const docs = entry.docs?.startsWith("/") ? `${requireInstance(await ctx.session())}${entry.docs}` : entry.docs;
    // A capacity refusal: the kit adds which limit to raise and who can, with today's values.
    const capacity = capacityCodeIn(entry.code);
    const stepCap = entry.code.toUpperCase() === PROCESSING_STEP_CAP_CODE;
    const ingestionBudget = entry.code.toUpperCase() === "INGESTION_BUDGET_EXCEEDED";
    const outputLimit = entry.code === "profile_output_limit" || entry.code === "output_cut_off";
    if (outputLimit && entry.kind === "cli") {
      // These codes come from the profile and findings even when the error catalog omits them.
      const data = { ...entry, kind: "platform_notice", area: "knowledge_base", explanation_source: "dev_kit", hint: spoken(PROFILE_OUTPUT_HINT) };
      return {
        data,
        text: keyValues([
          ["code", data.code], ["kind", "platform notice (explained by the dev-kit)"],
          ["meaning", data.message], ["fix", data.hint],
        ]),
      };
    }
    // A value above a platform ceiling: today's ceilings and who raises them.
    const ceiling = entry.code === LIMIT_ABOVE_CEILING;
    let kitText: string | undefined;
    if (capacity) kitText = capacityHint(capacity, await readLimits(ctx).catch(() => undefined));
    else if (stepCap) kitText = processingStepCapHint(await readLimits(ctx).catch(() => undefined));
    else if (ceiling) kitText = ceilingHint(await readLimits(ctx).catch(() => undefined));
    else if (ingestionBudget) kitText = INGESTION_BUDGET_HINT;
    else if (outputLimit) kitText = PROFILE_OUTPUT_HINT;
    else kitText = pairOrderPointer(entry.code) ?? confirmationPointer(entry.code);
    const kitHint = kitText ? spoken(kitText) : undefined;
    // The instance's own pages on capacity, where it lists them; an endpoint's limit is planned in the tutorial.
    const pages = capacity === MODEL_ENDPOINT_BUSY ? [CAPACITY_TUTORIAL_PAGE, CAPACITY_CONCEPT_PAGE] : [CAPACITY_CONCEPT_PAGE, CAPACITY_TUTORIAL_PAGE];
    const read = capacity ? (await listedPages(ctx, pages)).map((page) => ({ page, command: cavelonCommand("docs", "get", page) })) : [];
    // The instance's fix may name an API route; the command that does the same is easier to follow.
    const fix = cliFix(entry);
    const cli = entry.kind === "cli" || !fix ? undefined : spoken(fix);
    const writeAdvice = entry.code === "confirmation_unavailable" && catalog?.api_error_codes?.some(e => e.code === "write_needs_confirmation");
    const message = ceiling ? "The platform refused a value outside the allowed range for this limit." : entry.message;
    const hint = writeAdvice ? WRITE_PATH_HINT : ceiling ? kitHint : entry.hint ? spoken(entry.hint) : entry.hint;
    const data = { ...entry, message, hint, ...(writeAdvice || ceiling ? { instance_hint: entry.hint } : {}), ...(entry.area === KNOWLEDGE_OUTCOME_AREA ? { kind: "knowledge_outcome" } : {}), docs, ...(cli ? { cli_fix: cli } : {}), ...(kitHint ? { kit_hint: kitHint } : {}), ...(read.length ? { read } : {}) };
    return {
      data,
      text: keyValues([
        ["code", entry.code],
        [
          "kind",
          entry.kind === "rule"
            ? `rule code${entry.rule ? ` (rule ${entry.rule})` : ""}`
            : entry.kind === "kit"
              ? "cavelon validate code"
              : entry.kind === "cli"
                ? "cavelon error code (raised by the CLI, not the instance)"
                : entry.area === KNOWLEDGE_OUTCOME_AREA
                  ? OUTCOME_KIND
                  : `API error code${entry.area ? ` (${entry.area})` : ""}`,
        ],
        ["meaning", message],
        ["fix", hint ?? undefined],
        ["with the CLI", cli],
        [capacity || stepCap ? "raise" : confirmationPointer(entry.code) ? "with cavelon" : "order", ceiling ? undefined : kitHint],
        ["why", entry.explanation ? clip(entry.explanation.replace(/\s+/g, " "), 600) : undefined],
        ["docs", docs],
        ["read", read.length ? read.map((r) => r.command).join("; ") : undefined],
      ]),
    };
  },
};

// ---------------------------------------------------------------------------
// activate
// ---------------------------------------------------------------------------

interface ReadinessCheck {
  key?: string | null;
  label?: string | null;
  state?: string | null;
  detail?: string | null;
  /** Not in the published readiness schema; kept for an instance that words a check this way. */
  message?: string | null;
  /** What a check needs, one entry each (a secret, a variable, a binding), on a recent instance. */
  items?: Array<{ key?: string | null; label?: string | null; kind?: string | null; status?: string | null; confirmed?: boolean | null }> | null;
}

const SATISFIED = /^(set|ok|configured|confirmed|satisfied|complete|ready|bound)$/i;

/**
 * The secrets the readiness gate's blockers name as not set: the items of
 * kind secret, else, from an instance that lists no items, the "Secret <name>"
 * its words name.
 */
function missingSecrets(blockers: ReadinessCheck[]): string[] {
  const names = new Set<string>();
  for (const check of blockers) {
    const items = Array.isArray(check.items) ? check.items : [];
    for (const item of items) {
      if (!/secret/i.test(item.kind ?? "") || item.confirmed === true || SATISFIED.test(item.status ?? "")) continue;
      const name = (item.key ?? "").replace(/^secrets?[:./]/i, "") || (item.label ?? "").replace(/^secret\s+/i, "");
      if (name) names.add(name);
    }
    if (items.length) continue;
    for (const match of `${check.label ?? ""} ${check.detail ?? check.message ?? ""}`.matchAll(/\bSecret ([A-Za-z0-9_.-]+)/g)) names.add(match[1]!);
  }
  return [...names];
}

/**
 * What to do about secrets the gate names as not set: who sets each, by
 * whether this credential may, and where. `inAdmin` is `secretsInAdminOnly`:
 * true where only a person signed in to the Admin sets one; false on an
 * instance that says so for other credentials (it publishes `needs_a_person`,
 * and refuses every token on a secret since the same release), so whoever
 * sets it for a role that may not does so in the Admin; null on an older
 * instance, where a person's own token sets it too.
 */
function missingSecretsLine(names: string[], may: boolean | null, inAdmin: boolean | null): string {
  const which = `Secret${names.length === 1 ? "" : "s"} ${names.join(", ")} ${names.length === 1 ? "is" : "are"} not set`;
  if (inAdmin === true) return `${which}: ${SECRET_SETTER_IN_ADMIN} (never the agent).`;
  const commands = names.map((n) => secretStep(n, false)).join("; ");
  if (may === false) {
    return inAdmin === false
      ? `${which}, and this token's role cannot set secrets. ${SECRET_SETTER_IN_ADMIN}.`
      : `${which}, and this token's role cannot set secrets. ${SECRET_SETTER}: ${commands}`;
  }
  return `${which}: a person sets ${names.length === 1 ? "it" : "each"} (never the agent): ${commands}`;
}

interface Readiness {
  ready_to_activate: boolean;
  status?: string;
  checks?: ReadinessCheck[];
  blockers?: ReadinessCheck[];
  warnings?: ReadinessCheck[];
  /** The solution's latest test run; absent on an instance that does not publish it. */
  latest_test_run?: { id?: string; status?: string; summary?: Record<string, unknown> | null; created_at?: string | null; completed_at?: string | null } | null;
  takes_default_route?: boolean;
  takes_default_route_from?: string | null;
  takes_default_route_from_name?: string | null;
}

interface ActivationResponse extends Harness {
  took_default_route?: boolean;
  took_default_route_from?: string | null;
  took_default_route_from_name?: string | null;
}

/** Schema defaults cannot tell us the effect of an omitted response field. */
function previewRouteEffect(readiness: Readiness) {
  return {
    takes_default_route: typeof readiness.takes_default_route === "boolean" ? readiness.takes_default_route : null,
    takes_default_route_from: readiness.takes_default_route_from ?? null,
    takes_default_route_from_name: readiness.takes_default_route_from_name ?? null,
  };
}

function actualRouteEffect(activated: ActivationResponse) {
  return {
    took_default_route: typeof activated.took_default_route === "boolean" ? activated.took_default_route : null,
    took_default_route_from: activated.took_default_route_from ?? null,
    took_default_route_from_name: activated.took_default_route_from_name ?? null,
  };
}

function activationRouteText(harness: Harness, effect: boolean | null, from: string | null, fromName: string | null, actual = false): string {
  if (effect === null) return actual
    ? "This instance does not report whether activation changed the tenant's default chat and widget route."
    : "This instance does not say whether activation takes the tenant's default chat and widget route, so a person must confirm.";
  if (!effect) return actual
    ? "Activation did not change the tenant's default chat and widget route."
    : "Activation would not change the tenant's default chat and widget route.";
  const previous = from ? named({ slug: from, name: fromName ?? from }) : null;
  const action = previous
    ? `${actual ? "replaced" : "would replace"} ${previous} with ${named(harness)} as the tenant's default route`
    : `${actual ? "assigned" : "would assign"} the tenant's unassigned default route to ${named(harness)}`;
  return `Activation ${action}. ${actual ? "The" : "This changes live traffic: the"} tenant's chat and widget answer with it where a conversation names no solution.`;
}

function previewRouteText(harness: Harness, effect: ReturnType<typeof previewRouteEffect>): string {
  return `${activationRouteText(harness, effect.takes_default_route, effect.takes_default_route_from, effect.takes_default_route_from_name)}\n` +
    "This preview reserves no route state; activation reports the actual effect.";
}

/** A solution's state as `status` shows it: draft or active, whether it may activate, and its latest test run. */
export interface SolutionState {
  harness: { id: string; slug: string; name: string; status: string } | null;
  ready_to_activate?: boolean | null;
  takes_default_route?: boolean | null;
  takes_default_route_from?: string | null;
  takes_default_route_from_name?: string | null;
  blockers?: string[];
  /** Null when the solution has no test run yet; undefined when the instance does not publish it. */
  latest_test_run?: { id: string | null; status: string | null; passed: number | null; failed: number | null; total: number | null; at: string | null } | null;
  /**
   * Whether it is the tenant's default route, and which solution is: `is_default` null when the
   * instance does not say. `known` records whether the current owner (or its absence) is known.
   */
  default_route?: { is_default: boolean | null; known: boolean; change_refusal?: string; current: { id: string; slug: string; name: string } | null };
  /** The secrets readiness names as not set, and whether this credential may set them (null: the instance does not say). */
  /** `set_in_admin`: whether only a person signed in to the Admin sets them; null where the instance does not say. */
  missing_secrets?: { names: string[]; may_set: boolean | null; set_in_admin?: boolean | null };
  /** Whether this credential may activate it; null where the instance does not say. */
  may_activate?: boolean | null;
  /** Why part of it could not be read; the rest stands. */
  unavailable?: string;
}

const count = (value: unknown) => (typeof value === "number" ? value : null);

/**
 * The state of the solution a folder holds, from the instance: one lookup
 * and its readiness, which carries the latest test run. Never throws: a
 * solution that cannot be read says why.
 */
export async function solutionState(ctx: Context, ref: string): Promise<SolutionState> {
  let harness: Harness | undefined;
  try {
    harness = (await lookupHarness<Harness>(ctx, ref)).harness;
  } catch (error) {
    return { harness: null, unavailable: error instanceof Error ? error.message : String(error) };
  }
  if (!harness) {
    const unavailable = await hasFullSolutionVisibility(ctx)
      ? `This tenant has no solution "${ref}".`
      : `No accessible solution "${ref}" in this tenant. Check the tenant, the solution name or ID, and which solutions the API key may use.`;
    return { harness: null, unavailable };
  }
  const state: SolutionState = { harness: { id: harness.id, slug: harness.slug, name: harness.name, status: harness.status } };
  const route = await defaultRouteFor(ctx, harness);
  const current = route.current ? { id: route.current.id, slug: route.current.slug, name: route.current.name } : null;
  state.default_route = { is_default: route.isDefault, known: route.known, current };
  try {
    const readiness = await callStable<Readiness>(ctx, "GET", "/api/v1/harnesses/{harness_id}/readiness", "reading readiness", {
      params: { harness_id: [harness.id] },
    });
    state.ready_to_activate = typeof readiness.ready_to_activate === "boolean" ? readiness.ready_to_activate : null;
    Object.assign(state, previewRouteEffect(readiness));
    state.blockers = (readiness.blockers ?? []).map((b) => clip(String(b.label ?? b.key ?? b.detail ?? "?"), 80));
    const secrets = missingSecrets(readiness.blockers ?? []);
    const principal = await principalOf(await ctx.client());
    if (secrets.length) state.missing_secrets = { names: secrets, may_set: maySetSecrets(principal), set_in_admin: secretsInAdminOnly(principal) };
    const access = accessOf(principal);
    if (harness.status !== "active") state.may_activate = mayActivate(access);
    const defaultRefusal = withheldRefusal(access, `POST ${DEFAULT_ROUTE}`);
    if (defaultRefusal) state.default_route.change_refusal = defaultRefusal.message;
    if ("latest_test_run" in readiness) {
      const run = readiness.latest_test_run;
      const summary = run?.summary ?? {};
      state.latest_test_run = run
        ? {
            id: run.id ?? null,
            status: run.status ?? null,
            passed: count(summary.passed),
            failed: count(summary.failed),
            total: count(summary.total_cases) ?? count(summary.total),
            at: run.completed_at ?? run.created_at ?? null,
          }
        : null;
    }
  } catch (error) {
    state.unavailable = `readiness: ${error instanceof Error ? error.message : String(error)}`;
  }
  return state;
}

/** The lines `status` prints for a solution's state. */
export function solutionStateLines(state: SolutionState): Array<[string, unknown]> {
  if (!state.harness) return [["state", `not readable: ${state.unavailable ?? "unknown"}`]];
  // Readiness says whether a draft may activate; an active solution is past that gate (a recent instance sends null).
  const active = state.harness.status === "active";
  const ready =
    active
      ? undefined
      : state.ready_to_activate === true
        ? "ready to activate"
        : state.ready_to_activate === false
          ? `not ready to activate${state.blockers?.length ? ` (${list(state.blockers, 3)})` : ""}`
          : undefined;
  const lines: Array<[string, unknown]> = [["state", [state.harness.status, ready].filter(Boolean).join(", ")]];
  if (!active && "takes_default_route" in state) lines.push(["activation route", previewRouteText(state.harness, {
    takes_default_route: state.takes_default_route ?? null,
    takes_default_route_from: state.takes_default_route_from ?? null,
    takes_default_route_from_name: state.takes_default_route_from_name ?? null,
  })]);
  if (state.missing_secrets) lines.push(["secrets", missingSecretsLine(state.missing_secrets.names, state.missing_secrets.may_set, state.missing_secrets.set_in_admin ?? null)]);
  const route = state.default_route;
  if (route) lines.push(["default route", defaultRouteText(state.harness, route, state.may_activate ?? null)]);
  const run = state.latest_test_run;
  if (run === null) lines.push(["last test run", "none yet (`cavelon test run`)"]);
  else if (run) {
    const counts = run.total !== null ? `: ${run.passed ?? "?"} of ${run.total} passed${run.failed ? `, ${run.failed} failed` : ""}` : "";
    lines.push(["last test run", `${run.status ?? "?"}${counts}${run.at ? ` (${run.at})` : ""}${run.id ? `  ${run.id}` : ""}`]);
  } else if (!state.unavailable) lines.push(["last test run", "not published by this instance"]);
  if (state.unavailable) lines.push(["state error", state.unavailable]);
  return lines;
}

/** Whether the folder's solution answers the tenant's chat and widget, and if not, which one does and how to change it. */
function defaultRouteText(harness: { slug: string; name: string; status: string }, route: NonNullable<SolutionState["default_route"]>, may: boolean | null): string {
  if (route.is_default === null) return "unknown (this instance does not say which solution is the default)";
  if (route.is_default) return "yes: the tenant's chat and widget answer with it where a conversation names no solution";
  const owner = route.known ? `${route.current ? named(route.current) : "no solution"} answers the tenant's chat and widget` : "the current default is unknown";
  if (harness.status !== "active" && may === false) return `no: ${owner}; only an active solution can be the default, and to activate it ${ACTIVATOR}`;
  if (route.change_refusal) return `no: ${owner}. ${route.change_refusal}`;
  const how = harness.status === "active" ? cavelonCommand("harness", "default", harness.slug) : cavelonCommand("activate", "--harness", harness.slug, "--make-default");
  return `no: ${owner}; preview a change with ${how}`;
}

function checkLine(c: ReadinessCheck): string {
  return clip([c.label ?? c.key, c.message ?? c.detail].filter(Boolean).join(": "), 300);
}

/**
 * Every check the gate ran, with its result. An instance that publishes no
 * `checks` still names its blockers and warnings, so those stand in for it.
 */
function readinessChecks(readiness: Readiness): Array<{ key: string | null; label: string | null; state: string; detail: string | null }> {
  const fallback = [
    ...(readiness.blockers ?? []).map((c) => ({ ...c, state: c.state ?? "blocker" })),
    ...(readiness.warnings ?? []).map((c) => ({ ...c, state: c.state ?? "warning" })),
  ];
  return (readiness.checks ?? fallback).map((c) => ({
    key: c.key ?? null,
    label: c.label ?? null,
    state: c.state ?? "unknown",
    detail: c.detail ?? c.message ?? null,
  }));
}

/** The checks and warnings as lines, so a non-blocking warning is read, not only logged. */
function readinessText(checks: ReturnType<typeof readinessChecks>, warnings: string[]): string[] {
  const width = Math.max(0, ...checks.map((c) => c.state.length));
  return [
    ...(checks.length ? ["Readiness checks:", ...checks.map((c) => `  ${c.state.padEnd(width)}  ${checkLine(c)}`)] : []),
    ...(warnings.length ? ["Warnings:", ...warnings.map((w) => `  - ${w}`)] : []),
  ];
}

/**
 * After an activation: whether the solution is the tenant's default route,
 * and, with --make-default, the change of it, previewed until --confirm. Never
 * fails the activation: a default route that cannot be read is a warning.
 */
async function defaultRouteAfterActivation(
  ctx: Context,
  harness: Harness,
  input: Parameters<CommandSpec["run"]>[1],
  defaultRefusal: CavelonError | undefined,
  defaultConfirmed = false,
): Promise<{ data: Record<string, unknown>; lines: string[]; failed?: boolean; refusal?: CavelonError; exitCode?: ExitCodeValue }> {
  const make = boolOption(input, "make-default");
  const route = await defaultRouteFor(ctx, harness);
  const current = route.current ? { id: route.current.id, slug: route.current.slug, name: route.current.name } : null;
  if (route.isDefault) return { data: { default_route: { is_default: true, current } }, lines: [`${named(harness)} is the tenant's default route.`] };
  if (defaultRefusal) {
    return {
      data: { default_route: { is_default: route.isDefault, known: route.known, current, changed: false, error: defaultRefusal.toJSON() } },
      lines: [...(!route.known ? ["The tenant's current default route is unknown."] : []), defaultRefusal.message],
      ...(make && { exitCode: defaultRefusal.exitCode }),
      ...(make && route.isDefault === false && { refusal: defaultRefusal }),
    };
  }
  const commands = defaultCommands(harness.slug);
  // An activation whose preview named the default route too was confirmed with it, by one token.
  const gate =
    make && !defaultConfirmed
      ? await confirmation(ctx, input, "activate", { harness: harness.id, from: current?.id ?? null }, {
          person: { what: defaultChangeLine(harness, route), words: ["activate", "--harness", harness.slug, "--make-default", "--confirm"] },
        })
      : undefined;
  if (gate?.confirmed || (make && defaultConfirmed)) {
    try {
      await setDefaultRoute(ctx, harness.id);
    } catch (error) {
      // The activation stands; only the default route stayed as it was.
      const said = error instanceof Error ? error.message : String(error);
      const code = error instanceof CavelonError ? error.code : undefined;
      ctx.warn(`The default route was not changed: ${said}`);
      return {
        data: { default_route: { is_default: route.isDefault, changed: false, current, error: { code: code ?? null, message: said } } },
        lines: [`The default route stays ${current ? named(current) : "as it was"}: ${said}`],
        failed: true,
      };
    }
    return {
      data: { default_route: { is_default: true, changed: true, previous: current } },
      lines: [`Default route: ${named(harness)}${current ? ` (was ${named(current)})` : ""}.`],
    };
  }
  if (!route.known && !make) {
    return { data: { default_route: { is_default: route.isDefault, known: false, current } }, lines: ["The tenant's current default route is unknown."] };
  }
  if (gate) {
    const confirm = cavelonCommand("activate", "--harness", harness.slug, "--make-default", "--confirm");
    return {
      data: { default_route: { is_default: route.isDefault, known: route.known, current, preview: commands.preview, confirm: gate.confirm(confirm), ...gate.fields } },
      lines: [defaultChangeLine(harness, route), gate.where, ...(gate.mismatch ? [gate.mismatch] : []), `Show this to a person; with their yes: ${gate.confirm(confirm)}`],
      ...(gate.exitCode ? { exitCode: gate.exitCode } : {}),
    };
  }
  const lines = [
    `Not the default route: ${current ? `the tenant's chat and widget answer with ${named(current)}` : "the tenant has none"} where a conversation names no solution.`,
    `Ask the person whether ${named(harness)} should answer there; that changes live traffic. Preview: ${commands.preview}`,
  ];
  return { data: { default_route: { is_default: route.isDefault, known: route.known, current, preview: commands.preview, confirm: commands.confirm } }, lines };
}

/** What already answers to a solution once it is active: its channels and the active triggers that start its runs. */
interface Reach {
  /** The solution's channels, or null where the instance does not publish `channel_count`. */
  channels: number | null;
  /** The active triggers bound to it, or null where the instance does not let the token list them. */
  triggers: Array<{ id: string; slug: string; name: string; type: string }> | null;
}

async function reachOf(ctx: Context, harness: Harness & { channel_count?: number | null }): Promise<Reach> {
  let channels = typeof harness.channel_count === "number" ? harness.channel_count : null;
  if (channels === null) {
    // The single read may leave the count to the list; an unreadable or missing row still tells us nothing.
    const row = await listHarnesses<Harness>(ctx).then((list) => list.find((h) => h.id === harness.id)).catch(() => undefined);
    channels = typeof row?.channel_count === "number" ? row.channel_count : null;
  }
  type Trigger = { id: string; slug: string; name: string; trigger_type: string; harness_id?: string | null; is_active: boolean };
  const triggers = await callStable<Trigger[]>(ctx, "GET", "/api/v1/triggers", "listing triggers", { params: { harness_id: [harness.id] } })
    // An instance that ignores the filter lists every trigger; only this solution's active ones start its runs.
    .then((list) => list.filter((t) => t.harness_id === harness.id && t.is_active).map((t) => ({ id: t.id, slug: t.slug, name: t.name, type: t.trigger_type })))
    .catch(() => null);
  return { channels, triggers };
}

function reachText(harness: Harness, reach: Reach): string {
  const parts: string[] = [];
  if (reach.channels) parts.push(`${reach.channels} channel${reach.channels === 1 ? "" : "s"}`);
  if (reach.triggers?.length) parts.push(`the active trigger${reach.triggers.length === 1 ? "" : "s"} ${reach.triggers.map((t) => `${t.slug} (${t.type})`).join(", ")}`);
  const unknown = [
    ...(reach.channels === null ? ["whether a channel reaches it (no channel_count)"] : []),
    ...(reach.triggers === null ? ["which triggers start its runs (the trigger list could not be read)"] : []),
  ];
  const lines = [
    parts.length
      ? `${named(harness)} would go live for what reaches it: ${parts.join("; ")}.`
      : `${named(harness)} would go live.`,
  ];
  if (unknown.length) lines.push(`This instance does not say ${unknown.join(", or ")}, so the activation waits for a confirm.`);
  return lines.join("\n");
}

const ACTIVATE_ROUTE = "/api/v1/harnesses/{harness_id}/activate";

export const activate: CommandSpec = {
  name: "activate",
  summary: "Activate a solution through the readiness gate (never by force); says whether it is the tenant's default route.",
  description:
    "Only when every readiness check passes, and with a personal access token only when it was created with \"may activate\".\n" +
    "Activating without the evidence stays a person's decision in the Admin.\n" +
    "A solution that a channel or an active trigger reaches goes live for them at once, so its activation previews first\n" +
    "and only the person's --confirm activates it. Activation that takes the default chat and widget route also needs their\n" +
    "yes, including assigning an unassigned route. Unknown reach or route effects need their confirmation too. A solution\n" +
    "nothing reaches activates without --confirm only when readiness explicitly says takes_default_route=false.\n" +
    "Readiness previews the route effect without reserving state; the activation result reports what actually happened.\n" +
    "Afterwards it says whether the solution is the tenant's default route (the one the tenant's chat and widget answer with\n" +
    "where no solution is named). --make-default previews making it the default; with --confirm as well, it changes it. That\n" +
    "changes live traffic: show the preview to a person and confirm only with their yes. `cavelon harness default` does the\n" +
    "same for an active solution.\n" +
    PERSON_CONFIRMS_HELP,
  readOnly: false,
  idempotent: true,
  mcpTool: "activate",
  operationModes: {
    "draft activation": [`POST ${ACTIVATE_ROUTE}`],
    "default route change": [`POST ${DEFAULT_ROUTE}`],
  },
  options: {
    harness: HARNESS_OPTION,
    env: ENV_OPTION,
    "make-default": { type: "boolean", description: "Also make it the tenant's default route: previews the change; with --confirm, makes it." },
    confirm: {
      type: "boolean",
      mcpToken: true,
      description: "With --make-default: the person's yes to change the default route; otherwise, to activate when reach or the activation's route effect is true or unknown.",
    },
  },
  examples: [
    "cavelon activate",
    "cavelon activate --confirm",
    "cavelon activate --make-default",
    "cavelon activate --make-default --confirm",
    "cavelon activate --make-default --confirm <token>",
  ],
  async run(ctx, input) {
    const session = await ctx.session();
    const { ref, source } = harnessRef(session, input);
    if (!ref) throw usageError("Which solution?", "Pass --harness <name or slug> (`cavelon harness list` shows them), or set harness in cavelon.yaml or the env file.");
    const make = boolOption(input, "make-default");
    // Refused before the activation, so a refused confirm never leaves half of the call done.
    if (ctx.mode === "mcp" && input.options.confirm === true) throw confirmTokenRequired("activate");
    const driven = drivenByAgent(ctx);
    if (driven?.by === "agent" && input.options.confirm === true) {
      throw shellTokenRequired(cavelonCommand("activate", "--harness", ref, ...(make ? ["--make-default"] : [])));
    }
    const client = await ctx.client();
    const principal = await readPrincipal(client);
    const access = accessOf(principal);
    const defaultRefusal = withheldRefusal(access, `POST ${DEFAULT_ROUTE}`);
    const harness = await findHarness(ctx, ref, source);
    if (harness.status === "active") {
      const route = await defaultRouteAfterActivation(ctx, harness, input, defaultRefusal);
      if (route.refusal) throw route.refusal;
      return {
        data: { activated: false, already_active: true, harness, ...route.data },
        text: [`${harness.name} (${harness.slug}) is already active.`, ...route.lines].join("\n"),
        ...(route.failed ? { exitCode: ExitCode.failure } : route.exitCode ? { exitCode: route.exitCode } : {}),
      };
    }
    const withheld = withheldRefusal(access, `POST ${ACTIVATE_ROUTE}`);
    if (withheld) throw withheld;
    if (principal?.kind === "personal_access_token" && principal.token && !principal.token.may_activate) {
      throw new CavelonError(ExitCode.unauthorized, {
        code: "token_activation_refused",
        message: `The personal access token "${principal.token.name}" was not created with "may activate", so it cannot activate solutions.`,
        hint: "A person activates the solution in the Admin, or creates a token with \"may activate\" on /account/access-tokens.",
      });
    }
    const readiness = await callStable<Readiness>(ctx, "GET", "/api/v1/harnesses/{harness_id}/readiness", "reading readiness", {
      params: { harness_id: [harness.id] },
    });
    const checks = readinessChecks(readiness);
    const warnings = (readiness.warnings ?? []).map(checkLine);
    const routeEffect = previewRouteEffect(readiness);
    if (!readiness.ready_to_activate) {
      const blockers = readiness.blockers ?? [];
      // A Masterloop parent activated before its iteration solution.
      const pair = pairOrderHint(await catalogFor(ctx, false), blockers.flatMap((b) => [b.message ?? undefined, b.detail ?? undefined]));
      // A secret the package declares is a person's to set, and with a role that may not, someone else's.
      const secrets = missingSecrets(blockers);
      const maySet = maySetSecrets(principal);
      const secretsLine = secrets.length ? missingSecretsLine(secrets, maySet, secretsInAdminOnly(principal)) : undefined;
      return {
        data: {
          activated: false,
          harness,
          checks,
          warnings,
          readiness,
          ...routeEffect,
          ...(pair ? { hint: pair.hint } : {}),
          ...(secrets.length ? { missing_secrets: { names: secrets, may_set: maySet, next: secretsLine } } : {}),
        },
        text: [
          `${harness.name} (${harness.slug}) is not ready to activate:`,
          ...blockers.map((b) => `  - ${checkLine(b)}`),
          ...readinessText(checks, warnings),
          previewRouteText(harness, routeEffect),
          ...(pair ? [`hint: ${pair.hint}`] : []),
          ...(secretsLine ? [secretsLine] : []),
          "Resolve these (often: a passing test run), then activate again. Forcing past the gate is a person's decision in the Admin.",
        ].join("\n"),
        exitCode: ExitCode.validation,
      };
    }
    const reach = await reachOf(ctx, harness);
    const activationNeedsPerson = Boolean(reach.channels) || Boolean(reach.triggers?.length) || reach.channels === null || reach.triggers === null || routeEffect.takes_default_route !== false;
    const route = make && (activationNeedsPerson || defaultRefusal) ? await defaultRouteFor(ctx, harness) : undefined;
    // Activation can itself take the default. Refuse the combined plan only when a separate POST is known to be necessary.
    if (make && defaultRefusal && routeEffect.takes_default_route === false && route?.isDefault === false) throw defaultRefusal;
    const partialWarning = make && defaultRefusal && route?.isDefault !== true
      ? `This solution may become active without becoming the default. If a separate default change is needed, this credential cannot send it. ${defaultRefusal.message}`
      : undefined;
    let defaultConfirmed = false;
    if (activationNeedsPerson || partialWarning) {
      // With --make-default, one preview and one token cover the activation and the default route.
      const routeLine: string[] = [];
      if (partialWarning) {
        routeLine.push(partialWarning);
      } else if (route && route.current?.id !== harness.id && !defaultRefusal) {
        routeLine.push(defaultChangeLine(harness, route));
      }
      const change = {
        harness: harness.id,
        activate: true,
        channels: reach.channels,
        triggers: reach.triggers?.map((t) => t.id) ?? null,
        ...routeEffect,
        ...(make ? { make_default: true, from: route?.current?.id ?? null } : {}),
        ...(partialWarning && { may_activate_without_default: true }),
      };
      const words = ["activate", "--harness", harness.slug, ...(make ? ["--make-default"] : []), "--confirm"];
      const gate = await confirmation(ctx, input, "activate", change, {
        person: {
          what: [reachText(harness, reach), previewRouteText(harness, routeEffect), ...routeLine].join("\n"),
          words,
        },
      });
      if (!gate.confirmed) {
        const confirm = gate.confirm(cavelonCommand(...words));
        return {
          data: {
            activated: false,
            would: "activate",
            harness,
            reach: { channels: reach.channels, triggers: reach.triggers },
            checks,
            warnings: partialWarning ? [...warnings, partialWarning] : warnings,
            readiness,
            ...routeEffect,
            ...(make ? { default_route: { is_default: route?.isDefault ?? null, current: route?.current ? { id: route.current.id, slug: route.current.slug, name: route.current.name } : null, known: route?.known ?? false, ...(defaultRefusal && { change_refusal: defaultRefusal.message }) } } : {}),
            confirm,
            ...gate.fields,
          },
          text: [
            reachText(harness, reach),
            previewRouteText(harness, routeEffect),
            ...routeLine,
            ...readinessText(checks, warnings),
            gate.where,
            ...(gate.mismatch ? [gate.mismatch] : []),
            `Nothing was activated. Show this to a person; with their yes: ${confirm}`,
          ].join("\n"),
          ...(gate.exitCode ? { exitCode: gate.exitCode } : {}),
        };
      }
      defaultConfirmed = make;
    }
    const activated = await callStable<ActivationResponse>(ctx, "POST", ACTIVATE_ROUTE, "activating solutions", {
      params: { harness_id: [harness.id] },
      body: { force: false },
    });
    const actualEffect = actualRouteEffect(activated);
    // A reported takeover establishes ownership even if the activation response omits is_default.
    const routeTarget = actualEffect.took_default_route === true && activated.is_default === undefined ? { ...activated, is_default: true } : activated;
    const finalRoute = await defaultRouteAfterActivation(ctx, routeTarget, input, defaultRefusal, defaultConfirmed);
    return {
      data: { activated: true, harness: activated, reach, checks, warnings, readiness, ...routeEffect, ...actualEffect, ...finalRoute.data },
      text: [`Activated ${activated.name} (${activated.slug}); status ${activated.status}.`, activationRouteText(activated, actualEffect.took_default_route, actualEffect.took_default_route_from, actualEffect.took_default_route_from_name, true), ...readinessText(checks, warnings), ...finalRoute.lines].join("\n"),
      ...(ctx.changePreview ? { previewAfterWrite: "Default route preview — the route change was not saved." } : {}),
      // Activated, but the default route the person asked for did not change.
      ...(finalRoute.failed ? { exitCode: ExitCode.failure } : finalRoute.exitCode ? { exitCode: finalRoute.exitCode } : {}),
    };
  },
};
