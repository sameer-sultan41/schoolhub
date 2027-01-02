# @schoolhub/e2e

Browser end-to-end tests for the SchoolHub dashboard and public website, built on
[Playwright](https://playwright.dev).

This is the layer above Jest. Jest covers units and components in jsdom; this drives a real
Chromium against a real Next.js production build and asserts what a user actually sees.

## Quick start

```bash
pnpm e2e:install     # one-time: download the Chromium build Playwright pins
pnpm e2e             # build + serve both apps, run the mocked lane
pnpm e2e:ui          # same, in Playwright's watch UI
pnpm --filter @schoolhub/e2e e2e:report   # open the last HTML report
```

Playwright builds and starts the apps itself (`webServer` in `playwright.config.ts` →
`scripts/serve-app.sh`). The build goes through Turborepo, so a warm repeat is near-instant.
Already running the apps? Set `E2E_NO_SERVER=1`.

Both apps set `output: "standalone"` for their Docker image, and **`next start` does not
serve that build** — it reports "Ready" and then answers nothing. `serve-app.sh` runs
`node .next/standalone/apps/<app>/server.js` instead, matching the Dockerfile's `CMD`, and
copies `.next/static` alongside it the way the image does. So the suite exercises the same
server production runs.

## The two lanes

|            | needs                        | runs             | proves                                        |
| ---------- | ---------------------------- | ---------------- | --------------------------------------------- |
| `dashboard`| dashboard build              | PRs into `main`  | auth and app flows, API stubbed in-browser    |
| `website`  | website build                | PRs into `main`  | host→tenant resolution, unknown-host fallback |
| `live`     | Postgres + Django + both apps| opt-in / nightly | real auth, RLS, cross-tenant isolation        |

The split is forced by where each app fetches. The **dashboard** fetches from the browser
through TanStack Query, so `page.route()` can intercept it and every test gets a hermetic,
per-test API. The **website** renders on the server, so browser interception cannot see its
fetches at all — its mocked specs are limited to what the proxy decides without the API, and
anything needing real rendered content goes in `live`.

Never move a `live` assertion into a mocked project. A stub returns whatever it was told to;
"RLS blocks a cross-tenant read" is only true if a real database enforced it.

### Running the live lane

```bash
WEBSITE_REVALIDATE_URL=http://host.docker.internal:3001/api/revalidate \
  ./infra/scripts/seed-dev.sh --backend-only  # the backend, seeded (see below)
# The renderer must present the API's machine token and accept its webhook signatures.
E2E_WEBSITE_MACHINE_TOKEN="$(sed -n 's/^PUBLIC_CONTENT_TOKEN=//p' infra/compose/.env)" \
E2E_REVALIDATE_SECRET="$(sed -n 's/^REVALIDATE_SECRET=//p' infra/compose/.env)" \
E2E_REAL_API=1 \
E2E_API_BASE_URL=http://localhost:8000/api/v1 \
pnpm e2e:live
```

This is what the `e2e-live` workflow runs: compose holds the backend, and Playwright's
`webServer` builds and serves the dashboard and website exactly as the PR lane does.
`E2E_REAL_API=1` drops only its tenant-lookup stub, which would otherwise try to claim the
real API's origin.

`seed-dev.sh` now runs `manage.py seed_e2e_data` (alongside `seed_dev_data`) after
migrations — it creates the `e2e-school`/`e2e-other-school` tenants and the
`e2e-admin@schoolhub.test` admin `E2E_LIVE_*` expects (`src/env.ts`), plus one active
campus/class/section/academic-session baseline the `live` specs assume exists. It also
seeds what the academics lane cannot create for itself: the `module.academics` /
`module.staff` / `module.students` feature overrides (all three default *off*, and
`module.academics` on **both** tenants so a cross-tenant probe answers 404 rather than
being turned away by the feature gate first), one active teaching staff member, a
subject and a curriculum row, and a `principal` identity — approvals need a second
person by design. The timetable lane adds `module.timetable` (again on both tenants), a
**tenant-wide** bell schedule — periods cannot be duplicated per test without tripping
§11's non-overlap rule, and a campus-bound one would be `period_wrong_campus` against a
section on any other campus — three rooms, a published week for the baseline section
with the teacher allocation that makes it publishable, a second teaching staff member,
and one substitution left in `proposed` so an approval has something to act on. The
certificates lane adds `module.certificates` on both tenants and the principal's approve key;
its spec makes its own template and document in every run. The
transport lane adds `module.transport` on both tenants, a vehicle, two routes, a driver
login, a transport manager login and a transport fee head (`seed_e2e_transport`). Set
`E2E_LIVE_ADMIN_PASSWORD` before running the script if you want a non-default password;
it must then match what you export for `pnpm e2e:live` too.

The website specs (`website-*.spec.ts`) read the sites `seed_e2e_website` publishes for both
tenants. Playwright builds the renderer with the stack's own `PUBLIC_CONTENT_TOKEN` and
`REVALIDATE_SECRET` (the two `E2E_*` variables above; without them every public read is a 401
and the sites resolve as unknown), with `API_PUBLIC_ORIGIN` set to the API's origin (read at
runtime and handed to the contact form, which posts there from the browser) and with `WEBSITE_IMAGES_UNOPTIMIZED`, so the browser
loads images from the API's local address itself. The two API origins differ on purpose:
`API_PUBLIC_ORIGIN` is `http://localhost:8000` (from `E2E_API_BASE_URL`), where the contact
form posts, while image URLs use the API's own `API_PUBLIC_URL`, `http://api.localhost:8000` in
dev settings. Chromium resolves both to the same loopback API, so nothing breaks; set
`E2E_API_BASE_URL` to the `api.localhost` origin if you want them to match. `WEBSITE_REVALIDATE_URL` points the worker's
webhook at the renderer on the host; compose's `celery-worker` maps `host.docker.internal` to
the host gateway, so this also works on Linux.

