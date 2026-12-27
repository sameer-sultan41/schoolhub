# Reporting & Analytics: Implementation Plan

> **For agentic workers:**
> - REQUIRED SUB-SKILL: superpowers:subagent-driven-development (or superpowers:executing-plans). Steps use `- [ ]`.
> - Per PR: one `change-reviewer` pass with this plan, then one fix pass.
> - **Never run tests, lint, typecheck or `manage.py test` locally** (ADR-0007). "Read CI" means push, then `gh pr checks <n> --watch` / `gh run view <id> --log-failed`. Commit and push only after the user's go-ahead.
> - Generators are not checks. Run them when a contract changes: `apps/api/scripts/generate-openapi.sh`, then `pnpm --filter @schoolhub/api-client generate`. Never hand-merge generated files.
> - Every subagent brief carries `docs/07-quality/agent-lessons.md` §2 and: stage only your own files by path; never touch `.env*`; never `--no-verify`; `fix` commits carry `Root cause:`; commit messages must pass the repo's commit-msg hook.
> - Skills: `schoolhub-backend-module`, `schoolhub-testing`, `django-celery` (API); `schoolhub-api-services`, `schoolhub-dashboard-screen`, `dataviz` (dashboard); `qa-readiness` before writing tests and before QA handoff.

**Work tier:** 2

## Context

Nine modules already build their own reports, each with its own screen, filter names, limits and export job. Nothing lets a school see them in one place, save one with its filters, or have one delivered every week. Three shipped modules recorded work that waits for this module.

**Goal:** Staff open one catalog, run any report they are allowed to see, save it, schedule it, ask for it in plain words, and see today's key figures on the home page.

**Architecture:** `core/reports/` holds a registry and the access check. Each source module declares its reports in its own `report_catalog.py`, wrapping the builder it already has. A new app, `apps/reporting_analytics`, owns running, exporting, saving, scheduling and the AI question. It never reads another module's tables (ADR-0013).

```
source module: report_catalog.py ──registers──▶ core/reports (registry, access check)
                                                        ▲
apps/reporting_analytics: run · export · saved · schedules · ask
                                                        ▲
              beat sweep every 15 min ─▶ run per due time ─▶ one task per recipient
```

**Tech stack:** as in `docs/02-architecture/tech-stack.md`. No new dependency: `recharts` and its `packages/ui` wrapper are already installed.

**Spec:** `docs/03-modules/reporting-analytics.md`; `saved_reports` and `report_schedules` in `docs/05-database/entities/tenancy.md`; ADRs 0003, 0004, 0005, 0010, 0013, 0014, 0031, 0035.

**Workspace:** worktree `../schoolhub-reporting` from the latest `origin/main`; branches `feat/reporting-<part>`. PR A's first commit saves this plan as `docs/superpowers/plans/2026-12-26-reporting-analytics.md`.

| PR | Branch | Base | Delivers |
| -- | ------ | ---- | -------- |
| A | `feat/reporting-catalog` | main | Registry, access check, app, keys, flag, catalog and run API, library and fees reports |
| B | `feat/reporting-sources` | A | Attendance, exams, admissions, HR and certificates reports; exports |
| C | `feat/reporting-schedules` | B | Saved reports, schedules, deliveries, file clean-up |
| D | `feat/reporting-tiles` | C | Home-page figures API, parent-engagement report |
| E | `feat/reporting-ai` | D | AI-RPT-01 |
| F | `feat/reporting-dashboard-catalog` | E | Catalog, report runner, chart, export |
| G | `feat/reporting-dashboard-schedules` | F | Saved reports, schedules, delivery page |
| H | `feat/reporting-dashboard-home` | G | Home-page tiles, question box, live journey |
| I | `feat/reporting-inventory-transport` | main, after #231…#268 and #260…#270 merge | Inventory and transport reports and tiles |

## What the survey found (`origin/main` at `e24bdbe82`; inventory #249, transport #265)

| Fact | Effect on the design |
| ---- | -------------------- |
| Admissions, attendance, exams, fees, HR, inventory and transport share almost one call: `(kind, filters, user, permission, limit) -> list[dict]`. Library takes a `ReportScope` and returns rows plus totals. Certificates takes a `Tenant` and no permission. | One adapter function per module. No source builder is rewritten. |
| Record scope is applied inside every builder, from the key it is given. | The catalog passes the source key and never scopes rows itself. |
| A lost key gives **empty rows, not an error**. Only certificates re-checks access in its job. | Every run, export and delivery calls one access check first. |
| Portal roles hold `exams.result.view`, and the exam builders do not filter unpublished results. Only the view keeps them out. | The access check also refuses students and guardians. |
| Dates are `start_date`/`end_date` in four modules and `date_from`/`date_to` in three. Most have no range limit. | The catalog has one set of filter names and one default limit. |
| `/reports/{x}` already has nine single-segment routes. | Catalog keys contain a dot (`fees.collection-by-day`) and the route only matches dotted keys. |
| Fees groups `collection` by UTC day. | Fixed in PR A, or a scheduled "yesterday" is wrong by the school's UTC offset. |
| #249 makes numbers real numbers in XLSX. `main` has since changed the same file. | This stack does not edit `core/exports/tabular.py`. The inventory session resolves that merge. |

## Decisions

Rows marked **(you decide)** are product choices I made so the plan is complete.

