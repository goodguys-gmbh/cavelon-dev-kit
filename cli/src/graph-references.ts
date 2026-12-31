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
  const slugs: string[] = [];
  for (const node of rows(registry.orchestration_nodes)) {
    const slug = name(node?.slug);
    if (!slug || scope(node) !== harness) return undefined;
    slugs.push(slug);
  }
  slugs.sort((a, b) => a.localeCompare(b, "en"));
  return digest([manifest.source_tenant_id, harness, slugs]);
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
  replace?: boolean;
  schemaErrors?: Finding[];
}

function targetIndex(value: unknown) {
  return Array.isArray(value) ? index(value) : undefined;
}

function targetProblem(visible: ReturnType<typeof targetIndex>, kind: string, slug: string, replacing: boolean, harness?: string) {
  if (!visible) return "is unverified. Could not check the target export. Verify the endpoint before confirming.";
  const matches = visible.get(slug);
  if (resolves(matches, harness)) {
    return replacing ? "exists only in the target export. Replace mode may remove it and skip this edge. Include the endpoint or use overwrite." : undefined;
  }
  if (matches) return "is ambiguous in the target export. Check harness_slug.";
  const inactive = kind === "agent" ? " The agent may be inactive on the instance." : "";
  return `was not found in the target export. The import may skip this edge.${inactive} Check the slug before confirming.`;
}

function describeInvalidRef(errors: Finding[], path: string, label: string) {
  // Leave the allowed kinds to the published schema, including any newer ones.
  for (const error of errors) {
    if (error.path === path || error.path?.startsWith(path + ".")) error.message = `${label} is invalid (${error.message}).`;
  }
}

function withSuggestion(message: string, near?: string) {
  return near ? { message: `${message} Did you mean "${near}"?`, suggestion: near } : { message };
}

export function checkEdges(disk: PackageOnDisk, options: EdgeCheck): Finding[] {
  const pkg = disk.package;
  const registry = object(pkg.registry_entities);
  if (!Array.isArray(registry?.graph_edges)) return [];
  const preview = "target" in options;
  const target = options.target;
  const visible = { agent: targetIndex(target?.agents), orchestration: targetIndex(object(target?.registry_entities)?.orchestration_nodes) };
  const local = { agent: index(pkg.agents, true), orchestration: index(registry.orchestration_nodes, true) };
  const replacing = { agent: Array.isArray(pkg.agents), orchestration: Array.isArray(registry.orchestration_nodes) };
  const complete = options.complete && Array.isArray(registry.orchestration_nodes);
  const harnesses = rows(pkg.harnesses);
  const fallback = harnesses.length > 1 ? undefined : name(harnesses[0]?.slug) ?? options.solution;
  const findings: Finding[] = [];
  rows(registry.graph_edges).forEach((edge, i) => {
    if (!edge || edge.is_active === false) return;
    const harness = scope(edge);
    const type = name(edge.edge_type)?.trim().toLowerCase() || "graph";
    const check = (side: string) => {
      const ref = object(edge[`${side}_node_ref`]);
      const slug = name(ref?.slug);
      const kind = name(ref?.kind);
      const at = `/registry_entities/graph_edges/${i}/${side}_node_ref`;
      const label = `The ${type} edge ${side} ${kind ?? "(no kind)"} "${slug ?? "(no slug)"}" in ${solution(harness ?? fallback)}`;
      if (!slug || (kind !== "agent" && kind !== "orchestration")) {
        describeInvalidRef(options.schemaErrors ?? [], locate(disk, at).path, label);
        return;
      }
      const scopes = local[kind].get(slug);
      if (resolves(scopes, harness)) return;
      let reason: string | undefined = "cannot be resolved in the package. Check the slug and run `cavelon apply` for a preview.";
      if (scopes) reason = `is ambiguous across ${[...scopes].slice(0, 5).join(", ")}. Set harness_slug on the edge.`;
      else if (preview) reason = targetProblem(visible[kind], kind, slug, Boolean(options.replace && replacing[kind]), harness);
      if (!reason) return;
      const warn = complete && kind === "orchestration" && !scopes && (!harness || harness === options.solution);
      findings.push({
        code: OPEN_ENDPOINT,
        severity: warn ? "warning" : "notice",
        ...locate(disk, at + "/slug"),
        ...withSuggestion(`${label} ${reason}`, preview && !visible[kind] ? undefined : suggestion(slug, local[kind].keys())),
      });
    };
    check("from");
    check("to");
  });
  return findings;
}

