import { ApiClient, buildQueryString } from "../client";
import { ApiError } from "../errors";
import { collectNumberedPages, collectPages } from "../pagination";

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  // Headers is a class, not a plain object — init.headers may be a real Headers instance
  // (HeadersInit's type includes it), and spreading one copies nothing useful. Start from
  // the defaults, then layer init.headers on top through the Headers constructor (which
  // normalizes any HeadersInit shape) so a caller's own header still wins — building it
  // the other way around and calling .set() for the defaults afterward inverts that and
  // makes the defaults silently win instead, exactly backwards from what a test override
  // needs.
  const headers = new Headers({ "Content-Type": "application/json", "X-Request-ID": "req-1" });
  new Headers(init.headers).forEach((value, key) => {
    headers.set(key, value);
  });
  return new Response(JSON.stringify(body), { status: 200, ...init, headers });
}

function authHeaderOf(mock: jest.Mock, call: number): string | null {
  const init = mock.mock.calls[call]?.[1] as RequestInit | undefined;
  return new Headers(init?.headers).get("Authorization");
}

describe("buildQueryString", () => {
  it("drops empty values and repeats array members", () => {
    expect(
      buildQueryString({ search: "khan", cursor: undefined, status: ["active", "trial"], page: 2 }),
    ).toBe("?search=khan&status=active&status=trial&page=2");
  });
});

