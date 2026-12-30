import { stringifyJson } from "./integer-json.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { CERTIFICATE } from "./client-certificate-routes.js";
import type { Context } from "./command.js";
import type { OpenApiDoc } from "./contracts.js";
import { CavelonError, ExitCode, usageError, validationError } from "./errors.js";
import { bodyBytes, isJsonMediaType, isPlatformRoute, parseResponseBody, type ApiClient, type QueryValue } from "./http.js";
import { coerceParameter, deref, isArrayParameter, operationAt, validateBody, type Operation } from "./openapi.js";
import { confirmationRefused } from "./change-confirmation.js";
import { cavelonCommand } from "./printed.js";

/**
 * Call one operation the instance publishes. `cavelon api` comes here with
 * whatever the user named; the workflow commands come here with the few
 * stable operations they wrap, so both get the same checks against the
 * instance's own OpenAPI.
 */

export interface CallArguments {
  /** Values by parameter name, as text; repeated for array parameters. */
  params?: Record<string, string[]>;
  body?: unknown;
  files?: Array<{ field: string; path: string; content?: Blob }>;
  /** A raw body (application/octet-stream), sent by the caller itself. */
  bytes?: Uint8Array;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** Keep original response bytes too, including a JSON attachment. */
  preserveBytes?: boolean;
  /** A download's successful body is a file, irrespective of the media type. */
  rawDownload?: boolean;
  /** Platform calls send no tenant. */
  sendTenant?: boolean;
  /** False sends the request without asking for a confirmation id (sent again with the one the instance asked for). */
  confirmation?: false;
  /** Recheck a local output after confirmation, including on a retry. */
  beforeSend?: () => Promise<void>;
  /** A service client can restrict diagnostics to its own public error fields. */
  refusal?: (status: number, headers: Headers, data: unknown) => CavelonError;
}

export interface CallResult {
  status: number;
  contentType: string;
  data: unknown;
  bytes?: Uint8Array;
  /** The response's headers, for a caller that reads one (an idempotent replay's `Idempotent-Replayed`). */
  headers?: Headers;
}

/** The OpenAPI, or undefined (with a warning) when the instance does not serve it. */
export async function openapiOrWarn(ctx: Context): Promise<OpenApiDoc | undefined> {
  try {
    return await (await ctx.contracts()).openapi();
  } catch (error) {
    if (error instanceof CavelonError && error.code === "openapi_unavailable") {
      ctx.warn(`${error.message} Arguments are not checked before sending.`);
      return undefined;
    }
    throw error;
  }
}

/** Fill a path template, check required parameters, split the rest into query and headers. */
export function buildRequest(op: Operation, args: CallArguments): { path: string; query: Record<string, QueryValue>; headers: Record<string, string> } {
  const given = { ...(args.params ?? {}) };
  const query: Record<string, QueryValue> = {};
  const headers: Record<string, string> = { ...(args.headers ?? {}) };
  const sentHeaders = new Set(Object.keys(headers).map((h) => h.toLowerCase()));
  let filled = op.path;
  const missing: string[] = [];
  for (const param of op.parameters) {
    const values = given[param.name];
    delete given[param.name];
    if (!values || values.length === 0) {
      if (param.required && !(param.in === "header" && sentHeaders.has(param.name.toLowerCase()))) missing.push(`${param.name} (${param.in})`);
      continue;
    }
    if (param.in === "path") {
      const value = values.at(-1)!;
      if (op.method === "GET" && op.path === CERTIFICATE && (value === "." || value === "..")) {
        throw usageError("The certificate name must be an addressable URL path segment.");
      }
      filled = filled.replace(`{${param.name}}`, encodeURIComponent(value));
    } else if (param.in === "query") {
      query[param.name] = isArrayParameter(param)
        ? values.map((v) => coerceParameter(param, v) as string)
        : (coerceParameter(param, values[values.length - 1]!) as string);
    } else if (param.in === "header") {
      const name = param.name.toLowerCase();
      if (name === "authorization" || name === "x-tenant-id" || name === "cookie") continue;
      headers[param.name] = values[values.length - 1]!;
    }
  }
  const unknown = Object.keys(given);
  if (unknown.length) {
    const known = op.parameters.map((p) => p.name);
    throw validationError(
      `${op.alias} has no parameter ${unknown.map((u) => `"${u}"`).join(", ")}.`,
      { unknown, known },
      known.length ? `Its parameters: ${known.join(", ")}.` : `${op.alias} takes no parameters.`,
    );
  }
  if (missing.length) {
    throw validationError(`${op.alias} needs ${missing.join(", ")}.`, { missing }, "Pass each as -p name=value.");
  }
  if (op.requestBody?.required && args.body === undefined && !args.files?.length && !args.bytes) {
    throw validationError(`${op.alias} needs a request body.`, undefined, "Pass it with --body '<json>' (or @file, or - for stdin).");
  }
  return { path: filled, query, headers };
}

