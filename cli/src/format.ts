import { stringifyJson } from "./integer-json.js";
import { shellWord } from "./shell.js";

/** Short, plain text for a person; agents use --json. */

/** Rows as aligned columns, each cell cut at `maxWidth`; the columns in `whole` (a command to copy) are never cut. */
export function table(rows: Array<Record<string, unknown>>, columns: string[], maxWidth = 60, whole: string[] = []): string {
  if (rows.length === 0) return "";
  const cell = (value: unknown, column: string): string => {
    const text = value === null || value === undefined ? "" : typeof value === "object" ? stringifyJson(value) : String(value);
    const oneLine = text.replace(/\s+/g, " ");
    return oneLine.length > maxWidth && !whole.includes(column) ? `${oneLine.slice(0, maxWidth - 1)}…` : oneLine;
  };
  const cells = rows.map((row) => columns.map((c) => cell(row[c], c)));
  const widths = columns.map((c, i) => Math.max(c.length, ...cells.map((r) => r[i]!.length)));
  const line = (values: string[]) =>
    values
      .map((v, i) => (i === values.length - 1 ? v : v.padEnd(widths[i]!)))
      .join("  ")
      .trimEnd();
  return [line(columns.map((c) => c.toUpperCase())), ...cells.map(line)].join("\n");
}

export function keyValues(pairs: Array<[string, unknown]>): string {
  const shown = pairs.filter(([, v]) => v !== undefined);
  const width = Math.max(0, ...shown.map(([k]) => k.length));
  return shown
    .map(([k, v]) => `${`${k}:`.padEnd(width + 1)} ${v === null ? "-" : typeof v === "object" ? stringifyJson(v) : String(v)}`)
    .join("\n");
}

export function moreHint(nextCursor: string | null | undefined, command: string): string {
  return nextCursor ? `\nMore: ${command} --cursor ${shellWord(nextCursor)}` : "";
}

/** Cut a long text, saying how much was left out. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}… (${text.length - max} more characters)`;
}

/** Import warnings can end with both the fix and its package path. */
export function importWarningLines(warnings: string[]): { text: string; shortened: boolean } {
  const maxLength = 300;
  const headLength = 80;
  const marker = " … ";
  const tailLength = maxLength - headLength - marker.length;
  let shortened = warnings.length > 10;
  const shown = warnings.slice(0, 10).map((warning) => {
    if (warning.length <= maxLength) return `\n  - ${warning}`;
    shortened = true;
    const graphemes = new Intl.Segmenter().segment(warning);
    // Drop each entire grapheme that overlaps the omitted middle.
    const first = graphemes.containing(headLength)!;
    const last = graphemes.containing(warning.length - tailLength - 1)!;
    return `\n  - ${warning.slice(0, first.index)}${marker}${warning.slice(last.index + last.segment.length)}`;
  });
  if (warnings.length > shown.length) shown.push(`\n  … ${warnings.length - shown.length} more`);
  return { text: shown.join(""), shortened };
}

/** An instance's blocker sentences under one key, each on its own line, at most `max` of them. */
export function blockerLines(blockers: string[], max = 10): string {
  const shown = blockers.slice(0, max).map((b) => `\n  - ${clip(b, 400)}`);
  return `blockers:${shown.join("")}${blockers.length > max ? `\n  … ${blockers.length - max} more (--json)` : ""}`;
}