| # | Decision | Why |
| - | -------- | --- |
| 1 | The registry is in `core/reports/`; each app's `report_catalog.py` is loaded at start-up, as `ai.py` is. | `core` may not import apps, and apps may not import each other's `reports` or `tasks`. |
| 2 | One access check, `assert_can_run(...)`, is called by run, export, download, the export job and every delivery. | The locked §4 rule lives in one place. |
| 3 | The context carries `mode`, `view_key` and `export_key`; each adapter applies the keys its module applies. Most use the view key for a run and the export key for an export. Library's export uses **both** (`library/tasks.py`, `_report_rows`). | "Exactly as in the source module." One key for all would show more library rows than its own export. |
| 4 | **(you decide)** A scheduled report is built **once per recipient, under that recipient's own access**, not once under the owner's. | One shared file would hand a campus principal the whole school's rows. |
| 5 | **(you decide)** A recipient without the export keys gets the notice and opens the report on screen, with no file. One without the view keys is skipped, and the owner sees why. | Export is a separate right (SEC-17.5), yet §8's example schedules a report to a vice principal, who has no export key. |
| 6 | **(you decide)** Email carries a link, not an attachment. The download checks access again. | The email adapter has no attachments, and an attached file outlives a lost permission. |
| 7 | **(you decide)** When the owner loses access or is deactivated, the schedule pauses with a reason. When the source module is switched off, runs are skipped and resume when it is back on. | The first needs a person to act; the second is the school's own setting. |
| 8 | **(you decide)** After an outage, only the latest missed time is delivered. | Several copies of the same daily report help nobody. |
| 9 | A saved report stores a **named period** ("last month", "this term") or fixed dates. A schedule resolves it from the time it was due, in the school's timezone. | A weekly schedule over fixed dates would send the same rows for ever. |
| 10 | **(you decide)** Only your own saved report can be scheduled. A shared one is copied first. | Otherwise another person's edit or delete changes what your schedule sends. |
| 11 | **(you decide)** Times are on the quarter hour; at most 50 people per schedule and 20 active schedules per school. If a role later grows past 50 people, the run fails with that reason and tells the owner; the list is never cut silently. | The sweep runs every 15 minutes, and each recipient is a separate build. |
| 12 | Two tables are added: `report_schedule_runs` and `report_deliveries`. | A `background_jobs` row is visible only to its creator, is deleted after 30 days and cannot be retried. The entity doc is amended. |
| 13 | A static 15-minute beat sweep, not `django-celery-beat`. | That package's tables have no tenant or RLS. `deferred-work.md` suggested it; the entry is closed with this reason. |
| 14 | **(you decide)** Over 1,000 rows, `:run` returns the first 1,000 with `truncated: true` and no totals or chart, instead of §16's `202`. The screen says the list is cut off and offers an export to those who may export. | A `202` would give a file to someone without the export right, and a refusal would leave a vice principal unable to open a report sent to them. §16 is amended. |
| 15 | **(you decide)** The default range limit is 366 days, or the source's own limit when it is shorter (62 for `lop`). | §11 requires a bound; HR, certificates and transport use 366. |
| 16 | **(you decide)** `fees.student-ledger` and `hr.staff-history` stay out of the catalog. | Each is one person's record. HR history also needs extra keys per event type. |
| 17 | **(you decide)** Export and delivered files are deleted after 30 days. | Nothing removes them today, and weekly files count against the school's storage. |
| 18 | **(you decide)** The existing report screens stay. | They hold module-specific panels (HR summaries, anomalies). Removing them is a later choice. |
| 19 | **(you decide)** A schedule delivers at most once per local date. Changing its time, or the school's timezone, after today's delivery takes effect the next day. | Otherwise the edit sends the same report twice in one day. |
| 20 | **(you decide)** Parent sign-in figures ship now but count only from this release. | Sign-in times are never saved today (PR D). Waiting would only delay the start of the count. |
| 21 | The new flag is `module.reports`, off by default. | Same as every module. |

**§19 recommendations:**

| Item | My recommendation |
| ---- | ----------------- |
| `saved_reports` and `report_schedules` as owned tables | **Yes**, plus the two in decision 12 |
| Per-user tile arrangement | **Defer.** Ship a fixed order per role; build it when a school asks |
| Concurrent-run limits | **Yes, for exports only:** 3 unfinished per person, 10 per school, then 429. Direct runs already stop at 1,000 rows |
| AI-RPT-03 (predictions, anomalies) | **Defer.** `ai-features.md` puts it in wave 4, and HR and inventory own their detectors |
| Drag-and-drop report builder | **No** |
| Read replica | **Not now.** Decide from production timings |

**AI:** AI-RPT-01 ships (PR E). **AI-RPT-02 (written summaries) is deferred.** Fees and HR already have checked summaries on their own screens. A general one needs number-checking facts and an evaluation set for each of about 40 reports.

**`deferred-work.md` items:**

| Item | Included? |
| ---- | --------- |
| Scheduled monthly attendance export | Yes, PR C |
| Attendance figure on the home page | Yes, PRs D and H |
| Parent-engagement report | Partly, PR D: portal use and notice read rate. Response times wait for communication's own report; meetings do not exist yet; payment channel is `fees.collection-by-method` |
| Exam reports unusable without `exams.exam.view` | Yes, in the catalog: the exam list is served under the report's own key |
| Cashiers shown as 8-character ids | Yes, in the catalog |
| `collection` uses UTC days | Yes, PR A: the server, and the fees screen's own "today", which would otherwise disagree with it. Ledger postings and statement lines are still dated in UTC, and stay deferred |
| Summaries attached to scheduled reports; platform-admin scheduled reports | No, stay deferred |

**Permission keys** (`apps/reporting_analytics/permissions.py`):

| Key | Default roles |
| --- | ------------- |
| `reports.report.run`, `reports.dashboard.view` | all staff roles |
| `reports.report.export` | school_owner, school_admin, principal, accountant, hr_staff |
| `reports.saved-report.view` / `.create` / `.update` / `.delete` | all staff roles |
| `reports.report-schedule.view` (new) / `.create` / `.update` / `.delete` | school_admin, school_owner, accountant, principal |
| `reports.report-schedule.oversee` (new) | school_owner, school_admin |
| `reports.nl-query.query` | all staff roles |
| `reports.parent-engagement.view` / `.export` (new) | school_owner, school_admin, principal, vice_principal |

Each key is registered in the PR that adds its first route, never earlier (L55): `report.*` in A, `saved-report.*` and `report-schedule.*` in C, `dashboard.view` and `parent-engagement.*` in D, `nl-query.query` in E.

**(you decide)** Librarians, admission staff and exam staff keep exporting from their own modules' screens; §4 does not give them `reports.report.export`.

## Alternatives considered (why not)

