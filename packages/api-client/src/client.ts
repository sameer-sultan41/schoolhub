import type { ApiMeta, ApiSuccessEnvelope } from "@schoolhub/types";
import { ApiError, codeForStatus, parseErrorEnvelope } from "./errors";
import { DELAY_SECONDS_PATTERN, TRAILING_SLASH_PATTERN } from "./regex";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type QueryValue = string | number | boolean | null | undefined | (string | number)[];
export type QueryParams = Record<string, QueryValue>;

/** Next.js fetch extensions, kept structural so this package never imports `next`. */
export interface NextFetchOptions {
  revalidate?: number | false;
  tags?: string[];
}

export interface RequestOptions {
  method?: HttpMethod;
  query?: QueryParams;
  /** Serialized as JSON unless it is a `FormData`/`Blob`/string, which is passed through. */
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Sent as `Idempotency-Key` (api-architecture.md §2.5). */
  idempotencyKey?: string;
  credentials?: RequestCredentials;
  cache?: RequestCache;
  next?: NextFetchOptions;
  /** Skip the refresh-on-401 retry (used by the refresh call itself). */
  skipAuthRefresh?: boolean;
}

/** Unwrapped success envelope plus the correlation id from `X-Request-ID`. */
export interface ApiResult<TData> {
  data: TData;
  meta: ApiMeta | undefined;
  requestId: string | null;
  status: number;
}

export interface ApiClientConfig {
  /**
   * API root including the version segment, e.g. `https://api.example.com/api/v1`.
   * A function is resolved on every request, for a root only known at runtime.
   */
  baseUrl: string | (() => string);
  /** Returns the current access token, or null when unauthenticated. */
  getAccessToken?: () => string | null | Promise<string | null>;
  /**
   * Obtains a fresh access token after a 401 (the refresh token is an HttpOnly cookie,
   * so this typically POSTs `/auth/refresh` with `credentials: "include"`).
   *
   * Return `null` **only** when the session is genuinely over — the original 401 then
   * propagates and `onUnauthorized` fires. **Throw** when the refresh could not be
   * determined (rate-limited, server error, network failure): that error propagates to
   * the caller untouched, `onUnauthorized` does not fire, and the session survives.
   */
  refreshAccessToken?: () => Promise<string | null>;
  /** Called when a request stays unauthenticated after a refresh attempt. */
  onUnauthorized?: (error: ApiError) => void;
  /** Injected for tests, or to pass a server-side fetch with cache options bound. */
  fetchImpl?: typeof fetch;
  defaultHeaders?: Record<string, string>;
}

export function buildQueryString(query: QueryParams | undefined): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) {
      for (const item of value) params.append(key, String(item));
    } else {
      params.append(key, String(value));
    }
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(TRAILING_SLASH_PATTERN, "");
  const suffix = path.startsWith("/") ? path : `/${path}`;
  return `${base}${suffix}`;
}

function isPassthroughBody(body: unknown): boolean {
  return (
    typeof body === "string" ||
    (typeof FormData !== "undefined" && body instanceof FormData) ||
    (typeof Blob !== "undefined" && body instanceof Blob) ||
    (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams)
  );
}

/**
 * The transport core of the SchoolHub API client.
 *
 * Responsibilities (all cross-cutting, none resource-specific):
 * envelope unwrapping · bearer auth header · single-flight refresh-on-401 with one retry ·
 * error normalization into {@link ApiError} · request-id propagation.
 */
export class ApiClient {
  private readonly config: ApiClientConfig;
  private readonly fetchImpl: typeof fetch;
  /** Shared across concurrent 401s so one refresh serves them all. */
  private refreshInFlight: Promise<string | null> | null = null;

