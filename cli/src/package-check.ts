import { isJsonNumber } from "./integer-json.js";
import { validationNumbers } from "./validation-numbers.js";
import { certificateReferences } from "./client-certificates.js";
import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";
import { BRANCH_WIDTH_KEY, branchConcurrency, offText } from "./branches.js";
import type { CatalogEntry, ErrorCatalog, PackageSchema } from "./contracts.js";
import type { PublishedLimits } from "./limits.js";
import type { TenantInventory } from "./commands/inventory.js";
import { checkQueryTools, QUERY_CHANGED_CODE, QUERY_FIELDS_IGNORED_CODE, type QueryBaseline, type QueryConnection } from "./database-queries.js";
import { targetSolutionSkips, locate, schemaSections, tenantWideSections, type Finding, type PackageOnDisk } from "./package-files.js";
import { MANIFEST_SECTION, PERSONA_SECTION, nodeConfigFields, sectionFields } from "./package-format.js";
import { kitErrorEntry } from "./kit-codes.js";
import { isUuid } from "./session.js";
import { checkWorkflowQueries } from "./workflow-queries.js";
import { checkEdges, checkTriggerStarts, OPEN_ENDPOINT } from "./graph-references.js";
import { checkWritePaths } from "./database-write-paths.js";
import { ATTACHED_DOCUMENTS_CODES, checkAttachedDocuments, inAttachedDocuments } from "./attached-documents.js";
import {
  checkManagedFields,
  hasManagedFields,
  packageToSend,
  kindedList,
  managedKindSelection,
  MANAGED_KINDS_LEFT_OUT_CODE,
  MANAGED_KINDS_UNSUPPORTED_CODE,
  MANAGED_SETTING_UNKNOWN_CODE,
  UNMANAGED_SET_CODE,
  type ManagedFields,
} from "./managed-fields.js";
import { cavelonCommand, fill, folderCommand, printMode } from "./printed.js";
import {
  branches,
  checkModels,
  checkReferences,
  checkUnknownFields,
  closest,
  DUPLICATE_CODE,
  FIELD_UNKNOWN_CODE,
  MODEL_UNKNOWN_CODE,
  REFERENCE_MISSING_CODE,
  REFERENCE_UNKNOWN_CODE,
  KNOWLEDGE_TOOL_KEYS,
} from "./package-references.js";

/**
 * The offline check behind `cavelon validate`: the package files against the
 * instance's published package schema, with every finding under a stable
 * code that `cavelon explain` looks up in the instance's error catalog. It is
 * a convenience; the import preview checks everything again on the server.
 */

export const SCHEMA_CODE = "package_schema_invalid";
/** Model Registry rows: an endpoint limit needs the endpoint. */
const ENDPOINT_LIMIT_CODE = "model_endpoint_limit_without_base_url";
const ENDPOINT_LIMIT_NOT_CARRIED = "model_endpoint_limit_not_in_package_schema";
const REGISTRY_SECTION = "model_registry";
const ENDPOINT_LIMIT_FIELD = "max_concurrent_requests";
const PACKAGE_DOCS = "/docs/reference/api-endpoints";
/** What a package carries and how its import resolves it: where a duplicate key or an ignored field matters. */
const IMPORT_DOCS = "/docs/concepts/harnesses#import-export-and-backup";
/** Branch concurrency: a node's width above the platform's, and branches that run in sequence. */
const BRANCH_WIDTH_CODE = "branch_width_capped";
const BRANCHES_SEQUENTIAL_CODE = "branches_run_in_sequence";
const BRANCH_DOCS = "/docs/concepts/capacity-and-concurrency#branch-concurrency";
/** Knowledge bases an agent is given without a tool that searches or lists them. */
const KB_WITHOUT_SEARCH_CODE = "knowledge_base_without_search_tool";
const SEARCH_DOCS = "/docs/reference/builtin-tools#binding-knowledge-bases-to-search_documents";
/** The built-in tool the check suggests: the search; `list_documents` reaches a knowledge base too. */
const SEARCH_TOOL = "search_documents";
const LIST_TOOL = "list_documents";

/** A knowledge base that accepts email attachments, and who may read what it files. */
const KB_FILING_CODE = "kb_filing_access_invalid";
const KB_FILING_TARGET_CLOSED = "kb_filing_target_closed";
const KB_FILING_DOCS = "/docs/concepts/agent-graph#what-a-solutions-package-may-change";
const KB_READERS = "kb_readers";

/** A persona that shows a greeting or a fallback whose text is empty. */
const PERSONA_MESSAGE_CODE = "persona_message_empty";
const PERSONA_DOCS = "/docs/concepts/personas";
/** Each persona switch and the text it shows; checked only where the instance's schema has both fields. */
const PERSONA_MESSAGES = [
  { switch: "greeting_enabled", text: "greeting_message", what: "greeting", when: "when a conversation starts" },
  { switch: "fallback_message_enabled", text: "fallback_message", what: "fallback message", when: "when the assistant has no answer" },
];

/** cavelon.yaml's solution and the one the package's harnesses (or an entry's harness_slug) name differ. */
const SOLUTION_MISMATCH_CODE = "solution_slug_mismatch";

/** A solution's folder holds a section the whole tenant shares (tenant_settings, model_registry, …). */
const TENANT_WIDE_CODE = "tenant_wide_section";

/** A test step's criterion with a `type`, on an instance whose schema does not describe a step's criteria. */
const ASSERTION_UNCHECKED_CODE = "test_assertion_unchecked";
const TESTING_DOCS = "/docs/concepts/regression-testing";

/** Where the kit documents cavelon.yaml's unmanaged and managed_kinds. */
const MANAGED_DOCS = "https://github.com/goodguys-gmbh/cavelon-dev-kit/blob/main/docs/concepts.md#fields-the-folder-does-not-manage";

/** The instance's page on database connections and query tools that a tenant's credential reads. */
const DATABASE_DOCS = "/docs/administration/database-connectors";

/**
 * The codes `validate` reports itself. The instance's catalog wins where it
 * lists the same code; these explain the rest without a round trip.
 */
