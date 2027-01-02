import { defineConfig, devices } from "@playwright/test";
// Side-effect import: must run before `./src/env` parses process.env.
import "./src/load-env";
import { LIVE_WORKER_BANDS } from "./src/data/live-worker-bands";
import { env } from "./src/env";

/**
 * SchoolHub end-to-end suite.
 *
 * Three projects, split by what each one actually needs to be true:
 *
 * | project     | needs                    | runs on          | covers                                   |
 * |-------------|--------------------------|------------------|------------------------------------------|
 * | `dashboard` | dashboard build only     | every PR         | auth + app flows, API stubbed in-browser |
 * | `website`   | website build only       | every PR         | host→tenant resolution, unknown-host fallback |
 * | `live`      | Postgres + Django + apps | opt-in / nightly | real auth, RLS, cross-tenant isolation   |
 *
 * The split exists because the dashboard fetches from the browser (interceptable) while the
 * website renders on the server (not interceptable) — see `src/mocks/router.ts`. Anything
 * that must prove a *server* behaviour belongs in `live`, not in a stubbed project.
 */

const isCI = Boolean(process.env.CI);
/** Workers a CI runner takes, for every project. */
const CI_LIVE_WORKERS = 2;
/** The mocked lanes share no backend state, so they take every core of the 4-core CI runner. */
const CI_MOCKED_WORKERS = 4;

/**
 * Config the apps read at run time. `serve-app.sh` builds with placeholder `API_BASE_URL` and
 * `PLATFORM_DOMAIN` and serves with these, so a spec passes only if both apps read them at
 * runtime; only the website's image flag is fixed at build.
 */
const appEnv = {
  PLATFORM_DOMAIN: env.PLATFORM_DOMAIN,
  // The browser posts the website's contact form here; empty would post it to the renderer.
  API_PUBLIC_ORIGIN: new URL(env.API_BASE_URL).origin,
  API_BASE_URL: env.API_BASE_URL,
  // The API accepts the renderer only with the token it was configured with (`WEBSITE_MACHINE_TOKENS`).
  WEBSITE_MACHINE_TOKEN: env.WEBSITE_MACHINE_TOKEN,
  // The secret the API signs revalidation webhooks with (`WEBSITE_REVALIDATE_SECRET`).
  REVALIDATE_WEBHOOK_SECRET: env.REVALIDATE_SECRET,
  // The API's image URLs are local addresses the optimiser refuses; the browser loads them.
  WEBSITE_IMAGES_UNOPTIMIZED: "true",
  NEXT_TELEMETRY_DISABLED: "1",
};

/**
 * Build (turbo-cached, so a warm repeat is near-instant) then serve the standalone output.
 *
 * Not `next start`: both apps set `output: "standalone"` for their Docker image, and
 * `next start` does not serve that build — see `scripts/serve-app.sh`.
 */
/**
 * Readiness path for each app.
 *
 * - Dashboard: "/" redirects to `/login` (307), which Playwright's readiness check
 *   accepts. No API dependency — the proxy only checks for a session cookie.
 * - Website: NOT "/". The proxy resolves a tenant from the Host header, and this probe
 *   dials `127.0.0.1` literally (see below) — an address that can never equal
 *   `PLATFORM_DOMAIN` ("localhost"), so "/" always classifies as an unverified custom
 *   domain, 404s once the tenant lookup misses, and 404 is not an accepted readiness
 *   status (only 2xx/3xx/400–403 are) — the probe would poll it for the full timeout
 *   while the server sat healthy the whole time. `/robots.txt` is a metadata route
 *   outside the root layout. It does call `resolveTenant()` (`app/robots.ts`), but an
 *   unknown host only turns it into a blanket disallow, still a 200, so it answers once
 *   the API it asks (the stub, or the real one under `E2E_REAL_API`) is up.
 */
const HEALTH_PATH = { dashboard: "/", website: "/robots.txt" } as const;

