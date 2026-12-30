import { createScanner, SyntaxKind, visit } from "jsonc-parser";

/** Only decimal integer literals get extended precision. Floats retain JSON.parse semantics. */
function integer(value: number, source: string): number | bigint {
  return !Number.isSafeInteger(value) && /^[-+]?\d+$/.test(source) ? BigInt(source) : value;
}

/** YAML intAsBigInt also converts ordinary integers, which still belong in number fields. */
export function safeInteger(_key: unknown, value: unknown): unknown {
  return typeof value === "bigint" && Number.isSafeInteger(Number(value)) ? Number(value) : value;
}

export function isJsonNumber(value: unknown): value is number | bigint {
  return typeof value === "bigint" || (typeof value === "number" && Number.isFinite(value));
}

export function numericArgument(raw: string): number | bigint {
  return integer(Number(raw), raw.trim());
}

// The supported runtimes include Node 20, which has neither source text nor rawJSON.
const hasSource = JSON.parse("1", (_key, _value, context?: { source?: string }) => context?.source) === "1";
const { rawJSON } = JSON as JSON & { rawJSON?: (text: string) => unknown };

export class JsonDepthError extends Error {
  constructor() { super("JSON is nested too deeply. Reduce the number of nested objects or arrays."); }
}

function withDepthMessage<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof RangeError && /stack|recursion/i.test(error.message)) throw new JsonDepthError();
    throw error;
  }
}

export function parseJson(text: string): unknown {
  return withDepthMessage(() => parse(text));
}

function parse(text: string): unknown {
  // Avoid a reviver walk for the common case, including long IDs already quoted as strings.
  if (!/(?:^|[,:]|\[)\s*-?\d{16}/.test(text)) return JSON.parse(text);
  if (!hasSource) return parseWithOffsets(text);
  return JSON.parse(text, (_key, value: unknown, context?: { source?: string }) =>
    typeof value === "number" && context?.source ? integer(value, context.source) : value);
}

function parseWithOffsets(text: string): unknown {
  // The visitor tolerates comments and malformed input. Check strict JSON before using its offsets.
  JSON.parse(text);
  type Container = Record<string, unknown> | unknown[];
  const stack: Container[] = [];
  const root: Record<string, unknown> = {};
  let parent: Container = root;
  let key = "";
  function add(value: unknown) {
    if (Array.isArray(parent)) parent.push(value);
    else Object.defineProperty(parent, key, { value, writable: true, enumerable: true, configurable: true });
  }
  function enter(child: Container) {
    add(child);
    stack.push(parent);
    parent = child;
  }
  function leave() { parent = stack.pop()!; }
  visit(text, {
    onObjectBegin: () => enter({}),
    onObjectProperty(name) { key = name; },
    onObjectEnd: leave,
    onArrayBegin: () => enter([]),
    onArrayEnd: leave,
    onLiteralValue(value, offset, length) {
      add(typeof value === "number" ? integer(value, text.slice(offset, offset + length)) : value);
    },
  });
  return root[""];
}

type Replacer = (key: string, value: unknown) => unknown;

/** JSON.stringify with numeric bigint tokens, including in pretty output and sorted comparisons. */
export function stringifyJson(value: unknown, replace?: Replacer | null, space?: number): string {
  return withDepthMessage(() => stringify(value, replace, space));
}

function stringify(value: unknown, replace?: Replacer | null, space?: number): string {
  if (rawJSON) {
    return JSON.stringify(value, (key, item: unknown) => {
      const v = replace ? replace(key, item) : item;
      return typeof v === "bigint" ? rawJSON(String(v)) : v;
    }, space);
  }

  // On older engines use zero tokens by ordinal. JSON values cannot collide with a
  // sentinel string, and the scanner never touches a key or digits inside text.
  let zeros = 0;
  const replacements = new Map<number, string>();
  const json = JSON.stringify(value, (key, item: unknown) => {
    const v = replace ? replace(key, item) : item;
    if (typeof v === "bigint") {
      replacements.set(zeros++, String(v));
      return 0;
    }
    if (v === 0) zeros++;
    return v;
  }, space);
  if (!replacements.size) return json;
  const scanner = createScanner(json, true);
  let index = 0;
  let start = 0;
  const parts: string[] = [];
  for (let token = scanner.scan(); token !== SyntaxKind.EOF; token = scanner.scan()) {
    if (token !== SyntaxKind.NumericLiteral || scanner.getTokenValue() !== "0") continue;
    const digits = replacements.get(index++);
    if (digits === undefined) continue;
    parts.push(json.slice(start, scanner.getTokenOffset()), digits);
    start = scanner.getPosition();
  }
  parts.push(json.slice(start));
  return parts.join("");
}
