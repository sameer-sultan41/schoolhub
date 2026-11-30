# Dashboard runtime environment — implementation plan

**Work tier:** 2

## Goal

One dashboard image serves every environment, so the image staging ran is promoted to
production unchanged (`infra/AGENTS.md` rule 5, ADR-0040). No environment value is fixed at
`next build`; every one is read from the server's environment when a request is handled. The PR
closes the `launch-blocker:dashboard-runtime-env` entries in `docs/deferred-work.md`, which
unblocks `promote production` in the `schoolhub-deploy` skill. It also fixes the shared login
throttle bucket that the auth proxy causes (U4), so the unblocked promotion is safe to use.

## Context

Verified in this worktree (`feat/dashboard-runtime-env`, stacked on `chore/deploy-pipeline`, PR #203).

**What is fixed at build today**

| Where | Value | Read by | Runs on |
|---|---|---|---|
| `apps/dashboard/src/lib/env.ts:10-27` | `NEXT_PUBLIC_API_BASE_URL` | `lib/auth.ts:79` (`apiClient` `baseUrl`, a module-level singleton used by 63 non-test files) | browser |
| same | `NEXT_PUBLIC_PLATFORM_DOMAIN` | `features/auth/login-form.tsx:108`, `forgot-password-form.tsx:94` (`"use client"`, tenant slug from `window.location.hostname`) | browser |
| same | `NEXT_PUBLIC_DEFAULT_LOCALE` | `i18n/request.ts:23` (`getRequestConfig`) | server only, but a `NEXT_PUBLIC_` value is inlined into server bundles too |
| same | `NEXT_PUBLIC_APP_URL` | nothing (declared and defaulted only) | — |
| same | `NEXT_PUBLIC_SENTRY_DSN` | nothing: `@sentry/nextjs` is not a dashboard dependency, and there is no `instrumentation*.ts` | — |
| `apps/dashboard/next.config.ts:62-88` | `API_BASE_URL \|\| NEXT_PUBLIC_API_BASE_URL` | the `/api/auth/:path*` `rewrites()` entry; the comment says a standalone build fixes it at `next build` | server |

**Other readers of these names**

- `apps/dashboard/Dockerfile:44-50`: builder-stage placeholders `NEXT_PUBLIC_API_BASE_URL`,
  `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_PLATFORM_DOMAIN` (`*.build.invalid`), with a comment naming
  the marker.
- `infra/terraform/envs/staging/main.tf:423-427` and `envs/production/main.tf:461-465`: the
  dashboard service sets `NEXT_PUBLIC_API_BASE_URL` and `NEXT_PUBLIC_PLATFORM_DOMAIN`, which a
  built image ignores today.
- `infra/compose/docker-compose.yml:277-284`: the dashboard service sets
  `NEXT_PUBLIC_API_BASE_URL`, `API_BASE_URL` (compose network), `NEXT_PUBLIC_PLATFORM_DOMAIN`,
  `NEXT_PUBLIC_APP_URL`.
- `e2e/playwright.config.ts:28-46`: `appEnv` passes the three `NEXT_PUBLIC_*` names, with a
  comment that they are inlined into the build.
- `turbo.json:9-21`: `build.env` lists `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_APP_URL`,
  `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_PLATFORM_DOMAIN` (and the website's names).
- `.github/workflows/frontend.yml:150-158`: the build step sets the three `NEXT_PUBLIC_*` names.
- `apps/dashboard/jest.setup.ts:6-10` sets them for Jest; `src/lib/__tests__/env.test.ts` tests them.
- `.env.example:22` (root) has `NEXT_PUBLIC_SENTRY_DSN=`; the app/compose `.env.example` files
  may carry the others. Renamed in Task 7 (U1, approved).
- `docs/deferred-work.md:131-138` and `:868-874`: the two launch-blocker entries carrying
  `launch-blocker:dashboard-runtime-env`.
- `.claude/skills/schoolhub-deploy/preconditions.md:14` (row 5) runs
  `git show origin/main:docs/deferred-work.md | grep -n 'launch-blocker:dashboard-runtime-env' | grep -v '~~'`
  and fails while anything prints; row 6 does the same for `LAUNCH BLOCKER`. Both entries must
  be removed (or the marker line struck through) on `main`.
- Also naming the marker: `docs/decisions/0040-deploy-pipeline-github-actions-oidc.md:62-64`
  (Consequence 11), `infra/runbooks/deploy.md:44-48`, the Dockerfile comment,
  `.claude/skills/schoolhub-deploy/SKILL.md:34`.

**The website pattern to reuse (PR #200)**

- `apps/website/src/lib/env.ts`: `import "server-only"`, zod schema over **unprefixed** names
  (`API_BASE_URL`, `PLATFORM_DOMAIN`, `API_PUBLIC_ORIGIN`), parsed at module load, throws
  `Invalid website environment configuration` on failure.
- `apps/website/src/lib/env.build.ts`: the few values `next.config.ts` genuinely needs at build,
  documented as "same value for every environment".
- The client contact form gets `apiOrigin={env.API_PUBLIC_ORIGIN}` as a prop from a server
  component (`themes/default/sections/contact-form.tsx:49`); the browser never reads env.

**Facts that shape the design**

- The root layout already reads `cookies()` (next-intl `getLocale`, `readPreferencesFromCookies`),
  so every route renders dynamically; nothing is prerendered with build-time env.
- The data client sends a Bearer access token (in memory) cross-origin to `api.<domain>`; only
  login/refresh/logout carry the refresh cookie, and they already go same-origin through
  `/api/auth/*`.
- Production's API sets `NUM_PROXIES` (CloudFront + ALB), and DRF throttles key on the
  `X-Forwarded-For` entry that count selects. A request the dashboard server relays to the API
  arrives with the dashboard task's egress address in that slot, not the browser's.
- `files-service.ts` uploads bytes straight to a presigned `upload_url`, not through `apiClient`.
- Tenant dashboards on `*.app.<domain>` are not yet covered by CORS or the certificates
  (`docs/deferred-work.md:161-168`); that gap is out of scope here.

## U4: the real client IP through the auth proxy (fixed in this PR)

**Revision 2 (2026-11-29):** the user decided U1-U4; this section is new.

**The bug.** Production's API reads the client IP at `X-Forwarded-For` depth `NUM_PROXIES=2`
(`apps/api/core/api/client_ip.py:23-26`; DRF's `get_ident` does the same). Login, refresh and
logout reach the API through the dashboard's auth proxy, which calls `https://api.<domain>`
back through CloudFront and the ALB, so that slot holds the dashboard task's egress address.
`AuthEndpointThrottle` (`core/api/throttling.py:44-54`, 10/min per IP, `base.py:259`) then
puts every user's login and refresh in one bucket: eleven logins a minute across the whole
platform lock everyone out.

**The design.**

| # | Part | Choice |
|---|---|---|
| F1 | Where the dashboard gets the browser's IP | The same rule the API uses: `X-Forwarded-For` at depth `NUM_PROXIES`, from a new server-only dashboard env value `NUM_PROXIES` (int ≥ 0, default 0). Terraform sets it from the existing `var.num_proxies` for both services, so the count is declared once. The dashboard is reached through the same CloudFront → ALB chain as the API, so the count is the same. With 0 (compose, e2e) the dashboard sends no header, because Next's `NextRequest` exposes no socket address, and the API falls back to today's logic. A pure `clientIpFromForwardedFor(header, numProxies): string \| null` validates the result as an IP (`node:net` `isIP`) and returns `null` otherwise. |
| F2 | Headers | `X-SchoolHub-Client-IP: <ip>` and `X-SchoolHub-Client-IP-Sig: t=<unix seconds>,v1=<hex>`, where `v1 = HMAC-SHA256(secret, "<t>.<ip>")` (the Stripe webhook signature shape). |
| F3 | Secret, and rotation | `DASHBOARD_CLIENT_IP_SECRETS`: a **newest-first comma list**, the repo's convention for keys that rotate with overlap (`INTEGRATIONS_ENCRYPTION_KEYS`, `WEBSITE_MACHINE_TOKENS`, `base.py:46,73`). Secrets Manager entry `<prefix>/dashboard/client-ip-secrets`, tfvars key `dashboard_client_ip_secrets_arn`. Injected by ARN into the API (`local.api_secrets`; worker, beat and migrate receive it through that local but never read it) and into the dashboard (a new `secret_arns` on the dashboard module) in both envs. The dashboard signs with the **first** key; the API accepts a signature under **any** key. `bootstrap-secrets.sh` generates it as a one-element list (`OWNED`, and its test's `OWNED`). Rotation follows the `website/machine-tokens` precedent: `rotate-secrets.sh` classifies `*/dashboard/client-ip-secrets` as `MANUAL` and refuses `--rotate` (a random single value would drop the old key at once), `--plan` points at the new runbook `infra/runbooks/rotate-dashboard-client-ip-secrets.md`, whose order is: (1) edit the secret to `new,old`; (2) force a new API deployment, so every API task accepts both; (3) force a new dashboard deployment, which signs with `new`; (4) edit the secret to `new`; (5) force a new API deployment. A dashboard task that starts between steps 1 and 2 signs with `new` while old API tasks hold only `old`; its calls fall back to the shared bucket for the minutes of step 2, never longer. |
| F4 | Dashboard side | `proxy.ts`, on the `/api/auth/*` branch only: build the forwarded request headers from `request.headers` minus every `x-schoolhub-client-ip*` header (always, whatever the config), then, when `DASHBOARD_CLIENT_IP_SECRETS` is set and F1 yields an IP, add the two headers signed with the list's first key. Pass them with `NextResponse.rewrite(target, { request: { headers } })`. The signer lives in `lib/client-ip-signature.ts` (`server-only`, `node:crypto` `createHmac`), which also owns `CLIENT_IP_SECRET_MIN_LENGTH = 32`. `env.ts`: `DASHBOARD_CLIENT_IP_SECRETS` (optional; parsed as a comma list; every key at least `CLIENT_IP_SECRET_MIN_LENGTH`), **required when `NUM_PROXIES > 0`** (a `superRefine`), so a deployed task without it fails at boot instead of silently reopening the shared bucket. |
| F5 | API side | `core/api/client_ip.py` gains `signed_client_ip(request) -> str \| None`. It returns the header IP only when: `settings.DASHBOARD_CLIENT_IP_SECRETS` is a non-empty list; both headers are present; the signature header parses as `t=<digits>,v1=<hex>` with `t` matching `^\d{1,12}$` and `v1` matching `^[0-9a-f]{64}$` (**validated before any comparison**, so non-ASCII or odd input can never reach `hmac.compare_digest`, which raises `TypeError` on non-ASCII `str` and would turn into a 500); `abs(now - int(t)) <= 60`; `hmac.compare_digest` of **bytes** (`bytes.fromhex(v1)` against each key's `digest()`) matches for **any** key; and the IP parses with `ipaddress`. Every failure returns `None`; nothing raises. `client_ip()` returns it first, then today's logic. `AuthEndpointThrottle.get_cache_key` switches from `self.get_ident(request)` to `client_ip(request) or "unknown"` (the `PublicFormThrottle` precedent), so the auth bucket and the audit log's IP both use the forwarded IP. Settings: `base.py` declares `DASHBOARD_CLIENT_IP_SECRET_MIN_LENGTH = 32` (the one API-side owner, ADR-0014) and `DASHBOARD_CLIENT_IP_SECRETS = env.list("DASHBOARD_CLIENT_IP_SECRETS", default=[])`; `prod.py` raises `ImproperlyConfigured` when the list is empty or any key is shorter than that constant; `tests/prod_settings.py` `PROD_REQUIRED_ENV` gains a 32-plus-character placeholder; `apps/api/.env.example` gains the name with an empty placeholder and a one-line comment (user-approved, names and placeholders only). |
| F6 | Not chosen: `CloudFront-Viewer-Address` | The dashboard could read the viewer IP from this header if the `/api/*` behaviour (`infra/terraform/modules/cdn/main.tf:302`, `Managed-AllViewer` today) switched to `Managed-AllViewerAndCloudFrontHeaders-2022-06` (AWS managed origin request policies; the header is `IP:port`). Rejected for v1: (a) it adds a CDN policy change for every API request, (b) the AWS docs read in Context7 do not say whether CloudFront overwrites a viewer-supplied copy, so its trust would need a staging test before relying on it, (c) it is absent outside CloudFront, and (d) `IP:port` needs IPv6-aware parsing. The `X-Forwarded-For` depth rule adds no new trust assumption: the API already depends on `NUM_PROXIES` being right. `True-Client-IP` is an Akamai/Cloudflare header that CloudFront does not set. Either way the IP still has to be signed, because the API cannot tell the dashboard's request from any other CloudFront client. |

## Decisions

Library mechanics checked in Context7 on 2026-11-28: `/vercel/next.js` (environment-variables
guide, v16 upgrade guide, `proxy.mdx`, backend-for-frontend guide, `proxy-request.ts`),
`/amannn/next-intl` (configuration, app-router without i18n routing), `/getsentry/sentry-docs`
(Next.js manual setup).

| # | Decision | Choice |
|---|---|---|
| D1 | Variable names | Mirror the website (PR #200): **unprefixed, server-only** names, validated by zod in a `server-only` `lib/env.ts`. Map: `NEXT_PUBLIC_API_BASE_URL` → `API_PUBLIC_BASE_URL` (optional; falls back to `API_BASE_URL`, so Terraform and CI set one value); server `API_BASE_URL` → required (already set by compose, e2e, CI); `NEXT_PUBLIC_PLATFORM_DOMAIN` → `PLATFORM_DOMAIN`; `NEXT_PUBLIC_DEFAULT_LOCALE` → `DEFAULT_LOCALE`, now `z.enum(SUPPORTED_LOCALES)` with default `en`. `NEXT_PUBLIC_APP_URL` and `NEXT_PUBLIC_SENTRY_DSN` are **deleted**: nothing reads either (Context table). Two more server-only values for U4: `NUM_PROXIES` and `DASHBOARD_CLIENT_IP_SECRETS` (F1, F4). The dashboard keeps no `NEXT_PUBLIC_*` value at all. |
| D2 | Why no `NEXT_PUBLIC_*` remains | Next's environment-variables guide: after build, "all `NEXT_PUBLIC_` variables will be frozen with the value evaluated at build time ... If you need access to runtime environment values, you'll have to set up your own API to provide them to the client". `serverRuntimeConfig`/`publicRuntimeConfig` were removed in 16; the v16 guide says read `process.env` on the server after `connection()` or another request-time API. Unprefixed values are not inlined (`DefinePlugin` covers `NEXT_PUBLIC_*` and `next.config` `env` only), so server code reads them per process. |
| D3 | Locale helpers | `SUPPORTED_LOCALES`, `isSupportedLocale`, `directionFor` move from `lib/env.ts` to a new client-safe `lib/locale.ts`, because client code imports them and `env.ts` becomes `server-only`. All four importers of `lib/env.ts` are covered: `app/layout.tsx:7` (`directionFor`), `user-dropdown-menu.tsx:43` (`SUPPORTED_LOCALES`, `SupportedLocale`), `lib/helpers.ts:5` (`isSupportedLocale`, `SupportedLocale`, a module client components use for date-fns locales), and `i18n/request.ts:5` (keeps `env`, takes `isSupportedLocale` from `locale.ts`). `lib/locale.ts` has no `server-only` and no env read. |
| D4 | **Client components get runtime values from a typed `RuntimeConfigProvider`** (recommended over a same-origin API path; see Alternatives 1) | The root layout (a server component; already request-time because it reads `cookies()`, and it adds `await connection()` so this stays true if that changes) builds `RuntimeConfig = { apiBaseUrl, platformDomain }` with `publicRuntimeConfig()` from `env.ts`, an explicit allow-list of the two non-secret keys, and passes it to `<RuntimeConfigProvider config={…}>` (`"use client"`). The provider (a) exposes `useRuntimeConfig()` through React context, used by `login-form.tsx` and `forgot-password-form.tsx` for `platformDomain`, and (b) records the config once in `lib/runtime-config.ts` (`setRuntimeConfig`/`getRuntimeConfig`, the latter throwing `Runtime config read before RuntimeConfigProvider rendered`) for non-React code. Same shape as the website's `apiOrigin` prop, applied once at the root instead of per component. |
| D5 | Module-level `apiClient` | `@schoolhub/api-client`'s `ApiClientConfig.baseUrl` widens to `string \| (() => string)`, resolved on every request (`joinUrl`, `downloadBlob`, the `baseUrl` getter). The dashboard passes `baseUrl: () => getRuntimeConfig().apiBaseUrl`. The 63 importers of `apiClient` do not change. String callers (`authProxyClient`, tests, a future mobile client) are untouched. |
| D6 | **Auth proxy moves into `src/proxy.ts` as `NextResponse.rewrite()` to an external URL** (recommended over a Route Handler; see Alternatives 2) | `proxy.ts` runs on the Node.js runtime in Next 16 (`proxy.mdx`: "Proxy defaults to using the Node.js runtime"; segment config is rejected), so it reads `env.API_BASE_URL` per process at request time. An external `NextResponse.rewrite(new URL(...))` is served by the same router path as today's `rewrites()` entry (`proxy-request.ts`: `httpxy` pipes the original request, cookies included, and the raw response, `Set-Cookie` included, with `changeOrigin` and `x-forwarded-host`). So cookies, streaming, status codes, the 30 s proxy timeout and header forwarding behave exactly as today, and only the target becomes a runtime value. A pure `authProxyTarget(nextUrl, apiBaseUrl): URL \| null` helper in `lib/auth-proxy.ts` maps `/api/auth/<rest>?<query>` to `<API_BASE_URL>/auth/<rest>?<query>` and returns `null` for anything else (`/api/authz`, `/api/auth` bare). `proxy()` checks it **first**, before the session guard, and `config.matcher` gains `"/api/auth/:path*"` beside the existing pattern (which keeps excluding every other `api/` path, so `/api/health` stays unguarded). `next.config.ts` loses `rewrites()`. **Evidence the implementer must cite before writing code:** the exact file and line numbers in Next **16.3.1** (`node_modules/next/dist/server/lib/router-utils/resolve-routes.js` and `proxy-request.js`, or the tagged source) showing that a proxy-originated `NextResponse.rewrite()` to an external origin ends in `proxyRequest` (httpxy), and that `rewrite(url, { request: { headers } })` header overrides reach that external request (F4 depends on it). The citation goes in `lib/auth-proxy.ts`'s header and the PR body. If either does not hold, stop and re-plan (stop rule 3). `lib/auth.ts`'s `AUTH_PROXY_BASE_URL = "/api/auth"` is unchanged, so the browser side of the auth flow (login, refresh single-flight, logout) does not change. |
| D7 | Fail at server start | New `src/instrumentation.ts`: `register()` imports `./lib/env` when `process.env.NEXT_RUNTIME === "nodejs"`, so a missing or invalid value crashes the task at boot (ECS then fails the deployment and the circuit breaker rolls back) instead of on the first request. |
| D8 | Build-time placeholders, and proof nothing is baked in | `next build` still evaluates route modules, so `env.ts` needs values at build. The Dockerfile builder stage replaces its three `NEXT_PUBLIC_*` lines with `API_BASE_URL=https://api.build.invalid/api/v1` and `PLATFORM_DOMAIN=build.invalid` (no secret, `NUM_PROXIES` unset), with the comment rewritten to say they are never read at runtime. **Proof 1:** `frontend.yml`'s dashboard build sets `API_BASE_URL=https://api.example.invalid/api/v1` and `PLATFORM_DOMAIN=example.invalid`; the next step fails if `example.invalid` appears in **any** file under `apps/dashboard/.next/` (`grep -rIl example.invalid apps/dashboard/.next`). It ships with **no exclusions**. One may be added later only with a per-file reason, and only for a file that is neither served nor read at runtime. **Proof 2:** a `dashboard-image` job matching `website-image` builds the Dockerfile's `runner` target (`--output type=cacheonly`) and greps the builder stage's `.next` for `build.invalid` the same way (a `RUN` step at the end of the builder stage, so the check runs inside the build). |
| D9 | Sentry | Not installed in the dashboard, so nothing to move. `NEXT_PUBLIC_SENTRY_DSN` is removed from `env.ts` and `turbo.json`. A deferred entry records the constraint for whoever adds it: `instrumentation-client.ts` runs before React, and Sentry's browser SDK has no environment fallback for `dsn` ("In runtimes without a process environment (such as the browser) that fallback does not apply"), so the client DSN must be one value for every environment (one Sentry project, `environment` set at runtime from `RuntimeConfig`), or be read from the server at init. The server SDK reads `SENTRY_DSN` at runtime, which Terraform already passes. |
| D10 | next-intl | `i18n/request.ts`'s `getRequestConfig` runs per request on the server (next-intl configuration docs), so it reads `env.DEFAULT_LOCALE` directly. No client change. |
| D11 | Launch-blocker marker | Delete both `docs/deferred-work.md` entries carrying `launch-blocker:dashboard-runtime-env` (lines 131-138 and 868-874) rather than strike them through: row 5 of `preconditions.md` passes when no unstruck marker line remains, and deleting leaves no `LAUNCH BLOCKER` line for row 6 either. ADR-0040 Consequence 11, `infra/runbooks/deploy.md`'s production checklist item and the Dockerfile comment are updated to say the blocker is closed. The skill's row 5 check and `SKILL.md:34` stay unchanged: the check is inert once the marker is gone, and it catches a reopened blocker. It reads `origin/main`, so the blocker clears when this PR merges, not before. |

## Alternatives considered (why not)

1. **Same-origin API path for every call (`/api/v1/*` proxied by the dashboard server; the
   browser never learns the API origin).** It has real advantages: no `apiBaseUrl` in the
   browser, no CORS for the dashboard, and it would close the `*.app.<domain>` CORS gap. It is
   not chosen, for four reasons:
   - **Throttles and stored IPs.** The API reads the client IP from `X-Forwarded-For` at
     `NUM_PROXIES` depth (`prod.py:24-30`). Every request relayed by the dashboard adds a hop the
     count does not include, so per-IP throttles and audit IPs would key on the dashboard's
     egress address for every endpoint, not only for login/refresh/logout as today (Review
     Focus 3).
   - **Timeouts.** An external rewrite has a 30 s proxy timeout (`proxy-request.ts`). Long
     exports and report downloads through `downloadBlob` would hit it; a Route Handler proxy
     would need its own streaming and timeout code.
   - **Load and latency.** Every dashboard request would pass through a Node task, then
     CloudFront and the ALB again, and dashboard capacity would have to scale with API traffic.
   - **Scope.** It changes the transport of every call in 63 files' worth of services and the
     E2E mock router's globs, which is a larger PR than this blocker needs.

   Security is not the deciding factor either way: data calls carry a Bearer token, not a
   cookie, so neither design adds a CSRF surface, and the refresh cookie already goes
   same-origin. Mobile readiness (invariant 7) is unaffected either way, since the API itself
   does not change. The same-origin design can be revisited with the tenant-CORS follow-up.
2. **A Route Handler (`app/api/auth/[...path]/route.ts`) that `fetch`es the API.** It would
   re-implement what `httpxy` already does for an external rewrite: stream the request body
   (`duplex: "half"`), copy every response header including multiple `Set-Cookie` values
   (`getSetCookie()`), drop hop-by-hop and `content-encoding` headers, forward the client
   headers. Each is a way to break login that today's rewrite does not have. The proxy rewrite
   keeps today's semantics and changes only where the target comes from.
3. **Keep `rewrites()` and set `API_BASE_URL` at build per environment.** That is the bug: a
   per-environment image breaks promotion (`infra/AGENTS.md` rule 5).
4. **Inline `<script>window.__ENV = …</script>` in the root layout (the `next-runtime-env`
   pattern).** It works for non-React code, but an inline script needs a nonce once a CSP
   lands, and it is a global untyped object. A provider gives typed access and still feeds the
   module store.
5. **Fetch config from `/api/config` at startup.** One extra round trip before the first API
   call, and a loading state in every entry point, for values the server already has when it
   renders the page.
6. **Give the `apiClient` config a `get baseUrl()` property instead of widening the type.** It
   works today only because `ApiClient` keeps a reference to the config object; a spread
   anywhere would freeze it silently. The explicit `string | (() => string)` type is checked.
7. **Keep `NEXT_PUBLIC_DEFAULT_LOCALE`, since only the server reads it.** A `NEXT_PUBLIC_` value
   is inlined into server bundles too (`agent-lessons.md` L-entry at line 533), so it would
   still be frozen at build.

## Global Constraints

- **L11 implementer brief overrides (carry these into every brief):**
  - Never run tests, lint, typecheck, `next build`, `docker build` or Playwright locally
    (ADR-0007). Commit, push, and read `gh pr checks <n> --watch` / `gh run view <id> --log-failed`.
  - Stage only your own files, by path. Never `git add -A` or `git add .`.
  - Never create, edit or read any `.env*` file, **except** the three example files U1 names
    (root `.env.example`, `infra/compose/.env.example`, `apps/api/.env.example`), and there
    only variable names and placeholder values. Never a real `.env` or `.env.local`.
  - No AI attribution: no `Co-Authored-By` trailer, no "Generated with" line. The commit-msg hook
    and CI reject it.
  - Never `--no-verify` or `SKIP_HOOKS=1`. Fix what a hook rejects.
  - Never commit or push without the user's go-ahead.
  - Write the report early, and update it as you go.
  - `fix` commits carry a `Root cause:` line (ADR-0016).
  - Run `docs/07-quality/agent-lessons.md` §2 before handing back.
- One PR, stacked on `chore/deploy-pipeline` (#203), base retargeted to `main` when #203 merges.
- No `NEXT_PUBLIC_*` name may remain anywhere in `apps/dashboard`, its Dockerfile, the dashboard
  service in Terraform and compose, `turbo.json`'s dashboard names, or `e2e` `appEnv`.
- `publicRuntimeConfig()` is the only path from server env to the browser, and it names its keys
  explicitly; never spread `env` into a prop.
- Colours, i18n and other repo rules are untouched; there is no UI change.
- Terraform: the dashboard module's `environment_variables` and new `secret_arns`, the new
  `dashboard_client_ip_secrets_arn` variable, `local.api_secrets`, the tfvars examples and the
  env tests. No `terraform` command.

## Review Focus

1. **Nothing environment-specific survives `next build`.** The CI grep step (D8) and the e2e
   build/serve split (Task 6) are the two proofs. Check that both would fail if a value were
   still inlined (e.g. revert `login-form.tsx` to a `NEXT_PUBLIC_` read).
2. **Auth proxy parity.** The rewrite must forward cookies and return every `Set-Cookie`, keep the
   method, body and query, and never apply the session guard to `/api/auth/*` (login must work
   with no session cookie). `authProxyTarget` must not let `/api/auth/..` escape the `/auth/`
   prefix on the API.
3. **The signed client IP (U4) is safe.**
   - *Spoofing:* a browser or any direct API caller can send the two headers, but cannot sign
     them without `DASHBOARD_CLIENT_IP_SECRETS`, so the API falls back to today's logic. The
     dashboard strips every incoming `x-schoolhub-client-ip*` header before it adds its own,
     so a forged pair cannot ride through the proxy either. The IP the dashboard signs comes
     from `X-Forwarded-For` at `NUM_PROXIES` depth, the same trust the API already places in
     that count, and the ALB admits CloudFront only.
   - *Replay:* a captured pair is valid for 60 s (`|now - t| <= 60`), and only for the IP it
     names. Replaying it can charge that IP's throttle bucket; it never authenticates anyone
     and never reaches the audit log as anything but that IP. Capturing it needs access to the
     TLS traffic between the dashboard and the API.
   - *Secret exposure:* the secret is read only in `lib/env.ts` and
     `lib/client-ip-signature.ts`, both `server-only`; `publicRuntimeConfig()` names its two
     keys explicitly; it is a Secrets Manager ARN in Terraform, never a plain env var. The D8
     grep does not cover secrets (CI has none), so the reviewer checks the import graph.
   - *Failure modes:* a missing secret on the API ignores the headers; on a deployed dashboard
     (`NUM_PROXIES > 0`) it fails boot. Rotation keeps the old key accepted on the API until
     the dashboard signs with the new one (F3's order), so it never recreates the shared
     bucket beyond the minutes of one API redeploy. Malformed signature input (non-ASCII,
     wrong length, non-numeric `t`) is rejected by the format checks before
     `hmac.compare_digest`, so it falls back and never 500s. Clock skew is bounded by AWS time
     sync, well inside 60 s.
4. **No server-render path calls `apiClient` (checked 2026-11-29).** `grep -rn
   "prefetchQuery|ensureQueryData|HydrationBoundary"` in `apps/dashboard/src` finds nothing;
   `lib/query-client.ts:33` only configures `dehydrate`. No non-test file under `src/app` that
   lacks `"use client"` imports `@/services` or `apiClient`. So `getRuntimeConfig()` runs only
   in event handlers, effects and React Query fetchers after the root provider has rendered.
   The implementer re-runs the grep before the PR and states the result.
5. **`server-only` boundary.** `lib/env.ts` must not be reachable from a `"use client"` module
   (the build fails if it is); `lib/locale.ts` and `lib/runtime-config.ts` must not import it.

## User decisions (2026-11-29)

| # | Decision |
|---|---|
| U1 | **Approved:** rename the dashboard variables in the root `.env.example` and `infra/compose/.env.example`, and add `DASHBOARD_CLIENT_IP_SECRETS` to `apps/api/.env.example`. Names and placeholders only (Task 7). No other `.env*` file is touched. |
| U2 | **Approved:** D4, the `RuntimeConfigProvider`. |
| U3 | **Approved:** D6, the auth proxy as a `proxy.ts` rewrite. |
| U4 | **Fix in this PR**, not deferred: the signed client-IP design in "U4" above. |

## Tasks

Every test named below states the change that makes it fail (tests-that-fail-well §9); the PR
body repeats those lines as `verified / not run`. Load `schoolhub-testing` before writing any
test: Jest covers the helpers, provider and proxy function; the E2E mocked lane covers the
built server relaying `/api/auth/*`; nothing here needs the live lane (no RLS or tenant
assertion changes).

### Task 1: `@schoolhub/api-client` accepts a lazy `baseUrl`

Files: `packages/api-client/src/client.ts`, `packages/api-client/src/__tests__/client.test.ts`,
`packages/api-client/README.md`.

- [ ] `ApiClientConfig.baseUrl: string | (() => string)`, with a doc comment saying a function is
      resolved on every request. One private `resolveBaseUrl()` used by `request`/`execute`,
      `downloadBlob`, the upload path at `client.ts:284/334`, and the public `baseUrl` getter.
- [ ] Test `resolves a function baseUrl per request`: a client built with `() => current`
      requests `a/x`, then `current` changes and it requests `b/x` (assert both fetch URLs).
      Fails when `resolveBaseUrl` caches the first value or the constructor resolves it once.
- [ ] Existing string-`baseUrl` tests stay green unchanged.
- [ ] `packages/api-client/README.md`: document the function form and when to use it.

### Task 2: server-only `env.ts`, client-safe `locale.ts`, fail at boot

Files: `apps/dashboard/src/lib/env.ts`, new `src/lib/locale.ts`, new `src/instrumentation.ts`,
`src/app/layout.tsx`, `src/app/(app)/shell/partials/topbar/user-dropdown-menu.tsx`,
`src/i18n/request.ts`, `src/lib/helpers.ts`, `apps/dashboard/package.json` (+ `server-only` at the website's pinned
version) and `pnpm-lock.yaml`, `apps/dashboard/jest.setup.ts`,
`src/lib/__tests__/env.test.ts`, new `src/lib/__tests__/locale.test.ts`.

- [ ] `env.ts`: `import "server-only"`; schema `API_BASE_URL` (url, required),
      `API_PUBLIC_BASE_URL` (url, optional), `PLATFORM_DOMAIN` (min 1), `DEFAULT_LOCALE`
      (`z.enum(SUPPORTED_LOCALES)`, default `en`), `NUM_PROXIES` (`z.coerce.number().int().min(0)`,
      default 0), `DASHBOARD_CLIENT_IP_SECRETS` (optional comma list, newest first, each key at least
      `CLIENT_IP_SECRET_MIN_LENGTH` from `client-ip-signature.ts`, required when `NUM_PROXIES > 0`); error text keeps
      `Invalid dashboard environment configuration`. Header comment adapted from the website's
      (why no `NEXT_PUBLIC_`). Export `publicRuntimeConfig(): RuntimeConfig` returning exactly
      `{ apiBaseUrl: API_PUBLIC_BASE_URL ?? API_BASE_URL, platformDomain: PLATFORM_DOMAIN }`.
- [ ] `locale.ts`: move `SUPPORTED_LOCALES`, `SupportedLocale`, `isSupportedLocale`,
      `directionFor` unchanged; update all four importers (`layout.tsx`,
      `user-dropdown-menu.tsx`, `lib/helpers.ts:5`, `i18n/request.ts`). Finish with
      `grep -rn 'lib/env\|from "./env"' apps/dashboard/src`: only server files may remain.
- [ ] `instrumentation.ts`: `register()` dynamically imports `./lib/env` on the `nodejs` runtime
      only.
- [ ] `jest.setup.ts`: set `API_BASE_URL`, `PLATFORM_DOMAIN` defaults; drop the three
      `NEXT_PUBLIC_*` lines.
- [ ] Tests (`env.test.ts`, node environment):
  - `parses the runtime config` (values from `jest.setup.ts`).
  - Table `fails at import when <name> is missing/invalid` for `API_BASE_URL` missing,
    `API_BASE_URL` not a URL, `PLATFORM_DOMAIN` missing, `DEFAULT_LOCALE=fr`, `NUM_PROXIES=2`
    without `DASHBOARD_CLIENT_IP_SECRETS`, `NUM_PROXIES=-1`, a list holding one 31-character key. Fails when the
    field is made optional, or when the module stops throwing at load.
  - `publicRuntimeConfig falls back to API_BASE_URL` and `prefers API_PUBLIC_BASE_URL`; and
    `exposes only apiBaseUrl and platformDomain` (`Object.keys` equality). Fails when a key is
    added (the secret, say) or the fallback is removed.
  - `instrumentation register() throws on invalid env` (set `API_BASE_URL=""`,
    `NEXT_RUNTIME=nodejs`, `jest.resetModules()`, expect `register()` to reject). Fails when
    `register()` no longer imports `env`.
- [ ] `locale.test.ts`: the moved `SUPPORTED_LOCALES`/`isSupportedLocale`/`directionFor` cases.

### Task 3: `RuntimeConfigProvider` and the client readers

Files: new `src/lib/runtime-config.ts`, new `src/providers/runtime-config-provider.tsx`,
`src/app/layout.tsx`, `src/lib/auth.ts`, `src/features/auth/login-form.tsx`,
`src/features/auth/forgot-password-form.tsx`, their tests under
`src/features/auth/__tests__/`, `src/test-utils.tsx`, new
`src/providers/__tests__/runtime-config-provider.test.tsx`, `src/lib/__tests__/auth.test.ts`.

- [ ] `runtime-config.ts` (no `server-only`, no `env` import): `type RuntimeConfig`,
      `setRuntimeConfig`, `getRuntimeConfig` (throws before set).
- [ ] Provider: `"use client"`, takes `config: RuntimeConfig`, calls `setRuntimeConfig(config)`
      in a `useState` initialiser, provides context; `useRuntimeConfig()` throws outside the
      provider.
- [ ] `layout.tsx`: `await connection()` first, then wrap `AppProviders` in
      `<RuntimeConfigProvider config={publicRuntimeConfig()}>`.
- [ ] `auth.ts:79`: `baseUrl: () => getRuntimeConfig().apiBaseUrl`; update the doc comment that
      names `env.NEXT_PUBLIC_API_BASE_URL` and `next.config.ts`'s rewrites.
- [ ] Forms: `const { platformDomain } = useRuntimeConfig()` read at component top, used in the
      submit handler.
- [ ] `test-utils.tsx`: the shared render wrapper adds `RuntimeConfigProvider` with a test config
      (`apiBaseUrl: "https://api.test.invalid/api/v1"`, `platformDomain: "schoolhub.test"`).
- [ ] Tests:
  - Provider: `exposes the server-provided config to client components` (render a probe that
    prints `useRuntimeConfig()`; pass a config the module default could not produce, e.g.
    `platformDomain: "runtime.example"`). Fails when the provider ignores its prop.
  - Provider: `makes getRuntimeConfig() return the rendered config` and
    `getRuntimeConfig throws before the provider renders`. Fails when the store write is removed.
  - `auth.test.ts`: `apiClient sends to the runtime apiBaseUrl` (set config, call a request with
    a mocked fetch, assert URL; change config, assert the next URL changes). Fails when
    `auth.ts` captures a string at module load.
  - `login-form.test.tsx`: `sends the school parsed against the runtime platform domain`
    (provider `platformDomain: "runtime.example"`, `window.location.hostname`
    `demo.app.runtime.example` or the host shape `parseTenantSlug` expects, assert the mutation
    payload's `school`). Fails when the form reads a constant. Same case in
    `forgot-password-form.test.tsx`.

### Task 4: auth proxy at runtime in `proxy.ts`

Files: new `src/lib/auth-proxy.ts`, new `src/lib/client-ip-signature.ts`, `src/proxy.ts`,
`apps/dashboard/next.config.ts`, new `src/lib/__tests__/auth-proxy.test.ts`, new
`src/lib/__tests__/client-ip-signature.test.ts`, `src/__tests__/proxy.test.ts`.

- [ ] First, the D6 citation from the Next 16.3.1 source (rewrite path and request-header
      overrides). Stop and re-plan if it does not hold.

- [ ] `authProxyTarget(url: URL, apiBaseUrl: string): URL | null` (D6). Prefix match on the
      segment `/api/auth/`; target is `apiBaseUrl` without trailing slash + `/auth/` + the rest,
      with `url.search` kept.
- [ ] `proxy.ts`: at the top of `proxy()`, `const target = authProxyTarget(request.nextUrl,
      env.API_BASE_URL); if (target) return NextResponse.rewrite(target, { request: { headers:
      authProxyHeaders(request.headers, env) } });`. `authProxyHeaders` (in `auth-proxy.ts`)
      copies the headers, deletes every `x-schoolhub-client-ip*`, and adds the signed pair (F4)
      when the secret is set and `clientIpFromForwardedFor` yields an IP. Matcher becomes
      `[ "/api/auth/:path*", "<existing pattern>" ]`; update its comment.
- [ ] `client-ip-signature.ts` (`server-only`): `clientIpFromForwardedFor(header, numProxies)`
      and `signClientIp(ip, secret, nowSeconds)` returning the two header values (F1, F2).
- [ ] `next.config.ts`: delete `rewrites()` and its comment; move the SameSite reasoning into
      `lib/auth-proxy.ts`'s header.
- [ ] `auth-proxy.test.ts` table (`it.each`), each row `path → expected target | null`:
  - `/api/auth/login` → `<base>/auth/login`
  - `/api/auth/refresh?next=%2Fx` → `<base>/auth/refresh?next=%2Fx`
  - `/api/auth/password/reset` (nested) → `<base>/auth/password/reset`
  - base with trailing slash → no double slash
  - `/api/auth` (bare), `/api/authz/login`, `/api/health`, `/login`, `/api/v1/auth/login` → `null`
  - `/api/auth/%2E%2E/users` → stays under `<base>/auth/` (encoded, not resolved)
  Each row fails when the prefix check is loosened (`startsWith("/api/auth")`) or the query is
  dropped.
- [ ] `proxy.test.ts` new cases:
  - `rewrites /api/auth/login to the runtime API_BASE_URL with no session cookie`: set
    `process.env.API_BASE_URL = "https://api.runtime.example/api/v1"` before
    `jest.isolateModules` import of `../proxy`; assert
    `response.headers.get("x-middleware-rewrite") === "https://api.runtime.example/api/v1/auth/login"`
    and no `location`. Fails when the rewrite moves back to `next.config.ts` or the guard runs first.
  - `rewrites /api/auth/refresh for a signed-in visitor too` (no redirect to /dashboard).
  - `the matcher includes /api/auth and still excludes /api/health` (assert `config.matcher`).
  - `strips incoming x-schoolhub-client-ip headers and adds a signed pair`: request with a
    forged `X-SchoolHub-Client-IP: 6.6.6.6` and `X-Forwarded-For: 203.0.113.7, 10.0.0.2`,
    `NUM_PROXIES=2`, a two-key list. Assert (through `x-middleware-request-x-schoolhub-client-ip`
    and the `x-middleware-override-headers` list, Next's request-override encoding) that the
    forwarded IP is `203.0.113.7` and the signature verifies under the **first** key only. Fails when the strip is removed
    (the forged value survives) or the signing is skipped.
  - `forwards no client-ip headers when NUM_PROXIES is 0`, and `strips forged ones even then`.
- [ ] `client-ip-signature.test.ts` table: `clientIpFromForwardedFor` for depth 2 of
  `a, b, c` → `b`; depth larger than the list → first entry; depth 0 → `null`; a non-IP entry →
  `null`; IPv6 entry kept. `signClientIp` matches a fixed HMAC vector (secret, `t`, IP → known
  hex), the same vector the API test uses, so the two sides cannot drift.

### Task 4b: the API trusts only a signed client IP

Files: `apps/api/core/api/client_ip.py`, `apps/api/core/api/throttling.py`,
`apps/api/config/settings/base.py`, `apps/api/config/settings/prod.py`,
`apps/api/tests/prod_settings.py`, the existing `client_ip` and throttling test modules under
`apps/api` (extend them; locate with `grep -rln client_ip apps/api --include=test_*.py`),
`apps/api/tests/test_prod_settings.py`, `apps/api/.env.example`.

- [ ] F5 as written. Header names, the `t=…,v1=…` format and the 60 s window are module
      constants in `client_ip.py`, declared once; the key-length minimum is the `base.py`
      constant (F5).
- [ ] Tests (Django `SimpleTestCase`/`override_settings`, `RequestFactory`, a frozen clock):
  - `uses the forwarded IP when the signature is valid` (and the audit `client_ip` returns it).
    Fails when `client_ip` ignores `signed_client_ip`.
  - Table `falls back to X-Forwarded-For logic when`: signature wrong; `t` 61 s old; `t` 61 s
    in the future; sig header missing; IP header missing; IP not an address; sig malformed;
    `v1` non-ASCII (e.g. `v1=é` + 63 hex); `v1` of the wrong length (63 and 65 hex); `t`
    non-numeric (`t=abc`); `t` of 13 digits. Each row asserts the fallback IP **and** that the
    call raises nothing (through the view: status is not 500). Fails when any check is dropped,
    or when the format checks move after `compare_digest`.
  - `ignores the headers when DASHBOARD_CLIENT_IP_SECRETS is empty`, even with a signature made
    under the empty key. Fails when the empty-secret guard is removed.
  - `accepts a signature under the second (old) key` and `rejects a key not in the list`.
    Fails when only the first key is tried.
  - `AuthEndpointThrottle keys separate buckets per forwarded IP`: two requests with valid
    signatures for two IPs and the same `REMOTE_ADDR`/XFF get different cache keys; the 11th
    request for one IP is throttled while the other IP still passes. Fails when the throttle
    goes back to `get_ident`.
  - The fixed HMAC vector shared with the dashboard test.
  - `test_prod_settings`: `prod.py` raises `ImproperlyConfigured` when the list is empty and
    when a key is shorter than `DASHBOARD_CLIENT_IP_SECRET_MIN_LENGTH` (the test reads the
    constant, never a literal 32).

### Task 5: build, image, CI and infra wiring

Files: `apps/dashboard/Dockerfile`, `.github/workflows/frontend.yml`, `turbo.json`,
`infra/terraform/envs/{staging,production}/{main.tf,variables.tf,terraform.tfvars.example}`,
`infra/terraform/envs/{staging,production}/tests/env.tftest.hcl`,
`infra/scripts/bootstrap-secrets.sh`, `infra/scripts/tests/test_bootstrap_secrets.py`,
`infra/scripts/rotate-secrets.sh`, new `infra/runbooks/rotate-dashboard-client-ip-secrets.md`,
`infra/compose/docker-compose.yml`.

- [ ] Dockerfile builder: replace the three `NEXT_PUBLIC_*` `ENV` lines with the `API_BASE_URL`
      and `PLATFORM_DOMAIN` placeholders (D8); rewrite the comment (no marker). After the build,
      `RUN ! grep -rIl 'build.invalid' apps/dashboard/.next` (no exclusions).
- [ ] `frontend.yml` build step: drop the three `NEXT_PUBLIC_*` names (website names stay; the
      existing `API_BASE_URL`/`PLATFORM_DOMAIN` values are the dashboard's too). Add step
      `Dashboard output carries no build-time environment value`, `if: matrix.app ==
      'dashboard'`: `! grep -rIl 'example.invalid' apps/dashboard/.next` (D8 Proof 1, no
      exclusions).
- [ ] `frontend.yml`: new `dashboard-image` job, a copy of `website-image` (`needs: verify`,
      buildx, `--target runner --output type=cacheonly -f apps/dashboard/Dockerfile .`, no
      build args). It runs the Dockerfile's grep (D8 Proof 2).
- [ ] `turbo.json` `build.env`: remove `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_APP_URL`,
      `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_PLATFORM_DOMAIN`. Add none of the dashboard's runtime
      names (they no longer change the build output).
- [ ] Terraform, both envs:
  - dashboard module `environment_variables`: `API_BASE_URL =
    "https://api.${var.platform_domain}/api/v1"`, `PLATFORM_DOMAIN = var.platform_domain`,
    `NUM_PROXIES = tostring(var.num_proxies)`; drop the two `NEXT_PUBLIC_*`. No
    `API_PUBLIC_BASE_URL` (falls back).
  - dashboard module `secret_arns = { DASHBOARD_CLIENT_IP_SECRETS =
    var.dashboard_client_ip_secrets_arn }`.
  - `local.api_secrets`: add `DASHBOARD_CLIENT_IP_SECRETS = var.dashboard_client_ip_secrets_arn`.
  - `variables.tf`: `dashboard_client_ip_secrets_arn` (string, description naming both readers
    and `rotate-secrets.sh`); `terraform.tfvars.example`: a placeholder ARN in the existing style.
  - `tests/env.tftest.hcl`: add the variable; assert the dashboard task definition has
    `NUM_PROXIES`, `API_BASE_URL`, `PLATFORM_DOMAIN`, the secret, and no `NEXT_PUBLIC_` name.
- [ ] `bootstrap-secrets.sh` `OWNED`: `"dashboard/client-ip-secrets|dashboard_client_ip_secrets_arn"`
      (generated as a one-element list of at least 32 characters, like
      `website/revalidate-secret`); its test's `OWNED` list gains the name.
- [ ] `rotate-secrets.sh`: classify `*/dashboard/client-ip-secrets` as `MANUAL` ("newest-first
      key list shared by the API and the dashboard; edit by hand, in the runbook's order"), so
      the existing `MANUAL` refusal blocks `--rotate`; `--plan` prints the runbook path, as the
      `*/website/*` case does. Header comment lists it beside `website/*`. If the script has a
      test, add a case that `--rotate` on this secret exits non-zero.
- [ ] New runbook `infra/runbooks/rotate-dashboard-client-ip-secrets.md`, modelled on
      `rotate-website-secrets.md`: preconditions, F3's five steps with the exact
      `aws secretsmanager put-secret-value` and `aws ecs update-service --force-new-deployment`
      commands for a human, how to confirm each step (auth calls keep separate throttle
      buckets), and rollback (put `old` back first, redeploy the API, then the dashboard).
- [ ] Compose dashboard service: `API_PUBLIC_BASE_URL:
      ${API_PUBLIC_BASE_URL:-http://api.localhost:8000/api/v1}`, keep `API_BASE_URL:
      http://api:8000/api/v1`, `PLATFORM_DOMAIN: ${PLATFORM_DOMAIN:-localhost}`; drop
      `NEXT_PUBLIC_APP_URL`. No `NUM_PROXIES` or secret (local dev keeps today's per-IP logic).

### Task 6: E2E proof that the origin is set after build

Files: `e2e/playwright.config.ts`, `e2e/scripts/serve-app.sh`, `e2e/scripts/tenant-lookup-stub.mjs`,
`e2e/src/env.ts`, new `e2e/tests/dashboard/auth-proxy-runtime.spec.ts`.

- [ ] `appEnv`: replace the three `NEXT_PUBLIC_*` keys with nothing (the dashboard reads
      `API_BASE_URL` and `PLATFORM_DOMAIN`, already present); rewrite the comment.
- [ ] `serve-app.sh`: build with `API_BASE_URL=https://api.build.invalid/api/v1`,
      `PLATFORM_DOMAIN=build.invalid` and no `API_PUBLIC_BASE_URL` (overriding the inherited
      values for the build command only), then serve with the inherited runtime env. Comment: the
      split is what proves runtime config for both apps.
- [ ] Stub: answer `/api/v1/auth/e2e-echo` with `200`, a JSON body `{ method, path, query,
      cookie, clientIpHeader }` from the request, and `Set-Cookie: e2e_echo=1; Path=/; HttpOnly`;
      answer `/api/v1/auth/e2e-redirect` with `302`, `Location: /api/v1/auth/e2e-echo`.
- [ ] Spec (mocked `dashboard` project; `test.skip(env.LIVE_RUN)`): with Playwright's `request`
      fixture, `POST ${DASHBOARD_URL}/api/auth/e2e-echo?probe=1` with header
      `cookie: sh_refresh=abc` and no session cookie. Assert status 200, body `path` equals
      `${API_PATH_PREFIX}/auth/e2e-echo`, `query` contains `probe=1`, `cookie` contains
      `sh_refresh=abc`, and the response has a `set-cookie` with `e2e_echo=1`. Fails when the
      server relays to the build-time `api.build.invalid` (connection error, not 200), when the
      guard redirects `/api/auth/*`, or when cookies are not forwarded.
  - Row 2: the same request with a forged `X-SchoolHub-Client-IP: 6.6.6.6` header: the echo's
    `clientIpHeader` is `null` (stripped; `NUM_PROXIES` is 0 in e2e, so nothing is added).
    Fails when the strip is removed.
  - Row 3: `GET ${DASHBOARD_URL}/api/auth/e2e-redirect` with `maxRedirects: 0`: status 302 and
    `location` ends in `/auth/e2e-echo`, i.e. the upstream 3xx passes through unfollowed. Fails
    when the proxy follows redirects server-side (a Route Handler `fetch` default).
- [ ] `e2e/src/env.ts`: update the `DASHBOARD_AUTH_PROXY_GLOB` comment (`proxy.ts`, not
      `next.config.ts`).

### Task 7: docs and the launch-blocker marker

Files: `docs/deferred-work.md`, `docs/decisions/0040-deploy-pipeline-github-actions-oidc.md`,
`infra/runbooks/deploy.md`, `apps/dashboard/AGENTS.md`, `docs/02-architecture/repo-structure.md`,
`infra/AGENTS.md`, `docs/project-status.md`.

- [ ] `deferred-work.md`: delete the entries at lines 131-138 and 868-874 (D11). Add under the
      deploy-pipeline follow-ups: Sentry's client DSN must reach `instrumentation-client.ts`
      without a build-time value (D9). The shared auth-throttle bucket is fixed here (U4), so it
      gets no entry.
- [ ] Confirm with `grep -n 'launch-blocker:dashboard-runtime-env' docs/deferred-work.md | grep
      -v '~~'` and `grep -n 'LAUNCH BLOCKER' docs/deferred-work.md | grep -v '~~'` that nothing
      prints (a read-only check, not a test run).
- [ ] ADR-0040 Consequence 11: append "Closed by the dashboard runtime-env PR (2026-11-28)"
      rather than rewrite the decision. `infra/runbooks/deploy.md:44-48`: remove the checklist
      item. Leave ADR-0026's historical mention.
- [ ] `apps/dashboard/AGENTS.md` (row at line 96): "Validated server env (`src/lib/env.ts`,
      `server-only`); client values only via `RuntimeConfigProvider`; no `NEXT_PUBLIC_*`".
      `repo-structure.md:110`: per-environment values are server env read at runtime in both
      frontends; `NEXT_PUBLIC_*` only for a value identical in every environment.
      `infra/AGENTS.md:75-76`: new names.
- [ ] `docs/project-status.md`: dashboard image is promotable; the launch blocker is closed.
- [ ] `.env.example` files (U1, names and placeholders only):
  - root `.env.example`: `NEXT_PUBLIC_API_BASE_URL` → `API_PUBLIC_BASE_URL`,
    `NEXT_PUBLIC_PLATFORM_DOMAIN` → `PLATFORM_DOMAIN`, `NEXT_PUBLIC_DEFAULT_LOCALE` →
    `DEFAULT_LOCALE`; delete `NEXT_PUBLIC_APP_URL` and `NEXT_PUBLIC_SENTRY_DSN`; fix the header
    comment at line 2. Leave `NEXT_PUBLIC_API_ORIGIN` (line 32, not a dashboard name).
  - `infra/compose/.env.example:128`: `NEXT_PUBLIC_API_BASE_URL` → `API_PUBLIC_BASE_URL`.
  - `apps/api/.env.example`: `DASHBOARD_CLIENT_IP_SECRETS=` with a one-line comment.
- [ ] `infra/runbooks/`: any secret inventory that lists `website/revalidate-secret` gains
      `dashboard/client-ip-secrets`, linking the new runbook.
- [ ] **Deploy order** for the new production-required secret, in `infra/runbooks/deploy.md`
      (and repeated in the PR body): (1) run `bootstrap-secrets.sh --env <env> --phase
      pre-apply`, which creates `dashboard/client-ip-secrets` and prints its ARN; (2) add
      `dashboard_client_ip_secrets_arn` to that env's tfvars file in the state bucket (D23 of
      the deploy plan); (3) the human applies Terraform; (4) deploy the SHA. **Recovery** if a
      deploy went out first and the API or dashboard fails boot on the missing secret: re-run
      bootstrap, set the tfvars ARN and apply, then redeploy the same SHA.
- [ ] `docs/deferred-work.md`: the entry "A CloudFront custom origin header as defence in depth
      beside the prefix list" already exists (website launch-infra follow-ups). Extend it, do
      not duplicate it: the `com.amazonaws.global.cloudfront.origin-facing` prefix list admits
      every CloudFront distribution, not only ours, so the `NUM_PROXIES` trust that both the
      API and now the dashboard's signed client IP rest on depends on that list alone.
- [ ] `docs/03-modules/` auth doc (find with `grep -rln AuthEndpointThrottle docs`): one
      sentence that relayed auth calls are throttled on the signed client IP.
- [ ] Run `docs/07-quality/agent-lessons.md` §2. Add a lesson only if review or CI catches a
      mistake in this PR.

### Task 8: hand-off

- [ ] Commit by path in task-sized Conventional Commits (`feat(api-client): …`,
      `feat(dashboard): …`, `ci(frontend): …`, `chore(infra): …`, `docs: …`) after the user's
      go-ahead (API changes as `fix(api): …` with a `Root cause:` line); push; `gh pr create
      --base chore/deploy-pipeline` with an ELI5 section, the mutation-proof lines, the D6
      source citation, the SSR grep result, the deploy order and recovery line from Task 7,
      the `needs review` label, and one line on why
      `serve-app.sh` now builds the **website** with placeholder `API_BASE_URL`/`PLATFORM_DOMAIN`
      too (it proves the website reads them at runtime as #200 claims, and keeps one build
      rule for both apps). Watch `gh pr checks`.
- [ ] `change-reviewer` with this plan before the PR is marked ready.

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-11-29
- **Verdict:** REVISE — the approach is right, but helpers.ts:5 is a missed env importer that breaks the build, and U4 (the shared login throttle through the auth proxy) must stay a launch blocker or be fixed, not deferred as "unverified".
- **Findings addressed:**
  - High, missed `env` importer: D3 and Task 2 list all four importers, including `lib/helpers.ts:5`, and Task 2 ends with a grep for any remaining one.
  - High, U4 deferred: now fixed in this PR (section "U4", F1-F6; Tasks 4, 4b, 5, 7; Review Focus 3). The deferred entry is dropped.
  - Medium, CI grep exclusions: D8 and Task 5 grep all of `apps/dashboard/.next` for the CI build's `example.invalid` value, with no exclusions; an exclusion needs a per-file reason and must be a file neither served nor read at runtime.
  - Medium, no dashboard image job: Task 5 adds `dashboard-image`, a copy of `website-image`, and the Dockerfile greps its own build output for `build.invalid`.
  - Medium, D6 unproven: D6 and Task 4 make the Next 16.3.1 source citation a precondition (stop and re-plan if it fails); Task 6 adds the upstream-3xx-passes-through row.
  - Low, SSR prefetch: checked; Review Focus 4 records the grep and its result.
  - Low, api-client README: Task 1 updates it.
  - Low, `serve-app.sh` website build env: Task 8 puts the reason in the PR body.
- **Unresolved:** none from the review. Left for the implementer: the D6 source citation, and the first CI run of the no-exclusion grep. F6 (`CloudFront-Viewer-Address`) was rejected for v1 in favour of `X-Forwarded-For` depth; the reviewer may want to confirm that call.

## Independent review (second pass)

- **Reviewer:** plan-reviewer agent, 2026-11-29, second pass
- **Verdict:** REVISE — the signed client-IP design is sound and all first-review findings are addressed; fix three gaps: non-ASCII signature input can 500 `compare_digest` (validate hex, compare bytes), rotation without a previous-key accept briefly recreates the platform-wide login lockout, and rollout order for the new prod-required secret is unstated.
- **Findings addressed:**
  - `compare_digest` 500 on non-ASCII input: F5 checks `t` against `^\d{1,12}$` and `v1` against `^[0-9a-f]{64}$` before comparing, then compares bytes. Task 4b's fallback table adds non-ASCII `v1`, wrong-length `v1`, non-numeric and 13-digit `t`, each asserting a fallback and no 500.
  - Rotation without a previous-key accept: the secret is now `DASHBOARD_CLIENT_IP_SECRETS`, a newest-first list following the `WEBSITE_MACHINE_TOKENS` convention. The API tries every key and the dashboard signs with the first. `rotate-secrets.sh` treats it as `MANUAL` and refuses `--rotate`. A new runbook sets the order: `new,old`, then the API, then the dashboard, then drop `old`, then the API again (F3, Task 5). The name is consistent across Terraform, bootstrap and its test, `PROD_REQUIRED_ENV` and `apps/api/.env.example`. The "harmless" wording is removed.
  - Rollout order unstated: Task 7 adds the deploy order to `deploy.md` (bootstrap, tfvars ARN, apply, deploy) and a recovery line (re-run bootstrap, set the ARN and apply, redeploy). Task 8 repeats both in the PR body.
  - Key length (low): `prod.py` rejects any key shorter than `DASHBOARD_CLIENT_IP_SECRET_MIN_LENGTH` in `base.py`. The dashboard's `env.ts` uses `CLIENT_IP_SECRET_MIN_LENGTH` in `client-ip-signature.ts`. Each side declares it once (ADR-0014), and the tests read the constant.
  - CloudFront origin header (low): Task 7 extends the existing `deferred-work.md` entry with the shared-prefix-list risk instead of adding a duplicate.
- **Unresolved:** none for the user.

