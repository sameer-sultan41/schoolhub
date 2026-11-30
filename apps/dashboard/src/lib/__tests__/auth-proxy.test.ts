/** @jest-environment node */
import { createHmac } from "node:crypto";
import { authProxyHeaders, authProxyTarget } from "../auth-proxy";
import { CLIENT_IP_SECRET_MIN_LENGTH } from "../client-ip-signature";

const BASE = "https://api.runtime.example/api/v1";
const NEW_KEY = "n".repeat(CLIENT_IP_SECRET_MIN_LENGTH);
const OLD_KEY = "o".repeat(CLIENT_IP_SECRET_MIN_LENGTH);

function target(path: string, base = BASE): string | null {
  return authProxyTarget(new URL(`https://app.schoolhub.test${path}`), base)?.href ?? null;
}

describe("authProxyTarget", () => {
  it.each<[string, string | null]>([
    ["/api/auth/login", `${BASE}/auth/login`],
    ["/api/auth/refresh?next=%2Fx", `${BASE}/auth/refresh?next=%2Fx`],
    ["/api/auth/password/reset", `${BASE}/auth/password/reset`],
    ["/api/auth", null],
    ["/api/auth/", null],
    ["/api/authz/login", null],
    ["/api/health", null],
    ["/login", null],
    ["/api/v1/auth/login", null],
    // The URL parser resolves this one to /api/users before the proxy sees it.
    ["/api/auth/%2E%2E/users", null],
    // An encoded slash the API would decode into a `..` segment.
    ["/api/auth/..%2F..%2F", null],
    ["/api/auth/a%2F..%2F..%2Fx", null],
    ["/api/auth/%zz", null],
  ])("%s → %s", (path, expected) => {
    expect(target(path)).toBe(expected);
  });

  it("drops a trailing slash on the base", () => {
    expect(target("/api/auth/login", `${BASE}/`)).toBe(`${BASE}/auth/login`);
  });
});

describe("authProxyHeaders", () => {
  const NOW = 1_700_000_000;

  function forged(): Headers {
    return new Headers({
      cookie: "sh_refresh=abc",
      "x-forwarded-for": "203.0.113.7, 10.0.0.2",
      "x-schoolhub-client-ip": "6.6.6.6",
      "x-schoolhub-client-ip-sig": "t=1,v1=00",
    });
  }

  it("strips forged client-ip headers and adds a pair signed with the first key", () => {
    const headers = authProxyHeaders(
      forged(),
      { NUM_PROXIES: 2, DASHBOARD_CLIENT_IP_SECRETS: [NEW_KEY, OLD_KEY] },
      NOW,
    );

    const expected = createHmac("sha256", NEW_KEY).update(`${NOW}.203.0.113.7`).digest("hex");
    expect(headers.get("x-schoolhub-client-ip")).toBe("203.0.113.7");
    expect(headers.get("x-schoolhub-client-ip-sig")).toBe(`t=${NOW},v1=${expected}`);
    expect(headers.get("cookie")).toBe("sh_refresh=abc");
  });

  it("forwards no client-ip headers when NUM_PROXIES is 0, and strips forged ones", () => {
    const headers = authProxyHeaders(
      forged(),
      { NUM_PROXIES: 0, DASHBOARD_CLIENT_IP_SECRETS: [NEW_KEY] },
      NOW,
    );

    expect(headers.get("x-schoolhub-client-ip")).toBeNull();
    expect(headers.get("x-schoolhub-client-ip-sig")).toBeNull();
    expect(headers.get("cookie")).toBe("sh_refresh=abc");
  });

  it("forwards no client-ip headers without a key", () => {
    const headers = authProxyHeaders(
      forged(),
      { NUM_PROXIES: 2, DASHBOARD_CLIENT_IP_SECRETS: [] },
      NOW,
    );

    expect(headers.get("x-schoolhub-client-ip")).toBeNull();
  });
});
