import type { ActingTarget } from "./acting.js";
import type { StoredPreview } from "./local-state.js";
import { locate, type PackageOnDisk } from "./package-files.js";
import { decimalInteger, isLargeNumber } from "./validation-numbers.js";
import type { ProjectConfig } from "./project.js";

export type RoundingLocation = { file?: string; path: string };
/** A failed comparison (null) requires a different warning from a successful one with no matches. */
export type RoundingCheck = RoundingLocation[] | null;

function rounded(n: bigint): bigint | undefined {
  const value = Number(n);
  return Number.isFinite(value) ? decimalInteger(value) : undefined;
}

export function mayBeRounded(value: unknown): boolean {
  if (typeof value === "bigint") return rounded(value) === value;
  if (isLargeNumber(value)) return true;
  return Boolean(value && typeof value === "object" && Object.values(value).some(mayBeRounded));
}

function integers(value: unknown, visit: (n: bigint, path: string) => void, path = ""): void {
  if (typeof value === "bigint") visit(value, path);
  else if (isLargeNumber(value)) visit(decimalInteger(value), path);
  else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      integers(child, visit, path + "/" + key.replaceAll("~", "~0").replaceAll("/", "~1"));
    }
  }
}

/** Names and positions can change during an import. Count across the whole
 * target instead, including cases where it already contains both integers. */
export function possibleRounding(disk: PackageOnDisk, sent: unknown, target: unknown): RoundingLocation[] {
  const counts = new Map<bigint, number>();
  integers(target, n => counts.set(n, (counts.get(n) ?? 0) + 1));
  const paths = new Map<bigint, string[]>();
  integers(sent, (n, pointer) => {
    if (!paths.has(n)) paths.set(n, []);
    paths.get(n)!.push(pointer);
  });
  // Removing a different field may hide an extra rounded copy. Look for
  // missing exact values instead, even when several round to the same number.
  const suspect = new Set<bigint>();
  for (const [n, count] of counts) {
    if ((paths.get(n)?.length ?? 0) >= count) continue;
    const old = rounded(n);
    if (old !== undefined && old !== n) suspect.add(old);
  }
  const found: RoundingLocation[] = [];
  for (const [n, pointers] of paths) {
    if (!suspect.has(n)) continue;
    // We cannot identify which copy was rounded. Show all candidates, never their values.
    for (const pointer of pointers) {
      const { file, path } = locate(disk, pointer);
      found.push({ file, path });
    }
  }
  return found;
}

export function roundingMessage(locations: RoundingCheck): string | undefined {
  if (!locations) return "Could not compare potentially rounded integers with the target export. Importing may overwrite exact values.";
  if (!locations.length) return undefined;
  const fields = locations.slice(0, 10).map(({ file, path }) => file ? file + " (" + path + ")" : path);
  if (locations.length > fields.length) fields.push(`and ${locations.length - fields.length} more`);
  return "Possible rounding by an older kit in " + fields.join(", ") + ". Importing may replace exact integers.";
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
  const correct = "Correct the indicated fields and preview again.";
  const include = request.include_tenant_wide ? " with --include-tenant-wide" : "";
  if (!same) return "Pull the previewed target" + include + " into a separate empty folder to check the original digits. " + correct;
  const pull = request.include_tenant_wide ? "cavelon pull --include-tenant-wide" : "cavelon pull";
  return correct + " After reviewing local edits, you can also run `" + pull + "`.";
}
