# 0053. Modules declare their reports in a registry, and one check guards every use of a report

- **Status:** Accepted
- **Date:** 2026-12-26
- **Enforced by:** `core/reports/tests/test_access.py` (every missing key, module off, student, inactive user), `core/reports/tests/test_registry.py` (declarations name registered keys, flags and options), `reporting_analytics/catalog/tests/test_catalog_api.py` (references are resolved under each key), `apps/api/tests/test_import_boundaries.py`. Points 4 to 6: `reporting_analytics/schedules/tests/test_sweep.py` (due, skipped and paused runs), `schedules/tests/test_delivery.py` (each recipient's own access, claims and retries), `schedules/tests/test_sending_concurrency.py` (one run, one file, one notice), `reporting_analytics/deliveries/tests/test_endpoints.py` (the download checks access again)

## Context

[`reporting-analytics`](../03-modules/reporting-analytics.md) runs, exports and schedules the
reports of about ten modules. Their builders differ in filters, scope rules and permission keys,
and [ADR-0013](0013-cross-app-dependencies.md) keeps apps out of each other's report code. Its §4 rule
is locked: a report shows a person only what the source module would show them. Plan:
[`2026-12-26-reporting-analytics.md`](../superpowers/plans/2026-12-26-reporting-analytics.md).

## Decision

1. **The registry is in `core/reports/`.** Each app declares its reports in its own
   `report_catalog.py`, loaded at start-up as `ai.py` is. It registers filter choices the same way.
2. **One check, `assert_can_run`, guards every use:** run, export, download, export job and
   scheduled delivery. In order: an active member of this school, not a student or guardian,
   `module.reports` and every source flag on, the `reports.*` key, then every source key. An
   export needs the source's view key as well as its export key.
3. **A builder's context carries `mode`, `view_key` and `export_key`,** and each adapter scopes
   its rows by the keys its module uses. Most use one; the library's export uses both.
4. **A scheduled report is built once per recipient, under that recipient's own access.**
5. **A recipient without the export keys gets the notice and opens the report on screen, with no
   file.** One without the view keys is skipped, and the owner sees why.
6. **Schedules have their own `report_schedule_runs` and `report_deliveries` tables, swept every
   15 minutes by a static beat entry.**

## Alternatives considered

- **`reporting_analytics` imports each module's report functions** — why not: it breaks ADR-0013,
  and every new module would need a change there.
- **One SQL or metrics layer over all tables** — why not: it repeats each module's scope rules, and
  one mistake leaks data.
- **Call the modules' report endpoints over HTTP** — why not: they have seven filter styles, and a
  background job has no request.
- **Build once under the owner's access and send it to everyone** — why not: a campus principal
  would receive the whole school's rows.
- **`background_jobs` rows for scheduled runs** — why not: a row is visible only to its creator, is
  deleted after 30 days and cannot be retried.
- **`django-celery-beat`** — why not: its tables have no tenant and no RLS policy.

## Consequences

- A new report is one `report_catalog.py` entry in its own module, with no change in
  `reporting_analytics`.
- Report and column keys are enums in the API contract, filled from the registry, so the
  dashboard's typecheck fails until a new one is translated.
- An adapter must scope its rows itself. The check decides who may open a report, not which rows
  it holds, so each adapter needs a test that its rows match its source endpoint's.
- A schedule with many recipients costs one build each.