describe("ApiClient", () => {
  it("unwraps the { data, meta } envelope and surfaces the request id", async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(
        jsonResponse({ data: { id: "s1" }, meta: { pagination: { next_cursor: null } } }),
      );
    const client = new ApiClient({ baseUrl: "https://api.test/api/v1", fetchImpl });

    const result = await client.get<{ id: string }>("/students/s1");

    expect(result.data).toEqual({ id: "s1" });
    expect(result.meta?.pagination).toEqual({ next_cursor: null });
    expect(result.requestId).toBe("req-1");
  });

  it("resolves a function baseUrl per request", async () => {
    const fetchImpl = jest
      .fn()
      .mockImplementation(() => Promise.resolve(jsonResponse({ data: [] })));
    let current = "https://a.test/api/v1";
    const client = new ApiClient({ baseUrl: () => current, fetchImpl });

    await client.get("/x");
    current = "https://b.test/api/v1";
    await client.get("/x");

    expect(fetchImpl.mock.calls[0]?.[0]).toBe("https://a.test/api/v1/x");
    expect(fetchImpl.mock.calls[1]?.[0]).toBe("https://b.test/api/v1/x");
    expect(client.baseUrl).toBe("https://b.test/api/v1");
  });

  it("carries a refusal's Retry-After seconds on the error", async () => {
    // `core/rbac/views.py`'s `_refusal`: a timed MFA lock is a 429 `mfa_locked` with the wait
    // in the header, not the body.
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(
        jsonResponse(
          { error: { code: "mfa_locked", message: "Too many wrong codes.", request_id: "r" } },
          { status: 429, headers: { "Retry-After": "900" } },
        ),
      );
    const client = new ApiClient({ baseUrl: "https://api.test/api/v1", fetchImpl });

    const error = await client.post("/auth/mfa:verify", {}).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("mfa_locked");
    expect((error as ApiError).retryAfter).toBe(900);
  });

  it("leaves retryAfter null without a header, or with one that is not a number of seconds", async () => {
    // The operator-only MFA lock sends no Retry-After: nothing but an operator lifts it.
    const body = { error: { code: "mfa_locked", message: "Locked.", request_id: "r" } };
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(body, { status: 429 }))
      .mockResolvedValueOnce(
        jsonResponse(body, { status: 429, headers: { "Retry-After": "soon" } }),
      );
    const client = new ApiClient({ baseUrl: "https://api.test/api/v1", fetchImpl });

    const first = await client.post("/x", {}).catch((caught: unknown) => caught);
    const second = await client.post("/x", {}).catch((caught: unknown) => caught);

    expect((first as ApiError).retryAfter).toBeNull();
    expect((second as ApiError).retryAfter).toBeNull();
  });

  it("sends the access token as a bearer header", async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({ data: [] }));
    const client = new ApiClient({
      baseUrl: "https://api.test/api/v1",
      fetchImpl,
      getAccessToken: () => "token-abc",
    });

    await client.get("/students");

    expect(authHeaderOf(fetchImpl, 0)).toBe("Bearer token-abc");
  });

  it("normalizes the error envelope into an ApiError with field details", async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      jsonResponse(
        {
          error: {
            code: "validation_error",
            message: "Invalid payload.",
            details: [{ field: "email", issue: "Enter a valid email address." }],
            request_id: "req-9",
          },
        },
        { status: 400 },
      ),
    );
    const client = new ApiClient({ baseUrl: "https://api.test/api/v1", fetchImpl });

    const error = (await client.post("/students", {}).catch((e: unknown) => e)) as ApiError;

    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe("validation_error");
    expect(error.isValidation).toBe(true);
    expect(error.requestId).toBe("req-9");
    expect(error.fieldErrors()).toEqual({ email: "Enter a valid email address." });
  });

  it("normalizes a transport failure into code network_error", async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const client = new ApiClient({ baseUrl: "https://api.test/api/v1", fetchImpl });

    const error = (await client.get("/students").catch((e: unknown) => e)) as ApiError;

    expect(error.code).toBe("network_error");
    expect(error.status).toBe(0);
  });

  it("refreshes once on a 401 and replays the request with the new token", async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { code: "token_expired", message: "expired", request_id: "r" } },
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(jsonResponse({ data: { id: "s1" } }));
    const refreshAccessToken = jest.fn().mockResolvedValue("fresh-token");

    const client = new ApiClient({
      baseUrl: "https://api.test/api/v1",
      fetchImpl,
      getAccessToken: () => "stale-token",
      refreshAccessToken,
    });

    const result = await client.get<{ id: string }>("/students/s1");

    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(result.data).toEqual({ id: "s1" });
    expect(authHeaderOf(fetchImpl, 1)).toBe("Bearer fresh-token");
  });

  it("shares one refresh across concurrent 401s", async () => {
    const fetchImpl = jest.fn().mockImplementation((_url: string, init: RequestInit) => {
      const auth = new Headers(init.headers).get("Authorization");
      return Promise.resolve(
        auth === "Bearer fresh-token"
          ? jsonResponse({ data: { ok: true } })
          : jsonResponse(
              { error: { code: "token_expired", message: "expired", request_id: "r" } },
              { status: 401 },
            ),
      );
    });
    // The refresh resolves on a timer so every concurrent 401 lands while it is in flight.
    const refreshAccessToken = jest.fn(
      () =>
        new Promise<string>((resolve) => {
          setTimeout(() => {
            resolve("fresh-token");
          }, 10);
        }),
    );
    let token = "stale-token";
    const client = new ApiClient({
      baseUrl: "https://api.test/api/v1",
      fetchImpl,
      getAccessToken: () => token,
      refreshAccessToken: async () => {
        token = await refreshAccessToken();
        return token;
      },
    });

    await Promise.all([client.get("/students"), client.get("/staff"), client.get("/classes")]);

    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
  });

  it("gives up when the refresh fails and reports it exactly once", async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(
        jsonResponse(
          { error: { code: "authentication_failed", message: "nope", request_id: "r" } },
          { status: 401 },
        ),
      );
    const onUnauthorized = jest.fn();
    const client = new ApiClient({
      baseUrl: "https://api.test/api/v1",
      fetchImpl,
      refreshAccessToken: () => Promise.resolve(null),
      onUnauthorized,
    });

    await expect(client.get("/students")).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("propagates a refresh that could not resolve instead of signing the user out", async () => {
    // The regression this pins: a 429 from AuthEndpointThrottle (or a 5xx, or a dropped
    // connection) used to be swallowed into `null`, which reads as "session over" — the
    // access token was cleared and the user bounced to /login with a still-valid refresh
    // cookie. Reachable by reloading twice or opening a second tab under load.
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(
        jsonResponse(
          { error: { code: "authentication_failed", message: "nope", request_id: "r" } },
          { status: 401 },
        ),
      );
    const onUnauthorized = jest.fn();
    const throttled = new ApiError({
      code: "rate_limited",
      message: "Too many requests.",
      status: 429,
      url: "/auth/refresh",
    });
    const client = new ApiClient({
      baseUrl: "https://api.test/api/v1",
      fetchImpl,
      refreshAccessToken: () => Promise.reject(throttled),
      onUnauthorized,
    });

    await expect(client.get("/students")).rejects.toBe(throttled);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("shares one failed refresh across concurrent 401s without reporting a logout", async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(
        jsonResponse(
          { error: { code: "authentication_failed", message: "nope", request_id: "r" } },
          { status: 401 },
        ),
      );
    const onUnauthorized = jest.fn();
    const refresh = jest.fn(
      () =>
        new Promise<string | null>((_resolve, reject) => {
          setTimeout(() => {
            reject(
              new ApiError({
                code: "server_error",
                message: "down",
                status: 503,
                url: "/auth/refresh",
              }),
            );
          }, 0);
        }),
    );
    const client = new ApiClient({
      baseUrl: "https://api.test/api/v1",
      fetchImpl,
      refreshAccessToken: refresh,
      onUnauthorized,
    });

    const results = await Promise.allSettled([
      client.get("/students"),
      client.get("/staff"),
      client.get("/classes"),
    ]);

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r.status === "rejected")).toBe(true);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("returns undefined data for 204 responses", async () => {
    const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const client = new ApiClient({ baseUrl: "https://api.test/api/v1", fetchImpl });

    const result = await client.delete("/students/s1");

    expect(result.status).toBe(204);
    expect(result.data).toBeUndefined();
  });
});

