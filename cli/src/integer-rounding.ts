import { entryLabel, locate, type PackageOnDisk } from "./package-files.js";

export type RoundingLocation = { file?: string; path: string };

export const ROUNDING_HINT = "Run `cavelon pull` to restore the instance's digits or correct the value and preview again.";

/** Only read the target for integers an older kit could have written via JSON.stringify. */
export function mayBeRounded(value: unknown): boolean {
  if (typeof value === "bigint") return String(Number(value)) === String(value);
  // Very large integers were written in exponent notation.
  if (typeof value === "number") return Number.isInteger(value) && !Number.isSafeInteger(value);
  return Boolean(value && typeof value === "object" && Object.values(value).some(mayBeRounded));
}

/** Compare the values actually sent, retaining local indices for file and field locations. */
export function possibleRounding(disk: PackageOnDisk, sent: unknown, target: unknown): RoundingLocation[] {
  const found: RoundingLocation[] = [];
  function visit(local: unknown, remote: unknown, pointer: string) {
    if (typeof remote === "bigint") {
      const matches = typeof local === "bigint"
        ? local !== remote && String(local) === String(Number(remote))
        : typeof local === "number" && Number.isInteger(local) && local === Number(remote) && BigInt(local) !== remote;
      if (matches) {
        const { file, path } = locate(disk, pointer);
        found.push({ file, path });
      }
      return;
    }
    if (!local || !remote || typeof local !== "object" || typeof remote !== "object") return;
    if (Array.isArray(local) && Array.isArray(remote)) {
      // The order of files in tests/ need not be the export order.
      const byName = new Map<string, unknown>();
      for (const item of remote) {
        const label = entryLabel(item);
        if (label) byName.set(label, byName.has(label) ? undefined : item);
      }
      local.forEach((item, index) => {
        const label = entryLabel(item);
        visit(item, label ? byName.get(label) : remote[index], pointer + "/" + index);
      });
    } else {
      for (const [key, child] of Object.entries(local)) {
        if (Object.hasOwn(remote, key)) visit(child, (remote as Record<string, unknown>)[key],
          pointer + "/" + key.replaceAll("~", "~0").replaceAll("/", "~1"));
      }
    }
  }
  visit(sent, target, "");
  return found;
}

export function roundingMessage(locations: RoundingLocation[]): string {
  const fields = locations.slice(0, 10).map(({ file, path }) => file ? file + " (" + path + ")" : path);
  if (locations.length > fields.length) fields.push(`and ${locations.length - fields.length} more`);
  return "Possible rounding by an older kit in " + fields.join(", ") + ". Importing would replace the instance's exact integers.";
}
