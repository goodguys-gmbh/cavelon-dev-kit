const page = { type: "integer", exclusiveMinimum: 0 };
const nullable = (schema: Record<string, unknown>, title: string) => ({ anyOf: [schema, { type: "null" }], title });
const enumOf = (title: string, ...values: string[]) => ({ type: "string", enum: values, title });
const object = (title: string, properties: Record<string, unknown>) =>
  ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false, title });
const arrayOf = (title: string, items: Record<string, unknown>) => ({ type: "array", items, title });
const ref = (name: string) => ({ $ref: "#/components/schemas/" + name });

/** Test-only overlay of the two published converter operations, leaving other fake-server routes intact. */
export function withPageDiagnostics(doc: Record<string, any>) {
  const schemas = doc.components.schemas;
  schemas.ConvertedPage = object("ConvertedPage", {
    page: { ...page, title: "Page" },
    status: enumOf("Status", "text", "blank", "no_text", "failed", "unknown"),
  });
  schemas.ConversionWarning = object("ConversionWarning", {
    code: enumOf("Code", "partial_conversion", "page_failed", "image_text_unread",
      "page_without_text", "page_unverified", "ocr_step_failed"),
    page: nullable(page, "Page"),
  });
  schemas.ConversionDiagnostics = object("ConversionDiagnostics", {
    status: enumOf("Status", "complete", "partial", "unknown", "not_paginated"),
    page_status: arrayOf("Page Status", ref("ConvertedPage")),
    warnings: arrayOf("Warnings", ref("ConversionWarning")),
  });
  const legacy = {
    format: enumOf("Format", "markdown", "text"),
    text: { type: "string", title: "Text" },
    pages: nullable({ type: "integer" }, "Pages"),
  };
  schemas.ConvertedDocument = object("ConvertedDocument", legacy);
  schemas.DiagnosedDocument = object("DiagnosedDocument", { ...legacy, diagnostics: ref("ConversionDiagnostics") });
  doc.components.securitySchemes = {
    ...doc.components.securitySchemes, ServiceKey: { in: "header", name: "X-API-Key", type: "apiKey" },
  };
  doc.components.headers = {
    ...doc.components.headers, RequestId: {
      description: "Server-generated ID for this request. Keep it with the HTTP status for support.",
      schema: { format: "uuid", type: "string" },
    },
  };
  const responses: Record<string, string> = {
    200: "Successful Response",
    400: "Expected exactly one multipart field named file",
    401: "API key missing, expired or revoked",
    403: "Dedicated key for this tool required",
    404: "Resource unavailable",
    408: "Upload deadline exceeded",
    413: "File or multipart request exceeds the byte limit",
    415: "Unsupported media type or extension",
    422: "Document unreadable, incomplete or beyond processing limits",
    429: "Capacity exhausted. Retry after the interval in Retry-After",
    503: "Conversion unavailable or timed out",
  };
  const description = "Return structured conversion coverage and warnings. Omit or use false for the legacy response.";
  for (const [tool, title, unit] of [["doc2md", "Doc2Md", "document"], ["ocr", "Ocr", "image"]]) {
    const operation = doc.paths[`/api/v1/framework/tools/${tool}`].post;
    operation.operationId = "framework_" + tool;
    operation.parameters = [{
      name: "diagnostics", in: "query", required: false, description,
      schema: { type: "boolean", default: false, title: "Diagnostics", description },
    }];
    operation.security = [{ ServiceKey: [] }];
    operation["x-scope"] = "framework.tools." + tool;
    operation["x-usage-unit"] = unit;
    operation.responses = Object.fromEntries(Object.entries(responses).map(([code, description]) => [
      code, { description, headers: { "X-Request-ID": { $ref: "#/components/headers/RequestId" } } },
    ]));
    operation.responses["200"].content = { "application/json": { schema: {
      anyOf: [ref("ConvertedDocument"), ref("DiagnosedDocument")],
      title: `Response Framework ${title} Api V1 Framework Tools ${title} Post`,
    } } };
  }
}