export const KIT_CODES: CatalogEntry[] = [
  {
    code: "private_target_refused", area: "database_connector",
    message: "The instance refused a platform operator's private database target.",
    hint: "Read detail.reason: invalid_range means an invalid CIDR; too_wide means a range above the allowed size; contains_local_interface means the range includes the instance's own interface; platform_network or platform_service means it reaches platform infrastructure; overlaps_another_tenant means another tenant owns an overlapping range. A Platform Owner reviews the range in the Admin in Platform mode. A tenant token never adds or removes these targets.",
    docs: DATABASE_DOCS,
  },
  {
    code: SCHEMA_CODE,
    area: "package",
    message: "A package file does not match the instance's package schema.",
    hint: "Fix the field the finding names (file, line and path); copy the shape of a similar entry from `cavelon pull`.",
    docs: PACKAGE_DOCS,
  },
  {
    code: "tool_description_replaced",
    area: "package",
    message: "A local description replaces the standard prepared tool description and misses future updates.",
    hint: "Keep description_replacement for exceptions. Prefer description_addition to extend the standard text.",
    docs: "/docs/concepts/kb-orders",
  },
  {
    code: "package_section_unknown",
    area: "package",
    message: "A file in package/ holds a section this instance's package schema does not have.",
    hint: "Check the file name for a typo; a section from a newer instance is kept and sent, and this instance ignores it.",
    docs: PACKAGE_DOCS,
  },
  {
    code: "package_file_invalid",
    area: "package",
    message: "A package file is not valid YAML or JSON, or is a link to a file outside the solution or to none.",
    hint: "Fix the syntax at the line the finding names.",
    docs: PACKAGE_DOCS,
  },
  {
    code: ENDPOINT_LIMIT_CODE,
    area: "package",
    message: "A Model Registry row sets max_concurrent_requests without a base_url.",
    hint:
      "The limit belongs to a self-hosted endpoint: add the row's base_url, or remove max_concurrent_requests (empty means no limit). " +
      "In a solution's folder, apply sends model_registry only with --include-tenant-wide, for the whole tenant; `cavelon models set-limit` changes one row's limit without a package.",
    docs: PACKAGE_DOCS,
  },
  {
    code: ENDPOINT_LIMIT_NOT_CARRIED,
    area: "package",
    message: "This instance's package format does not carry max_concurrent_requests on Model Registry rows.",
    hint:
      "The import ignores it. Set it on the row in the Admin's model form, or with `cavelon models set-limit` (PATCH /api/v1/model-registry/{model_registry_id}). " +
      "In a solution's folder, apply sends model_registry only with --include-tenant-wide, for the whole tenant.",
    docs: PACKAGE_DOCS,
  },
  {
    code: BRANCH_WIDTH_CODE,
    area: "package",
    message: "A fan-out or Map loop sets max_concurrency above the branch width this instance publishes; it runs at the width.",
    hint: "Nothing fails: the node runs at most the published width at once. Lower max_concurrency to the width, or ask the operator to raise ORCHESTRATION_MAX_BRANCH_CONCURRENCY. `cavelon limits --key orchestration_max_branch_concurrency` shows it.",
    docs: BRANCH_DOCS,
  },
  {
    code: BRANCHES_SEQUENTIAL_CODE,
    area: "package",
    message: "This tenant runs fan-outs and Map loops in sequence: a switch for concurrent branches is off.",
    hint: "The result is the same, only slower. `cavelon limits --key orchestration_parallel_branches` names the switch that is off and who turns it on.",
    docs: BRANCH_DOCS,
  },
  {
    code: KB_WITHOUT_SEARCH_CODE,
    area: "package",
    message: "An agent is given knowledge bases, but no tool that searches or lists them reaches it, so it cannot read them.",
    hint:
      `A knowledge base reaches an agent only through a built-in document tool: add \`- tool_slug: ${SEARCH_TOOL}\` (or ${LIST_TOOL}, with read_document to read ` +
      "what it lists) to the tool_assignments of the skill that names the knowledge base, or of the agent. `cavelon docs get reference/builtin-tools` shows the binding.",
    docs: SEARCH_DOCS,
  },
  {
    code: KB_FILING_CODE,
    area: "package",
    message:
      "A knowledge base that accepts email attachments needs at least one default_acl_groups entry, or filing_access " +
      "'kb_readers' so every reader of it may read them; with 'kb_readers' it names no default_acl_groups.",
    hint:
      "Name the group that reads the filed attachments in default_acl_groups, or set filing_access: kb_readers and leave " +
      "default_acl_groups empty. The import preview blocks the knowledge base until then.",
    docs: KB_FILING_DOCS,
  },
  {
    code: KB_FILING_TARGET_CLOSED,
    area: "package",
    message: "A Save Document step names a knowledge base whose package settings disable promotion of documents generated or uploaded in the run.",
    hint: "Check the effective settings in the apply preview. If run uploads should go to this base, enable accepts_email_attachments and configure its readers, or choose another filing target.",
    docs: KB_FILING_DOCS,
  },
  {
    code: ASSERTION_UNCHECKED_CODE,
    area: "package",
    message: "A test step has assertions (criteria with a type), and this instance's package schema does not describe a step's criteria, so validate cannot check them.",
    hint:
      "An instance that knows the type checks the assertion in code; one that does not grades it as a judge criterion. " +
      "`cavelon docs get concepts/regression-testing` says which types this instance knows; a newer instance publishes them in its package schema.",
    docs: TESTING_DOCS,
  },
  {
    code: PERSONA_MESSAGE_CODE,
    area: "package",
    message: "The persona turns a greeting or a fallback message on, but its text is empty.",
    hint:
      "Write the text in persona.yaml (greeting_message, fallback_message) in the language the assistant answers in, or set " +
      "greeting_enabled / fallback_message_enabled to false. The persona says who the assistant is for every agent of the solution.",
    docs: PERSONA_DOCS,
  },
  {
    code: DUPLICATE_CODE,
    area: "package",
    message: "Two entries of one section have the same key (slug, or name for a knowledge base).",
    hint: "Rename or remove one of them: the import keeps only one entry per key.",
    docs: IMPORT_DOCS,
  },
  {
    code: OPEN_ENDPOINT,
    area: "package",
    message: "An active edge names an endpoint the package cannot resolve by kind, slug and solution.",
    hint: "Check both node references and harness_slug. Review the target export in the apply preview. The import may skip unresolved edges.",
    docs: IMPORT_DOCS,
  },
  {
    code: "masterloop_sandbox_binding",
    area: "package",
    message: "A portable Masterloop names a Sandbox without its declared runtime token.",
    hint: "Declare a sandbox key in runtime_requirements.items and use the matching token, for example {{runtime:sandbox-1}}.",
    docs: IMPORT_DOCS,
  },
  {
    code: "masterloop_iteration_binding",
    area: "package",
    message: "The Masterloop iteration target needs a portable harness reference.",
    hint: "Declare a harness key in runtime_requirements.items, use its {{runtime:harness-1}} form in the node and bind the target UUID in env/<name>.yaml.",
    docs: IMPORT_DOCS,
  },
  {
    code: "graph_trigger_invalid",
    area: "package",
    message: "An active Trigger Start has no selection or names an unknown trigger.",
    hint: "Set config.trigger_slug to a trigger of this solution or add the trigger to registry_entities.triggers.",
    docs: IMPORT_DOCS,
  },
  {
    code: "graph_trigger_duplicate",
    area: "package",
    message: "Two active Trigger Starts in one solution select the same trigger.",
    hint: "Keep one active start for that trigger or select a different trigger.",
    docs: IMPORT_DOCS,
  },
  {
    code: "graph_trigger_unchecked",
    area: "package",
    message: "The trigger binding needs verification on the server. Channel triggers stay on the instance.",
    hint: "Review the apply preview for conflicts across solutions. Check channel bindings on the target.",
    docs: IMPORT_DOCS,
  },
  {
    code: REFERENCE_MISSING_CODE,
    area: "package",
    message: "A handoff lacks a target agent in its solution, or a test assertion (answered_by, handoff_to) names an agent outside the package.",
    hint: "Fix the to_agent_slug or the assertion's value (the finding suggests the closest slug), or add the agent to package/agents.yaml.",
    docs: PACKAGE_DOCS,
  },
  {
    code: REFERENCE_UNKNOWN_CODE,
    area: "package",
    message: "A skill, tool, knowledge base or solution is named (by an agent, a skill or a test step's assertion) that is neither in the package nor among what the tenant held at the last pull.",
    hint:
      "Fix the name (the finding suggests the closest one), or add the entry to the package. The import preview blocks a reference it cannot resolve, " +
      "so validate --strict fails on it. If it was created on the instance since, `cavelon pull` refreshes the list in .cavelon/inventory.json.",
    docs: PACKAGE_DOCS,
  },
  {
    code: FIELD_UNKNOWN_CODE,
    area: "package",
    message: "A package file sets a field this instance's package schema does not have; the import ignores it.",
    hint: "Check the field name for a typo (the finding suggests the closest field); a field from a newer instance is ignored by this one.",
    docs: IMPORT_DOCS,
  },
  {
    code: MODEL_UNKNOWN_CODE,
    area: "package",
    message: "An agent's llm_model is not in the tenant's model list as the kit last read it.",
    hint:
      "Fix the model id (the finding suggests the closest one), or register the model: the import preview blocks a model the tenant does not have. " +
      "`cavelon models list` shows the tenant's models and refreshes the list validate checks against.",
    docs: PACKAGE_DOCS,
  },
  {
    code: SOLUTION_MISMATCH_CODE,
    area: "package",
    message: "The package names another solution than cavelon.yaml: harnesses.yaml's slug, or an entry's harness_slug.",
    hint:
      "After copying a solution under another name, change the slug in package/harnesses.yaml and every harness_slug to the one cavelon.yaml names " +
      "(or set harness in cavelon.yaml to the package's); the import otherwise works on the solution the package names.",
    docs: PACKAGE_DOCS,
  },
  {
    code: TENANT_WIDE_CODE,
    area: "package",
    message: "A solution's folder holds a section the whole tenant shares, such as tenant_settings or model_registry.",
    hint:
      "`cavelon apply` leaves it out of the solution's import; `cavelon apply --include-tenant-wide` sends it, and then every solution of the tenant sees the change. " +
      "Remove the file unless that is meant. An instance that does not publish include_tenant_wide imports it with every apply. " +
      "kb_orders is different: the instance does not apply it in an import into one solution, also not with --include-tenant-wide, so a solution's apply leaves it out; " +
      "an import without a target solution applies it (a folder without a solution, or a full-configuration package).",
    docs: PACKAGE_DOCS,
  },
  {
    code: QUERY_CHANGED_CODE,
    area: "package",
    message:
      "A database query tool's query (database_query), name or description differs from the last pull or apply, or the tool is new. Creating or changing it needs database_connectors.manage and the person's approval.",
    hint:
      "Preview with `cavelon apply`: a personal access token holding database_connectors.manage (the tenant Owner or a superadmin in Tenant mode) may import it after the person approves. " +
      "Over MCP the client asks the person; from an agent's shell the person runs the preview's confirm command in their own terminal. A credential without that permission gets database_query_needs_superadmin; its published hint names who this instance permits. " +
      "To apply the rest first, leave the query as the instance holds it: restore the tool's entry as the last pull wrote it, or remove its database_query block (a query tool without one keeps the instance's query, name and description). " +
      "Rename the tool for one agent with the assignment's config_overrides instead: an override of name, description or max_calls is no query change.",
    docs: DATABASE_DOCS,
  },
  {
    code: QUERY_FIELDS_IGNORED_CODE,
    area: "package",
    message: "A database query tool's params_json_schema or default_config differs from the last pull or apply; the instance derives both from the query and ignores the package's.",
    hint: "Change the query's parameters instead (database_query.parameters), or put the field back as pulled.",
    docs: DATABASE_DOCS,
  },
  {
    code: UNMANAGED_SET_CODE,
    area: "package",
    message: "A package file sets a field that cavelon.yaml lists under unmanaged: apply leaves it out, so the instance keeps its own value.",
    hint:
      "Remove the field from the package file, or take its pointer out of unmanaged in cavelon.yaml when the folder should manage it again. " +
      "`cavelon pull` does not write an unmanaged field.",
    docs: MANAGED_DOCS,
  },
  {
    code: MANAGED_SETTING_UNKNOWN_CODE,
    area: "package",
    message: "cavelon.yaml's unmanaged or managed_kinds names a field or a kind this instance's package schema does not have.",
    hint: "Check the pointer and the kinds for a typo; `cavelon schema persona` lists the persona's fields. A field inside a list cannot be named.",
    docs: MANAGED_DOCS,
  },
  {
    code: MANAGED_KINDS_LEFT_OUT_CODE,
    area: "package",
    message: "A list entry is of a kind that cavelon.yaml's managed_kinds does not list: apply leaves it out, and the instance keeps its own entries of that kind.",
    hint: "Add the kind to managed_kinds in cavelon.yaml when the folder should manage it, or remove the entry from the package file.",
    docs: MANAGED_DOCS,
  },
  {
    code: MANAGED_KINDS_UNSUPPORTED_CODE,
    area: "package",
    message: "This instance cannot import only some kinds of a list, so apply leaves the list out to keep the entries of the kinds the folder does not manage.",
    hint:
      "The instance keeps the whole list as it is. To send the list anyway, replacing every kind, remove its entry from managed_kinds in cavelon.yaml; " +
      "an instance that publishes <list>_kinds in its package schema imports only the managed kinds.",
    docs: MANAGED_DOCS,
  },
  {
    code: "package_file_duplicate",
    area: "package",
    message: "One section is in two files.",
    hint: "Keep one of them: package/<section>.yaml, or the section's own folder from cavelon.yaml's layout.",
    docs: PACKAGE_DOCS,
  },
  ...ATTACHED_DOCUMENTS_CODES,
];

/**
 * The entry that explains a finding of `validate`: the instance's rule codes
 * first, then the kit's own, then its API error codes. An API error's hint
 * speaks of the response (`detail.errors`); validate's finding names a file
 * and a line, which the kit's hint is written for.
 */
function findingEntry(catalog: ErrorCatalog | null | undefined, code: string): CatalogEntry | undefined {
  return catalog?.rule_codes?.find((e) => e.code === code) ?? KIT_CODES.find((e) => e.code === code) ?? catalog?.api_error_codes?.find((e) => e.code === code);
}