function isMultipart(op: Operation, args: CallArguments): boolean {
  const contentTypes = Object.keys(op.requestBody?.content ?? {});
  return (contentTypes.includes("multipart/form-data") && !contentTypes.includes("application/json")) || Boolean(args.files?.length);
}

/** What callOperation would send, checked as it checks it, without sending anything or reading a file. */
export function previewRequest(doc: OpenApiDoc | undefined, op: Operation, args: CallArguments) {
  const { path: target, query, headers } = buildRequest(op, args);
  if (!isMultipart(op, args) && args.body !== undefined && doc) validateBody(doc, op, args.body);
  return { method: op.method, path: target, query, headers, body: args.body ?? null };
}

export async function callOperation(ctx: Context, client: ApiClient, doc: OpenApiDoc | undefined, op: Operation, args: CallArguments): Promise<CallResult> {
  const { path: target, query, headers } = buildRequest(op, args);
  let form: FormData | undefined;
  let json: unknown;
  if (isMultipart(op, args)) {
    form = new FormData();
    if (args.body && typeof args.body === "object") {
      for (const [key, value] of Object.entries(args.body as Record<string, unknown>)) {
        if (value === undefined || value === null) continue;
        form.append(key, typeof value === "string" ? value : stringifyJson(value));
      }
    }
    for (const file of args.files ?? []) {
      const content = file.content ?? new Blob([await fs.readFile(file.path)]);
      form.append(file.field, content, path.basename(file.path));
    }
  } else if (args.body !== undefined) {
    if (doc) validateBody(doc, op, args.body);
    json = args.body;
  }
  // A change the person approved carries the instance's confirmation id (change-confirmation.ts).
  const { change, confirmed } = await client.confirmationBefore(op.method, target, { query, json, form, confirmation: args.confirmation });
  if (args.beforeSend) await args.beforeSend();
  const signal = AbortSignal.timeout(args.timeoutMs ?? (Number(ctx.io.env.CAVELON_HTTP_TIMEOUT_MS) || 30_000));
  const response = await client.fetchRaw(op.method, target, { query, headers: { ...headers, ...confirmed }, json, form, sendTenant: args.sendTenant, signal });
  const contentType = response.headers.get("content-type") ?? "";
  const bytes = await bodyBytes(response, client.resolve(target), signal);
  if (response.ok && args.rawDownload) return { status: response.status, contentType, data: undefined, bytes, headers: response.headers };
  const mediaType = contentType.split(";", 1)[0]!.trim().toLowerCase();
  // OpenXML spreadsheets are ZIP bytes; "xml" inside their vendor MIME is not text.
  const isText = isJsonMediaType(mediaType) || mediaType.startsWith("text/") || /^application\/(?:[\w.+-]+\+)?(?:xml|yaml|x-yaml|markdown|event-stream)$/.test(mediaType) || bytes.length === 0;
  const text = isText ? new TextDecoder().decode(bytes) : "";
  const published = op.responses[String(response.status)] ?? op.responses[`${Math.floor(response.status / 100)}XX`];
  const contract = doc && published ? deref(doc, published) as typeof published : published;
  const allowEmpty = op.method === "HEAD" || Boolean(contract && !Object.keys(contract.content ?? {}).length);
  const data = isText ? parseResponseBody(text, response, { readOnly: op.readOnly, allowEmpty }) : undefined;
  if (!response.ok) {
    if (args.refusal) throw args.refusal(response.status, response.headers, data);
    if (await client.tenantMoved(op.method, target, response.status, { sendTenant: args.sendTenant })) return callOperation(ctx, client, doc, op, args);
    const late = await client.confirmationAsked(response.status, data, change, confirmed);
    if (late) return callOperation(ctx, client, doc, op, { ...args, headers: { ...args.headers, ...late }, confirmation: false });
    const pathname = new URL(client.resolve(target)).pathname;
    const schema = op.responses[String(response.status)]?.content?.["application/json"]?.schema;
    const properties = doc && schema ? (deref(doc, schema) as { properties?: Record<string, unknown> } | undefined)?.properties : undefined;
    const nested = doc && properties?.error ? (deref(doc, properties.error) as { properties?: Record<string, unknown> } | undefined)?.properties : undefined;
    const error = await client.refusal(response.status, data, `${op.method} ${pathname}`, response.headers, {
      platform: args.sendTenant === false || isPlatformRoute(pathname),
      method: op.method,
      path: pathname,
      responseFields: properties,
      errorFields: nested,
    });
    throw confirmationRefused(error, Boolean(confirmed) || args.confirmation === false);
  }
  return { status: response.status, contentType, data, bytes: !isText || args.preserveBytes ? bytes : undefined, headers: response.headers };
}

