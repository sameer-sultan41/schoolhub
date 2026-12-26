/**
 * @jest-environment node
 *
 * next/server's NextRequest/NextResponse need the real Web Request/Response globals,
 * which jsdom (this project's default testEnvironment) does not provide.
 */
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { CLIENT_IP_SECRET_MIN_LENGTH } from "@/lib/client-ip-signature";
import { config, proxy } from "../proxy";

// jest.setup.ts sets PLATFORM_DOMAIN=schoolhub.test, so `app.schoolhub.test` is the
// bare dashboard host and `<slug>.app.schoolhub.test` a school's.
const BARE_HOST = "app.schoolhub.test";
const TENANT_HOST = "city-school.app.schoolhub.test";

function makeRequest(
  path: string,
  { session = false, host = BARE_HOST }: { session?: boolean; host?: string } = {},
) {
  const url = `https://${host}${path}`;
  const headers: Record<string, string> = session ? { cookie: "sh_session=1" } : {};
  return new NextRequest(url, { headers });
}

describe("proxy", () => {
  it("lets an anonymous visitor reach a public path", () => {
    const response = proxy(makeRequest("/login"));
    expect(response.status).toBe(200);
  });

  it("redirects an anonymous visitor away from a protected path to /login", () => {
    const response = proxy(makeRequest("/dashboard"));
    expect(response.status).toBe(307);
    // Any non-root path carries itself forward as ?next= (see the dedicated test below) —
    // only the bare root is redirected without one.
    expect(response.headers.get("location")).toBe(
      "https://app.schoolhub.test/login?next=%2Fdashboard",
    );
  });

  it("carries the original path forward as ?next= for the post-login redirect", () => {
    const response = proxy(makeRequest("/students?tab=active"));
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/students?tab=active");
  });

  it("does not set ?next= when redirecting from the bare root", () => {
    const response = proxy(makeRequest("/"));
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.searchParams.has("next")).toBe(false);
  });

  it("lets a signed-in visitor reach a protected path", () => {
    const response = proxy(makeRequest("/dashboard", { session: true }));
    expect(response.status).toBe(200);
  });

  it("sends a signed-in visitor at the bare root to /dashboard, not a 404", () => {
    // The bare root has no page of its own — only /dashboard, /staff, /students, etc.
    // do — so a signed-in visitor must be redirected, not passed through to a route
    // that doesn't exist.
    const response = proxy(makeRequest("/", { session: true }));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://app.schoolhub.test/dashboard");
  });

  it("sends a signed-in visitor away from /login to /dashboard", () => {
    const response = proxy(makeRequest("/login", { session: true }));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://app.schoolhub.test/dashboard");
  });

  it("honours a same-origin ?next= when redirecting a signed-in visitor off /login", () => {
    const response = proxy(makeRequest("/login?next=/students", { session: true }));
    expect(response.headers.get("location")).toBe("https://app.schoolhub.test/students");
  });

  it.each(["//evil.example", "/\\evil.example", "/..//evil.example"])(
    "never follows %s, which a browser reads as another host",
    (next) => {
      const response = proxy(
        makeRequest(`/login?next=${encodeURIComponent(next)}`, { session: true }),
      );
      expect(response.headers.get("location")).toBe("https://app.schoolhub.test/dashboard");
    },
  );

  it("never treats an off-site next param as a redirect target", () => {
    const response = proxy(makeRequest("/login?next=https://evil.example.com", { session: true }));
    expect(response.headers.get("location")).toBe("https://app.schoolhub.test/dashboard");
  });

  it("treats /forgot-password and its subpaths as public", () => {
    expect(proxy(makeRequest("/forgot-password")).status).toBe(200);
    expect(proxy(makeRequest("/forgot-password/confirm")).status).toBe(200);
  });

  it("treats /accept-invite and /reset-password as public", () => {
    expect(proxy(makeRequest("/accept-invite")).status).toBe(200);
    expect(proxy(makeRequest("/reset-password")).status).toBe(200);
  });

  it("never redirects a signed-in visitor off an emailed-link page", () => {
    // The browser would carry the link's fragment, token and all, to wherever this
    // redirected; the page has to open so the link can be read and cleared.
    expect(proxy(makeRequest("/accept-invite", { session: true })).status).toBe(200);
    expect(proxy(makeRequest("/reset-password", { session: true })).status).toBe(200);
  });

  it("lets the impersonation handoff through on a school's host, with or without a session", () => {
    // The console's link opens a fresh tab with no session; a tab that already has one must not
    // be redirected either, or the browser would carry the code's fragment to /dashboard.
    expect(proxy(makeRequest("/impersonate", { host: TENANT_HOST })).status).toBe(200);
    expect(proxy(makeRequest("/impersonate", { host: TENANT_HOST, session: true })).status).toBe(
      200,
    );
    expect(proxy(makeRequest("/impersonate?ended=1", { host: TENANT_HOST })).status).toBe(200);
  });

  it.each([
    ["signed out on the bare app host", { session: false, host: BARE_HOST }],
    ["signed in on the bare app host", { session: true, host: BARE_HOST }],
    ["signed out on a school's host", { session: false, host: TENANT_HOST }],
    ["signed in on a school's host", { session: true, host: TENANT_HOST }],
  ])("opens the public certificate check for a visitor %s", (_visitor, options) => {
    const response = proxy(makeRequest("/verify?code=printed-code", options));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("does not open a path that merely starts with /verify", () => {
    expect(proxy(makeRequest("/verify-staff")).status).toBe(307);
  });

  it("still sends a signed-in visitor away from /forgot-password", () => {
    const response = proxy(makeRequest("/forgot-password", { session: true }));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://app.schoolhub.test/dashboard");
  });

  describe("platform console", () => {
    it("404s /platform/* on a school's host, signed in or not", () => {
      expect(proxy(makeRequest("/platform/tenants", { host: TENANT_HOST })).status).toBe(404);
      expect(
        proxy(makeRequest("/platform/tenants", { host: TENANT_HOST, session: true })).status,
      ).toBe(404);
      expect(proxy(makeRequest("/platform", { host: TENANT_HOST, session: true })).status).toBe(
        404,
      );
    });

    it("serves /platform/* on the bare app host to a signed-in visitor", () => {
      expect(proxy(makeRequest("/platform/tenants", { session: true })).status).toBe(200);
    });

    it("sends an anonymous visitor on the bare host to /login, like any protected page", () => {
      const response = proxy(makeRequest("/platform/tenants"));
      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location") ?? "").pathname).toBe("/login");
    });

    it("does not treat a path that merely starts with /platform as the console", () => {
      expect(proxy(makeRequest("/platforms", { host: TENANT_HOST, session: true })).status).toBe(
        200,
      );
    });
  });

  describe("second-factor pages", () => {
    it("lets an anonymous visitor reach /mfa/verify", () => {
      expect(proxy(makeRequest("/mfa/verify")).status).toBe(200);
    });

    it("never redirects a signed-in visitor off /mfa/*", () => {
      // A first sign-in holds a password-only session while it enrols; sending it to the
      // dashboard would loop it back here.
      expect(proxy(makeRequest("/mfa/enroll", { session: true })).status).toBe(200);
      expect(proxy(makeRequest("/mfa/verify", { session: true })).status).toBe(200);
    });
  });
});

describe("proxy: /api/auth/* relay", () => {
  const RUNTIME_API = "https://api.runtime.example/api/v1";
  const NEW_KEY = "n".repeat(CLIENT_IP_SECRET_MIN_LENGTH);
  const OLD_KEY = "o".repeat(CLIENT_IP_SECRET_MIN_LENGTH);
  const NAMES = ["API_BASE_URL", "NUM_PROXIES", "DASHBOARD_CLIENT_IP_SECRETS"] as const;
  const ORIGINAL = new Map(NAMES.map((name) => [name, process.env[name]]));

  afterEach(() => {
    for (const [name, value] of ORIGINAL) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
  });

  /** `proxy` from a fresh module graph, so env.ts parses the env this test set. */
  function proxyWithEnv(overrides: Partial<Record<(typeof NAMES)[number], string>>) {
    Object.assign(process.env, { API_BASE_URL: RUNTIME_API, ...overrides });
    let fresh: typeof proxy | undefined;
    jest.isolateModules(() => {
      fresh = jest.requireActual<{ proxy: typeof proxy }>("../proxy").proxy;
    });
    if (!fresh) throw new Error("proxy did not load");
    return fresh;
  }

  /** What the relayed request will carry (Next's request-override encoding). */
  function forwarded(response: Response, name: string): string | null {
    const overridden = (response.headers.get("x-middleware-override-headers") ?? "").split(",");
    return overridden.includes(name) ? response.headers.get(`x-middleware-request-${name}`) : null;
  }

  function authRequest(path: string, headers: Record<string, string> = {}) {
    return new NextRequest(`https://app.schoolhub.test${path}`, { headers });
  }

  it("rewrites /api/auth/login to the runtime API_BASE_URL with no session cookie", () => {
    const response = proxyWithEnv({})(authRequest("/api/auth/login"));

    expect(response.headers.get("x-middleware-rewrite")).toBe(`${RUNTIME_API}/auth/login`);
    expect(response.headers.get("location")).toBeNull();
  });

  it("rewrites /api/auth/refresh for a signed-in visitor too", () => {
    const response = proxyWithEnv({})(authRequest("/api/auth/refresh", { cookie: "sh_session=1" }));

    expect(response.headers.get("x-middleware-rewrite")).toBe(`${RUNTIME_API}/auth/refresh`);
    expect(response.headers.get("location")).toBeNull();
    expect(forwarded(response, "cookie")).toBe("sh_session=1");
  });

  it("the matcher includes /api/auth and still excludes /api/health", () => {
    expect(config.matcher).toContain("/api/auth/:path*");
    const pageMatcher = new RegExp(`^${config.matcher[1] ?? ""}$`);
    expect(pageMatcher.test("/api/health")).toBe(false);
    expect(pageMatcher.test("/dashboard")).toBe(true);
  });

  it("strips incoming x-schoolhub-client-ip headers and adds a signed pair", () => {
    const now = Math.floor(Date.now() / 1000);
    jest.useFakeTimers({ now: now * 1000 });
    const response = proxyWithEnv({
      NUM_PROXIES: "2",
      DASHBOARD_CLIENT_IP_SECRETS: `${NEW_KEY},${OLD_KEY}`,
    })(
      authRequest("/api/auth/login", {
        "x-schoolhub-client-ip": "6.6.6.6",
        "x-forwarded-for": "203.0.113.7, 10.0.0.2",
      }),
    );
    jest.useRealTimers();

    const sign = (key: string) =>
      createHmac("sha256", key).update(`${now}.203.0.113.7`).digest("hex");
    expect(forwarded(response, "x-schoolhub-client-ip")).toBe("203.0.113.7");
    expect(forwarded(response, "x-schoolhub-client-ip-sig")).toBe(`t=${now},v1=${sign(NEW_KEY)}`);
    expect(forwarded(response, "x-schoolhub-client-ip-sig")).not.toContain(sign(OLD_KEY));
  });

  it("forwards no client-ip headers when NUM_PROXIES is 0, and strips forged ones even then", () => {
    const response = proxyWithEnv({ NUM_PROXIES: "0" })(
      authRequest("/api/auth/login", {
        "x-schoolhub-client-ip": "6.6.6.6",
        "x-schoolhub-client-ip-sig": "t=1,v1=00",
        "x-forwarded-for": "203.0.113.7, 10.0.0.2",
      }),
    );

    expect(forwarded(response, "x-schoolhub-client-ip")).toBeNull();
    expect(forwarded(response, "x-schoolhub-client-ip-sig")).toBeNull();
    expect(forwarded(response, "x-forwarded-for")).toBe("203.0.113.7, 10.0.0.2");
  });
});
