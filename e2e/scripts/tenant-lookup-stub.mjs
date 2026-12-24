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
// null), except `e2e-admissions.<anything>`: one fixture school with the admissions module on
// and an apply page, for the admissions happy path (tests/website/admissions-apply.spec.ts).
// The browser-side admissions calls to the API origin are intercepted by that spec, not here.
// Other specs need the live lane, where a real API answers with real data.
//
// It also answers two paths for tests/dashboard/auth-proxy-runtime.spec.ts, which checks
// what the dashboard's server-side auth proxy relays: `<prefix>/auth/e2e-echo` echoes the
// request it received, and `<prefix>/auth/e2e-redirect` answers a 302 the proxy must pass on.
import { createServer } from "node:http";

const apiBaseUrl = new URL(process.env.API_BASE_URL ?? "http://127.0.0.1:4010");
const port = Number(apiBaseUrl.port || 80);
const authPrefix = `${apiBaseUrl.pathname.replace(/\/$/, "")}/auth`;

const ADMISSIONS_HOST_PREFIX = "e2e-admissions.";
const SEO = {
  title: null,
  description: null,
  canonical_url: null,
  og_image_url: null,
  robots: null,
  noindex: false,
};

const admissionsTenant = {
  id: "e2e-admissions-tenant",
  slug: "e2e-admissions",
  name: "Admissions E2E School",
  status: "active",
  website_status: "live",
  branding: {},
  locale: {
    default_locale: "en",
    enabled_locales: ["en"],
    timezone: "Asia/Karachi",
    direction: "ltr",
  },
  contact: null,
  custom_domain: null,
  enabled_modules: ["module.admissions"],
};

const applyPage = {
  id: "e2e-apply-page",
  slug: "apply",
  path: "/apply",
  title: "Apply",
  page_type: "custom",
  status: "published",
  is_homepage: false,
  published_at: "2027-01-01T00:00:00Z",
  updated_at: "2027-01-01T00:00:00Z",
  sections: [
    {
      id: "e2e-apply-section",
      type: "application_form",
      position: 0,
      props: { heading: "Apply online" },
    },
  ],
  seo: SEO,
};

const ok = (data) => JSON.stringify({ data });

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
  const host = url.searchParams.get("host") ?? "";
  if (host.startsWith(ADMISSIONS_HOST_PREFIX)) {
    const publicPath = url.pathname.slice(apiBaseUrl.pathname.replace(/\/$/, "").length);
    const body =
      publicPath === "/public/tenants/by-host"
        ? ok(admissionsTenant)
        : publicPath === "/public/pages" && url.searchParams.get("slug") === "apply"
          ? ok(applyPage)
          : null;
    if (body) {
      res.writeHead(200, { "content-type": "application/json" }).end(body);
      return;
    }
  }
  res.writeHead(404, { "content-type": "application/json" }).end(notFound);
}).listen(port, "127.0.0.1", () => {
  // console.log is disallowed by the shared ESLint config (warn/error only); this is
  // startup diagnostics, not application logging, so it goes to stderr via console.error.
  console.error(`[tenant-lookup-stub] listening on 127.0.0.1:${port}`);
});
