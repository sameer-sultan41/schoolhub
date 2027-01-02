# Module: Reporting & Analytics

> **Agent Context** — Load this block first.
> **Summary:** Configurable reports and dashboards across every operational area (scope §18): student performance, attendance (student/teacher/staff), admissions, finance/fees, payroll, expenses, academic results, library, transport, inventory, parent engagement. Supports filters, charts, exports, scheduled reports, role-based visibility, and natural-language dashboard queries (`AI-RPT-01`). Owns almost no data — it reads other modules' entities under their permissions.
> **Co-load with:** `../02-architecture/auth-and-rbac.md` · `../02-architecture/api-architecture.md` · `../05-database/entities/tenancy.md`
> **Owns entities:** `saved_reports`, `report_schedules`, `report_schedule_runs`, `report_deliveries` *(defined in [`../05-database/entities/tenancy.md`](../05-database/entities/tenancy.md))*
> **Depends on modules:** all data-producing modules (examinations, attendance, admissions, fees-finance, hr-leave, library, transport, inventory-assets, parent-portal, communication)

## 1. Purpose

Every module produces operational data; this module turns it into decisions. It provides a catalog of predefined, parameterized reports, role-appropriate dashboards, ad-hoc filtering and export, saved report configurations, and scheduled delivery. It is a **read layer**: it never mutates domain data and defines no domain tables of its own beyond saved configurations and schedules.

Platform-level (cross-tenant) reporting is explicitly *not* here — it aggregates metrics only and lives in [`platform-admin.md`](platform-admin.md) per [`multi-tenancy.md`](../02-architecture/multi-tenancy.md) §8.

## 2. Business Objective

- Replace spreadsheet-based board reporting: principals and owners get live dashboards instead of monthly manual compilation.
- Surface problems early — fee defaults, attendance drops, at-risk students — measurable via time-to-detection.
- A headline AI differentiator: staff ask questions in plain language instead of learning a report builder (`AI-RPT-01`).

## 3. Target Users

| Role | How they use this module |
| ---- | ------------------------ |
| `school_owner` | Whole-school dashboards: finance, admissions funnel, academics |
| `principal` / `vice_principal` | Academic performance, attendance, teacher-attendance dashboards; result analytics |
| `school_admin` | Operational reports across modules; schedules recurring reports |
| `accountant` / `finance_staff` | Fee collection, outstanding, expense, ledger reports |
| `hr_staff` | Payroll, leave, staff-attendance reports |
| `admission_staff` | Funnel and campaign conversion reports |
| `teacher` / `class_teacher` | Own-class performance and attendance views (scope `assigned`) |
| `librarian` / `transport_manager` / `store_keeper` | Their domain reports |

## 4. Permissions

Permissions follow the RBAC model in [`auth-and-rbac.md`](../02-architecture/auth-and-rbac.md). Permission keys use `<module>.<resource>.<action>`. Module-specific verbs declared here: `run`, `query`.

| Permission key | Description | Default roles |
| -------------- | ----------- | ------------- |
| `reports.report.run` | Run reports from the catalog | all staff roles (subject to the source-permission rule below) |
| `reports.report.export` | Export report output (CSV/Excel/PDF) | `school_owner`, `school_admin`, `principal`, `accountant`, `hr_staff` |
| `reports.dashboard.view` | See the figures on the home page | all staff roles (subject to the source-permission rule below) |
| `reports.parent-engagement.view` / `export` | View or export the parent-engagement report; its source keys, besides the two keys above | `school_owner`, `school_admin`, `principal`, `vice_principal` |
| `reports.saved-report.view` / `create` / `update` / `delete` | Manage saved report configurations | any role with `reports.report.run` (own + shared) |
| `reports.report-schedule.view` / `create` / `update` / `delete` | Schedule recurring report delivery (own schedules) | `school_admin`, `school_owner`, `accountant`, `principal` |
| `reports.report-schedule.oversee` | See and pause every schedule of the school, and delete one whose owner can no longer use it | `school_owner`, `school_admin` |
| `reports.nl-query.query` | Natural-language dashboard queries (`AI-RPT-01`) | all staff roles; also needs the school's `ai.report_question` flag |

**Source-permission rule (locked):** every catalog report declares the source-module permission keys it requires (e.g. the fee-collection report requires `fees.invoice.view`). Holding `reports.report.run` alone grants nothing — visibility is the *intersection* of the report permission and the source permissions, and record-level scopes (`own`/`assigned`/`campus`) filter rows exactly as in the source module. Exports are additionally audited (RBAC §4).

## 5. Main Features

1. **Report catalog** — predefined parameterized reports per area (§13), each with declared filters, groupings, columns, and required source permissions.
2. **Dashboards** — per-role dashboard layouts of KPI tiles and charts (enrollment, attendance today, fees collected vs. outstanding, admissions funnel…), filterable by session/term/campus/class.
3. **Filters, charts, exports** — every report supports its whitelisted filters, tabular + chart rendering, and CSV/Excel/PDF export.
4. **Saved reports** — save a report + filter configuration under a name; private, role-shared, or tenant-shared visibility.
5. **Scheduled reports** — deliver a saved report on a schedule (daily/weekly/monthly/term-end, tenant timezone) to chosen recipients via email/in-app, executed as background jobs (api-architecture §2.7).
6. **Natural-language queries** — ask "compare Grade 5 attendance this term vs last term" and get a chart + table (`AI-RPT-01`).

## 6. Sub-features

- **Catalog:** report metadata (area, description, required permissions) discoverable via API; per-tenant hiding of irrelevant reports (module disabled → reports hidden via feature flags).
- **Dashboards:** default layout per role, user-level tile arrangement *(recommendation)*; drill-through from a tile to the underlying report.
- **Exports:** long-running exports return `202` + job; files delivered via tenant-scoped signed URLs; PDF rendering via WeasyPrint.
- **Schedules:** per-schedule format and recipients (users/roles); failure retries and delivery-status visibility; pause/resume.
- **Comparatives:** period-over-period and session-over-session comparisons where the source data supports it.