/**
 * The stable operation a workflow command wraps, from the instance's OpenAPI.
 * When the instance does not publish the OpenAPI, a minimal description lets
 * the call go ahead unchecked; when it publishes one without this operation,
 * the instance does not offer the feature and the command says so.
 */
export async function workflowOperation(ctx: Context, method: string, pathTemplate: string, what: string): Promise<{ doc?: OpenApiDoc; op: Operation }> {
  const doc = await openapiOrWarn(ctx);
  if (doc) {
    const op = operationAt(doc, method, pathTemplate);
    if (!op) {
      throw new CavelonError(ExitCode.failure, {
        code: "operation_unavailable",
        message: `This instance does not offer ${what} (${method} ${pathTemplate} is not in its OpenAPI).`,
        hint: `The instance may be older than this feature; \`${cavelonCommand("status")}\` shows its version.`,
      });
    }
    return { doc, op };
  }
  const names = [...pathTemplate.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!);
  return {
    op: {
      operationId: `${method} ${pathTemplate}`,
      alias: `${method} ${pathTemplate}`,
      method,
      path: pathTemplate,
      tags: [],
      parameters: names.map((name) => ({ name, in: "path" as const, required: true })),
      responses: {},
      readOnly: method === "GET",
    },
  };
}

/** Workflow helper: call a stable operation and return its JSON. */
export async function callStable<T>(
  ctx: Context,
  method: string,
  pathTemplate: string,
  what: string,
  args: CallArguments & { query?: Record<string, QueryValue> } = {},
): Promise<T> {
  return (await callStableResult(ctx, method, pathTemplate, what, args)).data as T;
}

/** callStable with the response's status and headers. */
export async function callStableResult(
  ctx: Context,
  method: string,
  pathTemplate: string,
  what: string,
  args: CallArguments & { query?: Record<string, QueryValue> } = {},
): Promise<CallResult> {
  const client = await ctx.client({ tenant: args.sendTenant !== false });
  const { doc, op } = await workflowOperation(ctx, method, pathTemplate, what);
  const params: Record<string, string[]> = { ...(args.params ?? {}) };
  for (const [key, value] of Object.entries(args.query ?? {})) {
    if (value === undefined || value === null) continue;
    params[key] = Array.isArray(value) ? value.map(String) : [String(value)];
  }
  // A parameter the instance does not declare is refused, never dropped: a
  // filter that silently disappears could widen what a command changes.
  if (doc) {
    const unknown = Object.keys(params).filter((key) => !op.parameters.some((p) => p.name === key));
    if (unknown.length) {
      throw new CavelonError(ExitCode.failure, {
        code: "operation_unavailable",
        message: `This instance's ${method} ${pathTemplate} does not take ${unknown.join(", ")}, so it cannot do this (${what}).`,
        hint: `The instance may be older than this feature; \`${cavelonCommand("status")}\` shows its version.`,
      });
    }
  } else {
    for (const key of Object.keys(args.query ?? {})) op.parameters.push({ name: key, in: "query" });
  }
  return callOperation(ctx, client, doc, op, { ...args, params });
}