| Alternative | Why not |
| ----------- | ------- |
| `reporting_analytics` imports each module's report functions | Breaks ADR-0013, and every new module would need a change here. |
| One SQL or metrics layer over all tables | Repeats each module's scope rules. One mistake leaks data. |
| Call the modules' existing report endpoints over HTTP | Seven filter styles and several over-limit behaviours, and a job has no request. |
| Rewrite all builders to one signature | Nine working, tested builders change for no user benefit, and two are on open branches. |
| Build once under the owner's access and send to everyone | Leaks rows (decision 4). |
| Share one file between recipients with the same scope | Some builders also depend on who asks (approver eligibility, class teacher). Revisit if builds are slow. |
| One beat entry per schedule | Beat's schedule is static code; schools edit theirs. |
| `BackgroundJob` plus an idempotency key for scheduled runs | See decision 12. |
| One task per run, building every recipient's file in turn | A run of 50 slow builds outlives its lease, and one failure affects the rest. |
| Mark a delivery done before building | A crash would lose the report with no retry. |
| Column names as free text from the server | Urdu users would see English, and nothing would fail when a translation is missing. |

## Global Constraints

- Every endpoint declares a `reports.*` key and `required_feature = "module.reports"`. Source keys and source flags are checked by `assert_can_run`.
- `assert_can_run` order: user active and in this school → not a student or guardian → `module.reports` and every source flag on → `reports.*` key → every source key.
- A disabled source module hides its reports from the list, the AI prompt and the tiles. A direct call returns 403 `module_disabled`; a missing key returns 403 `permission_denied`.
- No file in `apps/reporting_analytics` imports another app's report code or business tables. It may call `school_organization` services for terms and sessions.
- All new tables get `rls_operations(...)`. Every route has a case in `tests/test_cross_tenant.py`: 404 across schools.
- Every "today" comes from `Tenant.local_date()` or the school's zone (L158).
- Every limit that counts rows and then inserts takes `advisory_xact_lock(REPORT_LIMITS, tenant_id)` first (L180).
- Role ids, for recipients and for sharing, follow the rule in `staff/services/invite.py` `_grantable_roles`: this school's or a default role, never a platform, student or guardian role. Roles have no RLS.
- Limits are named settings or constants (ADR-0014).
- Nobody can read another person's private saved report, schedule, export or delivery: 404.
- Every export and download writes an audit row with the report key, filters and row count.
- Shared files change additively. Before opening each PR: rebase on `origin/main`, regenerate the contract, renumber migrations, and re-check the next free ADR and lesson numbers on `main` and all open branches. On 2026-12-26 the next free ones were ADR-0053, L222 (inventory has L200 to L216, transport L250 to L261) and advisory-lock number 8 (transport takes 7).
- Docs change in the PR that changes behaviour: `reporting-analytics.md`, `tenancy.md`, `project-status.md`, `deferred-work.md`, and the source module's doc when its behaviour changes.
- PR body: ELI5, `--assignee @me`, `needs review` plus an existing change-type label, and for each test `test_x fails when <file:line> <change> — verified / not run`.

## Review Focus

1. **A recipient has less access than the owner.** Expected: they get only rows their own role shows, or no file. Tests: `test_campus_recipient_gets_only_their_campus_rows`, `test_recipient_without_export_key_gets_link_and_no_file` (C3).
2. **The sweep or worker runs twice, or dies halfway.** Expected: each person gets one notice, and nobody is missed. Tests: `test_two_workers_deliver_once`, `test_crashed_delivery_is_retried`, `test_stale_worker_cannot_finish_a_reclaimed_delivery` (C3).
3. **The clocks change, or a month has no 31st.** Expected: 07:00 stays 07:00 local, and "the 31st" uses the last day. Tests: `test_daily_time_survives_dst_change`, `test_day_31_uses_last_day_of_short_month` (C2).
4. **A saved report no longer fits its definition**: a filter was removed, or its exam was deleted. Expected: a clear 422 naming the filter, never an unfiltered report. Tests: `test_saved_config_with_unknown_filter_is_refused`, `test_saved_config_with_deleted_exam_is_refused` (C1).
5. **An empty report is run or exported.** Expected: columns and "no rows", not an error. Test: `test_empty_report_still_returns_columns` (A2).

---

## PR A: `feat/reporting-catalog`

### Task A0: Coordinate (no code)

- [ ] Fetch, confirm `origin/main`, create the worktree, run `pnpm install` and `uv sync`.
- [ ] Message the inventory-assets and transport sessions: the ADR number, the `report_catalog.py` interface below, that PR I adds their adapters after they merge, and that this stack leaves `core/exports/tabular.py` alone. Record the answers here.

### Task A1: Registry and access check

**Files:** create `apps/api/core/reports/{__init__,apps,registry,options,access,types}.py` with `tests/`; add `core.reports` to `CORE_APPS`.

**Interfaces — Produces** (frozen dataclasses in `types.py`):

| Type | Fields |
| ---- | ------ |
| `Column` | `key: str`, `kind: Literal["text","date","datetime","integer","decimal","money","percent","enum","user"]` |
| `FilterSpec` | `name: str`, `kind: Literal["reference","enum","date","decimal"]`, `required: bool = False`, `choices: tuple[str, ...] = ()`, `options: str \| None = None` (a key in `options.py`) |
| `ChartSpec` | `kind: Literal["bar","line"]`, `x: str`, `series: tuple[str, ...]` |
| `ReportDefinition` | `key`, `title`, `description`, `features: tuple[str, ...]`, `view_key`, `export_key`, `also_keys: tuple[str, ...] = ()`, `filters: tuple[FilterSpec, ...]`, `period: Literal["range","as_of","none"]`, `max_days: int = 366`, `columns: tuple[Column, ...]`, `formats: tuple[str, ...] = ("csv", "xlsx", "pdf")`, `chart: ChartSpec \| None = None`, `compare_on: str \| None = None`, `build: Callable[[ReportContext], ReportRows]` |
| `ReportContext` | `user: User`, `tenant: Tenant`, `mode: Literal["view","export"]`, `view_key: str`, `export_key: str`, `filters: Mapping[str, Any]` (parsed; includes `start_date`/`end_date` or `as_of`), `limit: int \| None` |
| `ReportRows` | `rows: list[dict[str, Any]]`, `totals: dict[str, Any] \| None = None` |