To run against the compose stack's own `next dev` apps instead (`seed-dev.sh` without
`--backend-only`), pass `E2E_NO_SERVER=1` in place of `E2E_REAL_API=1`: otherwise
Playwright's `webServer` tries to serve the apps on the ports compose already bound.

Compose sends every email to Mailpit, where `invitationLink(email)`
(`src/lib/live-mail.ts`) reads the link a person was sent. `E2E_MAILPIT_URL` moves it from
`http://localhost:8025`. `pilot-school-journey.spec.ts` keeps a trace when it fails, and that
trace holds the invitation links and random passwords of that throwaway stack, and the platform
operator's password (`E2E_LIVE_ADMIN_PASSWORD`). Never set that variable to a password used
anywhere else: the repository is public, and so are its artifacts.

#### Guide pictures

With `E2E_CAPTURE_GUIDE=1`, `pilot-school-journey.spec.ts` also saves the user guides' pictures,
one per named step in each language, under `e2e/guide-shots/{en,ur}/` (gitignored). In CI, start
`e2e-live` by hand with `capture_guide` ticked and download the `guide-shots` artifact. A capture
run names its school without a run tag, so it needs a fresh database.

The `live` project splits into two Playwright projects: `live-setup` (see
`tests/live/live.setup.ts`) and `live` (the actual specs, depending on it). `pnpm
e2e:live` runs both automatically. `AuthEndpointThrottle` allows only 10 requests/minute
per IP across login/refresh/logout, so a real login per test would exhaust that fast — but
refresh tokens also *rotate*, so a shared browser session (what `live-setup` was built
for) is only safe for one cold-navigation test per run, confirmed against the real API.
Every live browser spec logs in for itself instead (see `e2e/AGENTS.md`'s auth-throttle
section for the confirmed reasoning); `liveApiClient` (a worker-scoped fixture, no browser
involved) is what safely shares one real login across the `tests/live/api/` files.

## Layout

```
e2e/
├── playwright.config.ts     projects, servers, reporters
├── src/
│   ├── env.ts               zod-validated config, defaults for a fresh clone
│   ├── constants.ts         values mirrored from the apps, each covered by a spec
│   ├── fixtures/index.ts    the ONLY import surface for specs
│   ├── pages/               page objects — locators and navigation, never assertions
│   ├── mocks/
│   │   ├── envelope.ts      typed {data,meta} / {error} builders
│   │   ├── list.ts          what stateful list stubs share: paging, ordering, the closed-session 422
│   │   ├── router.ts        MockApi — path matching, CORS, call recording
│   │   └── domains/         one file per API domain, composed with `.use(...)`
│   ├── data/
│   │   ├── factories.ts      deterministic API-shaped objects, for stubbing
│   │   └── live-factories.ts run-unique objects for the live lane's real rows
│   └── lib/
│       ├── live-api.ts             one real login per worker, wired into @schoolhub/api-client
│       ├── live-crud-lifecycle.ts  the create/list/patch/delete shape every resource shares
│       ├── live-promotion-batch.ts the prerequisite chain a promotion batch needs
│       ├── live-timetable-grid.ts the prerequisite chain a publishable week grid needs
│       ├── live-transport.ts       finds the seeded routes and puts a student on one
│       ├── live-jobs.ts          polls GET /jobs/{id} for any 202 endpoint's result
│       └── seed-constants.ts       identifiers mirrored from seed_e2e_data.py
└── tests/{dashboard,website,live}/
    └── live/
        ├── live.setup.ts     one real UI login, cached — see "Running the live lane"
        └── api/               live API journeys for modules with no dashboard UI yet
```

## Writing a spec

Import from `@/fixtures` and nothing else:

```ts
import { authModule, schoolOrganizationModule, buildCampus } from "@/mocks";
import { expect, test } from "@/fixtures";

test("lists the tenant's campuses", async ({ page, mockApi, dashboardPage, signedIn }) => {
  mockApi.use(schoolOrganizationModule({ campuses: [buildCampus({ name: "North Campus" })] }));
  await dashboardPage.goto();

  await expect(page.getByRole("cell", { name: "North Campus" })).toBeVisible();
});
```

Rules the suite holds itself to:

- **Locate by role, label, or text** — never a CSS class. A class rename must not break a
  test; a broken accessible name must.
- **Web-first assertions only** — `await expect(locator).toBeVisible()`, never
  `expect(await locator.isVisible()).toBe(true)`. The former retries, the latter flakes.
- **Assertions live in specs, not page objects.** A page object that asserts produces failure
  reports naming a helper instead of the behaviour that broke.
- **Every test is independent.** `fullyParallel` is on; a spec that needs ordering is a bug.
- **Stub through the envelope builders** (`ok`/`fail`/`paginated`), never a raw literal, so a
  contract change is a compile error rather than a test that passes against a dead shape.

## Adding a module

1. Add `src/mocks/domains/<module>.ts` exporting a `MockModule` plus its factories.
2. Re-export it from `src/mocks/index.ts`.
3. Add a page object under `src/pages/dashboard/<module>/`.
4. Add specs under `tests/dashboard/`.

Nothing else changes — no config edit, no new project.

## Selectors

There are no `data-testid` attributes in the apps today, and that is deliberate: the accessible
name is the contract. Add `data-testid` only when a control genuinely has no accessible name
that can identify it, and treat needing one as a signal the component has an accessibility gap.
