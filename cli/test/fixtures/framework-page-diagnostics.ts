const page = { type: "integer", minimum: 1 };
const nullablePage = { type: ["integer", "null"], minimum: 1 };
const enumOf = (...values: string[]) => ({ type: "string", enum: values });
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) =>
  ({ type: "object", properties, required, additionalProperties: false });
const arrayOf = (items: Record<string, unknown>) => ({ type: "array", items });
const ref = (name: string) => ({ $ref: "#/components/schemas/" + name });

/** Test-only OpenAPI overlay for the optional page diagnostics contract. */
export function withPageDiagnostics(doc: Record<string, any>) {
  const schemas = doc.components.schemas;
  schemas.PageDiagnostics = object({
    status: enumOf("complete", "partial", "unknown", "not_paginated"),
    page_status: arrayOf(object({ page, status: enumOf("text", "blank", "no_text", "failed", "unknown") })),
    warnings: arrayOf(object({
      code: enumOf("partial_conversion", "page_failed", "image_text_unread",
        "page_without_text", "page_unverified", "ocr_step_failed"),
      page: nullablePage,
    })),
  });
  const legacy = { format: enumOf("markdown", "text"), text: { type: "string" }, pages: nullablePage };
  schemas.ConvertedDocumentLegacy = object(legacy);
  schemas.ConvertedDocumentWithDiagnostics = object({ ...legacy, diagnostics: ref("PageDiagnostics") });
  for (const tool of ["doc2md", "ocr"]) {
    const operation = doc.paths![`/api/v1/framework/tools/${tool}`]!.post!;
    operation.parameters = [...(operation.parameters ?? []), {
      name: "diagnostics", in: "query", required: false, schema: { type: "boolean", default: false },
      description: "Include optional page diagnostics.",
    }];
    operation.responses["200"].content["application/json"].schema = {
      oneOf: [ref("ConvertedDocumentLegacy"), ref("ConvertedDocumentWithDiagnostics")],
    };
  }
}
