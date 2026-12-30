import { JsonDepthError, parseJson, stringifyJson } from "./integer-json.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { accessFor, forbiddenHint, type RefusedCredential } from "./access.js";
import { capacityCodeIn, capacityHint } from "./capacity.js";
import { certificateRefusalBody, isCertificateMetadataPath } from "./client-certificate-routes.js";
import { CONFIRMATION_REQUIRED, confirmationRefused } from "./change-confirmation.js";
import type { ErrorCatalog } from "./contracts.js";
import { kitErrorEntry } from "./kit-codes.js";
import { ceilingRefusal, LIMIT_ABOVE_CEILING } from "./limits.js";
import { CavelonError, describesSolutionRestriction, ExitCode, type ExitCodeValue } from "./errors.js";
import { blockerDetails, type BlockerDetail } from "./preview-report.js";
import { cavelonCommand, fill } from "./printed.js";
import { KIT_VERSION } from "./version.js";

// The standalone executable runs on Bun, the npm package on Node.js.
const RUNTIME = process.versions.bun ? "bun/" + process.versions.bun : "node/" + process.versions.node;

// Include nested reads (contracts, retries and result links) without sharing a
// wait's deadline with another MCP call or the command's subsequent work.
const requestDeadline = new AsyncLocalStorage<{ deadline: number; signal: AbortSignal }>();

export function withRequestDeadline<T>(deadline: number, read: () => Promise<T>): Promise<T> {
  const remaining = Math.max(0, deadline - Date.now());
  // Node timers overflow beyond 2^31-1 ms. Longer waits retain the per-request bound.
  if (remaining > 2_147_483_647) return read();
  return requestDeadline.run({ deadline, signal: AbortSignal.timeout(remaining) }, read);
}

function waitTimeout(): CavelonError {
  return new CavelonError(ExitCode.timeout, { code: "request_timeout", message: "The wait deadline passed." });
}

/**
 * The one way the kit talks to an instance. It adds the credential and the
 * tenant, bounds every request in time, and turns every failure into a
 * CavelonError with the documented exit code. It never prints or logs the
 * token, and never puts it into an error.
 */

export interface Target {
  url: string;
  token?: string;
  /** The page to give the person if the token they are logging in with is refused. */
  accessTokenPage?: string;
  /** Sent as `X-Tenant-Id`; a tenant API key is bound to its tenant and sends none. */
  tenantId?: string;
}

export type QueryValue = string | number | bigint | boolean | null | undefined | Array<string | number | bigint | boolean>;

export interface RequestOptions {
  query?: Record<string, QueryValue>;
  json?: unknown;
  form?: FormData;
  /** Raw bytes, sent as they are; the caller sets the Content-Type header. */
  bytes?: Uint8Array;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** False for platform calls that must not carry a tenant (tenant create, tenant list). */
  sendTenant?: boolean;
  /** False for anonymous calls (public docs). */
  sendAuth?: boolean;
  accept?: string;
  /** Statuses returned to the caller instead of thrown. */
  allow?: number[];
  /** The response contract explicitly allows an empty body on success. */
  allowEmptyJson?: boolean;
  /** The endpoint publishes text. Ignore a mismatched media type on success. */
  readText?: boolean;
  /** A contract reader can defer exact parsing until a large number needs validation. */
  jsonReader?: (text: string) => unknown;
  /** False sends the request as it is, without asking for a confirmation id (the request for one, and the request sent again with it). */
  confirmation?: false;
}

/** A change as the client is about to send it, for the instance's confirmation id. */
export interface ConfirmedRequest {
  method: string;
  path: string;
  query?: Record<string, QueryValue>;
  /** The JSON body; undefined for none. */
  body: unknown;
}

/**
 * Returns the header that carries the instance's confirmation id for exactly
 * this request, or undefined where it needs none or the person did not approve
 * it (change-confirmation.ts). `asked` is the body of the instance's
 * `428 confirmation_required` when it asked for one the client did not send.
 */
export type ChangeConfirmer = (request: ConfirmedRequest, asked?: Record<string, unknown>) => Promise<Record<string, string> | undefined>;

export interface ApiResponse<T = unknown> {
  status: number;
  headers: Headers;
  data: T;
  text: string;
}

export const DEFAULT_TIMEOUT_MS = 30_000;

/** Statuses a probe of an optional document treats as "not here" (a proxy may send it to the Admin). */
export const NOT_HERE = [301, 302, 303, 307, 308, 401, 403, 404, 405, 406];

export const PERSONAL_ACCESS_TOKENS_DISABLED = "personal_access_tokens_disabled";

/**
 * A route of the personal access tokens. While an instance has them turned
 * off, these answer 404 before they look at the caller, and 401 to a caller
 * without a credential while they are on.
 */
const TOKEN_ROUTE = "/api/v1/personal-access-tokens/options";

/** The Admin token page relative to the instance's base path. */
export function accessTokensUrl(instance: string): string {
  const base = instance.endsWith("/") ? instance : `${instance}/`;
  return new URL("account/access-tokens", base).href;
}

