import type { OpenApiDoc } from "./contracts.js";
import { parseJson } from "./integer-json.js";

interface Source {
  text: string;
  doc: OpenApiDoc;
  exact?: WeakMap<object, object>;
}

// Reuse only identical content. Each request still checks its own instance,
// tenant, cache age and ETag. Keep at most one document alive on our own.
let last: Source | undefined;
const sources = new WeakMap<OpenApiDoc, Source>();

export function readOpenApi(text: string): OpenApiDoc {
  if (last?.text === text) return last.doc;
  const doc = JSON.parse(text) as OpenApiDoc;
  if (doc && typeof doc === "object" && doc.paths) {
    last = { text, doc };
    sources.set(doc, last);
  }
  return doc;
}

export function nativeNumbers(doc: OpenApiDoc): boolean {
  return sources.has(doc);
}

/** Resolve an inline schema or the whole contract with its original integer digits. */
export function exactOpenApiNode<T extends object>(doc: OpenApiDoc, node: T): T {
  const source = sources.get(doc);
  if (!source) return node;
  if (!source.exact) {
    const nodes = new WeakMap<object, object>();
    function pair(ordinary: unknown, exact: unknown) {
      if (!ordinary || typeof ordinary !== "object" || !exact || typeof exact !== "object") return;
      nodes.set(ordinary, exact);
      for (const key of Object.keys(ordinary)) {
        pair((ordinary as Record<string, unknown>)[key], (exact as Record<string, unknown>)[key]);
      }
    }
    pair(doc, parseJson(source.text));
    source.exact = nodes;
  }
  return (source.exact.get(node) as T | undefined) ?? node;
}