function serve(app: "dashboard" | "website", url: string) {
  const target = new URL(url);

  // Dial the address, not a name: `localhost` may resolve to ::1, and the server binds
  // IPv4. `baseURL` keeps the hostname, because Chromium falls back across families and
  // the website's specs need name-based hosts.
  const probe = new URL(HEALTH_PATH[app], url);
  probe.hostname = "127.0.0.1";

  return {
    command: `./scripts/serve-app.sh ${app} ${target.port || "80"}`,
    url: probe.toString(),
    env: appEnv,
    reuseExistingServer: !isCI,
    timeout: 300_000,
    stdout: "pipe" as const,
    stderr: "pipe" as const,
  };
}

export default defineConfig({
  testDir: "./tests",
  outputDir: "./test-results",
  snapshotPathTemplate: "{testDir}/__screenshots__/{testFilePath}/{arg}{ext}",

  // Specs must be independent; anything that cannot run in parallel is a bug in the spec.
  fullyParallel: true,
  forbidOnly: isCI,
  // One retry in CI absorbs genuine flake; a spec that needs two is quarantined, not retried.
  retries: isCI ? 1 : 0,
  // The live lane gives each worker its own band of session dates, so more workers than
  // bands would share one (`src/data/live-worker-bands.ts`). A live run in CI takes two,
  // never more than there are bands; locally the default is half the cores, which can exceed it.
  workers: env.LIVE_RUN
    ? isCI
      ? Math.min(CI_LIVE_WORKERS, LIVE_WORKER_BANDS)
      : LIVE_WORKER_BANDS
    : isCI
      ? CI_MOCKED_WORKERS
      : undefined,
  timeout: 30_000,
  expect: { timeout: 5_000 },

  reporter: isCI
    ? [["github"], ["html", { open: "never" }], ["list"]]
    : [["html", { open: "never" }], ["list"]],

  use: {
    // Artefacts only for failures — a green run should leave nothing behind.
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
  },

  projects: [
    {
      name: "dashboard",
      testDir: "./tests/dashboard",
      use: { ...devices["Desktop Chrome"], baseURL: env.DASHBOARD_URL },
    },
    {
      name: "website",
      testDir: "./tests/website",
      use: { ...devices["Desktop Chrome"], baseURL: env.WEBSITE_URL },
    },
    {
      // Not a `dependencies` of `live` (see below) — deliberately opt-in only, via
      // `--project=live-setup,live`. See live.setup.ts's own header for what this
      // caches and why nothing consumes it by default today.
      name: "live-setup",
      testDir: "./tests/live",
      testMatch: /live\.setup\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: env.DASHBOARD_URL },
    },
    {
      // No `dependencies: ["live-setup"]`: every current live spec does its own real
      // login and explicitly opts out of storageState (`test.use({ storageState: {
      // cookies: [], origins: [] } })`), so a `live-setup` dependency here would only
      // (a) burn one of AuthEndpointThrottle's 10 req/min on a login nothing reads, and
      // (b) per Playwright's dependency semantics, report this entire project as
      // "skipped" rather than "failed" if that unconsumed login ever throttled — masking
      // real regressions. A future spec that wants live-setup's cached session must run
      // `--project=live-setup,live` explicitly; `storageState` here still points at the
      // file `live-setup` produces for that case.
      name: "live",
      testDir: "./tests/live",
      testIgnore: /live\.setup\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        baseURL: env.DASHBOARD_URL,
        storageState: ".auth/live-admin.json",
      },
    },
  ],

  // The apps are always served here. `E2E_REAL_API` (the live lane) drops the stub, since
  // the real API already answers on its origin; `E2E_NO_SERVER` serves nothing (listing).
  webServer: process.env.E2E_NO_SERVER
    ? undefined
    : [
        // Must be first: the website's root layout fetches this on every request,
        // including its own readiness probe. See scripts/tenant-lookup-stub.mjs for why
        // this exists at all — MockApi cannot reach a server-side fetch.
        ...(process.env.E2E_REAL_API
          ? []
          : [
              {
                command: "node scripts/tenant-lookup-stub.mjs",
                url: `${new URL(env.API_BASE_URL).origin}/healthz`,
                env: { API_BASE_URL: env.API_BASE_URL },
                reuseExistingServer: !isCI,
                timeout: 15_000,
                stdout: "pipe" as const,
                stderr: "pipe" as const,
              },
            ]),
        serve("dashboard", env.DASHBOARD_URL),
        serve("website", env.WEBSITE_URL),
      ],
});
