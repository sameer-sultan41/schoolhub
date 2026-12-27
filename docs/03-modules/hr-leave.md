# Module: HR & Leave Management

> **Agent Context** — Load this block first.
> **Summary:** HR operations for tenant staff: the employee-record view over staff data, configurable leave types/policies, leave balances with accrual and carry-forward, leave requests with multi-step approval workflows, integration with staff attendance, payroll integration (approved leave → loss-of-pay deductions), and staff history. Used by `hr_staff` daily, by every staff member for self-service leave, and by approvers (`principal`, `school_admin`). Business value: policy-driven, auditable leave management that feeds payroll without manual reconciliation.
> **Co-load with:** `../02-architecture/auth-and-rbac.md` · `../05-database/entities/attendance.md` · `staff-management.md` · `fees-finance.md`
> **Owns entities:** `leave_types`, `leave_policies`, `leave_balances`, `leave_requests`, `leave_approvals` (column specs live in `../05-database/entities/attendance.md`)
> **Depends on modules:** staff-management, attendance, fees-finance (payroll), communication

## 1. Purpose

HR & Leave Management gives the school a policy engine for staff time off and the HR view of employee records. It defines leave types (casual, sick, earned, unpaid, and tenant-defined others), attaches policies (entitlement, accrual, carry-forward, approval chain) per staff group, tracks balances, and routes leave requests through configurable approval workflows. It consumes staff attendance data (late arrivals, early departures, absences) to keep leave and attendance consistent, and hands approved unpaid leave / loss-of-pay (LOP) days to payroll so deductions are automatic. It also assembles a staff history timeline (designation changes, documents, leave and attendance summaries) from records owned by staff-management.

## 2. Business Objective

- Eliminate paper leave applications and untracked balances; every day off is policy-checked and approved in-system.
- Cut payroll errors: LOP deductions computed from approved data, not manual lists.
- Give leadership absence visibility (who is out, coverage risk) and HR a defensible audit trail for disputes.
- Support tenant-specific policies without code changes — leave types, entitlements, and approval chains are configuration.

## 3. Target Users

| Role | How they use this module |
| ---- | ------------------------ |
| `hr_staff` | Configures leave types/policies, manages balances and adjustments, monitors requests, prepares payroll inputs, maintains staff history |
| `school_admin` | Configures approval chains; second-line approver; oversees HR dashboards |
| `principal` / `vice_principal` | Approve/reject leave for academic staff; view absence calendar |
| `teacher` and all other staff roles | Self-service: view balances, submit leave requests, track status (record scope `own`) |
| `school_owner` | Views HR reports; final approver where the tenant's chain requires it |
| `accountant` | Consumes LOP output during payroll runs (read-only here) |

## 4. Permissions

Permissions follow the RBAC model in [`auth-and-rbac.md`](../02-architecture/auth-and-rbac.md). Permission keys use `<module>.<resource>.<action>` in the `hr.*` namespace. Approvers cannot approve their own requests (segregation of duties, auth-and-rbac §2.4).

