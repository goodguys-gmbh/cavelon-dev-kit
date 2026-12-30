import { isAlias, isScalar, parseDocument, visit, YAMLParseError, type ParseOptions } from "yaml";
import { safeInteger } from "./integer-json.js";

export function integerDocument(text: string, options?: ParseOptions) {
  const doc = parseDocument(text, { ...options, intAsBigInt: true });
  if (doc.errors.length) return doc;
  // YAML checks scalar equality before converting keys to JS properties.
  // 1n (from 1), 1 (from 1.0), "1" and aliases all write the same property.
  visit(doc, {
    Map(_, map) {
      if (map.items.every(({ key }) => isScalar(key) && typeof key.value === "string")) return;
      const keys = new Set<string>();
      for (const { key } of map.items) {
        const node = isAlias(key) ? key.resolve(doc) : key;
        if (!isScalar(node)) continue;
        const name = String(node.value ?? "");
        if (keys.has(name)) {
          const [start, end] = node.range ?? [0, 0];
          doc.errors.push(new YAMLParseError([start, end], "DUPLICATE_KEY", "Map keys must be unique"));
          return visit.BREAK;
        }
        keys.add(name);
      }
    },
  });
  return doc;
}

export function parseIntegerYaml(text: string): unknown {
  const doc = integerDocument(text);
  if (doc.errors.length) throw doc.errors[0];
  return doc.toJS({ maxAliasCount: 1000, reviver: safeInteger });
}