/**
 * One catalog entry by code: the instance's rule codes, its API error codes,
 * then the kit's own: `validate`'s codes ("kit"), and the errors the CLI
 * raises itself ("cli").
 */
export function catalogEntry(catalog: ErrorCatalog | null | undefined, code: string): (CatalogEntry & { kind: "rule" | "api" | "kit" | "cli" }) | undefined {
  const rule = catalog?.rule_codes?.find((e) => e.code === code);
  if (rule) return { ...rule, kind: "rule" };
  const api = catalog?.api_error_codes?.find((e) => e.code === code);
  if (api) return { ...api, kind: "api" };
  const kit = KIT_CODES.find((e) => e.code === code);
  if (kit) return { ...kit, kind: "kit" };
  const cli = kitErrorEntry(code);
  return cli ? { ...cli, kind: "cli" } : undefined;
}

/** The package format version the manifest names. */
export function packageVersionOf(pkg: Record<string, unknown>): string | undefined {
  const manifest = pkg.manifest;
  if (!manifest || typeof manifest !== "object") return undefined;
  const version = (manifest as Record<string, unknown>).package_version;
  return typeof version === "string" ? version : undefined;
}

/**
 * A copy of a schema whose `discriminator`s keep only their property name:
 * ajv then checks a tagged union (an engagement rule by `kind`) against the
 * one branch its tag names, reading each branch's constant, and does not
 * take an OpenAPI `mapping`.
 */
function withPlainDiscriminators(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withPlainDiscriminators);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    const name = key === "discriminator" ? (inner as Record<string, unknown> | null)?.propertyName : undefined;
    out[key] = typeof name === "string" ? { propertyName: name } : withPlainDiscriminators(inner);
  }
  return out;
}

function compile(schema: PackageSchema) {
  // The schema's own $id is a path on the instance; ajv needs none to check.
  const { $id: _id, $schema: _schema, ...body } = schema;
  const options = { strict: false, allErrors: true, verbose: true, validateSchema: false, validateFormats: false } as const;
  try {
    return new Ajv2020({ ...options, discriminator: true }).compile(withPlainDiscriminators(body) as Record<string, unknown>);
  } catch {
    // A discriminator ajv cannot follow (a branch without the tag as a constant): every branch is checked, as before.
    return new Ajv2020(options).compile(body);
  }
}

/**
 * The errors worth showing. Where a value matches no branch of an
 * `anyOf`/`oneOf` (a step's criteria are a text, a judge criterion or one of
 * several assertions by `type`), only the errors of the branch it comes
 * closest to: a branch of another JSON type, or one whose `const` or `enum`
 * on a field of the value (its `type`) does not match, is far; otherwise the
 * fewer errors, the closer. Ajv reports an inner choice before the one around
 * it, so inner choices are made first and an outer one counts what is left of
 * them. An error inside a `$ref`'d branch carries the referenced definition's
 * path, which is how it is told to that branch; `verbose` errors carry the
 * choice's branches.
 */
function closestBranchErrors(errors: ErrorObject[]): ErrorObject[] {
  const dropped = new Set<ErrorObject>();
  // The schema path an error counts under once an inner choice kept it: that choice's own.
  const countedAt = new Map<ErrorObject, string>();
  const pathOf = (e: ErrorObject) => countedAt.get(e) ?? e.schemaPath;
  const isChoice = (e: ErrorObject) => e.keyword === "anyOf" || e.keyword === "oneOf";
  errors.forEach((choice, index) => {
    if (!isChoice(choice)) return;
    const list = choice.schema;
    if (!Array.isArray(list)) return;
    const prefixes = list.map((branch, i) => {
      const ref = branch && typeof branch === "object" ? (branch as Record<string, unknown>).$ref : undefined;
        return [`${choice.schemaPath}/${i}/`, ...(typeof ref === "string" && ref.startsWith("#/") ? [`${ref}/`] : [])];
    });
    const here = choice.instancePath;
    const byBranch = new Map<number, ErrorObject[]>();
    for (const error of errors.slice(0, index)) {
      if (dropped.has(error) || isChoice(error)) continue;
      if (error.instancePath !== here && !error.instancePath.startsWith(`${here}/`)) continue;
      const branch = prefixes.findIndex((list) => list.some((prefix) => pathOf(error).startsWith(prefix)));
      if (branch >= 0) byBranch.set(branch, [...(byBranch.get(branch) ?? []), error]);
    }
    const distance = (list: ErrorObject[]) =>
      list.reduce((sum, e) => {
        if (e.keyword === "type" && e.instancePath === here) return sum + 1000;
        const field = e.instancePath.startsWith(`${here}/`) && !e.instancePath.slice(here.length + 1).includes("/");
        return sum + ((e.keyword === "const" || e.keyword === "enum") && field ? 100 : 1);
      }, 0);
    // An error at or below this value that no branch's path claims comes from a branch behind a further $ref, or
    // from a tagged union checked against its tag's branch only: it counts as a branch of its own. It is never
    // dropped, as it may belong to the branch that wins, but it can outrank a branch that refuses more (`null`
    // beside a list, a judge criterion beside an assertion).
    const claimed = new Set([...byBranch.values()].flat());
    const unclaimed = errors.slice(0, index).filter(
      (e) => !dropped.has(e) && !isChoice(e) && !claimed.has(e) && (e.instancePath === here || e.instancePath.startsWith(`${here}/`)),
    );
    if (unclaimed.length) byBranch.set(-1, unclaimed);
    const ranked = [...byBranch.entries()].map(([branch, list]) => ({ branch, list, distance: distance(list) })).sort((a, b) => a.distance - b.distance);
    if (ranked.length < 2) return;
    // A tagged list can split its errors between the list and a referenced
    // item. Even on a tie, a different JSON type cannot explain those errors.
    if (ranked[0]!.distance === ranked[1]!.distance) {
      for (const other of ranked) {
        if (other.branch !== -1 && other.distance > ranked[0]!.distance && other.list.every(e => e.keyword === "type" && e.instancePath === here)) {
          for (const error of other.list) dropped.add(error);
        }
      }
      return;
    }
    for (const other of ranked.slice(1)) if (other.branch !== -1) for (const error of other.list) dropped.add(error);
    for (const error of ranked[0]!.list) countedAt.set(error, pathOf(choice));
  });
  return errors.filter((e) => !dropped.has(e));
}

function describe(error: ErrorObject): { pointer: string; message: string } {
  const params = error.params as Record<string, unknown>;
  if (error.keyword === "additionalProperties") {
    return { pointer: error.instancePath, message: `field "${String(params.additionalProperty)}" is not allowed here` };
  }
  if (error.keyword === "required") {
    return { pointer: error.instancePath, message: `missing required field "${String(params.missingProperty)}"` };
  }
  if (error.keyword === "enum") {
    return { pointer: error.instancePath, message: `must be one of ${(params.allowedValues as unknown[]).map((v) => JSON.stringify(v)).join(", ")}` };
  }
  if (error.keyword === "const") {
    return { pointer: error.instancePath, message: `must be ${JSON.stringify(params.allowedValue)}` };
  }
  return { pointer: error.instancePath, message: error.message ?? "is invalid" };
}

export interface CheckOptions {
  schema: PackageSchema;
  catalog?: ErrorCatalog | null;
  /** The package versions the instance accepts, from its capabilities. */
  accepted?: string[];
  /** The target ceiling, or null when online metadata could not establish one. Omission uses the supplied schema. */
  formatLevel?: number | null;
  /** Content the requested import would transfer, when its scope omits a retained registry. */
  formatPackage?: Record<string, unknown>;
  /** Sending a marked package requires a known ceiling. */
  forImport?: boolean;
  /** The instance's published limits, for the branch concurrency warnings; none checks nothing. */
  limits?: PublishedLimits;
  /** What the tenant held at the last pull, for references to it and agents' models; none checks only the package. */
  inventory?: TenantInventory;
  /** The solution cavelon.yaml names (slug or id), to check the package names the same. */
  solution?: string;
  completeNodeList?: boolean;
  /** The query tools as the last pull or apply left them, to name the ones the package changes; none names none. */
  queryBaseline?: QueryBaseline;
  /** Current connection status when it could be read; omission never means writes are disallowed. */
  queryConnections?: QueryConnection[];
  /** The fields cavelon.yaml leaves to the Admin. */
  managed?: ManagedFields;
}

const LINK_REVIEW_LEVEL = 5;
const CLIENT_CERTIFICATE_LEVEL = 6;
const REASONING_DEFAULT_LEVEL = 7;
const METADATA_DATE_LEVEL = 8;
const RESEARCH_GUIDE_LEVEL = 11;
const PLAIN_NUMBER_LEVEL = 12;

/** Only explicitly switching the prefix off needs a new package format. */
function hasPlainNumbersWithoutPrefix(pkg: Record<string, unknown>): boolean {
  const profiles = asObject(asObject(pkg.kb_orders)?.profiles);
  return Object.values(profiles ?? {}).some(profile => asObject(profile)?.prefix_plain_numbers === false);
}

/** A format addition is held when its value is truthy in the exporter, including a nonempty collection. */
function hasExportValue(value: unknown): boolean {
  return value !== null && typeof value === "object" ? Object.keys(value).length > 0 : Boolean(value);
}

/** The exporter counts date_format only on columns in a document type's metadata schema. */
function hasMetadataDateFormat(pkg: Record<string, unknown>): boolean {
  if (!Array.isArray(pkg.knowledge_bases)) return false;
  for (const kb of pkg.knowledge_bases) {
    const types = asObject(kb?.metadata_schema?.document_types);
    for (const entry of Object.values(types ?? {})) {
      const columns = asObject(entry)?.columns;
      if (Array.isArray(columns) && columns.some(column => hasExportValue(column?.date_format))) return true;
    }
  }
  return false;
}

export function hasReasoningMarker(pkg: Record<string, unknown>): boolean {
  const rows = pkg[REGISTRY_SECTION];
  return Array.isArray(rows) && rows.some(row => hasExportValue(asObject(row?.reasoning_config)?.default_when_unset));
}