- `registry.register(definition)`, `.get(key)`, `.all()`; `load_module_reports()` imports every app's `report_catalog`.
- `options.register(name, fn)` where `fn(*, user, permission, search: str, limit: int) -> list[Option(id, label)]`. `school_organization` provides campus, class, section and session. HR provides department, designation and leave type; exams provides exam; admissions provides campaign; library provides category; attendance provides lesson period. Each returns only what `permission` reaches.
- `assert_can_run(*, user, tenant_id, definition, mode: Literal["view","export"]) -> None` raises `ModuleDisabled` / `PermissionDenied`.
- `options.resolve(name, *, user, permission, id) -> Option | None`: None for an unknown, out-of-scope or other-school id alike. An export resolves each reference under every key its adapter uses.
- `runnable(user, tenant_id) -> list[ReportDefinition]`.

**Rules:** `assert_can_run` compares sets (`required <= effective_permission_keys(user)`), because `test_every_inline_permission_key_can_be_read` rejects an attribute used with `in`. Keys match `^[a-z-]+\.[a-z-]+$`. A kind whose columns depend on a filter is split into several definitions. Column names are plain (`admission_number`, not `student__admission_number`).

- [ ] Tests: `test_duplicate_key_refused`, `test_every_definition_names_registered_permissions_and_features`, `test_missing_any_source_key_is_refused` (view, export and each `also` key), `test_reports_key_alone_grants_nothing`, `test_source_key_alone_grants_nothing`, `test_module_off_hides_report_and_refuses_direct_run`, `test_student_with_result_key_is_refused`, `test_inactive_user_is_refused`.
- [ ] Implement. Write the ADR (decisions 1–5, 12, 13). Read CI.

### Task A2: Catalog and run API

**Files:** create `apps/api/apps/reporting_analytics/{__init__,apps,features,permissions,views,urls}.py`, `catalog/{serializers,viewset,urls,periods,engine}.py`, `tests/{base,factories,test_cross_tenant}.py`; modify `config/api_v1.py` and `MODULE_APPS`.

**Interfaces — Produces:**
- `GET /reports`, `GET /reports/{key}`, `GET /reports/{key}/filter-options?filter=&search=`, `POST /reports/{key}:run` with `{filters, period, compare}`. `{key}` uses a dotted-key path converter.
- `resolve_period(period: dict, *, on: date, tenant) -> tuple[date, date]`. Names: `today`, `yesterday`, `last_7_days`, `last_30_days`, `this_month`, `last_month`, `this_term`, `last_term`, `this_session`, `custom`. No matching term gives 422 `no_matching_term`. An `as_of` report takes only `today`, `yesterday` or a fixed date.
- `run_report(*, definition, user, tenant, config, on: date, mode, limit) -> ReportRun(columns, rows, totals, filters, comparison, truncated)`. Used by runs, exports, deliveries and AI.
- `parse_config(definition, config, *, user, mode) -> ReportConfig`: refuses unknown filters, bad choices, missing required filters, ranges over `max_days`, and any reference `options.resolve` cannot find. The 422 names the filter and is the same for a deleted, out-of-scope or other-school id.
- `compare` is `previous_period` or `previous_year`, allowed only when the definition sets `compare_on`. It runs the report a second time and returns `comparison: {start_date, end_date, rows, totals}`.

**Rules:** `ROW_LIMIT = 1000`; the engine asks for 1,001 and follows decision 14. If either compared period is cut off, both lose their totals. `user` columns become first and last name in one query on `core.rbac.User`; never `get_full_name()`, which falls back to the email address. Column keys and report keys are enums in the OpenAPI schema, so the dashboard's typecheck fails when a translation is missing.

- [ ] Tests: `test_list_shows_only_runnable_reports`, `test_unknown_filter_refused`, `test_range_over_limit_refused`, `test_over_row_limit_is_marked_truncated_without_totals`, `test_unknown_out_of_scope_and_other_school_filter_ids_get_same_422`, `test_user_without_a_name_shows_no_email`, `test_empty_report_still_returns_columns`, `test_this_month_uses_school_timezone`, `test_last_term_resolves_previous_term`, `test_no_term_returns_422`, `test_compare_previous_year_returns_both_periods`, `test_filter_options_limited_to_callers_campus`, `test_existing_finance_summary_route_still_resolves`, `test_run_with_bearer_token_binds_tenant`.
- [ ] Implement, regenerate the contract. Read CI.

### Task A3: Library and fees reports

**Files:** create `apps/library/report_catalog.py`, `apps/fees_finance/report_catalog.py`; modify `apps/fees_finance/{reports,services}.py`.

Periods and filters, used by every adapter table. "range" sends start and end dates, "as of" one date, "none" no date.

| Definition | Period | Filters |
| ---------- | ------ | ------- |
| `library.circulation` | range | campus, category, class, member type |
| `library.overdue` | none: always the school's current date, since past dates would miss books returned since | campus, category, class, member type |
| `library.utilization` | range | campus, category, `view` (which titles are listed) |
| `library.stock-audit` | range | campus, category |
| `fees.collection-by-day`, `-by-method`, `-by-cashier` | range | campus, session, class |
| `fees.outstanding-aging` | as of (sent as `date_to`) | campus, session, class |
| `fees.grant-register` | none | campus, session, class |
| `fees.budget-variance` | as of (sent as `date_to`) | none |
| `fees.expense-register` | range | campus |
| `fees.income-vs-expense`, `.trial-balance` | range | none |

- **Library:** uses `Report.build` and `Report.shown`; `ReportScope.keys` is `(view_key,)` for a run and `(view_key, export_key)` for an export. `ReportFilters.as_of` is the school's current date. Rows are limited in the adapter and nested totals flattened. `overdue` uses the `library.fine-report.*` keys. `formats` is CSV and XLSX only.
- **Fees:** `collection` is one source kind, split because its columns change; `by-method` allows comparison. Rows go through `serialize_report_rows`.

`_confirmed_in_period` and the day grouping gain `tz: ZoneInfo`. All three callers pass it: the report, `collection_totals`, and the AI fee summary, so the summary and the report still agree. This also corrects the existing fees report.