/** Keep both reports unless one server message and one local endpoint identify the same edge. */
export function edgeWarnings(reported: unknown, local: Finding[], pkg: Row) {
  const edges = Array.isArray(reported) ? reported.filter((edge): edge is string => typeof edge === "string") : [];
  if (!edges.length || !local.length) return { edges, notices: local };
  const sent = rows(object(pkg.registry_entities)?.graph_edges);
  const positions = new Map<string, number | null>();
  edges.forEach((message, i) => {
    const index = /^registry_entities\.graph_edges\[(\d+)\] left out \(/.exec(message)?.[1];
    if (index) positions.set(index, positions.has(index) ? null : i);
  });
  const matches = new Map<number, { finding: Finding; missing: boolean } | null>();
  for (const finding of local) {
    const [, index, side] = /^registry_entities\.graph_edges\[(\d+)\]\.(from|to)_node_ref\.slug$/.exec(finding.path ?? "") ?? [];
    if (!index) continue;
    const pos = positions.get(index);
    if (pos == null) continue;
    const edge = sent[Number(index)];
    const from = object(edge?.from_node_ref);
    const to = object(edge?.to_node_ref);
    if (!from || !to) continue;
    const pair = `${from.kind}:${from.slug} -> ${to.kind}:${to.slug}`;
    const type = name(edge?.edge_type)?.trim() || "?";
    const prefix = `registry_entities.graph_edges[${index}] left out (${pair}, ${type}) — `;
    if (!edges[pos]!.startsWith(prefix)) continue;
    const reason = edges[pos]!.slice(prefix.length);
    const endpoint = side === "from" ? "source" : "target";
    const missing = reason.startsWith(`${endpoint} endpoint not found.`) || reason.startsWith("source and target endpoint not found.");
    matches.set(pos, matches.has(pos) ? null : { finding, missing });
  }
  const merged = new Set<Finding>();
  for (const [pos, match] of matches) {
    if (!match?.finding.file || !match.finding.line) continue;
    const { finding, missing } = match;
    const fix = missing && finding.suggestion ? ` Did you mean "${finding.suggestion}"?` : "";
    edges[pos] = `${finding.file}:${finding.line} ${edges[pos]}${fix}`;
    merged.add(finding);
  }
  return { edges, notices: local.filter(finding => !merged.has(finding)) };
}

function uncheckedBinding(registry: Row | undefined, binding: string, otherSolution: boolean) {
  if (!Array.isArray(registry?.triggers)) return "The package omits the trigger list.";
  // A solution keeps its channel triggers. They are never copied with the package.
  if (binding.startsWith("channel-")) return "Channel triggers stay on the instance.";
  if (otherSolution) return "The trigger's solution is unclear.";
  return undefined;
}

function matchesTrigger(matches: Set<string | undefined>, harness?: string) {
  return matches.has(harness) || matches.has(undefined) || (!harness && matches.size === 1);
}

export function checkTriggerStarts(disk: PackageOnDisk, fallback: string | undefined, schemaErrors: Finding[]): Finding[] {
  const pkg = disk.package;
  const registry = object(pkg.registry_entities);
  const triggers = index(registry?.triggers);
  const harnesses = rows(pkg.harnesses);
  const single = harnesses.length === 1 ? name(harnesses[0]?.slug) : undefined;
  const seen = new Map<string, string>();
  const firstSolution = new Map<string, string>();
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
    if (matches && matchesTrigger(matches, harness)) {
      const previous = firstSolution.get(binding);
      if (harness && previous) {
        findings.push({ code: "graph_trigger_unchecked", severity: "notice", ...where,
          message: `${selected}. A start in ${solution(previous)} selects the same name. Check the server's apply preview for conflicts.` });
      } else if (harness) firstSolution.set(binding, harness);
      return;
    }
    const unchecked = uncheckedBinding(registry, binding, Boolean(matches));
    if (unchecked) {
      findings.push({ code: "graph_trigger_unchecked", severity: "notice", ...where,
        message: `${selected}. ${unchecked} Check the binding in the apply preview.` });
      return;
    }
    findings.push({
      code: "graph_trigger_invalid", severity: "error", ...where,
      ...withSuggestion(`${selected}. The package lists no such trigger. Choose a listed trigger or add it.`, suggestion(binding, triggers.keys())),
    });
  });
  return findings;
}