/** Hand-authored packages and older exports can omit the marker required by their content. */
export function requiredPackageLevel(pkg: Record<string, unknown>): number | bigint {
  const marker = (pkg.manifest as { format_level?: unknown } | null)?.format_level;
  if (typeof marker === "bigint" && marker > 0) return marker;
  const declared = typeof marker === "number" && Number.isInteger(marker) && marker > 0 ? marker : 0;
  if (declared >= PLAIN_NUMBER_LEVEL) return declared;
  if (hasPlainNumbersWithoutPrefix(pkg)) return PLAIN_NUMBER_LEVEL;
  if (declared >= RESEARCH_GUIDE_LEVEL) return declared;
  if (hasResearchGuidance(pkg)) return RESEARCH_GUIDE_LEVEL;
  if (declared >= METADATA_DATE_LEVEL) return declared;
  if (hasMetadataDateFormat(pkg)) return METADATA_DATE_LEVEL;
  if (hasReasoningMarker(pkg)) return REASONING_DEFAULT_LEVEL;
  if (certificateReferences(pkg).length) return Math.max(declared, CLIENT_CERTIFICATE_LEVEL);
  return Math.max(declared, discoveryHistory(pkg.web_sources) === "none" ? 0 : LINK_REVIEW_LEVEL);
}

/** A source can omit descriptive history. A target that needs local review blocks a lower-level export. */
function discoveryHistory(sources: unknown): "none" | "descriptive" | "review" {
  if (!Array.isArray(sources)) return "none";
  let descriptive = false;
  for (const source of sources) {
    if (!Array.isArray(source?.source_urls)) continue;
    for (const page of source.source_urls) {
      if (!asObject(page)) continue;
      const mode = page.discovery_context?.mode;
      if (source.source_type === "index_page" || mode === "linked_pdf" || mode === "index_page") return "review";
      if (hasExportValue(page.discovery_context)) descriptive = true;
    }
  }
  return descriptive ? "descriptive" : "none";
}

export function formatLevelProblem(pkg: Record<string, unknown>, ceiling: number | undefined): string | undefined {
  const level = requiredPackageLevel(pkg);
  if (!level || (ceiling !== undefined && level <= ceiling)) return undefined;
  const needs = `This package needs package format level ${level}.`;
  if (ceiling === undefined) return `${needs} The target's supported level is unknown. Read its capabilities or package schema while it is reachable and validate again.`;
  const supported = `${needs} This instance reads up to level ${ceiling}.`;
  const history = discoveryHistory(pkg.web_sources);
  const minimum = certificateReferences(pkg).length ? CLIENT_CERTIFICATE_LEVEL : history === "review" ? LINK_REVIEW_LEVEL : 0;
  const exportLevel = Math.max(ceiling, minimum);
  const dropsReasoning = exportLevel < REASONING_DEFAULT_LEVEL && hasReasoningMarker(pkg);
  const dropsPlainNumbers = exportLevel < PLAIN_NUMBER_LEVEL && hasPlainNumbersWithoutPrefix(pkg);
  const losses = [];
  if (dropsPlainNumbers) {
    losses.push('A lower-level export omits the off setting for plain number prefixes. An older target writes "ON " before document numbers delivered as bare numbers.');
  }
  if (exportLevel < RESEARCH_GUIDE_LEVEL && hasResearchGuidance(pkg)) {
    losses.push("A lower-level export omits the agent guide, agent-wide labels and tool description edits. Labels on individual bindings remain.");
  }
  if (exportLevel < LINK_REVIEW_LEVEL && history === "descriptive") losses.push("The source instance's discovery history is left out.");
  if (dropsReasoning) losses.push("default_when_unset is left out. Rows with an enabled default then leave the effort to the provider for agents that omit it.");
  if (exportLevel < METADATA_DATE_LEVEL && hasMetadataDateFormat(pkg)) {
    losses.push("YYYYMMDD metadata columns stay numeric. The exporter omits date_format and any validity boundary or recency weighting that uses those columns as dates. Compatible date boundaries remain.");
  }
  const loss = losses.length ? ` ${losses.join(" ")} Review manifest.left_out.` : "";
  if (ceiling < minimum) {
    const reason = minimum === CLIENT_CERTIFICATE_LEVEL ? "A lower-level export cannot preserve client certificate authentication." : "These link targets require local review on import.";
    return `${supported} Upgrade the target to read level ${minimum}. ${reason}` +
      (level > minimum ? ` Then request a level-${minimum} export from the source.${loss}` : "");
  }
  const folder = dropsReasoning || dropsPlainNumbers ? "a source folder configured for the whole tenant (no harness)" : "the source solution folder";
  const retry = printMode() === "mcp"
    ? `switch to the source MCP session and call its pull tool in ${folder} with format_level ${ceiling}`
    : `run \`${folderCommand("pull", "--format-level", String(ceiling))}\` in ${folder}`;
  return `${supported} Update the target or ${retry}.${loss}`;
}

export function checkPackage(disk: PackageOnDisk, options: CheckOptions): Finding[] {
  const findings: Finding[] = [...disk.findings];
  const ceiling = options.formatLevel === null ? undefined : options.formatLevel ?? options.schema["x-format-level"];
  const message = formatLevelProblem(options.formatPackage ?? disk.package, ceiling);
  if (message) {
    const severity = options.forImport || ceiling !== undefined ? "error" : "warning";
    findings.unshift({ code: SCHEMA_CODE, severity, ...locate(disk, "/manifest/format_level"), message });
    if (severity === "error") return findings;
  }
  const known = new Set(schemaSections(options.schema));
  for (const section of Object.keys(disk.package)) {
    if (known.has(section)) continue;
    const source = disk.sources[section];
    findings.push({
      code: "package_section_unknown",
      severity: "warning",
      file: Array.isArray(source) ? source[0]?.file : source?.file,
      path: section,
      message: `This instance's package schema has no section "${section}". apply sends it as it is, and the instance ignores it (the preview lists it under "ignored").`,
    });
  }

  const version = packageVersionOf(disk.package);
  if (version && options.accepted?.length && !options.accepted.includes(version)) {
    const at = locate(disk, "/manifest/package_version");
    findings.push({
      code: "package_version_unsupported",
      severity: "error",
      ...at,
      message: `The package is written in format ${version}; this instance accepts ${options.accepted.join(", ")}.`,
    });
  }

  const graph = disk.package.registry_entities && hasManagedFields(options.managed)
    ? { ...disk, package: packageToSend(disk.package, options.managed, options.schema).package } : disk;
  const bindings = checkMasterloopBindings(graph, options.schema);
  const bindingErrors = new Set(bindings.filter(f => f.severity === "error").map(f => f.path));
  const validate = compile(options.schema);
  // Current numeric bounds are small and uniqueItems applies to strings. Revisit
  // this projection for large enum values or bounds and exact multipleOf checks.
  validate(validationNumbers(disk.package));
  let errors = validate.errors ?? [];
  if (graph !== disk && Array.isArray(options.schema.allOf)) {
    // Check file shapes on disk, but cross-section conditions on what the import actually sends.
    const condition = (error: ErrorObject) => error.schemaPath.startsWith("#/allOf/");
    validate(validationNumbers(graph.package));
    errors = [...errors.filter(error => !condition(error)), ...(validate.errors ?? []).filter(condition)];
  }
  if (errors.length) {
    const seen = new Set<string>();
    // A value of a union whose `type` names none of its shapes: one finding with the type it comes closest to, not one per shape.
    const misnamed = misnamedVariants(options.schema, disk.package).filter((m) => errors.some((e) => within(e.instancePath, m.pointer)));
    for (const m of misnamed) {
      findings.push({
        code: SCHEMA_CODE,
        severity: "error",
        ...locate(disk, `${m.pointer}/${m.field}`),
        message:
          `${m.field} "${m.value}" is none of the types this field takes (${m.allowed.join(", ")}).` + (m.suggestion ? ` Did you mean "${m.suggestion}"?` : ""),
        ...(m.suggestion ? { suggestion: m.suggestion } : {}),
        hint: schemaHint(disk.package, m.pointer),
      });
    }
    const unreadable = new Set(disk.unreadable ?? []);
    for (const error of closestBranchErrors(errors)) {
      // Ajv also reports the enclosing choice or condition after the specific failure.
      if (error.keyword === "anyOf" || error.keyword === "oneOf" || error.keyword === "if") continue;
      if (misnamed.some((m) => within(error.instancePath, m.pointer))) continue;
      // The instance reads this setting leniently and never refuses it: checkAttachedDocuments says what it does with the value.
      if (inAttachedDocuments(options.schema, error.instancePath)) continue;
      // A section whose file could not be read is missing here; its file's finding says why.
      if (error.keyword === "required" && error.instancePath === "" && unreadable.has(String((error.params as Record<string, unknown>).missingProperty))) continue;
      const { pointer, message } = describe(error);
      const key = `${pointer} ${message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // A missing manifest is the export's, not something to write by hand from the schema.
      const manifest = error.keyword === "required" && pointer === "" && (error.params as Record<string, unknown>).missingProperty === MANIFEST_SECTION;
      const at = locate(disk, pointer);
      // A binding finding already explains the declaration needed at this exact path.
      if (bindingErrors.has(at.path)) continue;
      findings.push({ code: SCHEMA_CODE, severity: "error", ...at, message, hint: manifest ? manifestHint() : schemaHint(disk.package, pointer) });
    }
  }

  findings.push(...checkEndpointLimits(disk, options.schema));
  findings.push(...checkBranchConcurrency(disk, options.limits));
  findings.push(...checkResearchGuidance(disk, options.schema));
  findings.push(...checkReadingPointers(disk, options.schema));
  findings.push(...checkKnowledgeSearch(disk));
  findings.push(...checkFilingAccess(disk, options.schema));
  findings.push(...checkClosedFilingTargets(disk, options.schema, options.managed));
  findings.push(...checkAttachedDocuments(disk, options.schema));
  findings.push(...checkUnknownFields(disk, options.schema, findings));
  findings.push(...checkReferences(disk, options.inventory));
  findings.push(
    ...bindings,
    ...checkEdges(graph, { solution: options.solution, complete: options.completeNodeList, schemaErrors: findings }),
    ...checkTriggerStarts(graph, options.solution, findings),
    ...checkModels(disk, options.inventory),
  );
  findings.push(...checkPersonaMessages(disk, options.schema));
  findings.push(...checkUncheckedAssertions(disk, options.schema));
  findings.push(...checkSolutionSlug(disk, options.solution));
  findings.push(...checkTenantWide(disk, options.schema, options.solution));
  findings.push(...checkQueryTools(disk, options.schema, options.queryBaseline, options.queryConnections));
  findings.push(...checkWorkflowQueries(disk, options.schema, options.inventory, options.queryBaseline));
  findings.push(...checkWritePaths(disk, options.schema, options.catalog, options.queryBaseline));
  findings.push(...checkManagedFields(disk, options.managed, options.schema));
  noteTenantWide(findings, options.schema, options.solution);

  for (const finding of findings) {
    const entry = findingEntry(options.catalog, finding.code);
    if (!entry) continue;
    finding.hint ??= entry.hint ?? undefined;
    finding.docs ??= entry.docs;
  }
  return findings;
}

/** The properties of a section's entries, following one local $ref. */
function entryProperties(schema: PackageSchema, section: string): Record<string, unknown> | undefined {
  let entry = (schema.properties?.[section] as { items?: Record<string, unknown> } | undefined)?.items;
  const ref = typeof entry?.$ref === "string" ? entry.$ref : undefined;
  if (ref?.startsWith("#/$defs/")) entry = (schema.$defs as Record<string, Record<string, unknown>> | undefined)?.[ref.slice("#/$defs/".length)];
  const properties = entry?.properties;
  return properties && typeof properties === "object" ? (properties as Record<string, unknown>) : undefined;
}

/**
 * A Model Registry row's max_concurrent_requests limits a self-hosted
 * endpoint, so the instance accepts it only with a base_url. Where the
 * package schema does not carry the field, the import ignores it: say so.
 */
function checkEndpointLimits(disk: PackageOnDisk, schema: PackageSchema): Finding[] {
  const rows = disk.package[REGISTRY_SECTION];
  if (!Array.isArray(rows)) return [];
  const carried = Boolean(entryProperties(schema, REGISTRY_SECTION)?.[ENDPOINT_LIMIT_FIELD]);
  const findings: Finding[] = [];
  rows.forEach((row: unknown, index) => {
    if (!row || typeof row !== "object") return;
    const entry = row as Record<string, unknown>;
    const limit = entry[ENDPOINT_LIMIT_FIELD];
    if (limit === undefined || limit === null) return;
    const at = locate(disk, `/${REGISTRY_SECTION}/${index}/${ENDPOINT_LIMIT_FIELD}`);
    const name = typeof entry.model_id === "string" ? ` "${entry.model_id}"` : "";
    if (!carried) {
      findings.push({
        code: ENDPOINT_LIMIT_NOT_CARRIED,
        severity: "warning",
        ...at,
        message: `Model${name} sets ${ENDPOINT_LIMIT_FIELD}, which this instance's package format does not carry; the import ignores it.`,
      });
    } else if (typeof entry.base_url !== "string" || !entry.base_url.trim()) {
      findings.push({
        code: ENDPOINT_LIMIT_CODE,
        severity: "error",
        ...at,
        message: `Model${name} sets ${ENDPOINT_LIMIT_FIELD} without a base_url; the limit belongs to a self-hosted endpoint.`,
      });
    }
  });
  return findings;
}