- [ ] Tests, in one shared mixin `CatalogParityTests` that every adapter task reuses: `test_rows_match_source_endpoint_for_all_scope`, `test_rows_match_source_endpoint_for_campus_scope`, `test_export_rows_match_source_export` (view on one campus, export on all, and the reverse), `test_declared_columns_match_row_keys`, `test_constant_number_of_queries`.
- [ ] Tests, own: `test_payment_at_0200_karachi_counts_on_that_local_day`, `test_ai_summary_total_equals_report_total_near_midnight`, `test_cashier_shows_name_not_id`, `test_accountant_sees_overdue_but_not_circulation`.
- [ ] Implement, update `fees-finance.md`, use the school's date in `features/fees/reports/use-report-form.ts`, replace the UTC entry in `deferred-work.md` with one for ledger postings. Read CI.

## PR B: `feat/reporting-sources`

### Task B1: Attendance, exams, admissions, HR and certificates

**Files:** create `report_catalog.py` in each app, plus one in `apps/school_organization` for options; modify `apps/attendance/reports.py`.

| Definition | Period | Filters | Notes |
| ---------- | ------ | ------- | ----- |
| `attendance.daily-register` | as of (sent as both dates) | section, lesson period | |
| `attendance.student-summary`, `.student-late-arrivals` | range | section | |
| `attendance.defaulters` | range | section, threshold | |
| `attendance.staff-punctuality`, `.leave` | range | none | |
| `attendance.class-summary` (new) | range | campus, class | allows comparison |
| `exams.result-register`, `.pass-fail-analysis`, `.subject-performance`, `.marks-entry-status`, `.grade-distribution` | none | exam (required) | |
| `exams.question-bank-usage` | none | none | |
| `admissions.funnel`, `.campaign-performance` | range | campaign, session, campus, class, source | `funnel` allows comparison |
| `admissions.lead-pipeline`, `.application-register` | range | the same, plus stage | `application-register` sets `also_keys=("admissions.application.view",)` |
| `admissions.interview-outcomes` | range | campaign, session, campus, class | |
| `admissions.waitlist` | none | campaign, session, campus, class | |
| `hr.leave-balance`, `.leave-register` | range | campus, department, designation, leave type | |
| `hr.absence-calendar`, `.absence-by-week` | range | campus, department, designation, leave type | the source's `view` picks day or week |
| `hr.attendance-exceptions` | range | campus, department, designation | |
| `hr.lop` | range, 62 days | campus, department, designation, leave type | |
| `certificates.issuance` | range | certificate type, class, section | the source's `issued_by` filter is left out: it needs a people picker |
| `certificates.pending-ageing` | none | none | uses the `certificates.certificate.approve` key |
| `certificates.revocations`, `.template-usage` | range | none | view and export are the same key, as in the module |

Admissions gets the school's timezone. HR needs both `module.hr` and `module.attendance`, and its rows go through `tabular_rows`. Definitions copy the limits each module's serializer applies, since the adapter bypasses it.

`class-summary` is new: `class_summary(queryset, *, start_date, end_date, limit=None)` over the existing `derived_days`. It returns `class_id, class_name, present_days, absent_days, late_days, attendance_rate`, and allows comparison. No current report can answer §5's "compare Grade 5 attendance" example.

- [ ] Tests: `CatalogParityTests` for each module, plus `test_class_teacher_sees_only_their_sections` (assigned), `test_staff_punctuality_shows_own_direct_reports_only`, `test_pending_ageing_follows_approver_rights`, `test_application_register_hidden_without_application_key`, `test_hr_reports_hidden_when_attendance_is_off`, `test_exam_options_work_without_exam_view_key`, `test_class_summary_matches_seeded_days`, `test_class_summary_in_period_mode`.
- [ ] Implement. Read CI.

### Task B2: Exports

**Files:** create `apps/reporting_analytics/{uploads,tasks}.py`, `exports/{serializers,viewset,urls,services}.py`.

**Interfaces — Produces:**
- `POST /reports/{key}:export` with `{filters, period, format}` → 202 + job (`reports.export`). `POST /report-exports/{job_id}:download` → signed link.
- `queue_export(...)`, `build_file(run: ReportRun, *, definition, fmt) -> tuple[bytes, str, str]` on `core.exports.tabular.render`. Deliveries reuse it.
- File purpose `reports.export`, `module_gated=True`.

**Rules:** the resolved dates are frozen in the job payload. The job uses `claim_queued_job` and calls `assert_can_run` again. The download is for the requester only and checks access again. Accepts `Idempotency-Key`. `apps.reporting_analytics.tasks.*` is routed to the `bulk` queue. Unfinished exports from the last hour count against the limits (3 per person, 10 per school; 429 `too_many_exports`).

- [ ] Tests: `test_export_needs_both_export_keys`, `test_key_removed_before_job_runs_fails_the_job`, `test_download_refused_after_access_is_lost`, `test_other_users_export_is_404`, `test_job_delivered_twice_builds_one_file`, `test_two_simultaneous_exports_cannot_pass_the_limit` (two connections), `test_fourth_unfinished_export_is_429`, `test_stale_job_does_not_block_exports`, `test_export_is_audited_with_row_count`, `test_pdf_over_2000_rows_fails_with_clear_message`.
- [ ] Implement, regenerate the contract. Read CI.

## PR C: `feat/reporting-schedules`

### Task C1: Saved reports

**Files:** create `models.py`, `migrations/0001_saved_reports.py`, `saved_reports/{serializers,viewset,urls,services,filters}.py`.

**Interfaces — Produces** `GET/POST /saved-reports`, `GET/PATCH/DELETE /saved-reports/{id}`, `POST /saved-reports/{id}:copy`, `POST /saved-reports/{id}:run`. Columns as in the entity doc.

**Rules:**
- The list holds your own plus those shared with the school or one of your roles, **and** only reports you can run now.
- Sharing needs the sharer to pass `assert_can_run` at that moment. Every run checks the viewer.
- Only the owner edits or deletes; anyone else gets 404. Deleting one with a live schedule returns 409.
- `config` goes through `parse_config` on save and again on run.

- [ ] Tests: `test_shared_report_runs_with_viewers_rows_not_owners`, `test_shared_report_hidden_from_viewer_without_source_key`, `test_viewer_who_loses_key_gets_403_on_run`, `test_cannot_share_without_source_key`, `test_role_shared_visible_only_to_that_role`, `test_private_report_is_404_to_others`, `test_name_unique_per_owner`, `test_saved_config_with_unknown_filter_is_refused`, `test_saved_config_with_deleted_exam_is_refused`, `test_shared_report_with_a_campus_the_viewer_cannot_reach_is_refused`, `test_cannot_share_with_another_schools_role`, `test_delete_with_schedule_returns_409`.
- [ ] Implement, regenerate the contract. Read CI.

