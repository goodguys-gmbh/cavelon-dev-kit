import { expect, it } from "vitest";
import { parseJson, stringifyJson } from "../src/integer-json.js";

it.each([
  "9007199254740991", "-9007199254740991", "9007199254740992", "-9007199254740992",
  "9007199254740993", "-9007199254740993", "1234567890123456789012345678901234567890",
  '[0,1234567890123456789,0,-1234567890123456789,0,{"0":0,"id":"1234567890123456789"}]',
  '{"__proto__":{"id":1234567890123456789},"constructor":9007199254740993,"text":"[0,1234567890123456789]"}',
])("round-trips %s with the original number tokens", raw => {
  expect(stringifyJson(parseJson(raw))).toBe(raw);
});

it("retains ordinary JSON behavior for safe numbers, decimals, duplicate keys and strings", () => {
  const raw = '{"a":9007199254740993,"a":0,"b":[-0,1.25,2e+3,9007199254740991,1234567890123456789.0],"s":"\\u0030"}';
  expect(parseJson(raw)).toEqual(JSON.parse(raw));
  expect(parseJson("9007199254740992")).toBe(9007199254740992n);
  expect(stringifyJson({ x: undefined, y: [undefined, -0, 9007199254740993n] }, null, 2))
    .toBe('{\n  "y": [\n    null,\n    0,\n    9007199254740993\n  ]\n}');
});

it.each(["[1234567890123456789,]", "/* hi */ 1234567890123456789", "01234567890123456789", "1234567890123456789."])(
  "keeps the JSON grammar strict for %s", raw => expect(() => parseJson(raw)).toThrow(SyntaxError),
);

it("explains excessive nesting without exposing runtime stack errors", () => {
  const deep = "[".repeat(12000) + "1234567890123456789" + "]".repeat(12000);
  expect(() => parseJson(deep)).toThrow(/nested too deeply/i);
  expect(() => stringifyJson(JSON.parse(deep))).toThrow(/nested too deeply/i);
});