/** A node or edge config that runs branches: its name and where it is. */
interface BranchingConfig {
  name: string;
  pointer: string;
  config: Record<string, unknown>;
}

const asObject = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/**
 * The configs in the package that may run branches concurrently: an
 * orchestration node or graph edge config, or an agent handoff's
 * `orchestration_config`, that sets `max_concurrency`, runs a Map loop
 * (`mode: map`) or fans out (`fanout`, `execution: parallel`).
 */
function branchingConfigs(pkg: Record<string, unknown>): BranchingConfig[] {
  const found: BranchingConfig[] = [];
  const runsBranches = (c: Record<string, unknown>) => isJsonNumber(c.max_concurrency) || c.mode === "map" || c.fanout === true || c.execution === "parallel";
  const registry = asObject(pkg.registry_entities);
  const nodes = Array.isArray(registry?.orchestration_nodes) ? registry.orchestration_nodes : [];
  nodes.forEach((raw: unknown, i) => {
    const node = asObject(raw);
    const config = asObject(node?.config);
    if (config && runsBranches(config)) found.push({ name: `node "${String(node!.slug ?? i)}"`, pointer: `/registry_entities/orchestration_nodes/${i}/config`, config });
  });
  const edges = Array.isArray(registry?.graph_edges) ? registry.graph_edges : [];
  edges.forEach((raw: unknown, i) => {
    const edge = asObject(raw);
    const config = asObject(edge?.config);
    const end = (ref: unknown) => String(asObject(ref)?.slug ?? "?");
    if (config && runsBranches(config)) found.push({ name: `edge ${end(edge!.from_node_ref)} → ${end(edge!.to_node_ref)}`, pointer: `/registry_entities/graph_edges/${i}/config`, config });
  });
  const agents = Array.isArray(pkg.agents) ? pkg.agents : [];
  agents.forEach((raw: unknown, i) => {
    const agent = asObject(raw);
    const handoffs = Array.isArray(agent?.handoffs) ? agent.handoffs : [];
    handoffs.forEach((h: unknown, j) => {
      const handoff = asObject(h);
      const config = asObject(handoff?.orchestration_config);
      if (config && runsBranches(config)) {
        found.push({ name: `edge ${String(agent!.slug ?? i)} → ${String(handoff!.to_agent_slug ?? "?")}`, pointer: `/agents/${i}/handoffs/${j}/orchestration_config`, config });
      }
    });
  });
  return found;
}

/**
 * Warnings, never errors: a node's `max_concurrency` above the published width
 * is capped to it, and with concurrent branches off for the tenant every
 * fan-out and Map loop runs in sequence. Both import and run the same.
 */
function checkBranchConcurrency(disk: PackageOnDisk, limits: PublishedLimits | undefined): Finding[] {
  const branches = branchConcurrency(limits);
  if (!branches) return [];
  const configs = branchingConfigs(disk.package);
  const findings: Finding[] = [];
  const width = branches.width;
  if (width !== null) {
    for (const c of configs) {
      const requested = c.config.max_concurrency;
      if (!isJsonNumber(requested) || requested <= width) continue;
      findings.push({
        code: BRANCH_WIDTH_CODE,
        severity: "warning",
        ...locate(disk, `${c.pointer}/max_concurrency`),
        message:
          `The ${c.name} sets max_concurrency ${requested}, above this instance's branch width of ${width} ` +
          `(${branches.width_setting ?? BRANCH_WIDTH_KEY}): it runs at most ${width} branches at once.`,
      });
    }
  }
  if (branches.parallel === false && configs.length) {
    const names = configs.slice(0, 3).map((c) => c.name).join(", ") + (configs.length > 3 ? `, and ${configs.length - 3} more` : "");
    findings.push({
      code: BRANCHES_SEQUENTIAL_CODE,
      severity: "warning",
      ...locate(disk, configs[0]!.pointer),
      message:
        `This tenant runs fan-outs and Map loops in sequence, so the ${names} run${configs.length === 1 ? "s" : ""} one branch after another ` +
        `(same result, slower): ${offText(branches)}.`,
    });
  }
  return findings;
}

const asList = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.map(asObject).filter((e): e is Record<string, unknown> => e !== undefined) : [];
const active = (e: Record<string, unknown>) => e.is_active !== false;
const quoted = (names: string[]) => names.map((n) => `"${n}"`).join(", ");

/**
 * A knowledge base named on a skill or an agent's tool assignment is only
 * scoping: the agent reads it through a built-in document tool that searches
 * or lists it, from its own tool assignments or from one of its skills. Naming
 * knowledge bases on another tool (a webhook, an MCP tool) reaches nothing. Without one, the agent cannot search
 * and answers from memory, while the import and the preview accept the
 * package. A warning: an agent may hold a skill this package does not carry,
 * and then the check stays silent.
 */
function checkKnowledgeSearch(disk: PackageOnDisk): Finding[] {
  const pkg = disk.package;
  // A tenant may carry the built-in under another slug; its builtin_key says what it is.
  const searchSlugs = new Set(KNOWLEDGE_TOOL_KEYS);
  for (const tool of asList(pkg.tools)) {
    if (typeof tool.slug === "string" && typeof tool.builtin_key === "string" && KNOWLEDGE_TOOL_KEYS.has(tool.builtin_key)) searchSlugs.add(tool.slug);
  }
  const searches = (assignments: unknown) => asList(assignments).some((a) => active(a) && typeof a.tool_slug === "string" && searchSlugs.has(a.tool_slug));
  const skills = asList(pkg.skills);
  const skillIndex = new Map<string, number>();
  skills.forEach((skill, i) => {
    if (typeof skill.slug === "string") skillIndex.set(skill.slug, i);
  });

  const findings: Finding[] = [];
  asList(pkg.agents).forEach((agent, i) => {
    if (!active(agent)) return;
    const named: Array<{ names: string[]; pointer: string; via?: string }> = [];
    let reached = searches(agent.tool_assignments);
    let unseen = false;
    asList(agent.tool_assignments).forEach((assignment, j) => {
      const names = asObject(assignment.config_overrides)?.knowledge_base_names;
      const list = Array.isArray(names) ? names.filter((n): n is string => typeof n === "string") : [];
      if (active(assignment) && list.length) named.push({ names: list, pointer: `/agents/${i}/tool_assignments/${j}/config_overrides/knowledge_base_names` });
    });
    for (const assignment of asList(agent.skill_assignments)) {
      if (!active(assignment) || typeof assignment.skill_slug !== "string") continue;
      const k = skillIndex.get(assignment.skill_slug);
      if (k === undefined) {
        unseen = true;
        continue;
      }
      const skill = skills[k]!;
      if (!active(skill)) continue;
      if (searches(skill.tool_assignments)) reached = true;
      const names = asList(skill.knowledge_base_assignments)
        .filter(active)
        .map((a) => a.knowledge_base_name)
        .filter((n): n is string => typeof n === "string");
      if (names.length) named.push({ names, pointer: `/skills/${k}/knowledge_base_assignments`, via: assignment.skill_slug });
    }
    if (reached || unseen || !named.length) return;
    const names = [...new Set(named.flatMap((n) => n.names))];
    const first = named[0]!;
    const agentName = typeof agent.slug === "string" ? ` "${agent.slug}"` : "";
    findings.push({
      code: KB_WITHOUT_SEARCH_CODE,
      severity: "warning",
      ...locate(disk, first.pointer),
      message:
        `The agent${agentName} is given the knowledge base${names.length === 1 ? "" : "s"} ${quoted(names)}` +
        `${first.via ? ` through the skill "${first.via}"` : ""}, but no tool that searches or lists ${names.length === 1 ? "it" : "them"} reaches the agent, ` +
        `so it cannot read ${names.length === 1 ? "it" : "them"}: add ${SEARCH_TOOL} (or ${LIST_TOOL}) to the ${first.via ? "skill's" : "agent's"} tool_assignments.`,
    });
  });
  return findings;
}