## 7. Workflows

### 7.1 Run → save → schedule

```mermaid
flowchart TD
    A[User opens report catalog] --> B{Holds report + source permissions?}
    B -- no --> X[Report hidden / 403 on direct call]
    B -- yes --> C[Set filters → run<br/>scoped queryset, RLS underneath]
    C --> D[View table + charts]
    D --> E[Export CSV/Excel/PDF<br/>202 + job if large]
    D --> F[Save as saved_report]
    F --> G[Create report_schedule<br/>frequency · format · recipients]
    G --> H[Sweep every 15 min starts a run<br/>one delivery per recipient]
    H -- owner lost access --> P[Pause → notify owner]
    H --> J[Worker builds the file under<br/>the recipient's own access → notify them]
    J -- temporary error --> I[Retry after 5, then 30 min<br/>→ notify owner on final failure]
```

On the dashboard, `/reports` lists the reports the person can run, by area, with a search. `/reports/{key}` runs one. The report runs by itself once its required filters are set, and again after each change; until then the page names what is missing. The filters, period and comparison are in the address, so a link opens the same report. A link value that cannot be read (a cut-off id, an unknown period) stops the report: the page says so on that field, and nothing runs until the person changes or clears it.

"Save report" on a finished run keeps its filters, period and comparison under a name. `/reports/saved` lists the person's saved reports and those shared with them; each opens the report with its filters filled in. A schedule is made from a row of that list, because it sends one saved report. Someone else's report offers a copy instead, and the copy can be scheduled. `/reports/schedules` lists the schedules, and `/reports/schedules/{id}` shows one with its history. `/reports/deliveries/{id}` is the page a delivery notice opens. The API's notices hold the last two addresses, so they must not change.

### 7.2 Natural-language query (AI-RPT-01)

```mermaid
flowchart TD
    A[User types question] --> B[AI layer maps question to a whitelisted<br/>report/metric definition + filters]
    B --> C{Mappable?}
    C -- no --> D[Clarifying suggestion — never free-form SQL]
    C -- yes --> E[Execute through the same permission-checked<br/>report engine as a manual run]
    E --> F[Chart + table + the applied filters shown<br/>user can correct and re-run]
```