/** The refusal of a personal access token by an instance that has them turned off. */
export function tokensDisabledError(url: string): CavelonError {
  return new CavelonError(ExitCode.unauthorized, {
    code: PERSONAL_ACCESS_TOKENS_DISABLED,
    status: 401,
    message: `${url} has personal access tokens turned off, so it refuses every cvpat_ token, this one included.`,
    hint:
      "The instance's operator turns them on with PERSONAL_ACCESS_TOKENS_ENABLED. Until then, a tenant API key (cbp_…) " +
      "works for the commands that accept one: a person runs `cavelon login` with it.",
  });
}

/** How many leading characters the URL parser drops (whitespace and controls), and slashes too when asked. */
function leading(text: string, slashes: boolean): number {
  let i = 0;
  while (i < text.length && (text.charCodeAt(i) <= 0x20 || (slashes && (text[i] === "/" || text[i] === "\\")))) i++;
  return i;
}

export class ApiClient {
  /** Whether the instance has personal access tokens turned off, asked once. */
  private tokensOff?: Promise<boolean>;
  /** The catalog's generic permission advice, so a credential-specific restriction can replace it. */
  private genericForbiddenHint?: Promise<string | undefined>;
  /**
   * Set where the tenant id came from the slug cache: resolves the slug
   * again, once, and says whether the id changed. The first 403 or 404 of a
   * request in that tenant calls it.
   */
  revalidateTenant?: () => Promise<boolean>;
  /** Adds the instance's confirmation id to a change the person approved; set by the command's context. */
  confirmer?: ChangeConfirmer;

  constructor(
    readonly target: Target,
    private readonly env: Record<string, string | undefined> = {},
  ) {}

  get url(): string {
    return this.target.url;
  }