/**
 * The instance's two CHECK constraints on a knowledge base's filing, which the
 * package schema cannot express: one that accepts email attachments names
 * who reads them (a default group, or `filing_access: kb_readers`), and
 * `kb_readers` names no default groups. A field the entry leaves out keeps an
 * existing knowledge base's value, so a problem that rests on a left-out
 * field is judged as for a new knowledge base and is a warning; one the entry
 * states in full is an error, as the import preview would block it. Checked
 * only where the instance's schema carries the fields.
 */
function checkFilingAccess(disk: PackageOnDisk, schema: PackageSchema): Finding[] {
  const entry = schemaNode(schema, listItems(schema, schema.properties?.knowledge_bases));
  const fields = asObject(entry?.properties) ?? {};
  if (!["accepts_email_attachments", "filing_access", "default_acl_groups"].every((f) => f in fields)) return [];
  const findings: Finding[] = [];
  asList(disk.package.knowledge_bases).forEach((kb, i) => {
    const stated = (field: string) => kb[field] !== undefined && kb[field] !== null;
    const groups = Array.isArray(kb.default_acl_groups) ? kb.default_acl_groups.filter((g) => typeof g === "string") : [];
    // A left-out filing_access means default_groups for a new knowledge base, and with groups set for any.
    const readers = kb.filing_access === KB_READERS;
    const name = typeof kb.name === "string" ? ` "${kb.name}"` : "";
    let problem: { pointer: string; certain: boolean; message: string } | undefined;
    if (readers && groups.length) {
      problem = {
        pointer: `/knowledge_bases/${i}/default_acl_groups`,
        certain: true,
        message:
          `The knowledge base${name} lets every reader of it read its filings (filing_access: kb_readers), so it names no default_acl_groups: ` +
          "remove the groups, or set filing_access to default_groups.",
      };
    } else if (kb.accepts_email_attachments === true && !readers && !groups.length) {
      const left = ["default_acl_groups", "filing_access"].filter((f) => !stated(f));
      const certain = !left.length;
      problem = {
        pointer: `/knowledge_bases/${i}/accepts_email_attachments`,
        certain,
        message:
          `The knowledge base${name} accepts email attachments, but no one may read them: name a group in default_acl_groups, ` +
          `or set filing_access: kb_readers so every reader of the knowledge base may.` +
          (certain ? "" : ` The entry leaves ${left.join(" and ")} out: an existing knowledge base keeps ${left.length === 1 ? "its value" : "its values"}, a new one is blocked by the import.`),
      };
    }
    if (problem) findings.push({ code: KB_FILING_CODE, severity: problem.certain ? "error" : "warning", ...locate(disk, problem.pointer), message: problem.message });
  });
  return findings;
}

function checkMasterloopBindings(disk: PackageOnDisk, schema: PackageSchema): Finding[] {
  if (!schema.properties?.runtime_requirements || !nodeConfigFields(schema, "masterloop")?.iteration_harness_id) return [];
  const items = asObject(disk.package.runtime_requirements)?.items;
  const portable = !!asObject(disk.package.runtime_requirements);
  const targets = new Set<string>();
  const sandboxes = new Set<string>();
  eachRow(items, item => {
    if (item.kind === "sandbox" && typeof item.key === "string") sandboxes.add(`{{runtime:${item.key}}}`);
    if (item.kind === "harness" && typeof item.key === "string") targets.add(`{{runtime:${item.key}}}`);
  });
  const findings: Finding[] = [];
  eachRow(asObject(disk.package.registry_entities)?.orchestration_nodes, (node, i) => {
    if (node.node_type !== "masterloop") return;
    const config = asObject(node.config);
    const binding = asObject(config?.sandbox_binding);
    // The schema checks the token shape, but only the package knows the declared keys.
    if (portable && binding) {
      const refs = binding.mode === "fixed" ? [binding.sandbox_id] : binding.allowed_sandbox_ids;
      if (Array.isArray(refs) && refs.some(ref => typeof ref === "string" && !sandboxes.has(ref))) {
        findings.push({
          code: "masterloop_sandbox_binding", severity: "error",
          ...locate(disk, `/registry_entities/orchestration_nodes/${i}/config/sandbox_binding`),
          message: `Masterloop "${node.slug}" needs exact {{runtime:…}} tokens for Sandboxes declared in runtime_requirements.items.`,
        });
      }
    }
    const ref = config?.iteration_harness_id;
    if (typeof ref !== "string" || targets.has(ref)) return;
    const raw = isUuid(ref.trim());
    if (!portable && !raw && !ref.includes("{{runtime:")) return;
    // Local snapshots without portable requirements can legitimately carry the runtime UUID.
    const local = raw && !portable;
    findings.push({
      code: "masterloop_iteration_binding", severity: local ? "notice" : "error",
      ...locate(disk, `/registry_entities/orchestration_nodes/${i}/config/iteration_harness_id`),
      message: `Masterloop "${node.slug}" ` + (raw
        ? "uses an instance UUID. Portable packages need a harness placeholder declared in runtime_requirements.items."
        : "needs an exact {{runtime:…}} token for a harness declared in runtime_requirements.items."),
    });
  });
  return findings;
}

/** Visit rows with their original file indices, even when another row is malformed. */
function eachRow(value: unknown, visit: (row: Record<string, unknown>, index: number) => void): void {
  if (Array.isArray(value)) value.forEach((item: unknown, index) => {
    const row = asObject(item);
    if (row) visit(row, index);
  });
}

// A custom tool can share a slug with a built-in. Only prepared built-ins
// own description_replacement. The exporter counts additions on every tool.
function wordingConfigs(pkg: Record<string, unknown>) {
  const keys = new Set(["collection_overview", "lookup_index", "akt_overview", "lookup_akt_register", "search_documents", "list_documents", "read_document"]);
  const slugs = new Set(keys);
  const configs: { config: Record<string, unknown>; path: string; prepared: boolean }[] = [];
  const add = (value: unknown, path: string, slug: unknown) => {
    const config = asObject(value);
    if (config) configs.push({ config, path, prepared: typeof slug === "string" && slugs.has(slug) });
  };
  eachRow(pkg.tools, (tool, i) => {
    if (typeof tool.slug !== "string") return;
    if (tool.tool_type === "builtin" && keys.has(String(tool.builtin_key || tool.slug))) slugs.add(tool.slug);
    else slugs.delete(tool.slug);
    add(tool.default_config, `/tools/${i}/default_config`, tool.slug);
  });
  const assignments = (rows: unknown, path: string) => eachRow(rows, (row, i) =>
    add(row.config_overrides, `${path}/${i}/config_overrides`, row.tool_slug));
  assignments(pkg.tool_bindings, "/tool_bindings");
  for (const section of ["agents", "skills"]) eachRow(pkg[section], (row, i) =>
    assignments(row.tool_assignments, `/${section}/${i}/tool_assignments`));
  assignments(asObject(pkg.realtime_config)?.tool_assignments, "/realtime_config/tool_assignments");
  eachRow(asObject(pkg.registry_entities)?.orchestration_nodes, (node, i) => {
    const step = asObject(node.config);
    if (node.node_type === "tool_call") add(step?.config_overrides, `/registry_entities/orchestration_nodes/${i}/config/config_overrides`, step?.tool_slug);
  });
  return configs;
}

function hasResearchGuidance(pkg: Record<string, unknown>): boolean {
  // {} enables published defaults and explicit null resets the target.
  // Native exports omit the key entirely for agents without settings.
  return asList(pkg.agents).some(agent => Object.hasOwn(agent, "research_guide")) ||
    wordingConfigs(pkg).some(({ config, prepared }) => hasExportValue(config.description_addition) ||
      (prepared && hasExportValue(config.description_replacement)));
}

function checkResearchGuidance(disk: PackageOnDisk, schema: PackageSchema): Finding[] {
  const findings: Finding[] = [];
  const field = asObject(entryProperties(schema, "agents")?.research_guide);
  const branches = Array.isArray(field?.anyOf) ? field.anyOf : [field];
  const defaults = branches.map(branch => asObject(schemaNode(schema, branch)?.properties)).find(Boolean);
  eachRow(disk.package.agents, (agent, i) => {
    const guide = asObject(agent.research_guide);
    if (!guide) return;
    const small = guide.small_pages ?? asObject(defaults?.small_pages)?.default;
    const medium = guide.medium_pages ?? asObject(defaults?.medium_pages)?.default;
    if (isJsonNumber(small) && isJsonNumber(medium) && small >= medium) {
      findings.push({ ...locate(disk, `/agents/${i}/research_guide`), code: SCHEMA_CODE, severity: "error",
        message: "research_guide.medium_pages must exceed small_pages." });
    }
  });
  for (const { config, path, prepared } of wordingConfigs(disk.package)) {
    if (prepared) {
      for (const key of ["collection_label", "document_label", "collection_label_plural", "document_label_plural"]) {
        if (config[key] != null && typeof config[key] !== "string") {
          findings.push({ ...locate(disk, `${path}/${key}`), code: SCHEMA_CODE, severity: "error", message: `${key} must be text.` });
        }
      }
      for (const key of ["levels_enabled", "guide_page_thresholds"]) {
        if (Object.hasOwn(config, key)) {
          findings.push({ ...locate(disk, `${path}/${key}`), code: SCHEMA_CODE, severity: "error", message: `${key} is computed by the platform. Remove this override.` });
        }
      }
    }
    for (const key of ["description_addition", "description_replacement"]) {
      if (!prepared && key === "description_replacement") continue;
      const value = config[key];
      if (value === undefined) continue;
      const at = locate(disk, `${path}/${key}`);
      if (typeof value !== "string" || Array.from(value).length > 4000) {
        findings.push({ ...at, code: SCHEMA_CODE, severity: "error", message: `${key} must be plain text of at most 4000 characters.` });
      } else if (key === "description_replacement" && value.trim()) {
        findings.push({ ...at, code: "tool_description_replaced", severity: "warning",
          message: "Use description_replacement only as an exception. It replaces the standard description and misses future updates. Prefer description_addition." });
      }
    }
  }
  return findings;
}