| Permission key | Description | Default roles |
| -------------- | ----------- | ------------- |
| `hr.leave-type.create` / `.update` / `.delete` | Manage leave types | `hr_staff`, `school_admin` |
| `hr.leave-policy.create` / `.update` | Manage policies (entitlement, accrual, carry-forward, approval chain) | `hr_staff`, `school_admin` |
| `hr.leave-balance.view` | View balances (staff scoped `own`) | `hr_staff`, `school_admin`, all staff roles (`own`) |
| `hr.leave-balance.update` | Manual balance adjustment with reason | `hr_staff` |
| `hr.leave-request.create` | Submit a leave request (scoped `own`; HR may file on behalf) | all staff roles, `hr_staff` |
| `hr.leave-request.view` | View every request in scope (campus-scoped by role scope). Defaults only to the four roles listed; staff read their own requests through `.create`, and an approver sees the requests whose current step they can decide | `hr_staff`, `school_admin`, `principal`, `vice_principal` |
| `hr.leave-request.update` | Cancel/edit a pending request | requester (`own`), `hr_staff` |
| `hr.leave-request.approve` | Approve/reject a step in the workflow | `principal`, `vice_principal`, `school_admin`, `school_owner` (per configured chain) |
| `hr.staff-history.view` | View staff history timeline | `hr_staff`, `school_admin`, `principal` |
| `hr.report.view` / `hr.report.export` | HR/leave reports | `hr_staff`, `school_admin`, `school_owner`, `principal` |
| `hr.report.summarize` | Generate the AI summary of an HR report (AI-HRL-03); a write never borrows the read key | same as `hr.report.view` |
| `hr.leave-request.manage` | HR override: reassign a step, decide as admin, revoke an approved request (reason required, audited, never on one's own request) | `hr_staff`, `school_admin` |
| `hr.settings.update` | Change the HR settings (default approval chain, escalation days, coverage ratio, anomaly rules). The leave year rule still needs `school.settings.update`; `GET /hr-settings` reads under `school.settings.view` | `hr_staff`, `school_admin` |

## 5. Main Features

1. **Employee records (HR view)** — consolidated per-staff profile drawing on `staff`, `designations`, `staff_qualifications`, and `staff_documents` (owned by staff-management; referenced, never duplicated), extended with leave balances and attendance summary.
2. **Leave types & policies** — tenant-defined types; policies bind a type to a staff group (designation, department, campus, or all) with annual entitlement, accrual rule, carry-forward cap, notice period, max consecutive days, documentation requirements (e.g. medical certificate), and the approval chain.
3. **Leave balances** — per staff, per type, per academic/fiscal year: entitled, accrued, used, pending, carried forward; manual adjustments audited.
4. **Leave requests & approval workflows** — self-service submission with date range, half-day support, reason, and attachments; configurable single- or multi-step approval; delegation when an approver is absent (recommendation).
5. **Attendance integration** — approved leave writes the corresponding `staff_attendance` days as on-leave; unexplained absences, late arrivals, and early departures (from the attendance module) surface in HR dashboards and can be converted into leave requests or LOP.
6. **Payroll integration** — unpaid leave and exhausted-balance days computed as LOP for the payroll period, exposed to fees-finance payroll runs.
7. **Staff history** — chronological timeline per employee: joining, designation/department changes, qualification additions, documents, leave and attendance summaries, exits (assembled from audit records and referenced tables).

## 6. Sub-features

- **Policies:** effective-dated policy versions; probation rules (no earned leave during probation — recommendation); holiday/weekend exclusion from leave-day counting using the tenant academic calendar.
- **Requests:** overlapping-request detection; cancellation before start date; partial approval (date-range trim) with requester consent; on-behalf filing by HR with audit tag.
- **Balances:** year-open accrual job; monthly accrual where configured; carry-forward at year close with caps; encashment flagged as a future enhancement.
- **Approvals:** per-step permission + optional role; escalation reminder after N days pending (configurable); bulk approval list for approvers.

## 7. Workflows

### 7.1 Leave request & approval

```mermaid
flowchart TD
    A[Staff submits request:<br>type, dates, reason, attachment] --> B{Policy checks:<br>balance, notice, max days, docs}
    B -- fail --> C[Rejected at validation - reasons shown]
    B -- pass --> D[Status: pending - step 1 approver notified]
    D --> E{Approver decision<br>hr.leave-request.approve}
    E -- reject --> F[Status: rejected - requester notified]
    E -- approve --> G{More steps in chain?}
    G -- yes --> D
    G -- no --> H[Status: approved]
    H --> I[Balance decremented<br>staff_attendance days marked on-leave]
    I --> J{Leave type paid?}
    J -- unpaid / balance exhausted --> K[LOP days queued for payroll period]
    J -- paid --> L[No payroll impact]
```

Each decision writes a `leave_approvals` row (step, approver, decision, comment). Requester cancellation is allowed while pending; approved leave can be cancelled before its start date, restoring balance and attendance marks.

### 7.2 Year close & carry-forward

```mermaid
flowchart TD
    A[Leave year ended - daily sweep at 04:50 UTC, or HR on demand] --> B[Background job per staff member]
    B --> C[Recompute the ended year to its last day]
    C --> D["carry = min(max(entitled + carried - used - pending, 0), cap)"]
    D --> E[Open the next year's balance and set carried_forward_days]
    E --> F[HR notice: overdrawn balances flagged, adjusted by hand]
```

### 7.3 Payroll integration (leave → deductions)

For each payroll period, fees-finance requests the LOP summary (`/lop-summary` for the period's dates): approved unpaid-leave days per staff member. HR turns an uninformed absence into LOP by filing an unpaid request on the person's behalf. The figure is frozen when the payroll run is processed; later corrections flow into the next period as adjustments. See [`fees-finance.md`](fees-finance.md) §7.4.

## 8. User Journeys

- **Teacher:** checks casual-leave balance → submits a 2-day request with reason → sees it pending with the principal → gets an approval notification → the timetable module is informed for substitution (via attendance marking).
- **HR staff:** morning review of yesterday's attendance exceptions → converts an uninformed absence to LOP after contacting the staff member → adjusts a balance for a joining-date proration with a reason note → before payroll cutoff, exports the LOP summary and confirms it to the accountant.
- **Principal:** opens the approvals queue → sees three requests with balance and coverage context → approves two, rejects one with a comment.
- **School admin:** configures a new "Exam Duty Compensatory Leave" type with a one-step approval chain, scoped to `exam_staff`.

## 9. Inputs

- Leave type and policy configuration forms; approval-chain configuration.
- Leave requests (dates, half-day flags, reason, attachment uploads); approver decisions with comments.
- Manual balance adjustments (reason mandatory); opening balances via CSV import at onboarding.
- Attendance exception data from the attendance module (`staff_attendance`, `attendance_corrections`).

## 10. Outputs

- Approved/rejected leave records; updated `leave_balances`; on-leave marks in `staff_attendance`.
- LOP summary per payroll period (consumed by fees-finance); absence calendar feed for dashboards and timetable substitution planning.
- Staff history timeline; report exports (CSV/XLSX/PDF); events: `leave.requested`, `leave.approved`, `leave.rejected`.

## 11. Validations

- Request dates within the active leave year; no overlap with existing approved/pending requests; date range respects notice period and max-consecutive-days policy.
- Balance sufficiency for paid types (unless policy allows negative up to a cap — configuration); required documents present (e.g. medical certificate beyond N sick days).
- Approver ≠ requester at every step; approver holds the step's permission and scope (e.g. campus).
- A rejection carries a note saying why: `:reject` without a non-blank `note` is a 400 on that field. Approving takes an optional note.
- A policy's applicability ids must name live campuses, departments and designations of the school. On update, an id the policy already stores is accepted even if its record was since deleted, so an unrelated edit still saves; a newly added or re-added unknown id is a 400. The editor shows such an id as a removable entry, since dropping the last id of a dimension widens the policy to everyone ([L162](../07-quality/agent-lessons.md)).
- Balance adjustments require a reason and are audit-logged with before/after values.
- Leave days counted excluding tenant holidays/weekends per academic calendar configuration.

## 12. Notifications

| Event | Recipients | Channels | Template ref |
| ----- | ---------- | -------- | ------------ |
| Leave request submitted | current-step approver | in-app, email | `hr.leave-submitted` |
| Approval step decided / final decision | requester (+ HR on final) | in-app, email, push | `hr.leave-decided` |
| Current step has no one who may decide it | `hr.leave-request.manage` holders reaching the campus (not the subject or submitter) | in-app, email | `hr.leave-unassigned` |
| Request pending > N days (escalation) | approver, HR (`hr.leave-request.manage` holders whose scope reaches the subject's campus) | in-app, email | `hr.leave-escalation` |
| Leave starting today (coverage notice) | reporting head, HR (`hr.leave-request.manage` holders whose scope reaches the subject's campus) | in-app | `hr.leave-coverage` |
| LOP applied for period | affected staff, `hr_staff` | in-app, email | `hr.lop-notice` |
| Balance carry-forward completed | `hr_staff` | in-app | `hr.year-close` |

Channels and delivery behavior follow [`notifications.md`](../02-architecture/notifications.md).

## 13. Reports

Filters: campus, department, designation, leave type, period; exports CSV/XLSX/PDF; visibility per RBAC.

1. **Leave balance report** — entitled/used/remaining per staff and type.
2. **Leave register** — all requests with status, approvers, and durations.
3. **Absence calendar / who-is-out** — daily and weekly views.
4. **Attendance exception report** — late arrivals, early departures, uninformed absences (data from the attendance module). An **uninformed absence** is a day marked `absent` with no pending or approved leave request covering it.
5. **LOP / payroll input report** — per payroll period, reconciled against payslips.
6. **Staff history extract** — per employee timeline for audits and references.

**In the reporting catalog** ([reporting-analytics](reporting-analytics.md) §20) reports 1 to 5 hold the same rows, by the same keys and record scope, and need both `module.hr` and `module.attendance`. The absence calendar is there twice, by day (`hr.absence-calendar`) and by week (`hr.absence-by-week`). Loss of pay covers at most 62 days, the others 366. The staff history extract is left out, because it is one person's record.

## 14. AI Capabilities

Cross-referenced to [`ai-features.md`](../04-ai/ai-features.md); advisory only — no AI output approves leave or alters pay without human action.

- **`AI-HRL-01` Staff attendance & leave anomaly detection** — flags patterns (recurring Monday/Friday sick leave, clustered absences before holidays, outlier lateness) for HR review.
- **`AI-HRL-02` Absence forecasting & coverage risk** — predicts high-absence days from historical patterns and the academic calendar; warns approvers when approving a request would drop coverage below threshold in a department.
- **`AI-HRL-03` AI-generated HR report summaries** — natural-language summaries of leave utilization and exception reports for leadership.

AI-HRL-01 and AI-HRL-02 are deterministic, statistical detectors, not model calls (ADR-0044); AI-HRL-02's forecast is deferred and only the per-request coverage warning ships. What is built is in §20 "Built (PR D: detectors)".

AI-HRL-03 is a model call through the AI gateway: a summary of one §13 report, sent counts and day totals only, with staff as `Staff-N` aliases. It never covers `staff-history` (one person's file), and never sees a reason, leave type, approver or employee number. Built in §20 "Built (PR D: AI-HRL-03 report summaries)".

## 15. Database Entities

~~This module owns the leave tables~~ — **settled the other way when `attendance`
shipped.** `attendance.md` §15 claims the same five tables and only one Django app can
ship the migration; attendance ships first, so **it owns them and this module adds no
tables at all**. What hr-leave adds is the behaviour on top: staff policy semantics,
accrual and carry-forward jobs, balance maintenance, the configurable multi-step approval
engine, and the `hr.*`-keyed endpoints for `/leave-types` (writes), `/leave-policies` and
`/leave-balances` — none of which attendance builds, because its own §4 keys none of them.
`leave_policies` and `leave_balances` already exist, created and unread, waiting for this
module.

Full column specs live with the attendance domain in [`../05-database/entities/attendance.md`](../05-database/entities/attendance.md) (all tenant-scoped, implicit audit/soft-delete columns).

| Table | Purpose |
| ----- | ------- |
| `leave_types` | Tenant-defined leave categories (paid/unpaid flags) |
| `leave_policies` | Entitlement, accrual, carry-forward, and approval-chain rules per staff group |
| `leave_balances` | Per staff/type/year balance ledger |
| `leave_requests` | Leave applications with dates and status |
| `leave_approvals` | Per-step approval decisions |

Referenced (owned elsewhere, never redefined here): `staff`, `designations`, `staff_qualifications`, `staff_documents` ([`people.md`](../05-database/entities/people.md), staff-management module); `staff_attendance`, `attendance_corrections` (attendance module); `payroll_runs`, `payslips` ([`finance.md`](../05-database/entities/finance.md), fees-finance module).

## 16. API Requirements

Conventions per [`api-architecture.md`](../02-architecture/api-architecture.md).

- `GET/PATCH /api/v1/hr-settings` — the school's HR settings (leave year basis and start month, default approval chain, escalation days, coverage ratio, anomaly rules). Read: `school.settings.view`. Write: `school.settings.update` or `hr.settings.update`; a body that changes the effective leave year rule needs `school.settings.update` (403 otherwise). JSON bodies only. The leave year rule is set once, before the first balance opens: once any balance exists, a change is a 422. Only a change to the effective rule (`basis`, plus `start_month` on a fiscal basis) counts, so a whole-object PATCH may repeat the stored value. The read carries `leave_year_locked` (true once any balance exists), so a form can show the field locked
- `GET/POST/PATCH/DELETE /api/v1/leave-types` (`DELETE /leave-types/{id}` soft-deletes, under `hr.leave-type.delete`) · `GET/POST/PATCH /api/v1/leave-policies`
- `GET /api/v1/leave-policies/approver-roles` — the roles a chain's `role` step may name (`{id, name}`, page-numbered like the policies list): the school's live custom roles and the platform defaults, never a platform or portal role. Keys: any of `hr.leave-policy.create`, `hr.leave-policy.update`, `hr.settings.update` or `school.settings.update`, every key that writes a chain (a policy's or the school default in `/hr-settings`). The list and the chain validator read one rule (`core/approvals/chain.py::assignable_roles`)
- `GET /api/v1/leave-balances?staff=&leave_type=&year=&mine=` — `year` is the calendar year the leave year starts in (`2026` for a 2026-27 session); `mine=true` keeps only the caller's own rows (their staff record's) and `mine=false` the rest, inside the set the caller may already read; each balance carries `staff_user_id` (null for staff without a sign-in), so a client can tell the viewer's own balance · `GET /api/v1/leave-balances/{id}` (the same read scope as the list) · `POST /api/v1/leave-balances/{id}:adjust` (signed `delta` in half days, reason required, never on one's own balance, audited with before and after) · `GET /api/v1/leave-balances/{id}/adjustments` — the balance's `:adjust` history, newest first, page-numbered (`actor_id`, `actor_name`, `delta`, `reason`, `adjustment_days_before/after`, `entitled_days_before/after`, `created_at`), read from the audit log through `core.audit.services.audit_trail`; key `hr.leave-balance.update`, the balance resolved under the same scope as `:adjust` (404 outside it)
- `POST /api/v1/leave-balances:year-close` — body `{year_end}`, the last day of an ended leave year; key `hr.leave-balance.update`; answers **202 + job** whose result is `{closed, carried_total, deferred_reason, failed, overdrawn: [{balance_id, leave_type_name, shortfall}]}` (counts and ids, never staff names)
- Staff leave requests live at `/api/v1/staff-leave-requests` (attendance keeps `/leave-requests` for students). Every row lookup resolves through one visible set: one's own requests, the requests one may decide now, and for `hr.leave-request.view` holders that key's campus scope.
  - `GET /staff-leave-requests?staff=&leave_type=&status=&date__gte=&date__lte=&awaiting_me=` · `GET /staff-leave-requests/{id}` — key `hr.leave-request.create`. `awaiting_me=true` lists only the requests whose current step the caller may decide. `mine=true` lists only the caller's own requests (`mine=false` the rest); like `awaiting_me` it narrows the visible set and never widens it.
  - `POST /staff-leave-requests` — key `.create`. `staff_id` names someone else only with `hr.leave-request.manage` over their campus (on behalf: past dates allowed, no notice period).
  - `POST /staff-leave-requests/{id}:approve` (`{level, note}`, the note optional) · `:reject` (`{level, note}`, the note required, never blank) — `AnyOf(hr.leave-request.approve, hr.leave-request.create)`; the step rule decides (§7).
  - **`level` is the step the caller saw** (`current_approval_level`), required on `:approve`, `:reject`, `:reassign`, `:decide-as-admin` and each bulk item. When the request has moved to another step, the answer is 409 and nothing changes (ADR-0051). The check runs under the row lock, before the step rules.
  - A request body carries `subject_user_id`: the user linked to the request's staff member (null when there is none), so a client can hide the decision on the viewer's own leave and keep the subject out of an assignee picker.
  - `POST /staff-leave-requests:bulk-approve` — `{items: [{id, level}] (at most 50), note}`; per-item outcomes `approved`, `pending`, `refused`, `failed` or `not_found`.
  - `POST /staff-leave-requests/{id}:cancel` — key `.update`; the requester, or a `.manage` holder over the row.
  - `POST /staff-leave-requests/{id}:reassign` (`{level, assignee_user_id, reason}`) · `:decide-as-admin` (`{level, approve, note}`) · `:revoke` (`{reason}`, an approved request only — a pending one is cancelled instead (422); audited with before and after) — key `.manage`.
  - `GET /staff-leave-requests/{id}/approvals` — step history · `GET /staff-leave-requests/{id}/attachment:download`
- `GET /api/v1/hr-anomalies?as_of=&window_days=&campus=` — AI-HRL-01, advisory: `{as_of, window_start, window_days, rules: [{rule, enabled, reason}], anomalies: [{staff_id, staff_name, employee_number, rule, evidence}]}`; key `hr.report.view`, narrowed to that key's campus scope; behind `ai.hr-anomalies` and the `ai.gateway` kill switch (403 `module_disabled`). `window_days` 1–366 (default 180); `as_of` not in the future (default today)
- `GET /staff-leave-requests/{id}` also carries `coverage_risk` (AI-HRL-02, advisory) `{department_id, day, staff_total, away_if_approved, ratio, below_threshold}` when `ai.hr-coverage-risk` is on and the caller, not the subject, may decide the current step or holds `hr.leave-request.manage` for the row; otherwise the key is absent. Null when nothing is measured (not pending, no department, no working day)
- `GET /api/v1/lop-summary?start_date=&end_date=&campus=` — payroll input (read by fees-finance; permission `hr.report.view`, scoped by the staff member's campus). Replaces the earlier `/payroll-periods/{period}/lop-summary`: payroll runs are shaped by `period_start`/`period_end` and an optional campus, not by a period id. One row per staff member: `staff_id`, `employee_number`, `full_name`, `unpaid_days` (approved unpaid-type working days inside the range; a half day counts 0.5) and `request_ids`. A range longer than 62 days or ending before it starts is a 400
- `GET /api/v1/staff/{id}/history` — staff history timeline, oldest first; key `hr.staff-history.view`, and the staff row must also be readable under `staff.staff.view` (404 otherwise). Each event is `{kind, date, detail}` with `kind` one of `joined`, `designation_changed`, `department_changed`, `qualification_added`, `document_added`, `leave_approved`, `attendance_month` (the last 12 months) or `exited` (its `reason` is `null` unless the staff record would show the caller `exit_reason`)
- `GET /api/v1/hr-reports/{kind}?start_date=&end_date=&campus=&department=&designation=&leave_type=` — §13's reports, `kind` one of `leave-balance`, `leave-register`, `absence-calendar` (`view=daily|weekly`), `attendance-exceptions`, `lop` and `staff-history` (`staff=` required; dates optional, both or neither). Key `hr.report.view`, scoped by that key's role scope on the staff record. `{data, meta: {kind, row_count}}`, each row carrying its `kind`; over 2000 rows it answers 202 and a CSV job under the same key instead. The range is at most 366 days (62 for `lop`); an unknown `kind` is a 404
- `POST /api/v1/hr-reports/{kind}:export` — the same filters in a JSON body, plus `format` (`csv`, `xlsx` or `pdf`, default `csv`); key `hr.report.export`; **202 + job**, whose result is `{result_file_id, rows, format}`. A `staff-history` export whose subject the caller could not read is a 404 at the request, before any job
- `POST /api/v1/hr-report-exports/{job_id}:download` — a signed link to a finished report job's file, for the person who ran it; `hr.report.view`, plus the key the job was queued under ([ADR-0060](../decisions/0060-file-purposes-closed-by-default.md))
- `POST /api/v1/hr-reports/{kind}:summarize` — AI-HRL-03: the same filters (no `staff`) in a JSON body; key `hr.report.summarize`, and the rows are those `hr.report.view` **and** `hr.report.summarize` both reach. Flag `ai.hr-report-summary` (default off) and `ai.gateway`; off is `403 module_disabled`. `{data: {summary, facts, model, prompt_version, ai_request_id, ai_generated: true}, meta: {budget_warning}}`. `staff-history` is a 422 on `kind`, an unknown kind a 404; over 2000 rows is a 422 asking for narrower filters (no job, no model call); a figure the model invents is `503 ai_unavailable`
- Year close runs as a background job (202 + job resource), and a daily sweep catches up any ended, unclosed year (§7.2).

## 17. Integration Requirements

- **Internal:** attendance module (staff attendance days, corrections), staff-management (employee master data), fees-finance (LOP → payroll deductions), communication ([`notifications.md`](../02-architecture/notifications.md)) for all notices, timetable (absence feed for substitutions).
- **External:** none required at launch. Biometric-attendance ingestion affects this module only indirectly through the attendance module (future phase).

## 18. Dependencies on Other Modules

| Module | Direction | What is shared |
| ------ | --------- | -------------- |
| staff-management | inbound | `staff`, `designations`, qualifications, documents (employee master) |
| attendance | bidirectional | exceptions in; approved-leave attendance marks out |
| fees-finance | outbound | LOP days per payroll period |
| timetable | outbound | absence feed for substitute planning |
| communication | outbound | leave and LOP notifications |
| reporting-analytics | outbound | HR KPIs for dashboards |

## 19. Open Questions / Recommendations

- **Leave encashment** and compensatory-off automation are recommendations for a later phase; only manual balance adjustment covers them initially.
- **Approver delegation** (out-of-office routing) is recommended; confirm whether tenants need it at launch.
- Whether the leave year follows the **academic session or the fiscal year** must be tenant-configurable (recommendation: default to academic session).
- Negative-balance allowance (borrowing against future accrual) is off by default; enable per policy only if the client confirms.

## 20. Implementation status

### Built (PR A: foundation, leave year, policies, balances, year close)

`apps/api/apps/hr_leave/` (decision record: [ADR-0044](../decisions/0044-hr-leave-approval-chains-balances-and-detectors.md); plan `docs/superpowers/plans/2026-12-09-hr-leave.md`). PR B (staff requests and approvals) is the next section; PR C is ops (reminders, LOP, staff history, reports); PR D is the AI features; PRs E to G are the dashboard.

- **Dates are the school's.** "Today" in every hr-leave rule is the school's local date: `request.tenant.local_date()` in a view, `core.tenancy.dates.local_date_for(tenant_id)` elsewhere (and `Tenant.zone` / `zone_for` for its timezone), never `timezone.localdate()`, which is the UTC date.
- **Gates.** Every hr route needs `module.hr` and `module.attendance` (403 `module_disabled`), except `/leave-types`. Turning attendance off while HR is on is refused by a disable guard.
- **`/hr-settings`, the leave year.** `tenant_settings.hr.leave_year` is `session` (the academic session containing the date; a date in a gap between sessions is refused) or `fiscal` (12 months from day 1 of `start_month`, default July). The rule is **set once, before the first balance opens**: once any alive balance exists, a change is refused (422, "contact support"), because balances are keyed by `period_start` and a new rule would open a second balance per staff member and type with the full quota. A dated switch that takes effect from the next year start is deferred work. Changing it needs `school.settings.update`; HR's own fields take that key or `hr.settings.update`.
- **`/leave-types`** moved here from attendance. Its read keys are `AnyOf(attendance.leave-request.create, attendance.leave-request.approve, hr.leave-request.create, hr.leave-type.create)`. The repo's endpoint contract forbids a `.view` key inside an `AnyOf`, so the reads are keyed on the keys of the people who work with leave, not on a view key. Writes are `hr.leave-type.create/.update/.delete`, gated per `applies_to` (`module.attendance` for student types, `module.hr` for staff and both).
- **`/leave-policies`** hold the quota, accrual (`annual` or `monthly`), carry-forward cap and the optional approval chain.
- **`/leave-balances`.** One balance per staff member, leave type and leave year; `entitled_days` is computed (`accrued + adjustment_days`), never incremented, and rounded down to half a day. Reads: a holder of `hr.leave-balance.update` gets the wide read (scoped by that key's role scope on the staff member's campus); everyone else sees only the balances of the staff record linked to their user, whatever scope their role carries. Because `.update` holders get the wide read, the one declared read key is `hr.leave-balance.view`, which every default role holding `.update` also holds.
- **`:adjust`** adds a signed change in half days, with a reason, under the staff member's leave lock; HR cannot adjust their own balance.
- **`:year-close` and the sweep** (§7.2).
  - `carry = min(max(entitled + carried - used - pending, 0), cap)`, after the ended year's entitlement is recomputed to its last day, so a missed accrual tick on that day cannot leave a monthly balance short. Pending days are reserved, not carried.
  - The carry is **set** on the next year's balance, so a re-run changes nothing and HR's adjustments stay.
  - A next year already spent past `entitled + carry` is flagged in `overdrawn` (balance id, leave type, shortfall; no staff name, since a campus-scoped caller reads the job) and counted in the `hr.year-close` notice, never clamped.
  - With no next session the job stops with `deferred_reason = no_next_session` and tells HR.
  - A balance is **closed** when the next year's `carried_forward_days` equals the carry the rule gives now (a missing next-year balance counts as 0), or when it needs no carry (the person left, or no policy covers them next year); the daily beat (`hr-leave-close-years`, 04:50 UTC, after accrual) re-runs every ended year with a balance that is not. It looks back 800 days, and always re-runs a year that ended in the last 35.
  - `close_year_for_balance` re-runs the rule for one balance; PR B calls it when a request of a closed year is decided late.
- **Scope.** Year close is school-wide and idempotent: a campus-scoped holder of `hr.leave-balance.update` closes the whole school's year.
- **Notification.** `hr.year-close` (category `hr`) goes to the holders of `hr.leave-balance.update`. It carries counts (closed, days carried, failed, overdrawn) or the deferral reason, and a link to the dashboard's balances list (`/hr/balances`), never staff names: a campus-scoped holder must not learn of staff outside their scope. A routine run tells HR only of a deferral, overdrawn balances or balances that failed, once for each distinct outcome.

**Known gap.** Editing an academic session's dates after balances exist (session basis) moves the leave year, so the next accrual opens a second balance for the new `period_start`. The `/hr-settings` guard does not cover it; the guard belongs in academics. Listed in [`deferred-work.md`](../deferred-work.md) under "hr-leave".

**Known behaviour.** Monthly accrual (`quota x completed months / 12`) on a session shorter than 12 months never reaches the full quota. The plan mandates it; HR tops the balance up with `:adjust`.

**Deliberately not built (decision 16).** Listed in [`deferred-work.md`](../deferred-work.md) under "hr-leave".

### Built (PR B: staff requests and approvals)

`apps/api/apps/hr_leave/leave_requests/`, on attendance's leave services (`attendance.md` §20 "Built (hr-leave PR B: staff subjects)").

- **Submission** (`services.submit_staff_leave`) runs under the staff member's leave lock, in order: the type is a staff type and active, a policy covers the person, both dates fall in one leave year (a request crossing a year end is refused; split it), no overlap with any other pending or approved request of any type, at least one working day, the type's longest run, the policy's notice period (not when HR files on someone's behalf), the attachment, and for a paid type the available balance. It then raises the balance's `pending_days` and snapshots the chain onto the request's steps, so a later policy edit leaves a pending request alone.
- **Entering a step** (`steps.on_step_current`). A `reports_to` step takes its assignee from the person's manager *when it becomes current*, read fresh (an active staff record with an active user). A step that nobody may decide is **skipped** (decision 3): no manager, or the only holder of a role step is the subject. When every step skips, one `any` step is added. That step can still have no one (HR files for the only approver), so whenever the step entered has no eligible person, `hr.leave-unassigned` goes to the `.manage` holders whose scope reaches the person's campus, other than the subject and the submitter, to `:reassign` it or `:decide-as-admin`.
- **Who decides a step** (`eligibility.step_refusal`, the one rule the decision, the queue and the notices share). Never the subject or the submitter, and never two steps of one request by one person. A step with an assignee is decided by that user alone: a `reports_to` assignee needs no approve key, any other assignee does. A `role` step needs the role. Everything else needs `hr.leave-request.approve` with a scope that reaches the subject's campus (`all`, or `campus` naming it).
- **Counters.** Approve moves the days from pending to used; reject and cancel release pending; cancelling or revoking an approved request releases used. Reassign moves nothing. When the balance's year has already ended, the same transaction re-runs `close_year_for_balance`, so the next year's carry follows the late decision; if that close fails, the decision fails with it (ruling 29).
- **HR overrides.** `:reassign` points the current step at another active user of the school with an active staff record (not the subject or the submitter). `:decide-as-admin` decides the current step without the step rule but still never for the subject, the submitter or a second step. `:revoke` withdraws an approved request, its attendance rows and its used days; a pending request is refused (422) and is cancelled instead. One audit row with the reason.
- **Bulk approve** sorts the requests by staff id before taking any lock (decision 7) and decides each in its own savepoint. An item whose `level` is no longer current is `refused` (`conflict`) on its own. Each item reports `approved`, `pending` (a step approved, more to come), `refused` (with the error code), `not_found` or `failed`; each decided one gets an `approve` audit row with the level before and the note.
- **On behalf.** HR files for a person only inside `hr.leave-request.manage`'s scope; anyone else is a 404, never a 422 (ADR-0004).
- **Cover.** Approval asks timetable for cover from today on, linked by `leave_request_id`; cancelling or revoking an approved request withdraws the open proposals (`attendance.md` §20).
- **Notices.** `hr.leave-submitted` goes to whoever may decide the current step, each time a step becomes current. `hr.leave-decided` goes to the requester when an intermediate step is approved ("approved at step 1 of 2"), and on the final decision to the requester and the `.manage` holders whose scope reaches the person's campus.
- **Attachments.** A request may attach only a file its filer uploaded (on behalf, the HR filer's own upload) under the staff purpose `hr.leave-attachment` (`hr_leave/uploads.py`, module-gated, not portal-uploadable), so no one can attach, and then download, a colleague's document. The purpose is not attendance's: the student endpoint accepts any staff upload of its own purpose, so a shared purpose would let a staff document be attached to a student request.

### Built (PR C: reminders, LOP, history and reports)

`apps/api/apps/hr_leave/reminders.py` (read-only over the leave tables; the only write is the notification), `lop/`, `staff_history/` and `reports/` (all read-only).

- **Escalation** (`hr.leave-escalation`, in-app and email). A pending staff request whose current step has waited a positive multiple of `escalation_days` (`hr_settings()`, default 3) is escalated: day 3, 6, 9, never 4. The wait counts from the previous step's decision date, else the request's creation date. Recipients are the step's eligible users (`steps.eligible_user_ids`, the same rule as the queue) plus HR: the holders of `hr.leave-request.manage` whose scope reaches the subject's campus (`hr_recipients`, as for decision notices). Never the subject or the submitter.
- **Coverage** (`hr.leave-coverage`, in-app). On the day an approved staff request starts, the subject's `reports_to` user (when active) and HR (the same `hr_recipients` rule) are told once; a repeat run sends nothing.
- **Schedule.** `remind_pending_leave` (05:00 UTC) and `notify_leave_coverage` (05:10 UTC) are daily beat sweeps through `for_each_tenant`, skipping a school that is not in use (`operational_tenant_ids`; the year-close sweep skips it too) or without both `module.hr` and `module.attendance` on (the pair every hr route needs). Both are idempotent: an escalation notice is keyed on the step and the wait (day 6 still follows day 3), and a coverage notice on the request, so a redelivered or re-run sweep sends nothing twice. A day the beat misses is not caught up, and coverage is not sent for a request approved after the 05:10 UTC run on its start day. "Today" and the day a step became current are the school's dates, in its timezone, but the run times are fixed in UTC for every school (per-school run times are in `docs/deferred-work.md`). Each notice runs in its own savepoint: one that fails is rolled back and logged with the request and tenant ids, and the sweep goes on.
- **LOP summary** (`lop/`, `GET /lop-summary`). Approved requests of an unpaid type (`is_paid = false`) overlapping the range, counted per staff member. Only the working days inside the range count: a request from 30 January to 2 February gives two days to January and two to February. The days come from `attendance.services.leave_days_inside`, which shares `leave_days_between`'s calendar and half-day rule and reads the settings once for the whole report. The range is at most `MAX_LOP_RANGE_DAYS` (62) days. Freezing the figure at payroll run is deferred with payroll.
- **Staff history** (`staff_history/`, `GET /staff/{id}/history`). A discriminated union per ADR-0022. Designation and department changes come from the `update` audit rows of `PATCH /staff/{id}` (their `*_id` and `*_name` before and after), so a change made before auditing, or outside that endpoint, is not shown. Qualification and document events appear only when the caller also holds `staff.qualification.view` or `staff.document.view` for that staff member and, for a colleague's, a manager's key too ([ADR-0060](../decisions/0060-file-purposes-closed-by-default.md)). The timeline makes five queries whatever the number of events. Qualification and document events also need `module.staff` on: with it off, staff-management answers 403 `module_disabled` for both, so the timeline drops them (`services.visible_kinds`). Designation and department names still show, as the staff record's own audit holds them.
- **Reports** (`reports/`, `GET /hr-reports/{kind}`, `POST /hr-reports/{kind}:export`). One builder per kind in `reports/builders.py`; `build_rows(kind, *, filters: ReportFilters, user, permission, also=None, limit=None) -> list[dict]` is the one entry point the inline read, the export job (`tasks.export_hr_report_task`) and PR D's summary call (which passes `also`, a second key whose scope narrows the staff further). **Record scope is applied inside it**: `scoped_staff` narrows the staff records by the role scope of the key the request was admitted on (`STAFF_SCOPE`: campus, `own` as the linked user, `assigned` as the department-head hook), then by campus, department and designation, and every kind reads only those staff. The job carries the requester and that key (`core.exports.scope`), so an export never covers more staff than its requester could read inline. Per kind:
  - `leave-balance`: balances whose leave year overlaps the range, with `available_days` and `overdrawn` (used and held days exceed entitlement and carry; decision 8's flag, fixed with `:adjust`).
  - `leave-register`: staff requests overlapping the range, any status, with each step's decision and approver name. The reason is left out (often medical).
  - `absence-calendar`: approved leave per person per working day, or per Monday-to-Sunday week (`view=weekly`) with `days_out` summed inside the range. A single-day half-day counts 0.5, and a person's day counts at most 1 when approved requests overlap; holidays and non-working days are skipped (`school_organization.calendar.working_day_map`, one settings read).
  - `attendance-exceptions`: late arrivals, early departures and uninformed absences (an `absent` day with no pending or approved staff leave covering it), read through `attendance.services.staff_exceptions` (ADR-0013). A day both late and early gives two rows.
  - `lop`: `lop.services.lop_summary` over the covered staff, so it matches `GET /lop-summary`; the range cap is the same 62 days.
  - `staff-history`: `staff_history.services.timeline` for one person, who must also be readable under both `staff.staff.view` and `hr.staff-history.view` (404 otherwise). `staff_history.services.readable_staff` decides that for the history endpoint, the inline report and the export request alike, with the same `visible_kinds` rule. `detail` is the event's detail as `GET /staff/{id}/history` types it.
  Exported files flatten a nested list or object into one cell of text (`tabular_rows`). The files use the server-written purpose `hr.report-export`.

### Built (PR D: detectors, AI-HRL-01 and AI-HRL-02)

`apps/api/apps/hr_leave/analytics/`. Deterministic rules, no model call and no gateway request (ADR-0044); labelled advisory and never read by any decision path. Each has its own flag, default off, and the `ai.gateway` kill switch also turns it off, since a school that turns AI off expects every AI feature off.

- **AI-HRL-01, `GET /hr-anomalies`** (`anomalies.detect`). Over a trailing window (default 180 days), on approved leave and the staff register (read only):
  - `adjacent_weekend_sick`: at least 3 sick days next to a non-working weekday, making up at least 60% of the person's sick days. Sick types are `anomaly_rules.sick_leave_type_ids`; `/hr-settings` accepts only this school's staff (or both) types. It validates on write only, so the detector re-reads them: a value that is not a list of UUID strings of this school's alive staff (or both) leave types counts as none, the rule is off, and `rules` gives the reason, telling "none set" from "set but no longer valid".
  - `pre_holiday_cluster`: at least 2 leave starts with at most 1 working day (the start included) before a holiday of the person's campus.
  - `lateness_outlier`: at least 10 late marks, with a mean `late_minutes` above the mean plus 2 SD of the **other** members' late marks in the same department (so the outlier does not raise their own bar). Staff without a department, or with fewer than 3 colleagues with late marks, are not compared. A department may span campuses, so the evidence carries only the person's own figures and `above_department_norm`, never the colleagues' mean or SD.
  - Every threshold is a named default that `anomaly_rules` overrides (`adjacent_weekend_min_days`, `adjacent_weekend_min_share`, `pre_holiday_min_starts`, `pre_holiday_working_days`, `lateness_min_marks`, `lateness_sd_multiplier`, `lateness_min_peers`), settable through `PATCH /hr-settings` within bounds declared once in `settings/services.py`, which the reader also applies: a stored value outside them, or malformed, falls back to the default.
  - The rules run over the whole school, so the department figures do not depend on who asks; the list is then narrowed to the staff that `hr.report.view`'s scope reaches (`STAFF_SCOPE`, as the reports: campus, `own` as the linked user, `assigned` as the department-head hook), and to `campus` when given.
- **AI-HRL-02, `coverage_risk` on the request detail** (`coverage.risk`). For each working day of a pending request, the subject's department is counted: staff who have joined and not left (exited statuses excluded), and those away if it is approved (the subject plus everyone with approved leave that day). The worst day is returned with `ratio` (the share present) and `below_threshold` (`ratio < coverage_min_ratio`, default 0.7). Shown only to a caller who may decide the current step or holds `.manage` for the row, never to the request's own subject; approval, bulk approve and the HR overrides never call it, so a request below the threshold is still approved (`test_approve_ignores_coverage_risk`). The head-count spans every campus of the department, but the working days come from the subject's campus calendar ([deferred](../deferred-work.md)). The high-absence-day forecast is deferred.

### Built (PR D: AI-HRL-03 report summaries)

`apps/api/apps/hr_leave/ai.py`, `reports/summary_view.py`, `prompts/report_summary_v1.txt`. A model call through `core.ai.service.run_feature`, built as AI-FEE-02 is ([fees-finance](fees-finance.md) §14).

- **Two names, as fees has.** The gateway feature key is `hr.report-summary` (the audit row's `feature_key`, the eval suite); the tenant flag is `ai.hr-report-summary` (`features.SUMMARY_FEATURE`, default off). Fees pairs `fees.report-summary` with `ai.fee-report-summary` the same way.
- **The request.** `non_atomic_requests`: `initial` runs in one transaction, the rows are read in a `tenant_atomic`, and the provider is called with none open. Both AI switches are read first, in the same `tenant_atomic` (`ai.is_enabled`): off, no rows are built and the gateway records the `disabled` row and answers 403. The read stops one row past `SYNCHRONOUS_ROW_LIMIT` (2000); more is a 422 asking for narrower filters, with no model call, because the facts are built in Python from every row (aggregating in SQL is deferred work). The rows come from `builders.build_rows` with `permission="hr.report.view"` and `also=` the route's `hr.report.summarize` (ADR-0031 decision 3), so a summary covers only staff the caller may both read and summarise; there is no second query path.
- **What reaches the prompt** (`CONTEXT_ALLOWLIST`, per kind): the period, row and staff counts, each kind's totals (days entitled, used, pending, available, carried forward and overdrawn count; requests by status, days requested in any status and days approved; days out; exceptions by type and late minutes; unpaid days), and a per-person table of the same figures, at most 50 lines, cut by the kind's size column. A leave-register line counts approved days only, so a person whose requests were rejected or cancelled is never ranked as taking the most leave. Leave-balance figures are sums across every leave type and every leave year overlapping the period; the prompt says so. Staff are `Staff-N` (name and employee number together, so namesakes stay apart), restored after validation as "Name (EMP-n)", so the reader can tell two people of one name apart. Department names are school-typed text, fenced inside `<report_data>` and neutralised. A LOP line has no department.
- **Grounding.** Every figure is a `{{fact:key}}`; a digit the facts do not hold is refused (`503 ai_unavailable`, an audit row `refused`). An empty report records an `ok` row and calls no provider.
- **Evals.** `tests/evals/report_summary_golden.json`, 14 cases over the five kinds, 4 adversarial (injection in a department name, "name the staff", numbers in words, "recommend dismissing"). No `baseline.json` is committed yet, and the `ai-evals` workflow scores only `fees.report-summary` on a pull request; see [deferred-work](../deferred-work.md).
- **Shared with fees.** The fenced prompt, the digest and the table cut live in `core/ai/context.py` (`report_context`, `input_digest`, `downsample`); fees' `ai.py` now calls them.

### Built (PR E: dashboard, My leave)

`apps/dashboard/src/features/hr/my-leave/`, at `/hr/my-leave`, under a new **HR** sidebar group and tab bar (`features/hr/hr-sections.ts`; the group shows to anyone holding an `hr.*` key, My leave to a holder of `hr.leave-request.create`). Services: `leave-balances`, `staff-leave-requests` and `hr-settings` in `src/services/modules/`.

- **Balances.** One card per leave type for the leave year that holds today (the newest year when none does): the available days, and the used, pending and entitled (plus carried) days behind them. Shown to holders of `hr.leave-balance.view`.
- **New request.** Leave type (active staff and both-audience types), dates, a day part only when both dates are the same date (widening to a range drops a half day already picked), a reason of up to 1000 characters, and a document when the type `requires_attachment`, uploaded first under `hr.leave-attachment`. The toast gives the server's `days_count`. A server refusal shows under the field it names, or as the form's message when it names no visible field (a leave-year boundary, the balance). One submit per attempt.
- **My requests.** Server-paged, newest start date first, filtered by status and leave type, the view in the URL (ADR-0024). Each row shows the current step ("Step 1 of 2: Imran Siddiqui", or the step's kind before an assignee is resolved). Cancel shows on a pending or approved request that has not started, to a holder of `hr.leave-request.update`; the server checks the same. Taking approved leave back is HR's, on the approvals screen's "Approved" view.
- **Timeline.** A row opens a sheet with the dates, day part, days, reason, every step in order (its kind and assignee, decision, who decided and when, the note; a step a rejection cut off reads "Not reached") and the document's download through the request's own `attachment:download`.

- **Only the caller's own rows.** Both lists are read with `mine=true` (§16), added in this PR: without it a manager's list also carries their reports' pending requests and HR's every row in their scope. Approving those is the approvals queue's job (PR F).

### Built (PR F: dashboard, F1 approvals queue)

`apps/dashboard/src/features/hr/approvals/`, route `/hr/approvals`, on the `staff-leave-requests` and `leave-balances` service modules. The list and the single decisions go through `src/services/approval-queue.ts`.

- **Queue.** "Awaiting me" lists `?status=pending&awaiting_me=true`, soonest start first, page-numbered. A holder of `hr.leave-request.view` can switch to "All pending" (no `awaiting_me`), which offers HR's override but no Approve, Reject or selection, since the step rule decides who may approve. The sidebar entry shows for `hr.leave-request.create`, `.approve` or `.manage`: any staff member may be someone's `reports_to` manager. The server decides; the client hides Approve and Reject on a request the viewer submitted or is the subject of (`subject_user_id`).
- **Decisions.** Approve takes an optional comment. Reject requires one, and so does the server (400 on `note`). A decision refreshes the queue and the balances.
- **Bulk approve.** Selected rows of the own queue, at most 50 (the serializer's limit), with an optional comment. When every item is decided, a toast closes the dialog. Otherwise the dialog stays open on one line per request (its outcome, and the server's sentence for a refusal), and the queue refreshes.
- **HR overrides** (`hr.leave-request.manage`, never on a request the viewer submitted or is the subject of). "Reassign step" picks an active staff member with a sign-in (`/staff?search=`), never the subject or the submitter, and requires a reason. "Approve/Reject as administrator" requires a reason (`note`).
- **Approved leave** (`hr.leave-request.view`). The "Approved" view lists `?status=approved`, newest start first, with no step or assignee, and a holder of `staff.staff.view` can narrow it to one staff member (`?staff=`). For a holder of `hr.leave-request.manage`, "Take back leave" calls `:revoke` with a required reason, after the leave has started too, and never on their own leave. The request becomes `cancelled`; the list, balances, staff register, HR reports and substitutions refresh. Confirmed cover stays.
- **Context.** A row opens a sheet with the reason, the chain and, when the detail carries `coverage_risk`, a coverage warning labelled "Advisory"; the field is the generated `CoverageRisk`, shown only when present. The balance shows only to holders of `hr.leave-balance.update`, since everyone else gets a 404 for another person's balance.
- Tests: Jest `features/hr/approvals/__tests__/` and the service tests; mocked journey `e2e/tests/dashboard/hr-approvals.spec.ts`.

### Built (PR F: dashboard, F2 configuration)

Backend additions that the configuration screens read:

- **`GET /leave-policies/approver-roles`** (any of `hr.leave-policy.create`, `hr.leave-policy.update`, `hr.settings.update`, `school.settings.update`: whoever can save a chain). The roles a chain's `role` step may name, from `core/approvals/chain.py::assignable_roles`, the one rule the chain validator also reads, so the list never offers a role a save would refuse.
- **`GET /leave-balances/{id}/adjustments`** (`hr.leave-balance.update`). A balance's `:adjust` history, newest first, page-numbered. The balance resolves through the same scope as `:adjust`, so a balance outside the caller's campus is a 404. The rows come from `core.audit.services.audit_trail`, which filters by school itself because `audit_logs` has no RLS. Each row's delta, reason and before/after days come from the audit snapshot of that adjustment.
- **`staff_user_id` on a balance.** The staff member's sign-in, so the screen can disable Adjust on the viewer's own balance before the server refuses it.

Screens, each a tab under `/hr` shown by its own key (`features/hr/hr-sections.ts`):

- **`/hr/leave-types`** (the tab shows for `hr.leave-type.create`, `.update` or `.delete`; Add and Edit follow their own keys). Cursor-paged, as `LeaveTypeViewSet` keeps the default paginator. Name, code, who it applies to, paid, attachment needed and the longest run.
- **`/hr/leave-policies`** (the tab shows for `hr.leave-policy.create` or `.update`). Page-numbered, searchable by name and filtered by leave type. The quota, accrual, carry-forward, notice and effective dates; "Who it applies to" ticks campuses, departments, designations and staff types (none ticked in a group means everyone). Turning off "Use the school's approval chain" opens the chain editor: up to five ordered steps, "Their manager" only as step 1, and a role step picks a role by id from `approver-roles`. If the roles can't load, the editor says so and offers no role step.
- **`/hr/balances`** (`hr.leave-balance.update`; the `hr.year-close` notice links here). Balances filtered by leave type and leave year, page-numbered (`?page=` in the URL), cached under their own key so My leave's balances never share it. Adjust takes a signed half-day change and a required reason and is disabled on the viewer's own row; History lists the adjustments newest first. "Close leave year" takes the year's last day, polls the job, and shows the closed and carried totals, the overdrawn count, or, when there is no next academic session, that the close was deferred.
- **`/hr/settings`** (`hr.settings.update` or `school.settings.update`; read-only with a view key). The leave year, the default approval chain ("Any approver" or the chain editor), escalation days and minimum cover; Save PATCHes the whole object. When `leave_year_locked` is true the leave year fields are disabled with "The leave year rule is fixed once leave balances exist. Contact support to change it."; without `school.settings.update` they are disabled and say only that key can change them.
- Tests: Jest `features/hr/config/__tests__/` and the service tests; mocked journey `e2e/tests/dashboard/hr-config.spec.ts`.

### Built (PR G: dashboard, reports, LOP, staff history and AI panels)

Services: `hr-reports` (`/hr-reports/{kind}`, its `:export` and `:summarize`, `/lop-summary`, `/hr-anomalies`) and `staff-history` (`/staff/{id}/history`) in `src/services/modules/`. Every screen shows for `hr.report.view` (`features/hr/hr-sections.ts`). "Export PDF" is off for a report of more than 2000 rows, because such a PDF always fails. An export goes on when the user changes page.

- **`/hr/reports/{kind}`** (`features/hr/reports/`; `/hr/reports` redirects to the leave register). One tab per kind: leave register, leave balances, absence calendar, attendance exceptions, loss of pay and staff history. The staff history tab shows only to a holder of both `hr.staff-history.view` and `staff.staff.view`, the keys its report needs. A tab change keeps the shared filters. The form shows only the filters the kind takes (range, campus, department, designation, leave type, staff, calendar view) and checks the range in the serializer's order before it runs. The filters live in the URL (ADR-0024), so a link runs the report. Up to the inline ceiling the rows show in the shared `ReportGrid`. A larger report is a job, polled with the shared report job panel, which then offers the CSV.
- **Export** (`hr.report.export`): CSV, XLSX or PDF, always a job, polled and downloaded through the shared `ReportExportButtons`.
- **AI summary** (AI-HRL-03, `hr.report.summarize`). "Summarize report" asks for a summary of the report on screen. The summary is labelled "AI-generated, read-only", and it shows the budget warning when `meta.budget_warning` is true. It has no publish or share action (invariant 5).
- **Patterns worth a look** (AI-HRL-01). The anomaly list for the campus of the report on screen (editing the form re-reads nothing until the report runs), labelled "Advisory". Each flag gives its evidence: sick days next to weekends with their dates, leave starting before a holiday, or late marks against the department. A rule that did not run is named with "Not checked". The coverage-risk badge (AI-HRL-02) is the approvals sheet's, from PR F.
- **Flags.** The API exposes no flag read, so a panel is hidden when its endpoint answers 403 `module_disabled`. The anomaly panel hides on load. The summary panel hides after the first refused request (`docs/deferred-work.md`).
- **`/hr/lop`** (`features/hr/lop/`). Loss of pay for a range (default: this month, at most `LOP_MAX_RANGE_DAYS`) and a campus, both in the URL. A backward or too long range shows the rule and sends no request.
- **Staff history.** A "History" tab on the staff detail sheet, for holders of both `hr.staff-history.view` and `staff.staff.view`. The tab is a timeline of joining, transfers, designation changes, leave and exit. The staff feature exposes an extension point (`features/staff/staff-detail-tabs.tsx`: `StaffDetailTabsProvider`), and the `/staff` route plugs the HR tab in (`features/hr/staff-history/staff-history-extension.tsx`). The staff feature imports nothing from HR.
- Tests: Jest `features/hr/reports/__tests__/`, `features/hr/lop/__tests__/`, `features/hr/staff-history/__tests__/` and the service tests; mocked journey `e2e/tests/dashboard/hr-reports.spec.ts`.
