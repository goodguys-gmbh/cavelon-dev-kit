/**
 * Ajv accepts only JS numbers. Keep the original data for dispatch and use a
 * numeric copy only for validation. Without a large bound, any finite integer
 * beyond the safe range has the same relationship to the schema's bounds.
 */
export function validationNumbers<T>(value: T, convert?: (n: bigint) => number): T {
  if (typeof value === "bigint") return (convert ?? finite)(value) as T;
  if (convert && isLargeNumber(value)) return convert(decimalInteger(value)) as T;
  if (Array.isArray(value)) return value.map(v => validationNumbers(v, convert)) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, validationNumbers(v, convert)])) as T;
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
const decimal = new Intl.NumberFormat("en-US", { useGrouping: false });
function decimalInteger(value: number): bigint {
  return BigInt(decimal.format(value));
}

function collect(value: unknown, found: Set<bigint>): void {
  if (typeof value === "bigint") found.add(value);
  else if (isLargeNumber(value)) found.add(decimalInteger(value));
  else if (value && typeof value === "object") {
    for (const item of Object.values(value)) collect(item, found);
  }
}

/**
 * OpenAPI publishes integer maxima beyond the safe range. A bound and the
 * next integer can both round to the same double. Only for a request with
 * such numbers, give distinct values ordered slots above/below all safe
 * integers. Published constraints here compare order and equality. If a
 * contract introduces multipleOf, check divisibility on the original values.
 */
export function validationRanks(value: unknown, schema: unknown, components: unknown, includeBounds = false) {
  const integers = new Set<bigint>();
  collect(value, integers);
  if (!integers.size && !includeBounds) return undefined;
  collect(schema, integers);
  collect(components, integers);
  const ranks = new Map<bigint, number>();
  const originals = new Map<number, bigint>();
  // Consecutive representable doubles here are two apart.
  const magnitude = (n: bigint) => n < 0n ? -n : n;
  const ordered = [...integers].sort((a, b) => Number(magnitude(a) - magnitude(b)));
  ordered.forEach((n, i) => {
    const rank = (n < 0n ? -1 : 1) * (2 ** 53 + i * 2);
    ranks.set(n, rank);
    originals.set(rank, n);
  });
  return {
    convert: (n: bigint) => ranks.get(n)!,
    message: (text: string) => text.replace(/-?\d{16,}/g, digits => originals.get(Number(digits))?.toString() ?? digits),
  };
}