/** Python str.strip() includes the ASCII separators U+001C–001F and preserves U+FEFF. */
function stripFilingReference(value: string): string {
  const isSpace = (c: string) => /\p{White_Space}/u.test(c) || (c >= "\u001c" && c <= "\u001f");
  let start = 0;
  let end = value.length;
  while (start < end && isSpace(value[start]!)) start++;
  while (end > start && isSpace(value[end - 1]!)) end--;
  return value.slice(start, end);
}

function checkClosedFilingTargets(disk: PackageOnDisk, schema: PackageSchema, managed: ManagedFields | undefined): Finding[] {
  const kbFields = entryProperties(schema, "knowledge_bases");
  if (!kbFields?.name || !kbFields.accepts_email_attachments || !nodeConfigFields(schema, "document_save")?.kb_name) return [];
  const closed = new Map<string, number>();
  const declared = new Set<string>();
  eachRow(disk.package.knowledge_bases, (kb, index) => {
    if (typeof kb.name !== "string") return;
    // A duplicate declaration already has its own finding and leaves the target ambiguous.
    if (!declared.has(kb.name) && kb.accepts_email_attachments === false) closed.set(kb.name, index);
    else closed.delete(kb.name);
    declared.add(kb.name);
  });
  if (!closed.size) return [];

  const nodeList = "/registry_entities/orchestration_nodes";
  if (managed?.unmanaged.includes(nodeList)) return [];
  const kinds = managed?.kinds[nodeList];
  const selection = kinds && managedKindSelection(kindedList(schema, nodeList), kinds);
  if (kinds && !selection) return [];

  // Tool assignments and Tool Calls resolve against destination rows, including tenant tools shadowing platform slugs.
  const findings: Finding[] = [];
  eachRow(asObject(disk.package.registry_entities)?.orchestration_nodes, (node, i) => {
    if (node.node_type !== "document_save" || !active(node) || (selection && !selection.includes(node))) return;
    const target = asObject(node.config)?.kb_name;
    if (typeof target !== "string") return;
    const name = stripFilingReference(target);
    const index = name ? closed.get(name) : undefined;
    if (index === undefined) return;
    findings.push({
      code: KB_FILING_TARGET_CLOSED, severity: "warning", ...locate(disk, `${nodeList}/${i}/config/kb_name`),
      message: `This Save Document step names "${name}". The package sets knowledge_bases[${index}].accepts_email_attachments to false. If these settings are applied, a document generated or uploaded in the run cannot be promoted into this base.`,
    });
  });
  return findings;
}

export const LOCAL_POINTER_NOTE =
  "The package diff can show max_pointer_results on search tool bindings. reading.search_pointers stays on the destination profile. " +
  "Use kb-order profile save separately to change it.";

export function hasLocalPointers(schema: PackageSchema): boolean {
  const profile = asObject(asObject(schema.$defs)?.PackageKbOrderProfile);
  const reading = asObject(asObject(profile?.["x-local-settings"])?.reading);
  return Boolean(asObject(reading?.properties)?.search_pointers);
}

// Older config_overrides and package profiles are open objects. Schema validation alone
// would accept a setting the import cannot carry.
function checkReadingPointers(disk: PackageOnDisk, schema: PackageSchema): Finding[] {
  const findings: Finding[] = [];
  const check = (rows: unknown, path: string, fields: Record<string, unknown> | undefined) => {
    const overrides = schemaNode(schema, fields?.config_overrides);
    const published = asObject(overrides?.properties)?.max_pointer_results;
    eachRow(rows, (row, index) => {
      const value = asObject(row.config_overrides)?.max_pointer_results;
      if (value === undefined) return;
      const at = locate(disk, `${path}/${index}/config_overrides/max_pointer_results`);
      if (!published) {
        findings.push({ ...at, code: SCHEMA_CODE, severity: "error",
          message: "This instance does not publish max_pointer_results on this tool binding.",
          hint: "Use an instance that supports reading pointers or remove the override for passage-only search." });
      } else if (isJsonNumber(value) && value < 0 && asObject(published)?.minimum === undefined) {
        findings.push({ ...at, code: SCHEMA_CODE, severity: "warning",
          message: "A negative max_pointer_results disables reading pointers. Use zero to disable them or a positive integer to show them." });
      }
    });
  };
  check(disk.package.tool_bindings, "/tool_bindings", entryProperties(schema, "tool_bindings"));
  for (const section of ["agents", "skills"]) {
    const assignments = listItems(schema, entryProperties(schema, section)?.tool_assignments);
    const fields = asObject(schemaNode(schema, assignments)?.properties);
    eachRow(disk.package[section], (row, i) => check(row.tool_assignments, `/${section}/${i}/tool_assignments`, fields));
  }
  const profiles = asObject(asObject(disk.package.kb_orders)?.profiles);
  for (const [slug, profile] of Object.entries(profiles ?? {})) {
    if (asObject(asObject(profile)?.reading)?.search_pointers === undefined) continue;
    const key = slug.replaceAll("~", "~0").replaceAll("/", "~1");
    findings.push({ ...locate(disk, `/kb_orders/profiles/${key}/reading/search_pointers`), code: SCHEMA_CODE, severity: "error",
      message: "Packages cannot transfer reading.search_pointers. Remove this setting from package/.",
      hint: hasLocalPointers(schema) ? LOCAL_POINTER_NOTE : "This package schema does not advertise reading pointers. Check the destination profile schema." });
  }
  return findings;
}

/** A schema node with its local `$ref` followed. */
function schemaNode(schema: PackageSchema, node: unknown): Record<string, unknown> | undefined {
  let at = asObject(node);
  for (let hops = 0; at && typeof at.$ref === "string" && hops < 10; hops++) {
    const ref = at.$ref as string;
    at = ref.startsWith("#/$defs/") ? asObject((schema.$defs as Record<string, unknown> | undefined)?.[ref.slice("#/$defs/".length)]) : undefined;
  }
  return at;
}

/** The schema of a list field's entries: the `items` of its one array branch. */
function listItems(schema: PackageSchema, node: unknown): Record<string, unknown> | undefined {
  const at = schemaNode(schema, node);
  if (!at) return undefined;
  const branches = Array.isArray(at.anyOf) ? at.anyOf.map((b) => schemaNode(schema, b)) : [at];
  const arrays = branches.filter((b) => b?.type === "array");
  return arrays.length === 1 && "items" in arrays[0]! ? (asObject(arrays[0]!.items) ?? {}) : undefined;
}

/**
 * A step's assertions (criteria with a `type`) on an instance whose schema
 * says nothing of a step's criteria: validate cannot check them, and an
 * instance that does not know a type grades it as a judge criterion. Said
 * once per suite file. An instance that describes them is checked by the
 * schema instead.
 */
function checkUncheckedAssertions(disk: PackageOnDisk, schema: PackageSchema): Finding[] {
  const field = (node: Record<string, unknown> | undefined, name: string) => (asObject(schemaNode(schema, node)?.properties) ?? {})[name];
  const step = schemaNode(schema, listItems(schema, field(listItems(schema, field(listItems(schema, schema.properties?.test_suites), "test_cases")), "steps")));
  const criteria = listItems(schema, field(step, "evaluation_criteria"));
  const described = !criteria || Object.keys(criteria).some((k) => k !== "title" && k !== "description");
  if (described) return [];
  const suites = Array.isArray(disk.package.test_suites) ? disk.package.test_suites : [];
  const byFile = new Map<string, { at: ReturnType<typeof locate>; types: Set<string> }>();
  suites.forEach((suite, s) => {
    (Array.isArray(asObject(suite)?.test_cases) ? (asObject(suite)!.test_cases as unknown[]) : []).forEach((testCase, c) => {
      (Array.isArray(asObject(testCase)?.steps) ? (asObject(testCase)!.steps as unknown[]) : []).forEach((step, t) => {
        const list = asObject(step)?.evaluation_criteria;
        (Array.isArray(list) ? list : []).forEach((criterion, i) => {
          const type = asObject(criterion)?.type;
          if (typeof type !== "string") return;
          const at = locate(disk, `/test_suites/${s}/test_cases/${c}/steps/${t}/evaluation_criteria/${i}`);
          const key = at.file ?? "";
          if (!byFile.has(key)) byFile.set(key, { at, types: new Set() });
          byFile.get(key)!.types.add(type);
        });
      });
    });
  });
  return [...byFile.values()].map(({ at, types }) => ({
    code: ASSERTION_UNCHECKED_CODE,
    severity: "warning" as const,
    ...at,
    message:
      `This instance's package schema does not describe a step's criteria, so the assertions here (${[...types].join(", ")}) are not checked. ` +
      "An instance that does not know a type grades it as a judge criterion instead of checking it in code.",
  }));
}

/**
 * A greeting or fallback that is on with no text: the instance shows nothing,
 * or its own wording, where the solution meant its own. A switch the file
 * leaves out counts as the schema's default.
 */
function checkPersonaMessages(disk: PackageOnDisk, schema: PackageSchema): Finding[] {
  const persona = asObject(disk.package[PERSONA_SECTION]);
  const fields = sectionFields(schema, PERSONA_SECTION);
  if (!persona || !fields) return [];
  const findings: Finding[] = [];
  for (const pair of PERSONA_MESSAGES) {
    if (!fields[pair.switch] || !fields[pair.text]) continue;
    const on = persona[pair.switch] ?? fields[pair.switch]!.default;
    const text = persona[pair.text];
    if (on !== true || (typeof text === "string" && text.trim())) continue;
    const at = locate(disk, `/${PERSONA_SECTION}/${pair.switch in persona ? pair.switch : pair.text}`);
    findings.push({
      code: PERSONA_MESSAGE_CODE,
      severity: "warning",
      ...at,
      message:
        `${pair.switch} is ${pair.switch in persona ? "true" : "true by default"}, but ${pair.text} is empty: ` +
        `the solution shows no ${pair.what} of its own ${pair.when}. Write ${pair.text}, or set ${pair.switch} to false.`,
    });
  }
  return findings;
}