  constructor(config: ApiClientConfig) {
    this.config = config;
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  get baseUrl(): string {
    return this.resolveBaseUrl();
  }

  private resolveBaseUrl(): string {
    const { baseUrl } = this.config;
    return typeof baseUrl === "function" ? baseUrl() : baseUrl;
  }

  async request<TData>(path: string, options: RequestOptions = {}): Promise<ApiResult<TData>> {
    const response = await this.execute(path, options);
    return this.toResult<TData>(response, path);
  }

  /**
   * Fetch a streamed binary body (a PDF, say) with the same bearer token and 401 refresh as
   * `request`. GET unless `method` says otherwise: a colon-action that renders a file is a POST.
   */
  async downloadBlob(path: string, options: Omit<RequestOptions, "body"> = {}): Promise<Blob> {
    const response = await this.execute(path, {
      ...options,
      method: options.method ?? "GET",
      headers: { Accept: "*/*", ...options.headers },
    });
    if (!response.ok) throw await this.toApiError(response, path);
    return response.blob();
  }

  /** Send with the bearer token; on a 401 refresh once and replay. Returns the final response. */
  private async execute(path: string, options: RequestOptions): Promise<Response> {
    const accessToken = (await this.config.getAccessToken?.()) ?? null;
    const response = await this.send(path, options, accessToken);

    if (response.status !== 401 || options.skipAuthRefresh || !this.config.refreshAccessToken) {
      return response;
    }

    // 401 → refresh once, then replay the original request. A refresh that *fails to
    // resolve* (throws) propagates from here rather than being downgraded to a logout —
    // see refreshOnce.
    const refreshed = await this.refreshOnce();
    if (!refreshed) {
      const error = await this.toApiError(response, path);
      this.config.onUnauthorized?.(error);
      throw error;
    }

    const retried = await this.send(path, options, refreshed);
    if (retried.status === 401) {
      const error = await this.toApiError(retried, path);
      this.config.onUnauthorized?.(error);
      throw error;
    }
    return retried;
  }

  get<TData>(path: string, options: Omit<RequestOptions, "method" | "body"> = {}) {
    return this.request<TData>(path, { ...options, method: "GET" });
  }

  post<TData>(path: string, body?: unknown, options: Omit<RequestOptions, "method"> = {}) {
    return this.request<TData>(path, { ...options, method: "POST", body });
  }

  put<TData>(path: string, body?: unknown, options: Omit<RequestOptions, "method"> = {}) {
    return this.request<TData>(path, { ...options, method: "PUT", body });
  }

  patch<TData>(path: string, body?: unknown, options: Omit<RequestOptions, "method"> = {}) {
    return this.request<TData>(path, { ...options, method: "PATCH", body });
  }

  delete<TData>(path: string, options: Omit<RequestOptions, "method"> = {}) {
    return this.request<TData>(path, { ...options, method: "DELETE" });
  }

  private async send(
    path: string,
    options: RequestOptions,
    accessToken: string | null,
  ): Promise<Response> {
    const url = joinUrl(this.resolveBaseUrl(), path) + buildQueryString(options.query);
    const headers = new Headers({
      Accept: "application/json",
      ...this.config.defaultHeaders,
      ...options.headers,
    });

    if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
    if (options.idempotencyKey) headers.set("Idempotency-Key", options.idempotencyKey);

    let body: BodyInit | undefined;
    if (options.body !== undefined && options.method && options.method !== "GET") {
      if (isPassthroughBody(options.body)) {
        body = options.body as BodyInit;
      } else {
        body = JSON.stringify(options.body);
        if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
      }
    }

    const init: RequestInit & { next?: NextFetchOptions } = {
      method: options.method ?? "GET",
      headers,
      ...(body === undefined ? {} : { body }),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.credentials ? { credentials: options.credentials } : {}),
      ...(options.cache ? { cache: options.cache } : {}),
      ...(options.next ? { next: options.next } : {}),
    };

    try {
      return await this.fetchImpl(url, init);
    } catch (cause) {
      throw new ApiError({
        code: "network_error",
        message: cause instanceof Error ? cause.message : "The request could not be sent.",
        status: 0,
        url,
        cause,
      });
    }
  }

