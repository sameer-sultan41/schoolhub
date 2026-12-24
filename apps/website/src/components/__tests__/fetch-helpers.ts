/** A fetch Response stand-in (jsdom has none): the JSON envelope, or an HTML body for a WAF page. */
export function fetchReply(
  data: unknown,
  status = 200,
  options: { html?: boolean; error?: unknown } = {},
) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 403 ? "Forbidden" : "",
    headers: { get: () => null },
    json: () =>
      options.html
        ? Promise.reject(new SyntaxError("Unexpected token <"))
        : Promise.resolve(options.error ?? { data }),
  };
}

export function fetchError(
  status: number,
  code: string,
  details: { field: string; issue: string }[] = [],
) {
  return fetchReply(null, status, {
    error: { error: { code, message: "Rejected", details, request_id: "r1" } },
  });
}

/** The nth request a mocked `fetch` received, decoded. */
export function lastRequest(mock: jest.Mock, index = mock.mock.calls.length - 1) {
  const [url, init] = mock.mock.calls[index] as [string, RequestInit];
  return {
    url,
    method: init.method,
    headers: new Headers(init.headers),
    body:
      typeof init.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : undefined,
  };
}