/** Whether a JSON pointer is the other or inside it. */
const within = (pointer: string, outer: string) => pointer === outer || pointer.startsWith(`${outer}/`);

/**
 * The `cavelon schema` path of a place in the package: its keys without the
 * list indexes, ending at the object or list that holds the field
 * (`agents.handoffs` for /agents/0/handoffs/1/edge_type).
 */
export function schemaPathOf(pkg: Record<string, unknown>, pointer: string): string {
  const keys = pointer.split("/").slice(1).map((k) => k.replace(/~1/g, "/").replace(/~0/g, "~"));
  let value: unknown = pkg;
  const names: string[] = [];
  for (const key of keys) {
    const inner: unknown = Array.isArray(value) ? value[Number(key)] : asObject(value)?.[key];
    // A scalar is a field of the object around it, which is what `cavelon schema` shows.
    if (inner === undefined || inner === null || typeof inner !== "object") break;
    if (!Array.isArray(value)) names.push(key);
    value = inner;
  }
  return names.join(".");
}

/** Where a missing manifest comes from: the folder's cavelon.yaml names the instance and tenant both commands act in. */
function manifestHint(): string {
  return (
    `\`${folderCommand("pull")}\` writes the instance's manifest (the package format and the tenant the package is for); for a solution not on the instance ` +
    `yet, run \`${folderCommand("init")}\` again in this folder: it writes a minimal one.`
  );
}

/** The kit's hint for a schema finding: the command that shows the fields where it is. */
function schemaHint(pkg: Record<string, unknown>, pointer: string): string {
  const at = schemaPathOf(pkg, pointer);
  return at
    ? `Fix the field the finding names; \`${cavelonCommand("schema", at)}\` lists the fields there (type, required, allowed values) with a minimal entry.`
    : `Fix the field the finding names; \`${cavelonCommand("schema")}\` lists the sections, and \`${cavelonCommand("schema", fill("section"))}\` their fields.`;
}

interface MisnamedVariant {
  pointer: string;
  field: string;
  value: string;
  allowed: string[];
  suggestion?: string;
}

const propertiesIn = (node: Record<string, unknown>) => asObject(node.properties);

/** The values a field may hold, where its schema lists them (`const`, `enum`); undefined where it takes any. */
function listedValues(schema: PackageSchema, node: unknown): unknown[] | undefined {
  const values: unknown[] = [];
  for (const branch of branches(schema, node)) {
    if ("const" in branch) values.push(branch.const);
    else if (Array.isArray(branch.enum)) values.push(...branch.enum);
    else if (branch.type !== "null") return undefined;
  }
  return values.length ? values : undefined;
}

/**
 * Objects of a union of several shapes told apart by one field (a step's
 * criteria by `type`) whose field names none of them: the schema check would
 * report every shape's complaint. Read from the published schema: the field
 * that each shape defining it restricts to listed values.
 */
function misnamedVariants(schema: PackageSchema, pkg: Record<string, unknown>): MisnamedVariant[] {
  const found: MisnamedVariant[] = [];
  const walk = (value: unknown, node: unknown, pointer: string, depth: number) => {
    if (depth > 40) return;
    if (Array.isArray(value)) {
      const items = branches(schema, node).map((b) => b.items).find((i) => i !== undefined);
      if (items !== undefined) value.forEach((item, i) => walk(item, items, `${pointer}/${i}`, depth + 1));
      return;
    }
    const object = asObject(value);
    if (!object) return;
    const shapes = branches(schema, node).filter((b) => propertiesIn(b));
    if (shapes.length > 1) {
      for (const [field, given] of Object.entries(object)) {
        if (typeof given !== "string") continue;
        const defining = shapes.filter((shape) => propertiesIn(shape)![field] !== undefined);
        if (defining.length < 2) continue;
        const lists = defining.map((shape) => listedValues(schema, propertiesIn(shape)![field]));
        if (lists.some((l) => l === undefined)) continue;
        const allowed = [...new Set(lists.flat().filter((v): v is string => typeof v === "string"))];
        if (allowed.includes(given)) {
          const shape = defining.find((_, i) => lists[i]!.includes(given))!;
          for (const [key, inner] of Object.entries(object)) {
            const sub = propertiesIn(shape)![key];
            if (sub !== undefined) walk(inner, sub, `${pointer}/${key}`, depth + 1);
          }
          return;
        }
        found.push({ pointer, field, value: given, allowed: allowed.sort((a, b) => a.localeCompare(b, "en")), suggestion: closest(given, allowed) });
        return;
      }
    }
    const shape = shapes.length === 1 ? shapes[0]! : undefined;
    if (!shape) return;
    for (const [key, inner] of Object.entries(object)) {
      const sub = propertiesIn(shape)![key];
      if (sub !== undefined) walk(inner, sub, `${pointer}/${key}`, depth + 1);
    }
  };
  const sections = asObject(schema.properties) ?? {};
  for (const [section, value] of Object.entries(pkg)) if (section in sections) walk(value, sections[section], `/${section}`, 0);
  return found;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Sections the whole tenant shares in a solution's folder: a pull leaves them
 * out unless asked, and an apply sends them only with --include-tenant-wide, so a
 * file of one is either meant for the tenant or left over. One warning each.
 */
function checkTenantWide(disk: PackageOnDisk, schema: PackageSchema, solution: string | undefined): Finding[] {
  if (!solution) return [];
  const shared = tenantWideSections(schema);
  const skipped = targetSolutionSkips(schema);
  return Object.keys(disk.package)
    .filter((section) => shared.has(section) || skipped.has(section))
    .map((section) => {
      const source = disk.sources[section];
      return {
        code: TENANT_WIDE_CODE,
        severity: "warning" as const,
        file: Array.isArray(source) ? source[0]?.file : source?.file,
        path: section,
        message: skipped.has(section)
          ? `${section} is shared by the whole tenant, not this solution's, and the instance does not apply it in an import into one solution, also not with --include-tenant-wide: ` +
            "only an import without a target solution applies it (a folder without a solution, or a full-configuration package). Remove the file, or keep it in such a folder."
          : `${section} is shared by the whole tenant, not this solution's: apply leaves it out unless --include-tenant-wide, which changes it for every solution ` +
            "(an instance that does not publish include_tenant_wide imports it with every apply). Remove the file unless that is meant.",
      };
    });
}

/**
 * A finding inside a tenant-wide section of a solution's folder (a Model
 * Registry row's limit, a schema error in tenant_settings) is about what a
 * solution's apply leaves out unless asked: say so, so that fixing it is not
 * taken to change the tenant with the next apply.
 */
function noteTenantWide(findings: Finding[], schema: PackageSchema, solution: string | undefined): void {
  if (!solution) return;
  const shared = tenantWideSections(schema);
  const skipped = targetSolutionSkips(schema);
  for (const finding of findings) {
    if (finding.code === TENANT_WIDE_CODE || !finding.path) continue;
    const section = /^\/?([A-Za-z0-9_]+)/.exec(finding.path)?.[1];
    if (!section || !(shared.has(section) || skipped.has(section))) continue;
    finding.message += skipped.has(section)
      ? ` ${section} is tenant-wide: the instance does not apply it in an import into one solution, only in an import without a target solution.`
      : ` ${section} is tenant-wide: a solution's apply leaves it out unless --include-tenant-wide, which changes it for every solution of the tenant.`;
  }
}

/**
 * The package names another solution than cavelon.yaml, as after copying an
 * example under another name: harnesses.yaml holds no entry of that slug (or
 * name), or an agent's or suite's harness_slug names another. One warning per
 * section. Where the package has harnesses, an agent's harness_slug naming
 * one of them belongs to that one, and one naming none of them is a reference
 * the reference check reports; a suite's harness_slug, which that check does
 * not follow, warns here when it names none of them either. A solution named
 * by its id is not checked: the package cannot say it.
 */
function checkSolutionSlug(disk: PackageOnDisk, solution: string | undefined): Finding[] {
  if (!solution || UUID.test(solution)) return [];
  const pkg = disk.package;
  const harnesses = asList(pkg.harnesses);
  const own = harnesses.find((h) => h.slug === solution || h.name === solution);
  const slug = typeof own?.slug === "string" ? own.slug : solution;
  const findings: Finding[] = [];
  if (harnesses.length && !own) {
    const named = harnesses.map((h) => h.slug).filter((v): v is string => typeof v === "string");
    findings.push({
      code: SOLUTION_MISMATCH_CODE,
      severity: "warning",
      ...locate(disk, "/harnesses/0/slug"),
      message:
        `cavelon.yaml names the solution "${solution}", and the package's harnesses name ${quoted(named)}: ` +
        `rename the slug (and every harness_slug) to "${solution}", or set harness in cavelon.yaml to the package's.`,
    });
  }
  const packaged = new Set(harnesses.map((h) => h.slug).filter((v): v is string => typeof v === "string"));
  for (const section of harnesses.length ? ["test_suites"] : ["agents", "test_suites"]) {
    const entries = asList(pkg[section]);
    const fits = (name: string) => name === slug || packaged.has(name);
    const off = entries.flatMap((entry, i) => (typeof entry.harness_slug === "string" && !fits(entry.harness_slug) ? [{ i, name: entry.harness_slug }] : []));
    if (!off.length) continue;
    const names = [...new Set(off.map((o) => o.name))];
    findings.push({
      code: SOLUTION_MISMATCH_CODE,
      severity: "warning",
      ...locate(disk, `/${section}/${off[0]!.i}/harness_slug`),
      message:
        `${off.length} of the ${section} name${off.length === 1 ? "s" : ""} the solution ${quoted(names)} in harness_slug, and cavelon.yaml names "${slug}": ` +
        `set harness_slug to "${slug}".`,
    });
  }
  return findings;
}