  /**
   * The URL of a path on the instance. Paths also come from the instance (limit
   * links, OpenAPI paths, docs index URLs), so a path is judged by what the URL
   * parser makes of it, never by its text: the parser drops leading
   * whitespace and tabs and reads backslashes as slashes.
   */
  resolve(pathOrUrl: string, query?: Record<string, QueryValue>): URL {
    const base = new URL(this.target.url.endsWith("/") ? this.target.url : `${this.target.url}/`);
    const foreign = (where: string, why = `the instance is ${base.origin}`) =>
      new CavelonError(ExitCode.usage, { code: "foreign_url", message: `Refusing to send the token to ${where}; ${why}.` });
    const parse = (input: string, against?: URL): URL => {
      try {
        return new URL(input, against);
      } catch {
        throw foreign(stringifyJson(input), "it is not a URL on the instance");
      }
    };
    const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(pathOrUrl.slice(leading(pathOrUrl, false)));
    // A path is relative to the instance's base path, which may not be the root.
    const url = hasScheme ? parse(pathOrUrl) : parse(pathOrUrl.slice(leading(pathOrUrl, true)), base);
    // Read against the base as well, so an input that names a host in any spelling is refused, not reinterpreted.
    for (const candidate of [url, parse(pathOrUrl, base)]) {
      if (candidate.origin !== base.origin) throw foreign(candidate.origin === "null" ? candidate.protocol : candidate.origin);
    }
    if (!hasScheme && !url.pathname.startsWith(base.pathname)) throw foreign(url.pathname, `it is outside the instance's path ${base.pathname}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined || value === null) continue;
      if (Array.isArray(value)) for (const item of value) url.searchParams.append(key, String(item));
      else url.searchParams.set(key, String(value));
    }
    return url;
  }

  headers(options: RequestOptions = {}): Record<string, string> {
    const headers: Record<string, string> = {
      "User-Agent": `cavelon/${KIT_VERSION} ${RUNTIME}`,
      Accept: options.accept ?? "application/json",
      ...options.headers,
    };
    if (options.sendAuth !== false && this.target.token) headers.Authorization = `Bearer ${this.target.token}`;
    if (options.sendTenant !== false && this.target.tenantId && !this.target.token?.startsWith("cbp_")) {
      headers["X-Tenant-Id"] = this.target.tenantId;
    }
    return headers;
  }

  /** A raw response (for streams); the caller owns the body and the signal. */
  async fetchRaw(method: string, path: string, options: RequestOptions = {}): Promise<Response> {
    const url = this.resolve(path, options.query);
    const headers = this.headers(options);
    let body: FormData | string | Uint8Array | undefined;
    if (options.form) body = options.form;
    else if (options.bytes) body = options.bytes;
    else if (options.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = stringifyJson(options.json);
    }
    const wait = requestDeadline.getStore();
    let signal = options.signal;
    if (wait) {
      if (Date.now() >= wait.deadline || wait.signal.aborted) throw waitTimeout();
      signal = signal ? AbortSignal.any([signal, wait.signal]) : wait.signal;
    }
    try {
      return await fetch(url, { method, headers, body, signal, redirect: "manual" });
    } catch (error) {
      throw networkError(error, url, signal);
    }
  }

  async request<T = unknown>(method: string, path: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
    const { change, confirmed } = await this.confirmationBefore(method, path, options);
    const sentHeaders = confirmed ? { ...options.headers, ...confirmed } : options.headers;
    const timeoutMs = options.timeoutMs ?? (Number(this.env.CAVELON_HTTP_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS);
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const response = await this.fetchRaw(method, path, { ...options, headers: sentHeaders, signal });
    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      throw networkError(error, this.resolve(path), signal);
    }
    const data = options.readText && response.ok ? text : parseResponseBody(text, response, {
      readOnly: ["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase()),
      allowEmpty: method.toUpperCase() === "HEAD" || options.allowEmptyJson,
      sniffJson: true,
      jsonReader: response.ok ? options.jsonReader : undefined,
    });
    if (response.status >= 300 && response.status < 400 && !options.allow?.includes(response.status)) {
      throw new CavelonError(ExitCode.server, {
        code: "unexpected_redirect",
        status: response.status,
        message: method === "GET" && isCertificateMetadataPath(this.resolve(path).pathname)
          ? "The certificate metadata request was redirected. Check the instance URL."
          : `${method} ${path} redirected to ${response.headers.get("location") ?? "?"}; check the instance URL.`,
      });
    }
    if (!response.ok && !options.allow?.includes(response.status)) {
      if (await this.tenantMoved(method, path, response.status, options)) return this.request<T>(method, path, options);
      const late = await this.confirmationAsked(response.status, data, change, confirmed);
      if (late) return this.request<T>(method, path, { ...options, headers: { ...options.headers, ...late }, confirmation: false });
      // A tenant call sent without a tenant, because none is chosen: a token without Platform mode is refused for that alone.
      const tenantless = options.sendTenant !== false && !this.headers(options)["X-Tenant-Id"] && Boolean(this.target.token?.startsWith("cvpat_"));
      const pathname = new URL(response.url || this.resolve(path)).pathname;
      const platform = options.sendTenant === false || isPlatformRoute(pathname);
      const error = await this.refusal(response.status, data, `${method} ${pathname}`, response.headers, { tenantless, platform, method, path: pathname });
      throw confirmationRefused(error, Boolean(confirmed) || options.confirmation === false);
    }
    return { status: response.status, headers: response.headers, data: data as T, text };
  }

  /**
   * A change the person approved carries the instance's confirmation id,
   * asked for right before it is sent: the change as the confirmer sees it,
   * and the header, where it added one.
   */
  async confirmationBefore(
    method: string,
    path: string,
    options: Pick<RequestOptions, "query" | "json" | "form" | "bytes" | "confirmation">,
  ): Promise<{ change?: ConfirmedRequest; confirmed?: Record<string, string> }> {
    if (!this.confirmer || options.confirmation === false || method === "GET" || method === "HEAD" || options.form || options.bytes) return {};
    const change = { method, path, query: options.query, body: options.json };
    return { change, confirmed: await this.confirmer(change) };
  }

  /**
   * The header for a change the instance refused with `428
   * confirmation_required` although the kit sent none, when the person
   * approved it: a 428 changed nothing, so the change goes once more with it.
   */
  async confirmationAsked(status: number, data: unknown, change: ConfirmedRequest | undefined, confirmed: Record<string, string> | undefined): Promise<Record<string, string> | undefined> {
    const asked = status === 428 && change && !confirmed ? askedFor(data) : undefined;
    return asked ? this.confirmer!(change!, asked) : undefined;
  }

  /**
   * Whether a request refused with 403 or 404 in a tenant that a cached slug
   * named is asked again: the slug is resolved again, once, and a read goes
   * to the tenant it names now. A change is not sent again, as its preview
   * named the other tenant: it is refused with tenant_moved. False where the
   * tenant did not come from the cache, or the slug still names it.
   */
  async tenantMoved(method: string, path: string, status: number, options: RequestOptions = {}): Promise<boolean> {
    const sentTenant = this.headers(options)["X-Tenant-Id"];
    if ((status !== 403 && status !== 404) || !sentTenant || !this.revalidateTenant) return false;
    const revalidate = this.revalidateTenant;
    this.revalidateTenant = undefined;
    if (!(await revalidate())) return false;
    if (method === "GET" || method === "HEAD") return true;
    throw new CavelonError(ExitCode.conflict, {
      code: "tenant_moved",
      status,
      message: `${method} ${path} was refused in tenant ${sentTenant}, which a cached slug named; the slug now names tenant ${this.target.tenantId}. Nothing was changed.`,
      hint: "Run the command again: it now acts in the tenant the slug names, and a change previews there first.",
    });
  }

  /**
   * The error for a refused request. A personal access token refused with 401
   * is first checked against the instance: one with the tokens turned off
   * refuses every token, and the person needs to hear that, not that theirs is
   * expired or revoked.
   */
  async refusal(status: number, body: unknown, what: string, headers?: Headers, sent: RefusalContext = {}): Promise<CavelonError> {
    if (status === 401 && this.target.token?.startsWith("cvpat_") && (await this.personalAccessTokensOff())) {
      return tokensDisabledError(this.url);
    }
    if (sent.method === "GET" && sent.path && isCertificateMetadataPath(sent.path)) {
      return errorFromResponse(status, certificateRefusalBody(status, body), "Reading client certificate metadata");
    }
    if (status === 403 && sent.method && sent.path && this.target.token && !sent.platform && !sent.tenantless) {
      const kind = this.target.token.startsWith("cbp_") ? "api_key" : this.target.token.startsWith("cvpat_") ? "personal_access_token" : undefined;
      // What the credential may do, for a hint that names what it lacks; asked once per client, and only on a refusal.
      const access = await accessFor(this).catch(() => undefined);
      sent = { ...sent, credential: { kind, access, method: sent.method, path: sent.path, selectedTenant: this.headers()["X-Tenant-Id"] } };
      if (forbiddenHint("", sent.credential!).details.needs_a_person === true) {
        this.genericForbiddenHint ??= this.get<ErrorCatalog>("/api/v1/meta/error-catalog", { allow: [400, 401, 403, 404, 405], timeoutMs: 10_000 })
          .then((response) => response.data?.api_error_codes?.find((entry) => entry.code === "forbidden")?.hint ?? undefined)
          .catch(() => undefined);
        sent.genericForbiddenHint = await this.genericForbiddenHint;
      }
    }
    return errorFromResponse(status, body, what, headers, { ...sent, accessTokenPage: this.target.accessTokenPage });
  }

  /**
   * Whether the instance has personal access tokens turned off: a token route
   * asked without a credential answers 404 then. The capabilities would say
   * it too, but they answer only a caller the instance accepts. Anything else
   * (401, a redirect, no answer) leaves the refusal as the instance sent it.
   */
  personalAccessTokensOff(): Promise<boolean> {
    this.tokensOff ??= (async () => {
      try {
        const response = await this.fetchRaw("GET", TOKEN_ROUTE, {
          sendAuth: false,
          sendTenant: false,
          signal: AbortSignal.timeout(Math.min(Number(this.env.CAVELON_HTTP_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS, 10_000)),
        });
        await response.body?.cancel();
        return response.status === 404;
      } catch {
        return false;
      }
    })();
    return this.tokensOff;
  }

  get<T = unknown>(path: string, options?: RequestOptions): Promise<ApiResponse<T>> {
    return this.request<T>("GET", path, options);
  }
}

/** The body of a `428 confirmation_required`, which names where the id is issued and its header; undefined for any other answer. */
function askedFor(data: unknown): Record<string, unknown> | undefined {
  if (!data || typeof data !== "object" || Array.isArray(data)) return undefined;
  const body = data as Record<string, unknown>;
  const inner = body.detail && typeof body.detail === "object" && !Array.isArray(body.detail) ? (body.detail as Record<string, unknown>) : {};
  return body.code === CONFIRMATION_REQUIRED || inner.code === CONFIRMATION_REQUIRED ? { ...inner, ...body } : undefined;
}

export function isJsonMediaType(mediaType: string): boolean {
  return mediaType.endsWith("/json") || mediaType.endsWith("+json");
}

export function parseResponseBody(
  text: string,
  response: Response,
  options: { readOnly: boolean; allowEmpty?: boolean; sniffJson?: boolean; jsonReader?: (text: string) => unknown },
): unknown {
  const mediaType = (response.headers.get("content-type") ?? "").split(";", 1)[0]!.trim().toLowerCase();
  const announcedJson = isJsonMediaType(mediaType);
  if (!text && (options.allowEmpty || response.status === 204 || response.status === 205)) return null;
  if (announcedJson || options.sniffJson && /^\s*[[{]/.test(text)) {
    try {
      return (options.jsonReader ?? parseJson)(text);
    } catch (error) {
      if (response.ok && announcedJson) {
        throw new CavelonError(ExitCode.server, {
          code: "invalid_json_response",
          status: response.status,
          message: (error instanceof JsonDepthError ? error.message : "The instance reported success but returned empty or invalid JSON.") +
            (options.readOnly ? "" : " The change may already have taken effect."),
          hint: options.readOnly ? "Check the instance or any proxy in front of it." : "Read the current state before retrying.",
        });
      }
    }
  }
  return text || null;
}

/**
 * A response body read to the end. A body that stalls or breaks off is a
 * network failure (exit 8, retry), as a request that got no answer is.
 */
export async function bodyBytes(response: Response, url: URL, signal?: AbortSignal): Promise<Uint8Array> {
  try {
    return new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    throw networkError(error, url, signal);
  }
}

function networkError(error: unknown, url: URL, signal?: AbortSignal): CavelonError {
  if (requestDeadline.getStore()?.signal.aborted) return waitTimeout();
  const reason = signal?.reason as { name?: string } | undefined;
  if (reason?.name === "TimeoutError" || (error as { name?: string })?.name === "TimeoutError") {
    return new CavelonError(ExitCode.server, {
      code: "request_timeout",
      message: `${url.origin} did not answer in time.`,
      hint: "Retry; CAVELON_HTTP_TIMEOUT_MS raises the limit per request.",
    });
  }
  const cause = (error as { cause?: { code?: string; message?: string } })?.cause;
  const detail = cause?.code ?? cause?.message ?? (error instanceof Error ? error.message : String(error));
  return new CavelonError(ExitCode.server, {
    code: "network_error",
    message: isCertificateMetadataPath(url.pathname) ? "Could not read client certificate metadata from the instance." : `Cannot reach ${url.origin}: ${detail}`,
    hint: "Check the instance URL and the network (VPN, proxy, allowlist).",
  });
}

/** A machine code, as the instance's refusals spell them: `loop_review_reason_mismatch`. */
const BARE_CODE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
const MANAGED_KB_ORDER_REASONS = new Set(["kb_order_managed_harness", "kb_order_managed_template"]);

/** The server's code, message, hint and docs link, from any error shape it sends. */
/** What the refused request carried, where the refusal alone does not say why. */
export interface RefusalContext {
  /** The instance's token page when verifying a new login. */
  accessTokenPage?: string;
  /** A personal access token's tenant call sent without X-Tenant-Id. */
  tenantless?: boolean;
  /** A platform route (sent without a tenant, or one that manages tenants or the platform): the tenant is not the problem there. */
  platform?: boolean;
  method?: string;
  /** The path the refused request went to. */
  path?: string;
  /** Who was refused, for a 403's hint. */
  credential?: RefusedCredential;
  /** The instance catalog's generic forbidden hint; a different hint still carries meaningful server advice. */
  genericForbiddenHint?: string;
  responseFields?: Record<string, unknown>;
  errorFields?: Record<string, unknown>;
}

/**
 * A tenant id in the path can identify work inside the selected tenant.
 * Only the collection and cloning imply a platform hint for tenant routes.
 */
export function isPlatformRoute(pathname: string): boolean {
  const words = pathname.split("/").filter(Boolean);
  const at = words.indexOf("v1");
  const first = at < 0 ? undefined : words[at + 1];
  if (!first) return false;
  if (first.startsWith("platform") || first === "admin") return true;
  return first === "tenants" && (words.length === at + 2 || (words.length === at + 4 && words[at + 3] === "clone"));
}

/** Said where a platform route refused a token: what it takes, and where to look; never the tenant. */
export const PLATFORM_ROUTE_HINT =
  "This is a platform route, outside any tenant: it needs a personal access token that allows Platform mode, with a ceiling and " +
  "an owner's global role that grant the permission (creating or cloning a tenant needs tenants.manage). `cavelon whoami` shows whether " +
  "this token may enter Platform mode; a platform operator can also do this in the Admin.";

/** Said where a personal access token was refused without a tenant. */
export const TENANT_ID_HINT =
  "A token without Platform mode works only inside a tenant. Run `cavelon use` to choose one of the tenants it reaches, " +
  "or pass --tenant <name, slug or id> (or set CAVELON_TENANT). An older instance tells such a token nothing without a tenant, " +
  "not even which tenants it reaches: pass --tenant <tenant-id> there; an operator copies the id in Platform › Tenants. " +
  "A token limited to one tenant needs none.";

/** Preparation refusals keep the total even when the server samples affected documents. */
function preparationReason(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { code, message, count, documents } = value as Record<string, unknown>;
  if (typeof code !== "string" || typeof message !== "string" || typeof count !== "number" ||
    !Number.isSafeInteger(count) || count < 0 || !Array.isArray(documents)) return undefined;
  const examples = documents.slice(0, 25).flatMap((doc: unknown) => {
    const { id, name } = (doc ?? {}) as Record<string, unknown>;
    return typeof id === "string" && typeof name === "string" ? [{ id, name }] : [];
  });
  return { code, message, count, documents: examples };
}

const DISPATCH_UNKNOWN = new Set([
  "playground_dispatch_unknown", "run_dispatch_unknown", "test_run_dispatch_unknown", "debug_run_dispatch_unknown",
  "debug_continue_dispatch_unknown", "followup_dispatch_unknown", "resume_dispatch_unknown",
]);

const RUN_STATES = new Set([
  "pending", "queued", "preparing", "running", "waiting", "completed", "failed", "cancelled", "blocked", "rejected",
  "skipped_budget", "expired", "debug_paused", "debug_stopped", "unknown",
]);

const OAUTH_SETTINGS = new Map([
  ["slack_oauth_not_ready", ["SLACK_OAUTH_CLIENT_ID", "SLACK_OAUTH_APP_ID", "SLACK_OAUTH_SIGNING_SECRET", "SLACK_OAUTH_CLIENT_SECRET"]],
  ["meta_oauth_not_ready", ["META_OAUTH_APP_ID", "META_OAUTH_APP_SECRET", "META_WEBHOOK_VERIFY_TOKEN",
    "META_WHATSAPP_EMBEDDED_SIGNUP_CONFIGURATION_ID", "META_MESSENGER_LOGIN_CONFIGURATION_ID", "META_OAUTH_ENABLED"]],
  ["instagram_oauth_not_ready", ["INSTAGRAM_OAUTH_CLIENT_ID", "INSTAGRAM_OAUTH_CLIENT_SECRET", "INSTAGRAM_OAUTH_APP_ID",
    "INSTAGRAM_OAUTH_APP_SECRET", "INSTAGRAM_WEBHOOK_VERIFY_TOKEN", "INSTAGRAM_OAUTH_ENABLED", "INSTAGRAM_OAUTH_APP_ID_MUST_MATCH_CLIENT_ID"]],
]);

// Custom channel definitions can supply arbitrary keys. Only explain known
// built-in field/code pairs, without copying a server message or value.
const REQUIRED_FIELDS = new Set([
  "signing_secret", "webhook_secret", "github_token", "repo", "secret_token", "bot_token", "verify_token", "app_secret",
  "access_token", "phone_number_id", "tenant_id", "app_id", "app_password", "page_access_token", "auth_token", "account_sid",
  "from_number", "api_key_sid", "api_key_secret", "public_key", "application_id", "installation_type", "installation_owner_id",
  "project_number", "service_account_json",
]);
const FORMAT_FIELDS = new Set([
  "repo", "issue_number", "secret_token", "bot_token", "phone_number_id", "graph_version", "bot_user_id", "app_type", "tenant_id",
  "app_id", "page_id", "instagram_account_id", "account_sid", "from_number", "api_key_sid", "webhook_url", "public_key",
  "application_id", "command_name", "installation_type", "installation_owner_id", "project_number",
]);

function fieldMessage(field: string, code: string) {
  if (code === "deployment" && field === "inbound_url") return "Configure PUBLIC_API_URL with an HTTPS base URL.";
  if (code === "required" && REQUIRED_FIELDS.has(field)) return "Provide a non-blank value.";
  if (code === "type" && (REQUIRED_FIELDS.has(field) || FORMAT_FIELDS.has(field) || field === "reply_url")) return "Provide a string.";
  if (code === "invalid" && FORMAT_FIELDS.has(field)) return field === "webhook_url" ? "Use an HTTPS URL." : "Check the expected format.";
}

// A failed dispatch may already have created a run. Keep its handle, never
// the request or the rest of the response object.
function recoveryFields(status: number, code: string | undefined, detail: Record<string, unknown>) {
  if ((status === 503 && DISPATCH_UNKNOWN.has(code ?? "")) ||
    (status === 409 && (code === "playground_request_already_accepted" || code === "trigger_has_active_runs"))) {
    const id = detail.run_id;
    if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return;
    const state = detail.status;
    return { run_id: id, ...(typeof state === "string" && RUN_STATES.has(state) ? { status: state } : {}) };
  }
  if (status === 422 && Array.isArray(detail.configuration_errors)) {
    const issues: Array<{ field?: string; code?: string; message: string }> = [];
    for (const entry of detail.configuration_errors) {
      if (typeof entry?.field !== "string" || typeof entry.code !== "string") continue;
      const { field, code } = entry;
      const message = fieldMessage(field, code);
      issues.push(message ? { field, code, message } : { message: "Check the channel configuration." });
    }
    if (issues.length) return { configuration_errors: issues };
  }
  const settings = OAUTH_SETTINGS.get(code ?? "");
  if (status === 503 && settings && Array.isArray(detail.missing_settings)) {
    const names = detail.missing_settings.filter(name => name === "PUBLIC_API_URL_HTTPS" || settings.includes(name));
    if (names.length) return { missing_settings: names };
  }
}

export function errorFromResponse(status: number, body: unknown, what: string, headers?: Headers, sent: RefusalContext = {}): CavelonError {
  let code: string | undefined;
  let message: string | undefined;
  let hint: string | undefined;
  let docs: string | undefined;
  let details: unknown;
  let blockers: string[] | undefined;
  let structured: BlockerDetail[] | undefined;
  let changed: string[] | undefined;
  let orderDetails: Record<string, unknown> | undefined;
  const pick = (source: Record<string, unknown>) => {
    if (typeof source.code === "string") code = source.code;
    if (typeof source.error === "string" && !code) code = source.error;
    if (typeof source.message === "string") message = source.message;
    if (typeof source.hint === "string") hint = source.hint;
    if (typeof source.docs === "string") docs = source.docs;
    // A refused import names what its own check found.
    const said = Array.isArray(source.blockers) ? source.blockers.filter((b): b is string => typeof b === "string" && b !== "") : [];
    if (said.length) blockers = said;
    // A recent instance sends them structured too; an older one sends the sentences alone.
    const detailed = blockerDetails(source.blocker_details);
    if (detailed.length) structured = detailed;
    // A stale import preview names what changed since, where the instance still knows.
    const what = Array.isArray(source.changed) ? source.changed.filter((c): c is string => typeof c === "string" && c.trim() !== "") : [];
    if (what.length) changed = what;
  };
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const map = body as Record<string, unknown>;
    pick(map);
    // The KB order and profile routes answer `{"error": {"code", "message", "field"?}}`.
    const nested = map.error;
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      pick(nested as Record<string, unknown>);
      const { field, reason_code, current_fingerprint, request_id, retry_after_seconds } = nested as Record<string, unknown>;
      // Older profile routes use the envelope without publishing its schema.
      const fields = sent.errorFields;
      orderDetails = {
        ...((!fields || fields.field) && typeof field === "string" ? { field } : {}),
        ...((!fields || fields.reason_code) && typeof reason_code === "string" ? { reason_code } : {}),
        ...(fields?.current_fingerprint && typeof current_fingerprint === "string" ? { current_fingerprint } : {}),
        ...(fields?.request_id && typeof request_id === "string" ? { request_id } : {}),
        ...(fields?.retry_after_seconds && typeof retry_after_seconds === "number" ? { retry_after_seconds } : {}),
      };
      const reason = preparationReason(map.reason);
      if (reason) {
        orderDetails.reason = reason;
        orderDetails.reason_code ??= reason.code;
      }
    }
    // Managed-resource refusals also occur on routes whose OpenAPI omits the 409 body.
    if (status === 409 && typeof map.reason_code === "string" &&
      (sent.responseFields?.reason_code || MANAGED_KB_ORDER_REASONS.has(map.reason_code))) {
      orderDetails = { ...orderDetails, reason_code: map.reason_code };
      if (typeof map.profile_slug === "string" && (sent.responseFields?.profile_slug || MANAGED_KB_ORDER_REASONS.has(map.reason_code))) {
        orderDetails.profile_slug = map.profile_slug;
      }
    }
    const detail = map.detail;
    if (typeof detail === "string") {
      message = detail;
      // Many refusals send their code alone as the detail (`{"detail": "loop_control_invalid"}`).
      if (!code && BARE_CODE.test(detail)) code = detail;
    } else if (Array.isArray(detail)) {
      // Validation errors can also carry the original input and arbitrary context.
      const validation = detail.flatMap(item => {
        if (!item || typeof item !== "object" || typeof item.msg !== "string") return [];
        const loc = Array.isArray(item.loc) ? item.loc.filter((part: unknown) => typeof part === "string" || typeof part === "number") : [];
        return [{ loc, msg: item.msg, ...(typeof item.type === "string" ? { type: item.type } : {}) }];
      });
      if (validation.length) {
        details = validation;
        message = validation.slice(0, 5).map(entry => `${entry.loc.join(".")}: ${entry.msg}`).join("; ");
      }
    } else if (detail && typeof detail === "object") {
      pick(detail as Record<string, unknown>);
      const recovery = recoveryFields(status, code, detail as Record<string, unknown>);
      details = recovery;
      if (recovery?.configuration_errors) {
        message = recovery.configuration_errors.slice(0, 5).map(issue => issue.field ? `${issue.field}: ${issue.message}` : issue.message).join("; ");
      } else if (recovery?.missing_settings) {
        hint ??= `Configure the missing settings: ${recovery.missing_settings.join(", ")}.`;
      } else if (recovery?.run_id) {
        hint ??= `Check run ${recovery.run_id} before retrying.`;
      }
      if (!message && typeof (detail as Record<string, unknown>).detail === "string") {
        message = (detail as Record<string, string>).detail;
      }
      if (status === 422 && code === "package_schema_invalid" && "errors" in detail && Array.isArray(detail.errors)) {
        const first = detail.errors.find((entry: unknown) =>
          entry && typeof entry === "object" && "msg" in entry && typeof entry.msg === "string" && entry.msg.trim(),
        );
        if (first && first.msg !== message) message = message ? `${message} ${first.msg}` : first.msg;
      }
    }
  }
  if (orderDetails && Object.keys(orderDetails).length) {
    details = Array.isArray(details) ? { validation: details, ...orderDetails } : { ...(details as Record<string, unknown> | undefined), ...orderDetails };
  }
  const aboveCeiling = code === LIMIT_ABOVE_CEILING;
  const solutionRestricted = status === 403 && describesSolutionRestriction(message ?? "");
  const exitCode = aboveCeiling ? ExitCode.validation : exitCodeForStatus(status);
  const retryAfter = headers?.get("retry-after");
  if (status === 429 && !hint) hint = retryAfter ? `Retry after ${retryAfter} seconds.` : "Retry later.";
  // A refusal for run or endpoint capacity: which limit to raise, and who can.
  const capacity = capacityCodeIn(code) ?? (status === 429 || status === 503 ? capacityCodeIn(message) : undefined);
  if (capacity) hint = [hint, capacityHint(capacity), `\`${cavelonCommand("explain", capacity)}\` says more.`].filter(Boolean).join(" ");
  // A coded ceiling refusal can use HTTP 403 even when the caller can change the limit.
  const ceiling = aboveCeiling ? ceilingRefusal(body) : undefined;
  if (ceiling) {
    hint = ceiling.hint;
    details = details && typeof details === "object" ? { ...(details as Record<string, unknown>), ...ceiling.details } : ceiling.details;
  }
  if (changed) details = details && typeof details === "object" && !Array.isArray(details) ? { ...(details as Record<string, unknown>), changed } : { changed };
  // A refused confirmation names why: unknown, expired, used or another change's.
  const reason = status === 428 && body && typeof body === "object" ? (body as Record<string, unknown>).reason : undefined;
  if (typeof reason === "string") details = details && typeof details === "object" && !Array.isArray(details) ? { ...(details as Record<string, unknown>), reason } : { reason };
  if (status === 400 && !hint && message && /select a tenant|tenant context|X-Tenant-Id/i.test(message)) {
    hint = `Choose a tenant with \`${cavelonCommand("use")}\` (it lists your tenants), --tenant or CAVELON_TENANT.`;
  }
  if (status === 409 && code === "ordered_metadata_extractor_in_use") {
    hint ??= kitErrorEntry(code)?.hint ?? undefined;
  } else if (orderDetails?.reason_code === "order_settings_secret_conflict" || orderDetails?.reason_code === "profile_copy_source_version_conflict") {
    hint ??= kitErrorEntry(orderDetails.reason_code)?.hint ?? undefined;
  } else if (status === 403 && code === "chat_corpus_binding_required") {
    hint = "Use the signed-in host application. Each Chat turn needs one external_refs entry matching the verified end-user claim. History and continuations require current corpus access.";
  } else if (status === 403 && code === "akt_forbidden") {
    hint ??= "Check that the signed-in end user has the current grant for the selected corpus.";
  } else if (status === 409 && code === "conversation_knowledge_base_mismatch") {
    hint ??= "Start a new session for the selected corpus.";
  } else if (status === 409 && typeof orderDetails?.reason_code === "string" && MANAGED_KB_ORDER_REASONS.has(orderDetails.reason_code)) {
    const slug = typeof orderDetails.profile_slug === "string" ? orderDetails.profile_slug : undefined;
    hint = slug
      ? `This resource belongs to KB order profile "${slug}". Change it only through the profile. Read it with \`${cavelonCommand("kb-order", "profile", slug)}\`.`
      : "This resource belongs to a KB order profile. Change it only through the profile.";
  } else if (status === 409 && /^Edit this (?:template|preparation step) in Settings → KB Order, profile /u.test(message ?? "")) {
    // Older instances name the owner in a plain 409 detail.
    hint ??= `Read the named profile with \`${cavelonCommand("kb-order", "profile", fill("slug"))}\` and edit it through the profile.`;
  } else if (status === 403 && !aboveCeiling && !solutionRestricted && sent.credential) {
    const forbidden = forbiddenHint(message ?? "", sent.credential);
    if (forbidden.details.needs_a_person === true) {
      // The principal names who may act; retain additional advice that is specific to this refusal.
      hint = !hint || hint === sent.genericForbiddenHint || hint === forbidden.hint ? forbidden.hint : `${forbidden.hint} ${hint}`;
      if (details === undefined) details = forbidden.details;
    }
  }
  const textHint = sent.accessTokenPage && status === 401 && !aboveCeiling
    ? `${hint ?? "The token is missing, expired or revoked."} A person creates a new token on ${sent.accessTokenPage} and runs \`cavelon login\`.`
    : undefined;
  if ((status === 401 || status === 403) && !aboveCeiling && !solutionRestricted && !hint) {
    hint =
      status === 401
        ? "The token is missing, expired or revoked. A person runs `cavelon login` with a new one."
        : sent.platform
          ? PLATFORM_ROUTE_HINT
          : sent.tenantless
            ? `No tenant was named. ${TENANT_ID_HINT} Otherwise check the token's permission ceiling.`
            : sent.credential
              ? undefined
              : `The token does not reach this. Check the tenant (\`${cavelonCommand("whoami")}\`) and the token's permission ceiling.`;
    if (!hint && sent.credential) {
      const forbidden = forbiddenHint(message ?? "", sent.credential);
      hint = forbidden.hint;
      if (details === undefined) details = forbidden.details;
    }
  }
  return new CavelonError(exitCode, {
    code: code ?? defaultCode(status),
    message: message ? `${what}: ${message}` : `${what} answered ${status}.`,
    hint,
    textHint,
    docs,
    status,
    details,
    blockers,
    blockerDetails: structured,
  });
}

export function exitCodeForStatus(status: number): ExitCodeValue {
  if (status === 401 || status === 403) return ExitCode.unauthorized;
  if (status === 400 || status === 422) return ExitCode.validation;
  if (status === 409 || status === 412) return ExitCode.conflict;
  // A change that waits for a person's confirmation (428 Precondition Required).
  if (status === 428) return ExitCode.needsAction;
  if (status === 408 || status === 429 || status >= 500) return ExitCode.server;
  return ExitCode.failure;
}

function defaultCode(status: number): string {
  switch (status) {
    case 400:
      return "bad_request";
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 409:
      return "conflict";
    case 412:
      return "precondition_failed";
    case 428:
      return "precondition_required";
    case 422:
      return "validation_failed";
    case 429:
      return "rate_limited";
    default:
      return status >= 500 ? "server_error" : `http_${status}`;
  }
}
