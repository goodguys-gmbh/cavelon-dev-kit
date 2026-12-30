import { describe, expect, it, vi } from "vitest";
import { CavelonError } from "../src/errors.js";
import { ApiClient, errorFromResponse } from "../src/http.js";

/**
 * The token goes only to the instance. Paths come from the instance too
 * (published limit links, OpenAPI paths, docs index URLs), so every one is
 * resolved first and its origin compared, whatever the URL parser makes of it.
 */

function refusal(fn: () => unknown): CavelonError {
  try {
    fn();
  } catch (error) {
    return error as CavelonError;
  }
  throw new Error("expected a refusal");
}

it("returns only known validation fields, even with malformed entries and echoed input", () => {
  const entry = { loc: ["body", 0], msg: "invalid field", type: "value_error", input: "private", ctx: { value: "private" } };
  const error = errorFromResponse(422, { detail: [entry, null, { loc: "private", msg: { value: "private" } }] }, "upload");
  expect(error.details).toEqual([{ loc: entry.loc, msg: entry.msg, type: entry.type }]);
  expect(error.message).toContain("body.0: invalid field");
  for (const body of ["private", { detail: { code: "bad_input", input: "private" } }]) {
    expect(JSON.stringify(errorFromResponse(400, body, "upload"))).not.toContain("private");
  }
});

it("retains only the fields belonging to the specific recovery response", () => {
  const run_id = "a8058da8-0374-4488-a9af-7bc8726ed4c0";
  for (const status of ["pending", "preparing", "debug_paused", "unknown"]) {
    const detail = { code: "playground_request_already_accepted", run_id, status };
    expect(errorFromResponse(409, { detail }, "start").details).toEqual({ run_id, status });
  }
  for (const code of ["run_dispatch_unknown", "test_run_dispatch_unknown", "debug_run_dispatch_unknown", "resume_dispatch_unknown", "debug_continue_dispatch_unknown", "followup_dispatch_unknown"]) {
    expect(errorFromResponse(503, { detail: { code, run_id, message: "Check the run.", input: "private" } }, "start").details).toEqual({ run_id });
  }
  for (const code of ["meta_oauth_not_ready", "instagram_oauth_not_ready"]) {
    expect(errorFromResponse(503, { detail: { error: code, missing_settings: ["PUBLIC_API_URL_HTTPS"] } }, "connect").details)
      .toEqual({ missing_settings: ["PUBLIC_API_URL_HTTPS"] });
  }
  const issues = [
    { field: "inbound_url", code: "deployment" }, { field: "api_key_secret", code: "required" },
    { field: "installation_type", code: "required" }, { field: "bot_token", code: "type" },
  ];
  const error = errorFromResponse(422, { detail: { configuration_errors: issues } }, "connect");
  expect(error.details).toMatchObject({ configuration_errors: issues });
  expect(error.message).toContain("PUBLIC_API_URL");
  for (const detail of [
    { code: "unrelated", run_id, status: "running", missing_settings: ["SLACK_OAUTH_CLIENT_ID"] },
    { code: "playground_dispatch_unknown", run_id: "private", status: "private text" },
    { code: "slack_oauth_not_ready", missing_settings: ["PRIVATE", "invalid value", 4] },
  ]) expect(errorFromResponse(503, { detail }, "check").details).toBeUndefined();
});

describe("ApiClient.resolve", () => {
  const client = new ApiClient({ url: "https://cavelon.example.com", token: "cvpat_test" });
  const mounted = new ApiClient({ url: "https://cavelon.example.com/cavelon", token: "cvpat_test" });

  it.each([
    "\\\\evil.example/x",
    "/\\evil.example/x",
    " //evil.example/x",
    "\t//evil.example/x",
    "\n//evil.example/x",
    "http:evil.example/x",
    "http://cavelon.example.com/x",
    "https:evil.example/x",
    "https://evil.example/x",
    "HTTPS://evil.example/x",
    "//evil.example/x",
    "ftp://evil.example/x",
  ])("refuses %j, which would leave the instance", (input) => {
    const error = refusal(() => client.resolve(input));
    expect(error).toBeInstanceOf(CavelonError);
    expect(error.code).toBe("foreign_url");
    expect(error.message).not.toContain("cvpat_test");
  });

  it("refuses a relative path that climbs out of the instance's base path", () => {
    expect(refusal(() => mounted.resolve("../admin/x")).code).toBe("foreign_url");
    expect(refusal(() => mounted.resolve("/api/%2e%2e/%2e%2e/admin")).code).toBe("foreign_url");
  });

  it("resolves the instance's own paths under its base path", () => {
    expect(client.resolve("/api/v1/harnesses").href).toBe("https://cavelon.example.com/api/v1/harnesses");
    expect(client.resolve("api/v1/harnesses", { limit: 5 }).href).toBe("https://cavelon.example.com/api/v1/harnesses?limit=5");
    expect(client.resolve("https://cavelon.example.com/docs/llms.txt").href).toBe("https://cavelon.example.com/docs/llms.txt");
    expect(mounted.resolve("/api/v1/harnesses").href).toBe("https://cavelon.example.com/cavelon/api/v1/harnesses");
    expect(mounted.resolve("https://cavelon.example.com/cavelon/docs/a.md").href).toBe("https://cavelon.example.com/cavelon/docs/a.md");
  });
});

it("keeps redirect, retry and transport diagnostics bounded for mounted certificate metadata routes", async () => {
  const client = new ApiClient({ url: "https://instance.example/cavelon" });
  const marker = "synthetic_http_response_marker";
  const responses = vi.spyOn(client, "fetchRaw");
  responses.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: marker } }));
  responses.mockResolvedValueOnce(new Response(marker, { status: 429, headers: { "retry-after": marker } }));
  responses.mockResolvedValueOnce(new Response(new ReadableStream({ start(controller) { controller.error(new Error(marker)); } })));
  for (const code of ["unexpected_redirect", "rate_limited", "network_error"]) {
    const read = client.get("/api/v1/client-certificates/sample");
    await expect(read).rejects.toMatchObject({ code });
    await read.catch((error: CavelonError) => expect(JSON.stringify(error.toJSON())).not.toContain(marker));
  }
});