The AI **never generates raw SQL against tenant data**; it selects from the same declared report/metric definitions the user could run manually, so RBAC, record scopes, and RLS hold unchanged (enforcement per RBAC §3 — jobs/AI run with the initiating user's context).

## 8. User Journeys

- **Principal:** Monday dashboard glance → attendance tile shows a dip in Grade 7 → drills into the attendance report filtered to last two weeks → schedules it weekly to the vice principal.
- **Accountant:** month-end → runs fee collection vs. outstanding by class → exports Excel for the owner → saves the configuration as "Month-end collections" with a monthly schedule.
- **Teacher:** opens "My classes" dashboard (scope `assigned`) → views subject-wise result distribution after exams → no access to finance or other classes' data.
- **School owner:** types "how did admissions this campaign compare to last year" → NL query renders the funnel comparison → exports PDF for the board.

## 9. Inputs

- Report run parameters: report key + whitelisted filters (session, term, campus, class/section, date ranges, status enums).
- Saved-report definitions (name, report key, filter config, visibility); schedule definitions (frequency, timezone, format, recipients).
- Natural-language query text (`AI-RPT-01`).
- No domain data is entered here — all domain inputs belong to source modules.

## 10. Outputs

- Rendered report results (tabular JSON + chart series), export files (CSV/Excel/PDF) via signed URLs.
- Scheduled deliveries (a link by email and in-app, never an attachment) with delivery status.
- Events emitted: `report.schedule.delivered`, `report.schedule.failed` (webhooks per api-architecture §2.6). Export actions written to `audit_logs`.

## 11. Validations

- Filters validated against each report's whitelist; date ranges bounded (max range per report) to protect the database.
- Saved report: name unique per owner; visibility ≥ role-shared requires the sharer to hold the report's source permissions at share time, and every viewer is re-checked at run time (no permission laundering through shared reports).
- Schedules: valid frequency, a time on the quarter hour in the school's timezone, at most 20 active ones per school and 50 recipients each. Recipients must be active staff or staff roles of the school, never students or guardians; a schedule is auto-paused when its owner loses the required permissions or is deactivated.
- A scheduled run with more than 50 recipients, or whose filters the owner can no longer use, fails with a reason and sends nothing. A PDF over 2,000 rows fails without a retry.
- A run is synchronous and cut off at 1,000 rows, with `truncated: true` and no totals (§16). Exports always run as a job, at most 3 unfinished ones per person and 10 per school (§20).

## 12. Notifications

| Event | Recipients | Channels | Template ref |
| ----- | ---------- | -------- | ------------ |
| Scheduled report delivered | The recipient | In-app, email | `reports.schedule-delivered` |
| Scheduled run failed, or reached nobody (once per run, final) | Schedule owner while they are active staff and may open their schedules; otherwise the active staff who hold both `reports.report-schedule.oversee` and `.view` | In-app, email | `reports.schedule-failed` |
| Schedule paused by the system | Schedule owner while they are active staff and may open their schedules; otherwise the active staff who hold both `reports.report-schedule.oversee` and `.view` | In-app, email | `reports.schedule-paused` |
| Large export ready (not built) | Requesting user | In-app | `rpt-export-ready` |

Each notice carries a link: `/reports/deliveries/{id}` for a delivery, `/reports/schedules/{id}` for a schedule.

Channels and delivery behavior follow [`notifications.md`](../02-architecture/notifications.md).

## 13. Reports

The catalog itself (initial set; every area from scope §18 — each report lists filters/groupings/exports in its source module doc §13 where applicable):

| Area | Representative reports |
| ---- | ---------------------- |
| Student performance | Result distribution by class/subject, GPA trends, subject-difficulty comparison, at-risk list (see AI features in examinations) |
| Attendance | Student attendance by class/month, absentee list, teacher attendance, staff attendance, late-arrival/early-departure summaries |
| Admissions | Funnel (enquiry→application→interview→admitted), campaign conversion, source analysis |
| Finance & fees | Collection vs. outstanding, aging of dues, discount/scholarship totals, fine collections, income vs. expense, budget vs. actual, ledger summaries |
| Payroll | Payroll run summary, salary component breakdown, cost by department |
| Expenses | Expense by category/month, top vendors |
| Academic results | Pass-rate by class/term, grade-band distribution, session-over-session comparison |
| Library | Circulation, overdue list, fine collections, popular titles |
| Transport | Route occupancy, transport-fee collection, vehicle maintenance due |
| Inventory | Stock levels, movement history, asset assignment register |
| Parent engagement | Portal logins, notification read rates, fee-payment channel usage, meeting/communication response rates |

All reports: role-based visibility per §4, export CSV/Excel/PDF, chartable where meaningful.

## 14. AI Capabilities

Cross-referenced to [`ai-features.md`](../04-ai/ai-features.md).

- **`AI-RPT-01` — Natural-language dashboard queries** (scope §6): plain-language questions mapped to whitelisted report definitions and executed under the caller's permissions (workflow §7.2). No human approval needed — output is read-only — but every query and resolved definition is logged. Built, API and dashboard, for staff only, behind the flag `ai.report_question` (off by default) and `ai.gateway` (§20).
- **`AI-RPT-02` — AI-generated report narratives** (scope §6 "AI-generated reports"): attach a plain-language summary of findings/trends to any report output or scheduled delivery; clearly labeled as AI-generated.
- **`AI-RPT-03` — Predictive & anomaly insights** *(recommendation, scope §6 "predictive analytics")*: dashboard callouts for anomalies (attendance dips, fee-collection deviations) and simple forecasts (expected collections); advisory only, links to the underlying report. Domain-specific predictions (at-risk students, fee default) are owned by their modules and surfaced here.

## 15. Database Entities

This module owns **no domain tables** — it reads other modules' entities under their permissions. Owned tables, tenant-scoped, defined in [`../05-database/entities/tenancy.md`](../05-database/entities/tenancy.md):

- `saved_reports` — named report + filter configurations with visibility.
- `report_schedules` — recurring delivery definitions with status/next-run tracking.
- `report_schedule_runs` — one row per due time of a schedule, at most one per local date.
- `report_deliveries` — one row per recipient of a run.

Requested exports run as `background_jobs`; scheduled ones have their own two tables ([ADR-0053](../decisions/0053-report-registry-and-access-check.md)). Files live in `files`. A plain-language question adds no table: the gateway's `ai_requests` row ([`ai.md`](../05-database/entities/ai.md)) holds hashes and counts, and `audit_logs` holds the report and filters. The question's text is stored in neither.

## 16. API Requirements

Conventions per [`api-architecture.md`](../02-architecture/api-architecture.md).

Every route needs the `module.reports` flag, which is off by default.

- `GET /api/v1/reports` — catalog (filtered to what the caller may run) · `GET /api/v1/reports/{key}` — metadata: filters, columns, period, formats, required source permissions and whether the caller may export
- `GET /api/v1/reports/{key}/filter-options?filter=&search=` — the choices of a reference filter (campus, class, …) that the caller reaches, at most 50. With `?filter=&id=` instead, the one choice with that id, or an empty list; `id` with `search` is a 422
- `POST /api/v1/reports/{key}:run` with `{filters, period, compare}` — always synchronous. Over 1,000 rows it returns the first 1,000 with `truncated: true` and no totals; a `202` with a file would hand an export to someone without the export right
- `POST /api/v1/reports/{key}:export` with `{filters, period, format}` — always `202` + job (api-architecture §2.7). Accepts `Idempotency-Key`. A format the report does not offer is a 422, and too many unfinished exports are a 429 `too_many_exports`
- `POST /api/v1/report-exports/{job_id}:download` — a short-lived signed link, only for the person who asked and only while they may still export the report. 404 for anyone else, 409 while the job has not succeeded
- `GET/POST /api/v1/saved-reports` · `GET/PATCH/DELETE /api/v1/saved-reports/{id}` · `POST /api/v1/saved-reports/{id}:run` / `:copy`. Someone else's private report is a 404. `?mine=` splits own from shared
- `GET /api/v1/saved-reports/role-options` — the staff roles a report can be shared with
- `GET/POST /api/v1/report-schedules` · `GET/PATCH/DELETE /api/v1/report-schedules/{id}` · `POST /api/v1/report-schedules/{id}:pause` / `:resume`. A 21st active schedule is a 409 `schedule_limit_reached`
- `GET /api/v1/report-schedules/{id}/runs` — past runs, each with the result for every recipient
- `GET /api/v1/report-deliveries/{id}` — one scheduled report sent to the caller: its report, date, filters, status and `file` (`ready`, `none`, `expired` or `access_changed`). `config` is the body for `/reports/{key}:run`. 404 for anyone but the recipient
- `POST /api/v1/report-deliveries/{id}:download` — a short-lived signed link, only for the recipient and only while they may still export the report. 403 `report_access_changed` when what they can reach is no longer what the file was made with. 404 for anyone else and once the file is deleted, 409 when it was sent without a file
- `GET /api/v1/report-schedules/recipient-options?search=` — active staff and staff roles, at most 50 of each
- `GET /api/v1/dashboards/home` — the home-page tiles the caller may see, in their role's order · `GET /api/v1/dashboards/home/tiles/{key}` — one tile's figures. 403 for a tile the caller may not see, 404 for an unknown key
- `POST /api/v1/reports:query` with `{question}`, up to 300 characters — AI-RPT-01 (§20). Returns `{resolved, result, suggestions}`. `resolved` is `{report_key, filters, period, compare}`, in the shape `:run` takes, or null when no report was chosen. A null filter is for the person to fill in. `result` is what `:run` returns, or null when nothing ran. `suggestions` holds up to three keys of reports the caller can run, only when `resolved` is null. `meta` has `ai_request_id` (for `POST /ai/requests/{id}:feedback`; null when AI gave no answer) and `budget_warning`. Needs `reports.nl-query.query`; 403 `module_disabled` when `ai.report_question` or `ai.gateway` is off. A failed provider or a spent budget is a 200 with suggestions. A refusal the person cannot fix by filling in `resolved` is the 422 `:run` gives. Limited to 10 requests a minute per user

## 17. Integration Requirements

- **Celery + Redis** for scheduled/async execution (tech-stack §2); Celery beat for schedules.
- **WeasyPrint** (PDF) and **openpyxl** (Excel) for exports; object storage + signed URLs for delivery.
- **AI gateway** ([`ai-architecture.md`](../02-architecture/ai-architecture.md)) for AI-RPT features, within per-tenant token budgets.
- Read-only access to source-module query services — via their service layer, never raw cross-module SQL *(recommendation: per-module "report provider" interfaces)*.

## 18. Dependencies on Other Modules

| Module | Direction | What is shared |
| ------ | --------- | -------------- |
| examinations, attendance, admissions, fees-finance, hr-leave, library, transport, inventory-assets, communication, parent-portal | inbound | Read-only report data under source permissions |
| platform-admin | inbound | Feature flags per plan (e.g. NL queries premium-gated); AI token quotas |
| communication | outbound | Scheduled-report delivery through notification channels |

## 19. Open Questions / Recommendations

- Per-user dashboard arrangement, concurrent-run limits, and AI-RPT-03 are **recommendations** — confirm with client.
- A drag-and-drop custom report *builder* (arbitrary fields/joins) is deliberately out of initial scope; the parameterized catalog + NL queries cover the need with far less security surface *(recommendation)*.
- Whether a read replica is warranted for reporting load is a Phase-2 hosting decision ([`hosting-deployment.md`](../02-architecture/hosting-deployment.md)).

## 20. Implementation Notes

### Built: the catalog and run API

The registry and access check are in `core/reports/`; the routes are in `apps/reporting_analytics/catalog/` ([ADR-0053](../decisions/0053-report-registry-and-access-check.md)). Each module's `report_catalog.py` registers its own reports; those in the catalog so far:

| Report | Period | Filters | Source keys |
| ------ | ------ | ------- | ----------- |
| `library.circulation` | range | campus, category, class, member type | `library.report.*` |
| `library.overdue` | none: the school's date today | campus, category, class, member type | `library.fine-report.*` |
| `library.utilization` | range | campus, category, `view` (most issued when not sent) | `library.report.*` |
| `library.stock-audit` | range | campus, category | `library.report.*` |
| `fees.collection-by-day`, `fees.collection-by-method`, `fees.collection-by-cashier` | range | campus, session, class | `fees.report.*` |
| `fees.outstanding-aging` | none: the school's date today | campus, session, class | `fees.report.*` |
| `fees.grant-register` | none | campus, session, class | `fees.report.*` |
| `fees.budget-variance` | as of | none | `fees.report.*` |
| `fees.expense-register` | range | campus | `fees.report.*` |
| `fees.income-vs-expense`, `fees.trial-balance` | range | none | `fees.report.*` |
| `attendance.daily-register` | as of | section, lesson period | `attendance.report.*` |
| `attendance.student-summary`, `attendance.student-late-arrivals` | range | section | `attendance.report.*` |
| `attendance.defaulters` | range | section, threshold | `attendance.report.*` |
| `attendance.class-summary` | range | campus, class | `attendance.report.*` |
| `attendance.staff-punctuality`, `attendance.leave` | range | none | `attendance.report.*` |
| `exams.result-register`, `exams.pass-fail-analysis`, `exams.subject-performance`, `exams.marks-entry-status`, `exams.grade-distribution` | none | exam (required) | `exams.result.*` |
| `exams.question-bank-usage` | none | none | `exams.result.*` |
| `admissions.funnel`, `admissions.campaign-performance` | range | campaign, session, campus, class, source | `admissions.report.*` |
| `admissions.lead-pipeline` | range | the same, plus stage | `admissions.report.*` |
| `admissions.application-register` | range | the same, plus stage | `admissions.report.*` and `admissions.application.view` |
| `admissions.interview-outcomes` | range | campaign, session, campus, class | `admissions.report.*` |
| `admissions.waitlist` | none | campaign, session, campus, class | `admissions.report.*` |
| `hr.leave-balance`, `hr.leave-register`, `hr.absence-calendar`, `hr.absence-by-week` | range | campus, department, designation, leave type | `hr.report.*` |
| `hr.attendance-exceptions` | range | campus, department, designation | `hr.report.*` |
| `hr.lop` | range, at most 62 days | campus, department, designation, leave type | `hr.report.*` |
| `inventory.asset-register` | none | campus, asset category, status | `inventory.report.*` |
| `inventory.stock-valuation` | as of a date, not in the future | campus | `inventory.report.*` |
| `inventory.stock-consumption`, `inventory.procurement`, `inventory.procurement-spend`, `inventory.audit-variance`, `inventory.maintenance-cost` | range | campus | `inventory.report.*` |
| `transport.fleet-register` | none | campus, status | `transport.report.*` |
| `transport.route-utilization` | as of a date | campus | `transport.report.*` |
| `transport.maintenance-cost`, `transport.billing-reconciliation` | range | campus | `transport.report.*` |
| `certificates.issuance` | range | certificate type, class, section | `certificates.certificate.export` |
| `certificates.pending-ageing` | none | none | `certificates.certificate.approve` |
| `certificates.revocations` | range | none | `certificates.revocation.view` |
| `certificates.template-usage` | range | none | `certificates.certificate.export` |
| `engagement.parent-engagement` | range, for the notices only | campus, class | `reports.parent-engagement.*` |

The HR reports need the attendance module on as well, and the parent-engagement report the parent-portal, student and communication modules. `fees.collection-by-method`, `admissions.funnel` and `attendance.class-summary` compare periods. The library's reports export as CSV and XLSX, the others also as PDF. An export of a library report holds only rows that both its view key and its export key reach; a finance report's export goes by the export key, as each module's own export does.

- **Adding a report.** Register a `ReportDefinition` in the module's `report_catalog.py`. It names the source flags and permission keys, the filters, the columns and a builder. The builder gets a `ReportContext` and scopes its rows by the context's keys. It returns every declared column in each row and at most `limit` rows. Its rows must match the module's own endpoint and export: add a case to the module's `CatalogParityTests` (`core/reports/tests/parity.py`).
- **Access.** `assert_can_run` refuses with 403 `module_disabled` when a module is off and 403 `permission_denied` when a key is missing. An unknown report key is a 404.
- **Filter choices.** The school-organization module offers `campus`, `class`, `section` and `session`; the library offers `library-category`, one list for the whole school. Attendance offers `lesson-period`, exams `exam`, admissions `campaign`, HR `department`, `designation` and `staff-leave-type`, and inventory `asset-category`, one list for the whole school that names each category with its parent. A person who can run an exam report can pick its exam without `exams.exam.view`. A provider returns only what the source key reaches: with an `assigned` key, a class teacher gets their own sections, the classes of those sections and every session. A deleted, out-of-scope, other-school or malformed id gets the same 422, which names the filter. `/filter-options` with such an `id` gives the same empty list for each, so a screen can show the name behind a saved id without revealing any other.
- **Number filters.** A `decimal` filter can declare `minimum`, `maximum` (both allowed values themselves) and `decimal_places`. The catalog lists them, and a value outside them is a 422 that names the filter, for a run and for an export request. Declare a limit there and not in the builder: a check in the builder runs only after the export was accepted.
- **Periods.** `today`, `yesterday`, `last_7_days`, `last_30_days`, `this_month`, `last_month`, `this_term`, `last_term`, `this_session` and `custom`, read from the school's own date. `this_month` and `this_term` run to their last day. `last_term` is the term that ended most recently, also across sessions. With no such term or session the answer is 422 `no_matching_term`. An as-of report takes `today`, `yesterday` or one fixed `date`.
- **No future date.** A report `as_of` a date can declare `allows_future=False`, as `inventory.stock-valuation` does. A date after the school's today is then a 422 on `period`, for a run, an export request and a new schedule.
- **Range limit.** 366 days, or less when the report says so. It also applies to a named period, and to the period a run is compared with: a longer one is refused on `compare`. A year earlier may be one day longer, for 29 February. A range that ends on 9999-12-31 is refused, because a report that reads up to the next day would have none.
- **Comparison.** `previous_period` is the month or term before for a period named after one, and otherwise the same number of days just before. `previous_year` is the same dates a year earlier. When either period is cut off at 1,000 rows, both lose their totals.
- **People.** A `user` column shows the first and last name, and is empty for a person without one. It never shows the email address.

### Built: exports

`apps/reporting_analytics/exports/` queues the job, makes the file and serves it.

- **Access is checked three times:** at the request, in the job and at the download, each time with `assert_can_run` in `export` mode. A job whose requester was deactivated or lost a key, or whose module was turned off, fails with a fixed message and makes no file. So does a job whose report refuses its filters or dates while it runs.
- **Dates.** A named period is turned into dates when the export is requested, from the school's own date, and the job keeps those dates. A report without a period (`library.overdue`, `fees.outstanding-aging`, `fees.grant-register`) shows the records as they are when the job runs.
- **File.** Every row the requester may export, with no 1,000-row limit. The headers are the column keys in declared order, also when there are no rows. A `boolean` column is written as Yes or No, and empty when unknown. A `decimal`, `money` or `percent` column is written as a number, also when negative, so a spreadsheet can add it up. A PDF over 2,000 rows fails the job and says to use CSV or XLSX. The file name holds the report's key and its dates.
- **Limits.** 3 unfinished exports per person and 10 per school (`REPORT_EXPORTS_PER_PERSON`, `REPORT_EXPORTS_PER_SCHOOL`). An unfinished job older than an hour is taken as lost and not counted. A lock per school makes simultaneous requests take turns.
- **`Idempotency-Key`.** A retry within 24 hours gets the first job, also at the limit. Keys are separate for each person.
- **Storage.** Files have the purpose `reports.export`, which the generic `/files` routes never serve.
- **Audit.** `export` (the request), `export_succeeded` (the file, with its row count) and `export_download` each record the report key, format, filters and period.

The download checks the person's keys, not whether their record scope became narrower after the file was made. A daily job deletes files 30 days after they were made (`REPORT_FILE_RETENTION_DAYS`); the download is then a 404.

### Built: saved reports

`apps/reporting_analytics/saved_reports/`.

- **Configuration.** Checked when saved and again at each run, for the person asking. A filter the report no longer has, or a deleted or out-of-reach record, is a 422 that names the filter; the report never runs without it. A named period is stored as its name, so "last month" is always the month before the run.
- **A report that stops taking a period.** Everything stored before then still runs: saved reports, copies, schedules, queued exports and deliveries drop the period when they are read (`engine.parse_stored_config`, [ADR-0075](../decisions/0075-fee-reports-today-and-refunds.md)). A request that sends one is refused.
- **Who sees one.** The owner, and with `role` or `tenant` visibility the people it is shared with. No key or role opens someone else's private report. The list leaves out reports the person cannot run now; opening, running or copying a shared one without access is a 403. The rows are always those of the person running it.
- **Sharing.** The owner must be able to run the report at that moment. They can still rename, stop sharing or delete it after losing access. A role must be a default role or one of the school's own, not a platform, student or guardian role.
- **Copy.** A private report of the person's own, numbered when they already have the name. It is how someone schedules a report shared with them.
- **Delete.** 409 while a schedule sends it, also a paused one. A deleted report frees its name.

### Built: schedules

`apps/reporting_analytics/schedules/` stores the schedules and works out when each runs next.

- **Who can schedule.** The owner of the saved report, while they may export it in the chosen format. Only the owner can change or resume a schedule. `reports.report-schedule.oversee` shows every schedule of the school, with the report's name but not its filters, and can pause one.
- **Who can delete.** The owner. A holder of `oversee` can also delete one its owner can no longer use (`owner_can_use` is false): the owner is not active staff, or lacks `reports.report-schedule.view`, both `.update` and `.delete`, or a key the report's export needs. While the owner can still use it, that is a 409 `conflict`. A module that is off does not count. Nobody can take a schedule over: it runs a person's own saved report with their access, so a colleague saves and schedules their own.
- **`run_at`.** `time` on a quarter hour, plus `weekday` (0 is Monday) when weekly or `day` when monthly. Day 31 is the last day of a shorter month. `term_end` is the last day of each term; without a later term `next_run_at` is empty and the schedule stays active.
- **Timezone.** Times are the school's local times. When the clocks skip the time, the run moves forward by what was skipped; when the time comes twice, the first one counts.
- **One delivery per local date.** A new time after today's delivery starts the next day. A change of recipients or format leaves the next run as it is.
- **Recipients.** People, roles or both, at most 50 people when saved (`REPORT_SCHEDULE_RECIPIENTS`). A role means whoever holds it when the schedule runs. A change of the list keeps people and roles already on it that can no longer be used, and refuses new ones; a run leaves them out.
- **Limit.** 20 active schedules per school (`REPORT_SCHEDULES_PER_SCHOOL`), counted under the school's lock when creating and resuming.
- **Period length.** Creating and resuming refuse a named period that is today longer than the report allows, such as `hr.lop` over a whole term. A term that is not in the calendar yet is let through, because it can be added before the run.
- **Resume** checks the report, its filters and the format again, and starts at the next future time.
- **Audit.** Rows for saved reports and schedules hold ids, states and the names of the changed fields (`audit.py`). They hold no person's name, report name or filter. The state before a change is the one read under the row's lock.

### Built: sending scheduled reports

`schedules/sweep.py` starts the runs, `schedules/delivery.py` makes and sends each recipient's copy, and `deliveries/` is what a notice opens.

- **Sweep.** `sweep_report_schedules` runs every 15 minutes, one transaction per schedule. It starts one run for the latest due time, so an outage does not send every missed report. Nothing is started or sent for schools that are suspended or have `module.reports` off. A schedule whose row is locked at that moment waits for the next sweep. It also works out the next run again when the school changed its timezone or its terms.
- **Runs that send nothing.** `skipped`: `module_off`, `no_recipients`. `failed`: `report_unavailable`, `filters_invalid`, `no_matching_term`, `too_many_recipients`, and `error` when starting the run broke unexpectedly; the schedule then moves on to its next time. A run whose deliveries ended is `failed` with `delivery_failed` when any of them failed, `skipped` with `nobody_received` when every one was skipped, and otherwise `succeeded`.
- **Own access.** Each file is built as its recipient, with the dates fixed from the due time. Without the export keys they get the notice and open the report on screen, up to 1,000 rows. `skipped`: `no_access`, `filter_out_of_reach`, `module_off`, `schedule_deleted`, `school_suspended`. A skipped recipient does not fail the run, and the owner gets no notice while someone else received it.
- **Download.** The file holds what its recipient reached when it was made, so `scopes` stores their record scopes under the report's view and export keys. The download checks the keys and the filters again and refuses when the scopes are not the same, wider ones included. The delivery then shows `file` as `access_changed`, and the report still opens on screen with the rows they reach now. An `assigned` scope names no sections, so a change of someone's sections is not noticed.
- **Once.** A worker claims a delivery for 30 minutes by adding an attempt (`REPORT_DELIVERY_CLAIM_SECONDS`), makes the file without a lock, and attaches it only while it still holds that attempt. A worker that lost its claim deletes its file. The status, the file and the notice are saved in one transaction.
- **Retries.** After 5 and then 30 minutes (`REPORT_DELIVERY_RETRY_SECONDS`), sent by the next sweep. `failed`: `error`, `timed_out`, `worker_lost`, and at once `pdf_too_large`, `report_unavailable` and `filters_invalid`, which is a rule the report applies while it runs. A queued message expires a minute before the next sweep (`REPORT_SWEEP_MESSAGE_EXPIRES_SECONDS`), so a slow queue does not collect copies.
- **Giving up.** A delivery still waiting more than 24 hours after its run was due (`REPORT_DELIVERY_MAX_AGE_SECONDS`) is `skipped` with `too_late`. This also happens while the school is suspended or has reporting off, so an old report does not arrive when it is back.
- **Closing a run.** The last delivery to end closes it, under the run's lock, and the owner gets one notice when it failed or reached nobody (`nobody_received`). A run that starts with `no_recipients` sends the same notice. No notice of an unreached run goes out for a deleted schedule, for a school that is suspended or has reporting off, or for `module_off`, which the school chose.
- **Pausing.** `owner_inactive` or `owner_lost_access`, when the owner may no longer export the report.
- **Date in a PDF.** `core/exports/tabular.py` prints the school's own date, in every module's PDF export. A platform report has no school and prints the server's.
- **Storage and audit.** Files have the purpose `reports.delivery` and are deleted with the exports' files. `export_succeeded`, `export_download` and `pause` are recorded.

### Built: home-page figures

A tile is one or two figures, and opens the report behind them. Each module registers its tiles in its `report_catalog.py`, next to that report (`core/reports/tiles.py`); the routes are in `apps/reporting_analytics/dashboards/`.

| Tile | Figures | Opens |
| ---- | ------- | ----- |
| `attendance.today` | Absence rate today; registers not yet complete | `attendance.class-summary`, today |
| `fees.collected-this-month` | Confirmed payments this month, less refunds paid out | `fees.collection-by-day`, this month |
| `fees.outstanding` | Open balance of unpaid invoices | `fees.outstanding-aging` |
| `admissions.open-applications` | Submitted applications with no final outcome yet | `admissions.funnel` |
| `hr.on-leave-today` | People on approved leave today | `hr.absence-calendar`, today |
| `library.overdue` | Books past their due date | `library.overdue` |
| `inventory.low-stock` | Active stock items at or below their reorder level | `inventory.stock-valuation`, today |
| `transport.maintenance-due` | Vehicle maintenance due again today or earlier | `transport.maintenance-cost` |
| `certificates.pending` | Documents waiting for approval | `certificates.pending-ageing` |

- **Access.** The report's own check plus `reports.dashboard.view`: staff only, every module on, `reports.report.run`, the source view key and any other key the report needs. A tile the value route would refuse is not in the list.
- **Values.** Scoped by the source view key, so a principal of one campus sees that campus. "Today" and "this month" are the school's own. The figures equal the report's for the same person, with four exceptions. `unmarked_registers` in `attendance.today` is in no report. `admissions.open-applications` is not in the funnel, which counts a period's applications by stage; it equals the open statuses of `admissions.application-register`, but only for a person whose `admissions.application.view` scope is as wide as their report scope, because the register is narrowed by that key too. An accepted application is open until the student is enrolled or the offer lapses. `inventory.low-stock` is not a column of the valuation, which has no reorder levels and leaves out items that never moved. `transport.maintenance-due` counts work still to do, and the cost report holds work done, so its tile names no period and the report opens on this month.
- **Order.** `ROLE_TILES` in `dashboards/layout.py` is the one table of roles. A person with several roles gets one list without repeats. A role that is not in it, such as one the school made, gets every tile it may see.
- **One request per figure,** so a slow or failing one leaves the others.

### Built: plain-language questions (AI-RPT-01)

`apps/reporting_analytics/ai.py` builds the prompt and reads the answer; `ask/services.py` checks and runs it.

- **Order.** The module flag, the permission key and the rate limit are checked first, then the AI flags, and only then is anything read. The provider is called with no transaction open. Access is checked again afterwards, so a key lost during the call runs nothing.
- **What the model sees.** The reports the caller can run with their filters and periods, the school's date, the names of the campuses, classes, sessions and exams the caller can choose, and the question. Email addresses and long numbers in the question are replaced; real dates are not. No person, row or figure is sent.
- **Names.** Each comes from the filter's own option provider, under the source key of the reports that use it, and gets a short key such as `campus-1`. Sections, lesson periods, campaigns, departments, designations, leave types and book categories are not sent, so a question that names one comes back for the person to choose it.
- **More than 50 names in a list.** The first 50 are sent, in the provider's order (newest first for sessions and exams), and the model is told the list is cut. A name past the 50th comes back as an empty filter.
- **What runs.** Only a report the model was sure of (0.6 or more) and called complete, whose filters, period and comparison all pass `parse_config` for this person. It then runs like `:run`, with the same rows and the 1,000-row limit.
- **What does not run.** The report comes back in `resolved` with the open parts empty when: a filter is unknown, not available, or shared by two choices of the same name; a required filter or period was not named; the period does not fit; or the question asks for something the report cannot filter by, such as a person. A comparison with a term that does not exist is emptied, and the period stays. A refusal that no part of `resolved` can fix is the same 422 as `:run`.
- **What the server checks, and what rests on the model.** The server looks for the name of every campus, class, session and exam it sent as a whole phrase in the question, whatever the letter case, accents, digits or script. If one is there and its id is not among the chosen filters, nothing runs, even when the model said the answer was complete. A word that only happens to be a name costs one confirmation. An exam is also found without the session in its label, and a chosen exam covers its own session. The model alone decides the rest: a name written another way ("5th grade"), a name past the 50th, a section, a person, a subject, the report and the period. If it misses one of those and calls the answer complete, the wider report runs, always within what the caller may see. `resolved` shows the filters that were used.
- **Suggestions.** For an unsure answer, the reports the model named. When AI gave none, the reports whose names share the most words with the question; a question in Urdu shares none and gets the first three of the catalog.
- **Dates.** The model picks a named period, or works out fixed dates from the school's date in the prompt. A named period is read from that same date.
- **Records.** The gateway writes one `ai_requests` row per question: hashes of the prompt and the answer, tokens, model and outcome. When a report was chosen, an audit row `query` on that request holds the report key, filters, period, comparison and row count (null when it did not run).
- **Evaluation.** 28 golden cases in `tests/evals/`, not scored yet. They score the model's own answer, before the server's name check. No school's flag may be turned on before a baseline is committed ([deferred work](../deferred-work.md)).

### Built: the catalog page and the report runner

`apps/dashboard/src/features/reporting/`, with the API calls in `src/services/modules/reporting/catalog/`. The "Reports" menu group needs `reports.report.run`. When `module.reports` is off, the pages say so from the API's 403 `module_disabled`; the menu entry still shows, because the dashboard is not told which modules are on.

- **Form.** `ReportFilterForm` is built from the report's definition alone and holds no page state, so another screen can use it with its own values. A number's limits and decimal places come from the definition. Custom dates start from the school's own date; when it cannot be read, the page asks for both dates.
- **Values from an address.** `readReportFormValues` returns the values and, in `unreadable`, the fields it could not read. Each is an issue on its own field, and the address keeps the link's text until that field changes, so a reload does not run a wider report. A missing value is not an issue. A filter, period or comparison that the report does not have is in `unreadable` too: no field can show it, so the page itself says that the report has changed, nothing runs, and a button removes the setting from the address. Other keys of the address are passed over. A wrong table page falls back to page 1. A date the address could not give back (a five-digit year) stays in the form until it is corrected.
- **Refused by the server.** The reason is shown on its field, with a "Run again" button. An issue the form itself found has no such button.
- **Result.** The covered dates, the server's totals, a chart where the report declares one, and the table. Times are on the school's clock. A bar chart of more than 40 rows, or a line of more than 366, is left out, with a note; the table always has the same figures.
- **Comparison.** Rows of the two periods are matched on the report's `compare_on` column, and each figure gets a second column for the earlier period. Rows only the earlier period has come last.
- **A cut-off list.** The page says that the list stops at 1,000 rows and shows no totals, chart or comparison. It points at the export only when the person may export.
- **Export.** One request for each press, with a new `Idempotency-Key`. The file is named after the report and dates it was asked for, also when the person has opened another report since. An export never holds the comparison. `too_many_exports` is shown and not tried again.
- **Names.** Report titles, columns, filters and values are translated in the `reporting` namespace. `src/i18n/reporting-messages.types-check.ts` fails the typecheck when a report, column or value of the API contract has no text. A total's name and a filter's name have no type in the contract, so a new one without text is shown as readable English.

### Built: saved reports, schedules and deliveries on the dashboard

`apps/dashboard/src/features/reporting/{saved,schedules,deliveries}/`, with the API calls in `src/services/modules/reporting/{saved-reports,schedules,deliveries}/`. Their reads have a query module of their own, so saving a report does not run the one on screen again.

- **Opening a saved report.** `reportConfigPath` writes the stored filters into the report's address as they are. The report page reads them against the report as it is now, so a value that no longer fits is flagged on its field, a setting the report no longer has is named by the page, and nothing runs. A report stored without a period writes a blank one, so a report that needs a period since asks for it. A delivery's link works the same way.
- **Sharing.** The form says that the others see their own rows, and that people who may not run the report do not see it. A report saved with custom dates says that its dates stay fixed. Only the name and sharing can be changed later; for other filters, save a new report.
- **Who gets which button.** Edit, Delete and Schedule only on the person's own report, and Schedule only when they may export it. A holder of `reports.report-schedule.oversee` also sees other people's schedules and can pause them; the dialog says that only the owner can resume. They get Delete on one whose owner can no longer use it.
- **Schedule form.** The label of the time names the school's timezone, or the schedule's when the school's cannot be read. A saved report with custom dates says that every copy has the same dates. The file types are the report's own. A recipient that is no longer available is shown as such, never as an id, and stays in the list until it is removed. An edit sends only what differs from the schedule as it was when the form was opened, and closes without a request when nothing does.
- **History.** Each run opens onto its recipients, each with a result and a reason. A run that finished but left someone out says so, and one that nobody received shows as not sent. The reason codes are translated, and `reporting-messages.types-check.ts` fails the typecheck when one has no text.
- **Delivery page.** It says what happened to the file (ready, sent without one, no longer kept, or refused because the person's access changed). In each case it links to the report on screen with the delivery's own dates.
- **Times** are on the school's clock on every page.

### Built: home-page figures and questions on the dashboard

`apps/dashboard/src/features/reporting/{home,ask}/`, with the API calls in `src/services/modules/reporting/{home-tiles,questions}/`.

- **The "Today" row** is above the home page's other widgets. It is absent without `reports.dashboard.view`, when reporting is off and when no tile comes back. Each figure is read on its own: one that fails says so with "Try again" and leaves the others. No number is shown while a figure loads, after a failure, or when there is nothing to measure yet. Each tile gives the school's date it was read on, and links to its report with the tile's period.
- **The question panel** is above the report list, for a holder of `reports.nl-query.query` who can run at least one report. It names the report that was chosen and fills its filters in the same form as the report page. The rows come with the answer, so nothing runs twice. After a filter changes, the old rows go away and the report runs when the person presses "Run report".
- **Held back.** An answer with an open filter, or without rows, runs nothing. The panel names the open filters, and the period it set when the question gave none, and waits for "Run report".
- **Opening the report on its own page.** "Open this report" shows only for what ran on the panel, since that page runs at once. A held-back or corrected report is run on the panel first.
- **An older copy of the report on the page.** When the answer sets a filter, period, comparison or choice that the page's copy of the report does not have, nothing runs. The panel says so, and the person removes the setting or chooses another value.
- **No report.** "No single report answers this question" and "AI couldn't answer just now" are different messages; both list the suggested reports as links.
- **Refusals.** A feature that is off, too many questions, a server error and no connection each say what happened. The question stays in its field. It is never in the address, because it may hold a name, so leaving the page loses it.

### Not built yet

The "large export ready" notice (§12) and the webhook events (§10).