describe("cursor pagination", () => {
  it("follows next_cursor until it is null", async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          data: [{ id: "a" }],
          meta: { pagination: { next_cursor: "c2", previous_cursor: null, page_size: 1 } },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: [{ id: "b" }],
          meta: { pagination: { next_cursor: null, previous_cursor: "c1", page_size: 1 } },
        }),
      );
    const client = new ApiClient({ baseUrl: "https://api.test/api/v1", fetchImpl });

    const items = await collectPages<{ id: string }>(client, "/students", {
      query: { page_size: 1 },
    });

    expect(items).toEqual([{ id: "a" }, { id: "b" }]);
    expect(String(fetchImpl.mock.calls[1]?.[0])).toContain("cursor=c2");
  });

  it("clamps page_size to the documented maximum of 100", async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({ data: [] }));
    const client = new ApiClient({ baseUrl: "https://api.test/api/v1", fetchImpl });

    await collectPages(client, "/students", { query: { page_size: 5000 } });

    expect(String(fetchImpl.mock.calls[0]?.[0])).toContain("page_size=100");
  });
});

describe("ApiClient.downloadBlob", () => {
  it("downloadBlob sends the bearer token and returns a Blob", async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(
        new Response("%PDF-1.7", { status: 200, headers: { "Content-Type": "application/pdf" } }),
      );
    const client = new ApiClient({
      baseUrl: "https://api.test/api/v1",
      fetchImpl,
      getAccessToken: () => "token-abc",
    });

    const blob = await client.downloadBlob("/receipts/r1/download", { query: { format: "pdf" } });

    expect(authHeaderOf(fetchImpl, 0)).toBe("Bearer token-abc");
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "https://api.test/api/v1/receipts/r1/download?format=pdf",
    );
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe("application/pdf");
  });

  it("downloadBlob sends a GET by default, and the method it is given", async () => {
    const fetchImpl = jest
      .fn()
      .mockImplementation(() => Promise.resolve(new Response("%PDF-1.7", { status: 200 })));
    const client = new ApiClient({ baseUrl: "https://api.test/api/v1", fetchImpl });

    await client.downloadBlob("/receipts/r1/download");
    await client.downloadBlob("/document-templates/t1:preview", { method: "POST" });

    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ method: "GET" });
    expect(fetchImpl.mock.calls[1]?.[1]).toMatchObject({ method: "POST" });
  });

  it("downloadBlob refreshes once on a 401 and replays with the new token", async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response("%PDF", { status: 200 }));
    const client = new ApiClient({
      baseUrl: "https://api.test/api/v1",
      fetchImpl,
      getAccessToken: () => "old",
      refreshAccessToken: () => Promise.resolve("new"),
    });

    await client.downloadBlob("/receipts/r1/download");

    expect(authHeaderOf(fetchImpl, 1)).toBe("Bearer new");
  });

  it("downloadBlob throws an ApiError for a non-ok response", async () => {
    const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 404 }));
    const client = new ApiClient({ baseUrl: "https://api.test/api/v1", fetchImpl });

    await expect(client.downloadBlob("/receipts/x/download")).rejects.toMatchObject({
      status: 404,
    });
    await expect(client.downloadBlob("/receipts/x/download")).rejects.toBeInstanceOf(ApiError);
  });
});

describe("collectNumberedPages", () => {
  function numberedPage(items: string[], page: number, totalPages: number): Response {
    return jsonResponse({
      data: items,
      meta: { pagination: { page, page_size: 2, total_count: 3, total_pages: totalPages } },
    });
  }

  it("walks page numbers to the last page the server reports", async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(numberedPage(["a", "b"], 1, 2))
      .mockResolvedValueOnce(numberedPage(["c"], 2, 2));
    const client = new ApiClient({ baseUrl: "https://api.test/api/v1", fetchImpl });

    await expect(
      collectNumberedPages<string>(client, "/platform/plans", { query: { is_active: true } }),
    ).resolves.toEqual(["a", "b", "c"]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const second = String(fetchImpl.mock.calls[1]?.[0]);
    expect(new URL(second).searchParams.get("page")).toBe("2");
    expect(new URL(second).searchParams.get("is_active")).toBe("true");
  });

  it("stops at maxPages", async () => {
    // A fresh Response per call: a body can be read only once.
    const fetchImpl = jest
      .fn()
      .mockImplementation(() => Promise.resolve(numberedPage(["a"], 1, 9)));
    const client = new ApiClient({ baseUrl: "https://api.test/api/v1", fetchImpl });

    await collectNumberedPages<string>(client, "/x", { maxPages: 3 });

    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
});