  /**
   * Run at most one refresh, shared by every concurrent 401.
   *
   * A thrown error is deliberately **not** caught. `refreshAccessToken` returns `null`
   * only when the session is genuinely over, and throws when the refresh could not be
   * determined at all — a 429 from the auth throttle, a 5xx, a dropped connection. The
   * bare `catch { return null }` that used to sit here erased that distinction, so
   * `request()` treated a rate-limited refresh as a dead session: it called
   * `onUnauthorized`, which clears the access token and bounces to `/login`, while the
   * user's refresh cookie was still perfectly good. Letting it propagate leaves the
   * session intact and lets the caller's retry policy do its job.
   */
  /**
   * Refresh through the shared single-flight promise.
   *
   * Public because the cold-load path needs it too: `restoreSession` used to
   * call `refreshAccessToken` directly, so a page load could race an
   * authenticated request's 401-triggered refresh and issue two at once —
   * doubling load on precisely the endpoint whose throttle this client exists
   * to handle gracefully.
   */
  async refresh(): Promise<string | null> {
    return this.refreshOnce();
  }

  private async refreshOnce(): Promise<string | null> {
    this.refreshInFlight ??= (async () => {
      try {
        return (await this.config.refreshAccessToken?.()) ?? null;
      } finally {
        // Cleared on the next microtask so concurrent callers all observe this attempt.
        queueMicrotask(() => {
          this.refreshInFlight = null;
        });
      }
    })();
    return this.refreshInFlight;
  }

  private async toResult<TData>(response: Response, path: string): Promise<ApiResult<TData>> {
    if (!response.ok) throw await this.toApiError(response, path);

    const requestId = response.headers.get("X-Request-ID");

    // 204 No Content, or an empty body on a 200.
    if (response.status === 204 || response.headers.get("Content-Length") === "0") {
      return { data: undefined as TData, meta: undefined, requestId, status: response.status };
    }

    const payload = await this.readJson(response, path);
    if (payload === null || typeof payload !== "object" || !("data" in payload)) {
      throw new ApiError({
        code: "server_error",
        message: "The API returned a response without a `data` envelope.",
        status: response.status,
        url: joinUrl(this.resolveBaseUrl(), path),
        requestId,
      });
    }

    const envelope = payload as ApiSuccessEnvelope<TData>;
    return { data: envelope.data, meta: envelope.meta, requestId, status: response.status };
  }

  private async toApiError(response: Response, path: string): Promise<ApiError> {
    const url = joinUrl(this.resolveBaseUrl(), path);
    const requestId = response.headers.get("X-Request-ID");
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      // A non-JSON error body (an HTML 502 from a proxy, say) still has to produce an
      // ApiError, so fall through with payload left null.
    }

    const retryAfter = retryAfterSeconds(response.headers.get("Retry-After"));
    const envelope = parseErrorEnvelope(payload);
    if (envelope) {
      return new ApiError({
        code: envelope.code,
        message: envelope.message,
        status: response.status,
        url,
        details: envelope.details ?? [],
        requestId: envelope.request_id || requestId,
        meta: envelope.meta,
        retryAfter,
      });
    }

    return new ApiError({
      code: codeForStatus(response.status),
      message: response.statusText || `Request failed with status ${response.status}.`,
      status: response.status,
      url,
      requestId,
      retryAfter,
    });
  }

  private async readJson(response: Response, path: string): Promise<unknown> {
    try {
      return await response.json();
    } catch (cause) {
      throw new ApiError({
        code: "server_error",
        message: "The API returned a malformed JSON response.",
        status: response.status,
        url: joinUrl(this.resolveBaseUrl(), path),
        requestId: response.headers.get("X-Request-ID"),
        cause,
      });
    }
  }
}

export function createApiClient(config: ApiClientConfig): ApiClient {
  return new ApiClient(config);
}

/**
 * A `Retry-After` header's delay in whole seconds. The API sends delay-seconds (DRF's throttle,
 * `core/rbac/views.py`'s MFA lock); the HTTP-date form and anything unparseable read as `null`.
 */
function retryAfterSeconds(header: string | null): number | null {
  const value = header?.trim() ?? "";
  return DELAY_SECONDS_PATTERN.test(value) ? Number(value) : null;
}