### Task C2: Schedules

**Files:** create `migrations/0002_schedules.py`, `schedules/{serializers,viewset,urls,services,occurrences,recipients}.py`.

**Tables:**

| Table | Columns beyond the standard ones |
| ----- | -------------------------------- |
| `report_schedules` | As in the entity doc, plus `timezone` (used for the current `next_run_at`) and `paused_reason` (`by_user`, `owner_inactive`, `owner_lost_access`). `recipients` is `{"user_ids": [], "role_ids": []}`. |
| `report_schedule_runs` | `schedule_id`, `scheduled_for`, `local_date`, `status` (`running`, `succeeded`, `failed`, `skipped`), `reason`. Unique (tenant, schedule, local_date), which enforces decision 19. |
| `report_deliveries` | `run_id`, `user_id`, `status` (`pending`, `delivered`, `skipped`, `failed`), `reason`, `attempts`, `next_attempt_at`, `file_id` (null), `report_key`, `config` (dates resolved), `delivered_at`. Unique (tenant, run, user). |

**Interfaces — Produces:**
- `GET/POST /report-schedules`, `GET/PATCH/DELETE /report-schedules/{id}`, `:pause`, `:resume`, `GET /report-schedules/{id}/runs`, `GET /report-schedules/recipient-options?search=` (staff accounts and roles; no student or guardian).
- `next_occurrence(schedule, *, after: datetime, zone: ZoneInfo) -> datetime | None`. `term_end` uses the term's last day and returns None when no later term exists. A time the clocks skip moves forward by the skipped amount; a time that happens twice uses the first. Create, edit, `:resume` and the timezone recalculation all skip a local date that already has a run.
- `resolve_recipients(schedule) -> list[User]`: active staff filtered by `User.tenant_id`, each person once.

**Rules:** people see and change only their own schedules; school_owner and school_admin see and can pause all. Creating needs the owner's export access and a format the report offers. `:resume` re-checks access and moves to the next future time.

- [ ] Tests: `test_daily_time_survives_dst_change`, `test_skipped_0230_moves_forward`, `test_repeated_0230_runs_once`, `test_day_31_uses_last_day_of_short_month`, `test_time_edit_after_delivery_starts_next_day`, `test_other_school_and_platform_roles_refused`, `test_simultaneous_creates_cannot_pass_20_schedules`, `test_term_end_without_future_term_waits`, `test_timezone_change_moves_next_run`, `test_student_or_other_school_recipient_refused`, `test_time_off_the_quarter_hour_refused`, `test_more_than_50_recipients_refused`, `test_resume_without_access_refused`, `test_cannot_schedule_someone_elses_report`, `test_pdf_schedule_for_library_report_refused`.
- [ ] Implement, regenerate the contract. Read CI.

### Task C3: Sweep and delivery

**Files:** extend `tasks.py`; create `schedules/delivery.py`, `notifications.py`, `deliveries/{serializers,viewset,urls}.py`; modify `CELERY_BEAT_SCHEDULE`.

**Interfaces — Produces:** `sweep_report_schedules()` every 15 minutes with `expires`; `deliver_report(tenant_id, delivery_id)`, with a 20-minute `time_limit`; `prune_report_files()` daily; `GET /report-deliveries/{id}` and `:download` for the recipient only.

**How a report is delivered once:**
1. The sweep takes each due schedule in **its own transaction**, so one bad schedule cannot block the others. It locks the row (`skip_locked`) and checks the owner's access, pausing if it is lost. It then inserts one run for the latest due time, inserts one pending delivery per recipient and queues them on commit.
   - The run insert ignores a conflict on the local date, and `next_run_at` **always** moves forward, so a clash cannot jam the schedule.
   - Some runs are created already closed: `skipped` when the source module is off or there are no recipients; `failed` when there are over 50 recipients or the owner's own filters no longer pass `parse_config`.
2. The sweep also queues every pending delivery whose `next_attempt_at` has passed. This covers retries and crashed workers. One with 3 attempts used is finished as `failed` through step 7.
3. The worker claims a delivery with one conditional update (`pending`, `next_attempt_at <= now`, `attempts < 3`) that adds an attempt and sets `next_attempt_at` 30 minutes ahead, longer than the task's 20-minute limit. The attempt number identifies the claim.
4. It checks the recipient's access, then builds the file and calls `create_ready_file`, all before taking any lock.
5. In one transaction it locks the delivery and re-checks that it is still pending with the same attempt number. It then attaches the file, marks it delivered and calls `notify()`. If the check or the transaction fails, it deletes the file row and its stored object.
6. A temporary error waits 5, then 30 minutes. A PDF over 2,000 rows is `failed` at once with its reason. Lost access is `skipped`, and so is a filter this recipient cannot reach (`filter_out_of_reach`), such as another campus. Other recipients are unaffected.
7. Every final status, the sweep's included, goes through one `finish_delivery()`. In a single transaction it updates the delivery, locks the run, and **only then** counts what is pending. At zero it closes the run: `failed` if any delivery failed, otherwise `succeeded`. The owner gets one notice for a failed run. Step 5 uses the same function inside its transaction.
8. As a safety net, the sweep closes any `running` run with nothing pending.

**Rules:**
- Suspended schools and schools with `module.reports` off are skipped. A source module that is off gives a `skipped` run.
- Term-end schedules and schedules whose school changed timezone get `next_run_at` recalculated in the sweep.
- Notices: `reports.schedule-delivered`, `reports.schedule-failed`, `reports.schedule-paused`, in-app and email. The pause notice goes to the owner if active, otherwise to school_admin users.
- `notify()` hands email to the existing sender, whose own retry rules apply. The once-only promise covers the notice row and the file.
- Files are pruned with the soft-delete-plus-storage-delete pattern in `core/files/tasks.py`. The prune selects `File` rows by purpose and age, so it also removes files no job or delivery points to.
- A crash between the upload and the `File` insert inside `create_ready_file` can leave a stored object with no row. Every existing export has this gap; it is recorded in `deferred-work.md`, not fixed here.
- The comment in `settings/base.py` that recommends `django-celery-beat` is corrected.

