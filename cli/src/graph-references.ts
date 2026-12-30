import { digest } from "./local-state.js";
import { locate, type Finding, type PackageOnDisk } from "./package-files.js";
import { closest } from "./package-references.js";

type Row = Record<string, unknown>;
const object = (v: unknown) => v && typeof v === "object" && !Array.isArray(v) ? v as Row : undefined;
const rows = (v: unknown) => Array.isArray(v) ? v.map(object) : [];
const name = (v: unknown) => typeof v === "string" && v ? v : undefined;
const scope = (row?: Row) => name(row?.harness_slug);
const solution = (slug?: string) => slug ? `solution "${slug}"` : "an unspecified solution";

export const OPEN_ENDPOINT = "graph_endpoint_unresolved";

/** Only a native solution pull can establish a complete list, including inactive nodes.
 * Keep the evidence independent of edits to the edges in the same file. */
export function nodeInventoryDigest(pkg: Row, harness: string): string | undefined {
  const manifest = object(pkg.manifest);
  const registry = object(pkg.registry_entities);
  const solutions = rows(pkg.harnesses);
  if (manifest?.scope !== "agent_graph" || !name(manifest.source_tenant_id) || manifest.left_out || solutions.length !== 1 || solutions[0]?.slug !== harness ||
      !Array.isArray(registry?.orchestration_nodes) || !Array.isArray(registry.graph_edges)) return undefined;
  const nodes = rows(registry.orchestration_nodes);
  if (nodes.some(n => !name(n?.slug) || scope(n) !== harness)) return undefined;
  return digest([manifest.source_tenant_id, harness, nodes.map(n => n!.slug).sort()]);
}

function index(value: unknown, preferActive = false) {
  const bySlug = new Map<string, Set<string | undefined>>();
  const inactive = new Map<string, Set<string | undefined>>();
  for (const row of rows(value)) {
    const slug = name(row?.slug);
    if (!slug) continue;
    const entries = preferActive && row?.is_active === false ? inactive : bySlug;
    const scopes = entries.get(slug) ?? new Set();
    scopes.add(scope(row));
    entries.set(slug, scopes);
  }
  // The graph uses active nodes. The importer can still bind an inactive endpoint by slug.
  for (const [slug, scopes] of inactive) if (!bySlug.has(slug)) bySlug.set(slug, scopes);
  return bySlug;
}

// The package graph accepts an exact solution, a unique candidate, or an unscoped fallback.
function resolves(scopes: Set<string | undefined> | undefined, harness?: string) {
  return scopes && (scopes.has(harness) || scopes.size === 1 || scopes.has(undefined));
}

function suggestion(slug: string, names: Iterable<string>) {
  const near = slug.length <= 100 ? closest(slug, [...names].filter(n => n.length <= 100)) : undefined;
  return near && near !== slug ? near : undefined;
}

interface EdgeCheck {
  solution?: string;
  complete?: boolean;
  /** Present only for an apply preview. An unavailable export proves nothing. */
  target?: Row;
  schemaErrors?: Finding[];
}

