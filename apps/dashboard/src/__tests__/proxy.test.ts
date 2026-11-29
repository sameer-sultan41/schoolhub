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

function makeRequest(path: string, { session = false }: { session?: boolean } = {}) {
  const url = `https://app.schoolhub.test${path}`;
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

  it("still sends a signed-in visitor away from /forgot-password", () => {
    const response = proxy(makeRequest("/forgot-password", { session: true }));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://app.schoolhub.test/dashboard");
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