- [ ] Tests (`TransactionTestCase` with two threads where marked ‡): `test_two_sweeps_create_one_run` ‡, `test_two_workers_deliver_once` ‡, `test_crashed_delivery_is_retried`, `test_stale_worker_cannot_finish_a_reclaimed_delivery`, `test_crash_on_third_attempt_closes_run_and_tells_owner`, `test_role_with_nobody_in_it_gives_skipped_run`, `test_due_time_on_a_delivered_date_advances_without_a_second_run`, `test_recipient_outside_the_campus_filter_is_skipped_not_failed`, `test_owner_with_broken_filter_fails_run`, `test_one_failed_recipient_does_not_stop_others`, `test_pdf_too_large_fails_without_retry`, `test_last_two_deliveries_close_run_once` ‡, `test_one_bad_schedule_does_not_stop_others`, `test_role_grown_past_50_fails_with_reason`, `test_losing_worker_deletes_its_file`, `test_file_without_a_delivery_is_pruned`, `test_owner_without_source_key_pauses_schedule`, `test_owner_without_reports_key_pauses_schedule`, `test_deactivated_owner_pauses_and_tells_school_admin`, `test_campus_recipient_gets_only_their_campus_rows`, `test_assigned_recipient_gets_only_their_sections`, `test_recipient_without_export_key_gets_link_and_no_file`, `test_recipient_without_view_key_is_skipped_with_reason`, `test_download_refused_after_recipient_loses_key`, `test_module_off_skips_then_resumes`, `test_outage_delivers_only_latest_time`, `test_period_uses_due_time_not_run_time`, `test_failed_run_notifies_owner_once`, `test_recipient_without_export_key_sees_first_1000_rows`, `test_one_school_failing_does_not_stop_others`, `test_files_older_than_30_days_are_deleted`.
- [ ] Implement. Amend `tenancy.md` and module doc §7.1, §11, §12, §16. Close the scheduled-export and beat entries in `deferred-work.md`. Read CI.

## PR D: `feat/reporting-tiles`

### Task D1: Home-page figures

**Files:** create `core/reports/tiles.py`, `apps/reporting_analytics/dashboards/…`; register tiles in each module's `report_catalog.py`.

**Interfaces — Produces:** `TileDefinition(key, title, features, view_key, report_key, value: Callable[[TileContext], TileValue])`; `GET /dashboards/home` returns the tiles the caller may see, in their role's order; `GET /dashboards/home/tiles/{key}` returns one value, so a slow tile does not hold up the rest.

| Tile | Value | Opens |
| ---- | ----- | ----- |
| `attendance.today` | Absence rate today, and registers still unmarked | `attendance.class-summary` |
| `fees.collected-this-month` | Sum of payments | `fees.collection-by-day` |
| `fees.outstanding` | Open balance | `fees.outstanding-aging` |
| `admissions.open-applications` | Count | `admissions.funnel` |
| `hr.on-leave-today` | Count | `hr.absence-calendar` |
| `library.overdue` | Count | `library.overdue` |
| `certificates.pending` | Count | `certificates.pending-ageing` |

**(you decide)** One endpoint with a per-role order replaces §16's `/dashboards/{role-or-key}`: a person with two roles would otherwise have two home pages. Tiles follow the same access check as reports. Attendance gains `register_progress(*, user, permission, on_date) -> RegisterProgress(marked, expected)`, covering daily and period mode.

- [ ] Tests: `test_tile_hidden_without_source_key`, `test_tile_hidden_when_module_off`, `test_campus_principal_sees_own_campus_figure`, `test_attendance_today_uses_school_date`, `test_unmarked_registers_exclude_holidays`, `test_period_mode_counts_lessons`, `test_tile_value_equals_its_report_total`.
- [ ] Implement, regenerate the contract. Read CI.

### Task D2: Parent-engagement report

**Files:** create `apps/parent_portal/report_catalog.py` and `apps/parent_portal/engagement.py`; add read functions to `communication` and `student_management` services.

`engagement.parent-engagement`, one row per class: guardians with portal access, guardians who have signed in, signed in within the last 30 days, notices sent, notices read, read rate. Filters: campus, class, period. The period applies to notices; sign-in figures are as of today, because only the last sign-in is stored. They count from this release, and the column names and description say so.

- [ ] Save the sign-in time: nothing writes `last_login` today, because `LoginSerializer.validate` replaces the library's version. Call `update_last_login` in `issue_token_pair`, which both the password and the second-factor sign-in use. A token refresh does not count as a sign-in.
- [ ] Tests: `test_guardian_of_two_classes_counts_once_in_each`, `test_guardian_without_access_not_counted`, `test_read_rate_matches_seeded_reads`, `test_campus_scope_limits_classes`, `test_password_login_updates_last_login`, `test_mfa_login_updates_last_login`, `test_refresh_does_not_update_last_login`.
- [ ] Implement, update `parent-portal.md` §13. Read CI.

## PR E: `feat/reporting-ai`

### Task E1: AI-RPT-01, plain-language questions

**Files:** create `apps/reporting_analytics/ai.py`, `prompts/report_question.txt`, `ask/{serializers,viewset,urls}.py`, eval suite. Follow `apps/library/ai.py` and `BookTitleAskViewSet` (`non_atomic_requests`, reads in `tenant_atomic`, `AIRequestThrottle`).

**Interfaces — Produces:** `POST /reports:query` with `{question}` → `{resolved: {report_key, filters, period, compare} | null, result: ReportRun | null, suggestions: [report_key]}`, behind the flag `ai.report_question`.

**Rules:**
- The prompt holds only reports this caller can run, their filters and choices, period names, and the names of campuses, classes, sessions and exams the caller can see. Never people, rows or figures.
- The model returns JSON only. `parse_config` checks it, then `run_report` runs it as a normal run would.
- Unknown report, low confidence, provider down or budget spent → nothing runs, and up to three allowed reports are suggested. **(you decide)** It never guesses and runs.
- A required filter the question did not name returns the report with that filter empty, for the user to fill in.
- An audit row records the report and filters, not the question's text.

