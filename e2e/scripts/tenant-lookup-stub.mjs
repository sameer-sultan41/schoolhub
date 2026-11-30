#!/usr/bin/env node
// Minimal HTTP server standing in for the API, for the one call the website's SSR layer
// makes that MockApi (browser interception) cannot see.
//
// apps/website/src/app/layout.tsx — the ROOT layout, wrapping every page route including
// "/" and "/platform-landing" — unconditionally calls resolveTenant(), a server-side
// `fetch()` in `apps/website/src/lib/api.ts`. That request runs on the Node server, never
// in the browser, so `page.route()` (what MockApi uses) cannot intercept it. There is no
// page-rendering route that skips this call, which is what made every mocked `website`
// test fail with ECONNREFUSED once the readiness probe stopped hiding it. Metadata routes
// sit outside the layout, but robots.ts calls resolveTenant() itself, so the readiness
// probe on /robots.txt needs this stub up too. The live lane (E2E_REAL_API=1) skips the
// stub, since the real API answers this lookup.
//
// Scope: every host in the mocked project resolves to "unknown" (404 → readJson returns
// null). No mocked website spec asserts on a known tenant's rendered content — that needs
// the live lane, where a real API answers with real data.
//
// It also answers two paths for tests/dashboard/auth-proxy-runtime.spec.ts, which checks
// what the dashboard's server-side auth proxy relays: `<prefix>/auth/e2e-echo` echoes the
// request it received, and `<prefix>/auth/e2e-redirect` answers a 302 the proxy must pass on.
import { createServer } from "node:http";

const apiBaseUrl = new URL(process.env.API_BASE_URL ?? "http://127.0.0.1:4010");
const port = Number(apiBaseUrl.port || 80);
const authPrefix = `${apiBaseUrl.pathname.replace(/\/$/, "")}/auth`;

const notFound = JSON.stringify({
  error: { code: "not_found", message: "Not found.", request_id: "e2e-tenant-stub" },
});

createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, { "content-type": "text/plain" }).end("ok");
    return;
  }
  const url = new URL(req.url ?? "/", "http://stub.invalid");
  if (url.pathname === `${authPrefix}/e2e-echo`) {
    req.resume();
    const body = JSON.stringify({
      method: req.method,
      path: url.pathname,
      query: url.search,
      cookie: req.headers.cookie ?? null,
      clientIpHeader: req.headers["x-schoolhub-client-ip"] ?? null,
    });
    res
      .writeHead(200, {
        "content-type": "application/json",
        "set-cookie": "e2e_echo=1; Path=/; HttpOnly",
      })
      .end(body);
    return;
  }
  if (url.pathname === `${authPrefix}/e2e-redirect`) {
    res.writeHead(302, { location: `${authPrefix}/e2e-echo` }).end();
    return;
  }
  res.writeHead(404, { "content-type": "application/json" }).end(notFound);
}).listen(port, "127.0.0.1", () => {
  // console.log is disallowed by the shared ESLint config (warn/error only); this is
  // startup diagnostics, not application logging, so it goes to stderr via console.error.
  console.error(`[tenant-lookup-stub] listening on 127.0.0.1:${port}`);
});
