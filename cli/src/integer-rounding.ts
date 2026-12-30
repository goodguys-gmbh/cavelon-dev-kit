import type { ActingTarget } from "./acting.js";
import type { PackageSchema } from "./contracts.js";
import type { StoredPreview } from "./local-state.js";
import { locate, type PackageOnDisk } from "./package-files.js";
import { branches } from "./package-references.js";
import type { ProjectConfig } from "./project.js";

export type RoundingLocation = { file?: string; path: string; target_value?: bigint };
/** A failed comparison (null) requires a different warning from a successful one with no matches. */
export type RoundingCheck = RoundingLocation[] | null;

/** Only read the target for integers an older kit could have written via JSON.stringify. */
export function mayBeRounded(value: unknown): boolean {
  if (typeof value === "bigint") return String(Number(value)) === String(value);
  // Very large integers were written in exponent notation.
  if (typeof value === "number") return Number.isInteger(value) && !Number.isSafeInteger(value);
  return Boolean(value && typeof value === "object" && Object.values(value).some(mayBeRounded));
}

// Only schema-declared identities can override position. Free-form payloads
// often have a name, and a repeated name on either side is ambiguous.
function matchesByName(local: unknown[], target: unknown[], field: string) {
  const name = (row: unknown) => {
    const value = (row as Record<string, unknown> | null)?.[field];
    return typeof value === "string" && value.trim() ? value : undefined;
  };
  function indices(rows: unknown[]) {
    const map = new Map<string, number>();
    rows.forEach((row, i) => {
      const key = name(row);
      if (key) map.set(key, map.has(key) ? -1 : i);
    });
    return map;
  }
  const left = indices(local);
  const right = indices(target);
  return (item: unknown, i: number) => {
    const key = name(item);
    if (!key || left.get(key) === -1 || right.get(key) === -1) return target[i];
    const index = right.get(key);
    return index === undefined ? undefined : target[index];
  };
}

const protectedKey = /(?:^|[_-])(?:password|secret|secrets|credentials?|token|headers?|authorization|api[_-]?key|private[_-]?key|auth)(?:$|[_-])/i;

function protectedField(raw: unknown): boolean {
  const field = raw as Record<string, unknown> | undefined;
  return Boolean(field?.writeOnly || field?.["x-cavelon-secret"] || field?.format === "password");
}

/** Compare the values actually sent, retaining local indices for file and field locations. */
export function possibleRounding(disk: PackageOnDisk, sent: unknown, target: unknown, schema: PackageSchema): RoundingLocation[] {
  const found: RoundingLocation[] = [];
  function visit(local: unknown, remote: unknown, pointer: string, node: unknown, hidden: boolean) {
    if (remote == null || local == null || (typeof remote !== "bigint" && typeof remote !== "object")) return;
    const variants = node ? branches(schema, node) : [];
    hidden ||= protectedField(node) || variants.some(protectedField);
    if (typeof remote === "bigint") {
      const matches = typeof local === "bigint"
        ? local !== remote && String(local) === String(Number(remote))
        : typeof local === "number" && Number.isInteger(local) && local === Number(remote) && BigInt(local) !== remote;
      if (matches) {
        const { file, path } = locate(disk, pointer);
        found.push({ file, path, ...(!hidden && { target_value: remote }) });
      }
      return;
    }
    if (typeof local !== "object" || typeof remote !== "object") return;
    if (Array.isArray(local) && Array.isArray(remote)) {
      const items = variants.find(v => v.items)?.items;
      const fields = branches(schema, items).find(v => v.properties)?.properties;
      const key = ["slug", "name", "key"].find(k => fields && Object.hasOwn(fields, k));
      const match = key ? matchesByName(local, remote, key) : undefined;
      local.forEach((item, index) => visit(item, match ? match(item, index) : remote[index], pointer + "/" + index, items, hidden));
    } else {
      const fields = variants.find(v => v.properties)?.properties as Record<string, unknown> | undefined;
      for (const [key, child] of Object.entries(local)) {
        if (Object.hasOwn(remote, key)) visit(child, (remote as Record<string, unknown>)[key],
          pointer + "/" + key.replaceAll("~", "~0").replaceAll("/", "~1"), fields?.[key], hidden || protectedKey.test(key));
      }
    }
  }
  visit(sent, target, "", schema, false);
  return found;
}

export function roundingMessage(locations: RoundingCheck): string | undefined {
  if (!locations) return "Could not compare potentially rounded integers with the target export. Importing may overwrite exact values.";
  if (!locations.length) return undefined;
  const fields = locations.slice(0, 10).map(({ file, path, target_value }) =>
    (file ? file + " (" + path + ")" : path) + (target_value === undefined ? "" : " (target " + target_value + ")"));
  if (locations.length > fields.length) fields.push(`and ${locations.length - fields.length} more`);
  return "Possible rounding by an older kit in " + fields.join(", ") + ". Importing would replace the instance's exact integers.";
}

export function roundingHint(
  project: ProjectConfig,
  target: Pick<StoredPreview, "instance" | "tenant_id" | "harness" | "request">,
  acting: ActingTarget,
  check: RoundingCheck,
) {
  if (!check) return "Restore access to the target export and preview again, or have a person review the risk before confirming.";
  const { instance, tenant_id, harness, request } = target;
  const full = (request.package.manifest as { scope?: string })?.scope === "full_config";
  const same = project.instance === instance && tenant_id && tenant_id === acting.tenant?.id &&
    (project.tenant === tenant_id || project.tenant === acting.tenant.slug) &&
    (harness ? !full && (project.harness === harness.slug || project.harness === harness.id) : full && !project.harness);
  const correct = "Correct the indicated fields using the target values and preview again.";
  if (!same) return correct;
  const pull = request.include_tenant_wide ? "cavelon pull --include-tenant-wide" : "cavelon pull";
  return correct + " After reviewing local edits, you can also run `" + pull + "`.";
}
