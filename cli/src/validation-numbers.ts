/**
 * Ajv accepts only JS numbers. Keep the original data for dispatch and use a
 * numeric copy only for validation. Without a large bound, any finite integer
 * beyond the safe range has the same relationship to the schema's bounds.
 */
export function validationNumbers<T>(value: T, convert?: (n: bigint) => number): T {
  return convert || hasLargeInteger(value) ? project(value, convert) : value;
}

function project<T>(value: T, convert?: (n: bigint) => number): T {
  if (typeof value === "bigint") return (convert ?? finite)(value) as T;
  if (convert && isLargeNumber(value)) return convert(decimalInteger(value)) as T;
  if (Array.isArray(value)) return value.map(v => project(v, convert)) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, project(v, convert)])) as T;
}

function finite(n: bigint): number {
  const num = Number(n);
  return Number.isFinite(num) ? num : n < 0n ? -Number.MAX_VALUE : Number.MAX_VALUE;
}

export function isLargeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value);
}

// Match the decimal spelling published via JSON. BigInt(number) would instead
// expose the underlying binary approximation (e.g. …5808 instead of …6000).
let decimal: Intl.NumberFormat | undefined;
export function decimalInteger(value: number): bigint {
  decimal ??= new Intl.NumberFormat("en-US", { useGrouping: false });
  return BigInt(decimal.format(value));
}

export function hasLargeInteger(value: unknown): boolean {
  if (typeof value === "bigint" || isLargeNumber(value)) return true;
  if (value && typeof value === "object") {
    for (const key in value) {
      if (Object.hasOwn(value, key) && hasLargeInteger((value as Record<string, unknown>)[key])) return true;
    }
  }
  return false;
}

function collect(value: unknown, found: Set<bigint>): void {
  if (typeof value === "bigint") found.add(value);
  else if (isLargeNumber(value)) found.add(decimalInteger(value));
  else if (value && typeof value === "object") {
    for (const item of Object.values(value)) collect(item, found);
  }
}

const magnitude = (n: bigint) => n < 0n ? -n : n;
const byMagnitude = (a: bigint, b: bigint) => Number(magnitude(a) - magnitude(b));
const signed = (n: bigint, slot: number) => n < 0n ? -slot : slot;

type Components = Record<string, unknown>;
// Leave room between component bounds for request values. Between 2^53 and
// 2^54 each representable integer is two apart. One gap holds more distinct
// 16-digit literals than fit in a JSON string on the supported engines.
const GAP = 2 ** 28;
const plans = new WeakMap<Components, { slots: Map<bigint, number>; projected: Components }>();

function componentPlan(components: Components) {
  let plan = plans.get(components);
  if (!plan) {
    const bounds = new Set<bigint>();
    collect(components, bounds);
    const slots = new Map<bigint, number>();
    [...bounds].sort(byMagnitude).forEach((n, i) => slots.set(n, 2 ** 53 + (i + 1) * GAP));
    const projected = slots.size ? project(components, n => signed(n, slots.get(n)!)) : components;
    plan = { slots, projected };
    plans.set(components, plan);
  }
  return plan;
}

/**
 * OpenAPI publishes integer maxima beyond the safe range. Keep order and
 * equality across both numeric representations. If a contract introduces
 * multipleOf, check divisibility on the original values.
 */
export function validationRanks(value: unknown, schema: unknown, components: Components = {}) {
  const { slots, projected } = componentPlan(components);
  const integers = new Set(slots.keys());
  collect(value, integers);
  collect(schema, integers);
  const ranks = new Map<bigint, number>();
  const originals = new Map<number, bigint>();
  let previous = 2 ** 53 - 2;
  for (const n of [...integers].sort(byMagnitude)) {
    const slot = slots.get(n) ?? previous + 2;
    if (slot <= previous || slot >= 2 ** 54) throw new RangeError("Too many distinct large integers to validate.");
    previous = slot;
    const rank = signed(n, slot);
    ranks.set(n, rank);
    originals.set(rank, n);
  }
  return {
    components: projected,
    convert: (n: bigint) => ranks.get(n)!,
    message: (text: string) => text.replace(/-?\d{16,}/g, digits => originals.get(Number(digits))?.toString() ?? digits),
  };
}