- [ ] Tests: `test_prompt_lists_only_runnable_reports`, `test_prompt_contains_no_people`, `test_model_naming_forbidden_report_is_ignored`, `test_unknown_filter_from_model_is_dropped_not_run_unfiltered`, `test_same_rows_as_manual_run`, `test_low_confidence_returns_suggestions_only`, `test_provider_down_returns_suggestions`, `test_flag_off_returns_403_before_any_read`, `test_ask_with_bearer_token_binds_tenant` (`TransactionTestCase`), `test_injected_instruction_in_question_changes_nothing`.
- [ ] Implement and update `ai-features.md`. The first eval baseline needs the `ai-evals:write-baseline` label from you (ADR-0035). Read CI.

## PRs F–H: dashboard

Common: services in `src/services/modules/reporting/<resource>/`, screens in `src/features/reporting/` with `reporting-sections.ts`, routes in `app/(app)/reports/`, one "Reports" group in `menu-config.ts`, text in `en.json` and `ur.json` under the namespace **`reporting`** (`reports` is taken), list state in the URL, theme tokens only. Each screen has Jest tests and a mocked Playwright spec, including phone width and a role without the key.

### Task F1: Catalog and runner (`feat/reporting-dashboard-catalog`)

- [ ] Catalog page grouped by area with search. Runner page: a filter form built from the report's definition, table, chart, comparison and export.
- [ ] Reuse `ReportGrid`, `ReportExportButtons`, `ReportExportsProvider`, `FilterSelect`, `DateRangeInputs`, and `ChartContainer` from `packages/ui`. Add `PeriodPicker` and `ReportFilterForm`.
- [ ] Column and report titles are a `Record` over the generated enum types, so a missing translation fails the typecheck.
- [ ] Tests: `test filter form shows only the report's filters`, `test required exam blocks run`, `test cut-off list says so and offers export only to those who may export`, `test export hidden without export key`, `test export keeps its own file name after switching report`, `test empty report shows columns`, `test comparison draws two series`, `test module disabled shows a message`.

### Task G1: Saved reports and schedules (`feat/reporting-dashboard-schedules`)

- [ ] Save dialog with sharing; saved list; schedule form (frequency, time with the school's timezone shown, format, people and roles); schedule list with last result, paused reason, pause and resume; run history with each recipient's result; the page a delivery notice opens.
- [ ] Tests: `test sharing warns that viewers see their own rows`, `test paused schedule shows why`, `test skipped recipients are listed with a reason`, `test delivery without a file opens the report on screen`, `test double submit creates one schedule`, `test copying a shared report allows scheduling it`.

### Task H1: Home page, question box, live journey (`feat/reporting-dashboard-home`)

- [ ] Add a "Today" row of `StatCard` tiles above the current widgets, each linking to its report. **(you decide)** The sample widgets and the date picker that does nothing stay; replacing them is a separate design choice.
- [ ] An "Ask" panel on the catalog page showing the report and filters it chose, all editable, following `ask-panel.tsx`.
- [ ] Live specs: `reporting-journey.spec.ts` (run → save → share → schedule) and `/reports`, saved-report and delivery rows in `tenant-isolation.spec.ts`.
- [ ] Tests: `test tile hidden when not returned`, `test one failing tile leaves others visible`, `test ask shows chosen filters`, `test ask with no match lists suggestions`.
- [ ] Set the module to complete in `project-status.md`, and correct its library and hr-leave rows. Run `qa-readiness` and attach its report.

## PR I: `feat/reporting-inventory-transport`

**Starts only after both open stacks are on `main`.** Re-read their report code first; it may have changed.

- [ ] `apps/inventory_assets/report_catalog.py`: `asset-register`, `stock-valuation` (`as_of`), `stock-consumption`, `procurement`, `procurement-spend`, `audit-variance`, `maintenance-cost`. Totals come from `report_totals`. The timezone is passed. Its "not in the future" rule for `as_of` sits in the view, so the adapter repeats it.
- [ ] `apps/transport/report_catalog.py`: `fleet-register`, `route-utilization` (`as_of` maps to `on`), `maintenance-cost`, `billing-reconciliation`. Accountants have view only.
- [ ] Tiles: `inventory.low-stock`, `transport.maintenance-due`. Add the new column and report translations.
- [ ] Tests: `CatalogParityTests` for both, `test_future_valuation_date_refused`, `test_accountant_can_run_but_not_export_transport`. Read CI.

---

## Out of scope (recorded in `deferred-work.md`)

AI-RPT-02, AI-RPT-03, per-user tile layout, report builder, read replica, email attachments, external (non-staff) recipients, sharing one build between recipients, translated values inside enum columns, translated headers in exported files, webhooks for `report.schedule.*` (the repo has no event bus), removing the modules' own report screens, message response times, meeting rates.

## Risks

| Risk | Handling |
| ---- | -------- |
| An adapter shows more rows than its source screen | `CatalogParityTests` compares both for each scope |
| 50 slow builds fill the `bulk` queue | Limits in decision 11; one task per recipient with a 20-minute limit; build time is logged |
| Two stacks change the same shared files | Additive edits; rebase and regenerate before each PR |
| Inventory or transport changes its report code before merging | PR I starts from `main` and re-reads it |
| About 200 new translated strings | Missing ones fail the typecheck; Urdu needs a native reader's review, recorded as deferred |

## Verification

- Each PR: CI green, a `change-reviewer` pass, every review thread answered.
- Source-permission rule: A1, B2, C1 and C3 test it for run, export, share and schedule; the parity tests cover `all`, `campus`, `assigned` and `own` rows.
- Delivery once: the two-thread tests in C3 run against real PostgreSQL in the API job.
- Whole flow: the live journey in H1, plus an `e2e-live` run started by hand on PR H.

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-26 (two passes)
- **Verdict:** REVISE
- **Findings addressed:** First pass, 17 findings: delivery is now one task per recipient with its own retries; each adapter applies its module's own keys; filters are checked against the person asking; role ids are checked against the school; all three fees callers use the school's timezone; limits take a lock. Second pass, 10 findings, all written in: how a run closes, runs with no recipients, date clashes, filters a recipient cannot reach, and the exact library and certificates filters. The reviewer said it would approve once N1 to N6 were written in as described; it has not re-read the final text.
- **Unresolved:** `create_ready_file` can leave a stored object with no row after a crash. All existing exports share this gap, so it is deferred.