export function checkEdges(disk: PackageOnDisk, options: EdgeCheck): Finding[] {
  const pkg = disk.package;
  const registry = object(pkg.registry_entities);
  if (!Array.isArray(registry?.graph_edges)) return [];
  const preview = "target" in options;
  const target = options.target;
  const remote = { agent: target?.agents, orchestration: object(target?.registry_entities)?.orchestration_nodes };
  const visible = { agent: index(remote.agent), orchestration: index(remote.orchestration) };
  const local = { agent: index(pkg.agents, true), orchestration: index(registry.orchestration_nodes, true) };
  const complete = options.complete && Array.isArray(registry.orchestration_nodes);
  const harnesses = rows(pkg.harnesses);
  const fallback = harnesses.length > 1 ? undefined : name(harnesses[0]?.slug) ?? options.solution;
  const findings: Finding[] = [];
  rows(registry.graph_edges).forEach((edge, i) => {
    if (!edge || edge.is_active === false) return;
    const harness = scope(edge);
    const type = name(edge.edge_type)?.trim().toLowerCase() || "graph";
    for (const side of ["from", "to"]) {
      const ref = object(edge[`${side}_node_ref`]);
      const slug = name(ref?.slug);
      const kind = name(ref?.kind);
      const at = `/registry_entities/graph_edges/${i}/${side}_node_ref`;
      const label = `The ${type} edge ${side} ${kind ?? "(no kind)"} "${slug ?? "(no slug)"}" in ${solution(harness ?? fallback)}`;
      if (!slug || (kind !== "agent" && kind !== "orchestration")) {
        // Leave the allowed kinds to the published schema, including any newer ones.
        const path = locate(disk, at).path;
        for (const error of options.schemaErrors ?? []) {
          if (error.path === path || error.path?.startsWith(path + ".")) error.message = `${label} is invalid (${error.message}).`;
        }
        continue;
      }
      const scopes = local[kind].get(slug);
      if (resolves(scopes, harness)) continue;
      let reason: string;
      if (scopes) {
        reason = `is ambiguous across ${[...scopes].slice(0, 5).join(", ")}. Set harness_slug on the edge.`;
      } else if (!preview) {
        reason = "cannot be resolved in the package. Check the slug and run `cavelon apply` for a preview.";
      } else {
        const matches = visible[kind].get(slug);
        if (resolves(matches, harness)) continue;
        reason = matches ? "is ambiguous in the target export. Check harness_slug."
          : !Array.isArray(remote[kind]) ? "is unverified. Could not check the target export. Verify the endpoint before confirming."
          : "was not found in the target export. The import may skip this edge." +
            (kind === "agent" ? " The agent may be inactive on the instance." : "") + " Check the slug before confirming.";
      }
      const near = scopes ? undefined : suggestion(slug, local[kind].keys());
      findings.push({
        code: OPEN_ENDPOINT,
        severity: !preview && complete && kind === "orchestration" && !scopes && (!harness || harness === options.solution) ? "warning" : "notice",
        ...locate(disk, at + "/slug"),
        message: `${label} ${reason}` + (near ? ` Did you mean "${near}"?` : ""),
        ...(near && { suggestion: near }),
      });
    }
  });
  return findings;
}

export function checkTriggerStarts(disk: PackageOnDisk, fallback: string | undefined, schemaErrors: Finding[]): Finding[] {
  const pkg = disk.package;
  const registry = object(pkg.registry_entities);
  const triggers = index(registry?.triggers);
  const harnesses = rows(pkg.harnesses);
  const single = harnesses.length === 1 ? name(harnesses[0]?.slug) : undefined;
  const seen = new Map<string, string>();
  const findings: Finding[] = [];
  rows(registry?.orchestration_nodes).forEach((node, i) => {
    if (!node || node.is_active === false || name(node.node_type)?.trim().toLowerCase() !== "trigger_start") return;
    const slug = name(node.slug);
    if (!slug) return;
    const harness = scope(node) ?? single;
    const where = locate(disk, `/registry_entities/orchestration_nodes/${i}/config/trigger_slug`);
    const binding = name(object(node.config)?.trigger_slug)?.trim();
    if (!binding) {
      const message = `Trigger Start "${slug}" in ${solution(harness ?? fallback)} needs a trigger. Set config.trigger_slug.`;
      const config = where.path.slice(0, -".trigger_slug".length);
      const existing = schemaErrors.find(f => f.path === where.path || (f.path === config && f.message.includes('"trigger_slug"')));
      if (existing) existing.message = message;
      else findings.push({ code: "graph_trigger_invalid", severity: "error", ...where, message });
      return;
    }
    const selected = `Trigger Start "${slug}" selects "${binding}" in ${solution(harness ?? fallback)}`;
    const key = JSON.stringify([harness, binding]);
    const first = seen.get(key);
    if (first) {
      findings.push({ code: "graph_trigger_duplicate", severity: "error", ...where,
        message: `${selected}, already selected by "${first}". Keep one active start per trigger.` });
      return;
    }
    seen.set(key, slug);
    const matches = triggers.get(binding);
    if (matches && (matches.has(harness) || matches.has(undefined) || (!harness && matches.size === 1))) return;
    // A solution keeps its channel triggers. They are never copied with the package.
    const unchecked = !Array.isArray(registry?.triggers) ? "The package omits the trigger list."
      : binding.startsWith("channel-") ? "Channel triggers stay on the instance."
      : matches ? "The trigger's solution is unclear." : undefined;
    const near = !unchecked && suggestion(binding, triggers.keys());
    findings.push({
      code: unchecked ? "graph_trigger_unchecked" : "graph_trigger_invalid", severity: unchecked ? "notice" : "error", ...where,
      message: `${selected}. ` + (unchecked ? `${unchecked} Check the binding in the apply preview.`
        : "The package lists no such trigger. Choose a listed trigger or add it." + (near ? ` Did you mean "${near}"?` : "")),
      ...(near && { suggestion: near }),
    });
  });
  return findings;
}
