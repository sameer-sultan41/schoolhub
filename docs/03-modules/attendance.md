# Module: Attendance Management

> **Agent Context** — Load this block first.
> **Summary:** Daily and period-wise attendance for students, teachers, and all staff, including late-arrival/early-departure capture, post-hoc corrections with approval, the student leave request/approval flow, attendance reporting, and automatic parent absence alerts. Reduces manual registers to a two-minute daily task per section and gives leadership real-time visibility.
> **Co-load with:** `../02-architecture/auth-and-rbac.md` · `../05-database/entities/attendance.md` · `./hr-leave.md` · `./student-management.md`
> **Owns entities:** student_attendance, staff_attendance, attendance_corrections, leave_types, leave_policies, leave_balances, leave_requests, leave_approvals
> **Depends on modules:** student-management, staff-management, school-organization, timetable, hr-leave, communication

## 1. Purpose

Records who is present, absent, late, or on leave — for students (per day, optionally per period) and for teachers/staff (per day with check-in/check-out times). It also owns the correction workflow (fixing a wrongly marked record requires an approval) and the **student** leave request/approval flow. Staff leave *policy* detail (quotas, balances, payroll integration) is specified in [`hr-leave.md`](hr-leave.md); the underlying leave tables are shared and defined in this module's entity doc.

The module feeds parent notifications (absence alerts), the timetable module (substitutions triggered by absent teachers), payroll (staff attendance/leave inputs), and reporting/AI (anomaly and at-risk detection).

## 2. Business Objective

- Cut daily attendance capture to under 2 minutes per section and eliminate paper registers.
- Notify guardians of unexplained absences the same morning, improving safeguarding and reducing front-desk call volume.
- Provide auditable, correction-controlled attendance data trusted for report cards, exams eligibility, payroll, and compliance reporting.

## 3. Target Users

| Role | How they use this module |
| ---- | ------------------------ |
| `teacher` | Marks student attendance for assigned sections/periods; views own staff attendance |
| `class_teacher` | Marks homeroom attendance, requests corrections, first-level approver for student leave |
| `principal` / `vice_principal` | Approves corrections and student leave escalations; oversight dashboards |
| `school_admin` | Configures leave types/policies, marks staff attendance, takes a student register when the teacher is away, manages defaults |
| `hr_staff` | Records staff attendance, late arrivals, early departures; manages staff leave data (detail in hr-leave) |
| `student` | Views own attendance; submits own leave requests (where tenant allows) |
| `guardian` | Views children's attendance; submits leave requests on a child's behalf; receives absence alerts |

## 4. Permissions

Permissions follow the RBAC model in [`auth-and-rbac.md`](../02-architecture/auth-and-rbac.md). Permission keys use `<module>.<resource>.<action>`. Module-specific verb declared here: `mark`.

| Permission key | Description | Default roles |
| -------------- | ----------- | ------------- |
| `attendance.student-attendance.view` | View student attendance (record-scoped: `own`, `assigned`, `all`) | `teacher`, `class_teacher`, `principal`, `vice_principal`, `school_admin`, `student` (own), `guardian` (own children) |
| `attendance.student-attendance.mark` | Mark/edit same-day student attendance | `teacher`, `class_teacher`, `school_admin` |
| `attendance.student-attendance.import` | Import a historical register during tenant onboarding (§9) | `it_admin` |
| `attendance.staff-attendance.view` | View staff attendance (own for all staff; `all` for admin roles) | `hr_staff`, `school_admin`, `principal`; every staff role (own) |
| `attendance.staff-attendance.mark` | Record staff check-in/out, late arrival, early departure | `hr_staff`, `school_admin` |
| `attendance.correction.create` | Request a correction to a locked attendance record, or send a locked day's register for approval | `teacher`, `class_teacher`, `hr_staff`, `school_admin` |
| `attendance.correction.approve` | Approve/reject correction requests and late registers | `principal`, `vice_principal`, `school_admin` |
| `attendance.leave-request.create` | Submit a student leave request | `student` (own), `guardian` (own children) |
| `attendance.leave-request.view` | View leave requests (scoped) | requesters (own), `class_teacher` (assigned), `principal`, `vice_principal`, `school_admin` |
| `attendance.leave-request.approve` | Approve/reject student leave | `class_teacher`, `vice_principal`, `principal` |
| `attendance.report.view` / `attendance.report.export` | Run and export attendance reports | `principal`, `vice_principal`, `school_admin`, `hr_staff`; `class_teacher` (assigned) |

Staff leave approval uses `hr.leave-request.approve` and is specified in [`hr-leave.md`](hr-leave.md). Approvers cannot approve requests they initiated (segregation of duties per RBAC doc §2.4).

**Who `.mark` reaches** is decided by record scope and assignment, not by the key alone (§11, [ADR-0028](../decisions/0028-one-attendance-mode-per-tenant.md)): `all` scope marks any section; `campus` scope marks its own campus's sections; with `assigned` scope, the section's class teacher marks it, and in period mode so does the teacher of the section's lesson in that period on that date — a confirmed substitute **replaces** the absent teacher for that date. The register read and `my-registers` take `.mark` too: a reader who cannot submit has no use for the marking form. The attendance mode and lock window (`/attendance-settings`, §16) are read with `school.settings.view` and changed with `school.settings.update`, school-organization's keys for `tenant_settings`; this module declares none of its own for them.

## 5. Main Features

1. **Student attendance marking** — per section per day (default) or per period (tenant-configurable), statuses: present, absent, late, half-day, excused, on-leave. Bulk "all present" then exceptions.
2. **Teacher & staff attendance** — daily status plus check-in/check-out times; teachers are staff, so one mechanism covers both.
3. **Late arrival & early departure** — captured as times against the tenant's configured school-day window; minutes late/early computed and reportable.
4. **Student leave requests & approvals** — guardian/student submits with reason and optional attachment; configurable approval chain (default: class teacher, escalation to vice principal for long leaves). Approved leave auto-marks the dates as `on_leave`.
5. **Attendance corrections with approval** — past records are locked after a tenant-configurable window (default: end of day); changes go through a correction request reviewed by an approver, preserving before/after values. A register nobody filled in before the lock is filled in late and **sent for approval** with a reason, as one request for the class; its marks are saved only when a second person approves it ([ADR-0081](../decisions/0081-late-registers-need-approval.md)).
6. **Attendance reports** — registers, summaries, defaulter lists, staff punctuality (§13).
7. **Parent notifications** — automatic absence alerts and late-arrival notices per tenant preference (§12).

## 6. Sub-features

- **Marking:** roster auto-loaded from `student_enrollments`; pre-filled from approved leave; duplicate-mark protection; offline-tolerant re-submission (idempotent per student+date+period).
- **Late/early:** grace-period minutes per tenant; repeated-lateness thresholds trigger reports and (optionally) guardian notices.
- **Student leave:** leave types configured per tenant (`applies_to = student|both`); attachment (e.g. medical note) required per leave type; cancellation allowed until start date; overlapping-request rejection.
- **Corrections:** reason mandatory; approver sees before/after diff; approved corrections update the record and keep the correction row as audit trail; all correction traffic also lands in `audit_logs`.
- **Reports/exports:** CSV/Excel/PDF; scheduled monthly register export (background job). The `source` field reserves biometric/RFID ingestion (scope §21) without schema change.

## 7. Workflows

### 7.1 Daily student attendance & absence alert

```mermaid
flowchart TD
    A[Teacher opens section roster for today] --> B{Approved leave exists?}
    B -- yes --> C[Rows pre-marked on_leave]
    B -- no --> D[Teacher marks statuses]
    C --> D
    D --> E[Submit attendance]
    E --> F{Absent or late without leave?}
    F -- yes --> G[Queue absence/late alert to guardians]
    F -- no --> H[Done]
    G --> H
    H --> I[Records lock at end-of-day window]
    I --> J[Later change -> correction request]
    I --> K[Unmarked students -> late register sent for approval]
```

Steps: teacher (actor) loads roster → marks → submits; system fans out guardian alerts via communication module; records lock after the tenant window; subsequent changes require the correction flow, and students still unmarked a late register (gate for both: `attendance.correction.approve`).

### 7.2 Student leave request

```mermaid
flowchart TD
    A[Guardian/Student submits leave request] --> B[Status: pending]
    B --> C{Class teacher decision}
    C -- reject --> R[Rejected + notification]
    C -- approve --> D{Duration > escalation threshold?}
    D -- no --> E[Approved]
    D -- yes --> F{Vice principal decision}
    F -- approve --> E
    F -- reject --> R
    E --> G[Dates auto-marked on_leave]
    E --> H[Requester notified]
```

Approval chain is tenant-configurable (multi-tenancy doc §5); each step writes a `leave_approvals` row. The correction flow is analogous: requester → single approver → applied/rejected.

## 8. User Journeys

- **Teacher:** first period each day, opens Attendance → Register, picks today's class from "My registers", taps Mark all present, then the exceptions, and submits in under two minutes; sees a confirmation of how many rows were marked and how many guardian alerts were queued.
- **Guardian:** receives an 09:30 absence alert; if the child is sick, submits a leave request with a note from the portal; sees approval and the calendar update.
- **Class teacher:** reviews pending leave requests each morning; approves routine ones; a two-week request escalates automatically to the vice principal.
- **HR staff:** records staff check-ins (or reviews self check-ins), flags late arrivals, and exports the monthly punctuality report for payroll (hr-leave/payroll integration).
- **Principal:** watches the attendance dashboard — today's absence rate per class, chronic absentees, staff punctuality — and reviews AI anomaly flags (§14).

## 9. Inputs

- Marking form / bulk grid per section (statuses, times, remarks).
- Staff check-in/out entries (manual now; device feed later).
- Leave request form: leave type, date range, part-day flag, reason, optional file (via platform file upload flow).
- Correction request form: target record, new values, reason.
- CSV import of historical attendance during tenant onboarding (`attendance.student-attendance.import` granted to `it_admin` during migration). **Built** — `POST /api/v1/student-attendance-imports`. The key was named here in prose and missing from §4's table; it is now in both.

## 10. Outputs

- Attendance records (student & staff), correction audit trail, leave request/approval records.
- Guardian notifications (§12); webhook events `attendance.absent-marked`, `leave.approved` (recommendation).
- Report exports (CSV/Excel/PDF); attendance summaries consumed by report cards (examinations module) and payroll (hr-leave).

## 11. Validations

- One attendance row per student per date (per period when period mode is on); enforced by unique constraints.
- Marking date cannot be in the future; cannot mark on tenant-configured holidays/weekends (academic calendar from school-organization).
- Who may mark a register (`register.may_mark_register`, one predicate for the register read, `my-registers` and `:bulk-mark`; amended by [ADR-0028](../decisions/0028-one-attendance-mode-per-tenant.md)): `all` scope; `campus` scope on the section's campus; with `assigned` scope, the section's class teacher; and, in period mode, the teacher of the section's lesson in that period on that date, read from the version-aware, cover-aware timetable for that date (never today's grid). A confirmed substitute replaces the absent teacher, who may not mark the covered period. `own` scope alone marks nothing. A register the caller may not mark is a 404 on the read and a 422 on `section_id` at `:bulk-mark` for an `assigned` caller.
- One mode at a time: in daily mode a `period_id` is refused; in period mode it is required, and a break, a period with no lesson for the section that date, or any period while `module.timetable` is off is refused (422 on `period_id`, on the register read and at `:bulk-mark` alike). A student with a daily `on_leave` row for the date is refused in every period register, so no absence alert goes for them. A period row's lateness runs from its period's start, with the tenant's grace minutes.
- A closed or archived session's registers are read-only (`meta.unmarkable_reason = session_closed`; `:bulk-mark` answers 422).
- Leave: `start_date ≤ end_date`; no overlap with an existing approved/pending request for the same person; attachment required if the leave type demands it; requester must be the student or a linked guardian.
- Corrections: only against locked records; new value must differ; approver ≠ requester, and a staff correction's approver is not the staff member it is about, even when someone else raised it (422 on `reviewed_by`).
- Late registers: only for a date past the lock window (422 on `attendance_date`), and only students with no record that day (409). Every marking rule above runs when the register is sent and again when it is approved; a failed approval saves nothing and leaves the request pending. One pending request per section, date and period (409). Approver ≠ sender (422 on `reviewed_by`).
- Staff check-out must be after check-in; late/early minutes computed server-side, never client-supplied, and only for a present, late or half-day row.

## 12. Notifications

| Event | Recipients | Channels | Template ref |
| ----- | ---------- | -------- | ------------ |
| Student marked absent (no approved leave) | Guardians of the student | Push, SMS, email (tenant preference) | `attendance.absence-alert` |
| Student late arrival | Guardians | Push, in-app | `attendance.late-alert` |
| Leave request submitted | Approver(s) at current step | In-app, email | `attendance.leave-submitted` |
| Leave approved / rejected | Requester (guardian/student) | Push, in-app, email | `attendance.leave-decision` |
| Correction approved / rejected | Correction requester | In-app | `attendance.correction-decision` |
| Chronic absence threshold crossed | Class teacher, principal | In-app, email | `attendance.chronic-absence` |

Absence and late alerts go only for a date still inside the lock window (on or after the school's today − `lock_window_days`, read the way the lock reads it): an approved late register, or an imported one, writes its rows and alerts no one, since a guardian must not get a weeks-old absence as news. Only a guardian with a live, portal-enabled link and an account can be alerted, and the count the register shows after saving (`meta.alerts_queued`) is the students for whom an alert reaches one. An invited guardian who has not yet set a password has an account, so they count.

Channels and delivery behavior follow [`notifications.md`](../02-architecture/notifications.md).

## 13. Reports

- **Daily attendance register** — per section/date; filters: campus, class, section, status; export CSV/PDF.
- **Student attendance summary** — percentage per student over session/term; grouping by class/section; feeds report cards.
- **Defaulter / chronic-absence report** — students below a configurable attendance threshold.
- **Late-arrival report** — students and staff, count and total minutes, per period range.
- **Staff attendance & punctuality report** — per department/designation; export for payroll.
- **Leave report** — requests by type/status/date range (student leave here; staff leave in hr-leave).

All reports respect record scopes (a class teacher sees assigned sections only) and role visibility per RBAC.

**In the reporting catalog** ([reporting-analytics](reporting-analytics.md) §20) the six kinds of `GET /reports/attendance-summary` hold the same rows, by the same keys and record scope. The defaulters' threshold is a filter there, 75% when none is given. **Attendance by class** (`attendance.class-summary`) is only in the catalog: days present, absent and late in each class, and the percentage of its counted days present, by the same day and rate rules as the student summary (§20). A day belongs to the class it was marked in, and the campus and class filters choose among those days, so a class shows the same figures with and without them. A class teacher picks a lesson from the school-wide periods and those of the campuses where they have a section.

## 14. AI Capabilities

Cross-referenced to [`ai-features.md`](../04-ai/ai-features.md); all AI outputs are advisory and require human review before any action.

- **AI-ATT-01 — Attendance anomaly detection:** flags unusual patterns (e.g. absences clustered on specific weekdays/periods, sudden drops, section-level outliers) for class teacher/principal review.
- **AI-ATT-02 — At-risk / dropout-risk indicator (attendance signal):** combines attendance trend with academic signals to surface students needing intervention; visible to `principal`/`class_teacher` only.
- **AI-ATT-03 — Parent communication suggestions:** drafts absence follow-up messages for guardians; a staff member must approve/edit before sending (human-approval mandatory).
- **AI-ATT-04 — Natural-language attendance queries:** e.g. "Which Grade 6 students were absent more than 3 days this month?" answered within the querying user's permission scope.

## 15. Database Entities

All tables are tenant-scoped per [`multi-tenancy.md`](../02-architecture/multi-tenancy.md). Full column-level specs: [`../05-database/entities/attendance.md`](../05-database/entities/attendance.md).

- `student_attendance` — one row per student per date (optionally per period).
- `staff_attendance` — one row per staff member per date with times.
- `attendance_corrections` — requested changes to locked records + approval outcome.
- `late_registers` — a locked day's register as sent, waiting for or after its decision.
- `leave_types` — tenant-configured leave categories for students and staff.
- `leave_policies` — quota/accrual rules per leave type (staff detail governed by hr-leave).
- `leave_balances` — per-staff entitlement/usage per period (consumed by hr-leave/payroll).

> **Ownership, settled.** [`hr-leave.md`](hr-leave.md) §15 claims the same five leave
> tables, and only one Django app can ship the migration. **This module owns them**
> (`apps/api/apps/attendance/migrations/0003_leave_system.py`) because it ships first;
> **hr-leave adds no tables** and layers the staff policy semantics, accrual/carry-forward
> jobs and the configurable multi-step approval engine on top — which §1 above already
> says in prose. `leave_policies` and `leave_balances` are created here and read by
> nothing in this module: they are staff concepts, and the entity doc is explicit that
> students have neither.
- `leave_requests` — student and staff leave requests.
- `leave_approvals` — per-step approval records for leave requests.

## 16. API Requirements

Conventions per [`api-architecture.md`](../02-architecture/api-architecture.md).

- `GET /api/v1/student-attendance` — filters: `date`, `date__gte/lte`, `class_id`, `section_id`, `student_id`, `period_id`, `academic_session_id`, `status`, `is_locked`; cursor pagination.
- `POST /api/v1/student-attendance:bulk-mark` — idempotent bulk upsert for one section+date(+period). A named `academic_session_id` must contain the date, in either mode (422 on that field).
- `GET /api/v1/student-attendance/register?section_id=&date=[&period_id=]` — one register: the section's active roster in roll-number order, each row with its record for that date (and period) and `on_leave`. Unpaginated by design (one section). `meta`: `attendance_mode`, `markable` and `unmarkable_reason` (`future`, `holiday` with `holiday_name`, `non_working_day`, `session_closed`) for the **date only** — a saved row's own lock is `record.is_locked` — plus `is_locked` (the date is past the lock window, so its unmarked students go through `/late-registers`), `late_register` (who sent the request now waiting for this register, and when: `id`, `requested_by`, `requested_by_name`, `created_at`; null when none is) and `academic_session_id`, the session containing the date. A date no session contains is refused in either mode (422 on `academic_session_id`). Keyed `attendance.student-attendance.mark`.
- `GET /api/v1/student-attendance/my-registers?date=` — the registers the caller's own Staff rows mark that date (default the school's today): in daily mode the sections they class-teach; in period mode the lessons they teach that day (less any a confirmed substitute took from them, and including any they cover), plus every effectively timetabled lesson that day of the sections they class-teach, one row per (section, period). Each row carries `marked_count`/`roster_count`, and every entry passes `:bulk-mark`'s marker and scope check (its date and session checks are not applied to the list). `meta`: `attendance_mode`, `date`. Keyed `attendance.student-attendance.mark`.
- `GET/PATCH /api/v1/attendance-settings` — the tenant's `attendance_mode`, `lock_window_days` (0–7) and `leave_escalation_threshold_days` (at least 1). PATCH merges only the keys sent, is audited, and refuses `attendance_mode: period` (422) while `module.timetable` is off. Keyed `school.settings.view` / `school.settings.update` (§4).
- `GET/POST /api/v1/staff-attendance` · `POST /api/v1/staff-attendance/{id}:check-out`
  - **List** filters: `staff_id`, `date`, `date__gte/lte`, `status`, `source`; `ordering` by `attendance_date` or `created_at`; cursor pagination. Each row carries `staff_name` and `employee_number`, and `is_locked` is the effective lock (the column, or the date past the lock window).
  - **POST** is an upsert per (staff, date), keyed `attendance.staff-attendance.mark` and answered `201` either way; a time left out is cleared. `late_minutes` and `early_departure_minutes` are computed server-side, and `source` is `self` when the caller is the staff member, else `manual`. Refused: a future, holiday or non-working date (422 on `attendance_date`), `on_leave` (422 on `status`), a check-out not after the check-in (400) and a locked row (409).
  - **`:check-out`** takes `check_out_time`: a 422 when the row has no check-in or the time is not after it, a 409 on a locked row; `meta.message` is "Check-out recorded.".
- `GET /api/v1/staff-attendance/register?date=[&department_id=]` — the staff register: the active staff **who had joined by the date** (`joining_date ≤ date`, so a past register is not padded with later hires), by last then first name, scoped as `/staff-attendance` is. Each entry is `staff_id`, `staff_name`, `employee_number`, `department_name`, `record` (null where the date is unmarked) and `on_leave` (approved staff leave covers the date, or the record says `on_leave`). Unpaginated; `meta.date`. An unknown or another tenant's `department_id` is a 404. Keyed `attendance.staff-attendance.mark`.
- `GET/POST /api/v1/attendance-corrections` · `POST /api/v1/attendance-corrections/{id}:approve` · `:reject`
  - **List and retrieve** take either `attendance.correction.create` or `.approve` ([ADR-0027](../decisions/0027-any-of-permission-keys.md)). Which rows a caller reads is their record scope, not the key that matched: `all` reads the tenant's queue, `campus` the requests whose target is on their campus (a student row's section, or a staff member's own campus: `AttendanceCorrection.filter_by_campus` covers both targets), and `assigned` or `own` only the caller's own requests. So an `assigned` holder of `.approve` has nothing to decide (its default holders are normally assigned school- or campus-wide; scope comes from the role assignment, not §4).
  - **Filters:** `status`, `subject_type` (`student` or `staff`), `student_attendance_id`, `staff_attendance_id` and `mine` (`true` is the caller's own requests; `false` is everyone else's, the approver's queue); `ordering` by `created_at` or `status`; cursor pagination.
  - **Each row** names its target for a reader: `subject_type`, the two target ids, `student_id`, `student_name`, `staff_name`, `employee_number`, `attendance_date` (the target's date), `period_name` (null for a daily row), `subject_user_id` (a staff correction's staff member's user, who may not decide it: `:approve` and `:reject` answer 422 on `reviewed_by` "An approver cannot decide a correction to their own attendance (§11)."; null for a student correction), `requested_by_name` and `reviewed_by_name`. A staff correction's student fields are null, and a student correction's staff fields. A user with no first or last name is a null name, never their email.
  - **POST** names **exactly one target**, `student_attendance_id` or `staff_attendance_id` (400 on `non_field_errors` otherwise), with `new_values` and `reason`; `subject_type` follows from the target. A student target may change `status`, `check_in_time`, `check_out_time` and `remarks`; a **staff target takes no `remarks`** (400 "Not correctable: remarks. …") and any staff status but `on_leave`. The target resolves through the caller's own record scope on that kind of row, the scope `GET /student-attendance` or `GET /staff-attendance` applies: out of scope, unknown or another tenant's is a **404**. (A student target used to resolve tenant-wide, so a campus-A teacher could raise, and on approval have applied, a correction to a campus-B row by its id.) An unlocked target is a 422 on its id field; a staff proposal whose check-out would not be later than its check-in, against the row as it would end up, is a 422 on `new_values`.
  - **Approving a staff correction recomputes `late_minutes` and `early_departure_minutes`** from the new status and times, with the helper marking uses (`services.staff_minutes`), as approving a student correction recomputes `late_minutes`. Only a present, late or half-day row has minutes: an absent row that kept its times counts none.
  - **`:approve` / `:reject`** take an optional `review_note` (500 characters) and answer `meta.message` ("Correction applied." / "Correction rejected."). A request already decided is a 409; the caller's own request is a 422 on `reviewed_by`.
- `GET/POST /api/v1/late-registers` · `GET /api/v1/late-registers/{id}` · `POST /api/v1/late-registers/{id}:approve` · `:reject` · `:cancel` ([ADR-0081](../decisions/0081-late-registers-need-approval.md))
  - **POST** takes `:bulk-mark`'s body plus `reason` (500 characters), keyed `attendance.correction.create`, from someone who may mark the register; a section they may not mark answers as `:bulk-mark` does. Accepts `Idempotency-Key`. Nothing is saved to `student_attendance`.
  - **List and retrieve** return the caller's own requests and those their `attendance.correction.approve` reaches, by the section's campus. Filters: `status`, `mine`; `ordering` by `created_at` or `status`; cursor pagination. A row has the class, section, period, date, `counts` per status, the reason, and who sent and decided it; the detail adds `entries`, each student's mark with their name.
  - **`:approve` / `:reject`** take an optional `review_note`. Approving saves the marks with the sender as `marked_by`, one `mark` audit entry each. A request already decided, or a student marked since it was sent, is a 409; a student who has left or is on leave is a 422 with `meta.rows`; the caller's own request is a 422 on `reviewed_by`. Rejecting checks only the status and the person.
  - **`:cancel`** is the sender's withdrawal of a pending request; anyone else's is a 404.
- `GET/POST /api/v1/leave-requests` · `POST /api/v1/leave-requests/{id}:approve` · `:reject` · `:cancel` · `POST /api/v1/leave-requests/{id}/attachment:download` (a signed URL for the request's document, keyed `attendance.leave-request.view` and found through the request's record scope; the `attendance.leave-attachment` purpose is module-gated, so `/files` never signs one, per ADR-0021)
  - **Student requests only** (`requester_type = student`, §20). **Filters:** `status`, `requester_type`, `student_id`, `leave_type_id`, `date__gte` (on `start_date`) and `date__lte` (on `end_date`), so a range finds the requests wholly inside it; cursor pagination.
  - **Each request** carries `student_name`, `admission_number`, `section_name`, `leave_type_name` and `submitted_by_name`, and each step of `approvals` its `approver_name`; a user with no first or last name is a null name, never their email, since a co-guardian reads it. **`section_name` is the student's active section in the *current* session**, not the session the leave dates fall in, because the queue is worked in the present: a request from last session shows today's section, or null for a student with no active enrollment now.
  - **`:approve` / `:reject`** take `{level, note}`: `level` (required, at least 1) is the request's `current_approval_level` as the caller saw it, and `note` is optional. They answer `meta.auto_marked_days`: the days the final approval marked `on_leave`, and 0 for a rejection or for an approval that only moves the chain to its next level. Refused in this order: no `level` (400), already decided (409), a `level` the request has moved past (409, checked under the row lock; the dashboard's decision dialog keeps the server's sentence and reloads the queue, ADR-0051), the caller submitted it (422), no pending step (409), the caller decided an earlier level (422), and level 2 by a caller with neither an `all` scope nor a `campus` scope naming the request's campus (422). Each 422 is on `approver_id`.
- `GET/POST/PATCH /api/v1/leave-types` · `/api/v1/leave-policies` · `GET /api/v1/leave-balances`
- `POST /api/v1/attendance-report-exports/{job_id}:download` — a signed link to a finished report job's file, for the person who ran it; `attendance.report.view`, plus the key the job was queued under ([ADR-0060](../decisions/0060-file-purposes-closed-by-default.md)).
- `GET /api/v1/reports/attendance-summary` — heavy exports return `202` + job resource per API doc §2.7 (over 1,000 rows). `POST` to the same path always returns a job, in `format` = `csv` | `xlsx` | `pdf` (§6). `period_id` (the `daily-register` kind only) lists one period's own rows instead of each student's derived day; `threshold` (`defaulters` only: 0–100, one decimal place, default 75) lists the students whose rate is below it. `meta`: `kind`, `row_count` and `attendance_mode`, the mode the tenant runs.
  - **Rows are typed by kind.** Every row carries `kind`, the report's kind, which is the discriminator of the `AttendanceReportRow` union in the generated contract ([ADR-0022](../decisions/0022-polymorphic-history-response-via-dict-dispatch.md)): one row shape per kind. `attendance_rate` (student summary, defaulters) and `days_count` (leave) are JSON **numbers**, as the report always sent them, not decimal strings.
  - **An export carries every parameter the inline report used**: `kind`, the dates, `section_id`, `period_id`, `threshold` and the tenant's mode at request time all travel in the job's payload, so an exported defaulters list holds the rows the screen showed. The job's `result` is `{result_file_id, rows, format, attendance_mode}`. Exported files have no `kind` column.
- `POST /api/v1/student-attendance-imports` → `202` + job resource — §9's onboarding migration (multipart `file` and a required `academic_session_id`). The job's `result` is `{total, succeeded, failed, errors}`, the shape every importer reports, each error `{row, field, issue}` with the file's own line number. **Not listed in this section originally**: §9 describes the capability and §4 (now) keys it, so the endpoint is declared here rather than left as a documented feature with no route.

## 17. Integration Requirements

- **Internal:** communication module (alert fan-out via Celery), files service (leave attachments), academic calendar (school-organization), timetable (absent-teacher feed for substitutions), hr-leave/payroll (staff attendance & balances), AI gateway (§14).
- **External:** SMS/email/push providers via the notification adapter layer; future biometric/RFID device ingestion via a signed device-token endpoint (recommendation, scope §21).

## 18. Dependencies on Other Modules

| Module | Direction | What is shared |
| ------ | --------- | -------------- |
| student-management | inbound | Student rosters, guardian links for alerts |
| staff-management | inbound | Staff records, designations for staff attendance |
| school-organization | inbound | Academic calendar, sessions, sections, holidays |
| timetable | bidirectional | Outbound: absent-teacher signal triggers substitution flow. Inbound (period mode): the section's lessons on a date, version-aware and with confirmed cover applied (`timetable.slots.services.effective_slots_for`), decide who may mark a period register and which periods have one; a teacher's own lessons that day (`teacher_slots_for`, shared with `/timetables/my`) list their period registers. Read through the service, never a timetable view (ADR-0013) |
| hr-leave | bidirectional | Staff leave policies/balances (detail there); staff attendance feeds payroll |
| examinations | outbound | Attendance summaries printed on report cards |
| communication | outbound | All notifications in §12 |
| reporting-analytics | outbound | Attendance datasets for dashboards |

## 19. Open Questions / Recommendations

- Period-wise vs daily student attendance: **decided** ([ADR-0028](../decisions/0028-one-attendance-mode-per-tenant.md)). One mode per tenant, `tenant_settings.academic.attendance_mode`, **daily** by default and for any missing or unknown value; period mode needs `module.timetable`. Reports count derived days in either mode, so history stays comparable across a switch.
- Lock window for corrections: end of marking day (recommendation; tenant-configurable 0–7 days, set through `/attendance-settings`).
- Whether students may self-submit leave (vs guardian-only) should be a tenant policy toggle (recommendation). Biometric attendance is out of initial scope; the schema reserves `source` for it (recommendation).

## 20. Implementation status

Built as three stacked PRs; this section is updated by each. **All three PRs have landed:
marking (PR 1), the leave system (PR 2), staff attendance and reports (PR 3).**

**The dashboard followed in three more** (plan
`docs/superpowers/plans/2026-10-24-attendance-dashboard.md`): **PR A** (#134, merged) — the register,
Records, Settings and the attendance mode — **PR B** (#137) — the corrections and leave queues,
with the approvals contract behind them — and **PR C** — staff attendance, reports and the
historical import, with the staff register, staff corrections, typed report rows and the
threshold carried into exports behind them. With PR C the module is complete full-stack.

### Built

**Complete.**

| Area | State |
| ---- | ----- |
| Entities | All nine §15 tables — `student_attendance`, `staff_attendance`, `attendance_corrections`, `late_registers`, `leave_types`, `leave_policies`, `leave_balances`, `leave_requests`, `leave_approvals` — tenant-owned with RLS policies |
| §16 endpoints | `GET /student-attendance` (filters: `date`, `date__gte`, `date__lte`, `class_id`, `section_id`, `student_id`, `period_id`, `academic_session_id`, `status`, `is_locked`; cursor paginated), `POST /student-attendance:bulk-mark` (accepts `Idempotency-Key`; its 200 is typed as the marked rows), `GET /student-attendance/register`, `GET /student-attendance/my-registers`, `GET/PATCH /attendance-settings`, `GET/POST /attendance-corrections`, `POST /attendance-corrections/{id}:approve` · `:reject`, `GET/POST /leave-requests`, `POST /leave-requests/{id}:approve` · `:reject` · `:cancel`, `GET /leave-types` (served by `hr_leave` — see below), `GET/POST /staff-attendance`, `GET /staff-attendance/register`, `POST /staff-attendance/{id}:check-out`, `GET/POST /reports/attendance-summary`, `POST /student-attendance-imports` |
| §4 permissions | All ten keys registered. `mark` was already in `core/rbac/registry.py`'s `EXTRA_ACTIONS` |
| §11 validations (marking) | Not future-dated · not a weekend or holiday (via `school_organization.calendar`) · one row per student per date/period, enforced by two partial unique indexes · the markers of §11, through one predicate (`register.may_mark_register`) · the period's shape for the mode · the register's session contains the date, in either mode (422 on `academic_session_id`) · `late_minutes` computed server-side (from the period's start for a period row) and a client value discarded · corrections need a locked target, a changed value, and an approver who is not the requester |
| Attendance mode | `tenant_settings.academic.attendance_mode`, read by `services.attendance_mode()` (daily for a missing or unknown value) and written through `PATCH /attendance-settings` ([ADR-0028](../decisions/0028-one-attendance-mode-per-tenant.md)). In period mode: markers widened per §11, an on-leave student refused in every period register, guardian alerts deduplicated per (student, date, event) across every row that date, and `my-registers` built from the teacher's own lessons that day. The importer and approved-leave auto-marking stay mode-agnostic and write daily rows |
| The assigned-scope fix | An `assigned`-only class teacher could not mark: `scope_queryset` resolves a model with no `filter_assigned_to_user` hook (`Section` has none) to `.none()`. The register views now resolve the section directly and let `may_mark_register` decide. Proven over HTTP in `tests/test_register_api.py` (`test_assigned_only_class_teacher_can_bulk_mark_over_http`); the live lane's class teacher is `all`-scoped and does not prove it |
| Record scope: reads vs reports | `StudentAttendance.filter_assigned_to_user` (record reads, Records) matches the sections the user class-teaches **or rows the user marked**, so a period teacher sees their own marks. Student reports and the export job keep §13's narrower rule, class-teacher sections only (`filter_class_teacher_sections`, through `scope_queryset(..., assigned_filter=)`): a report built from one period of another class's student would be a wrong number |
| Derived days | Every student report — summary, defaulters, late arrivals, the daily register — and report cards (through `reports.student_summary`) count one derived day per (student, date): a daily row is the day; otherwise all periods absent is `absent`, any absent `half_day`, the earliest marked period late `late` with its minutes, all excused `excused`, else `present`. Computed in SQL: the scoped queryset is wrapped as a CTE, grouped per (student, date), then per student, with the defaulter threshold and the row cap in the same statement; a queryset that can match nothing returns `[]` without a query. `attendance_rate` rounds half up to one decimal (SQL `ROUND(numeric, 1)`: 1 of 16 days is 6.3, not 6.2), matching examinations' `ROUND_HALF_UP` (`examinations/grading.py`), and the defaulter threshold compares that rounded rate (81.25% is 81.3, not below a threshold of 81.3). Applies in both modes, so daily-only data reports exactly as before |
| Register per-row lock | `meta.markable` reflects date validity only (future, holiday, non-working day, `session_closed`). A row past the window is read-only on its own (`record.is_locked`) and offers Request correction; an unmarked student on a past day is marked through a late register |
| Late registers | `late_registers.py` ([ADR-0081](../decisions/0081-late-registers-need-approval.md)). `:bulk-mark` answers 409 for any date past the window; `/late-registers` keeps the marks and the reason until someone else decides. On the Register screen a locked day with unmarked students has **Send for approval** in Submit's place, which asks for the reason; while a request waits the register is read-only, names the sender and the date, and offers the sender Withdraw request. Someone without `attendance.correction.create` reads that the day is locked. **Corrections** has a second view, Late registers (`?view=late`): the queue with a count per status, a sheet with every student's mark, and Approve and Reject, never on one's own |
| Dashboard (PR A) | `/attendance` with Register, Records and Settings tabs, each gated on its §4 key. **Register:** the date, My registers, Class/Section (and Period, in period mode) pickers; Mark all present; per-row status, times and remarks; a refused row shows the server's sentence inline and the register reloads; a 409 reloads with locked rows read-only; Request correction on a locked row. The mode comes from `my-registers`' meta, which every marker can read. **Records:** a cursor-paged list (Previous/Next) filtered by date range, class, section, status and lock, with Request correction on locked rows. **Settings:** mode, lock window and escalation threshold, sending only changed keys |
| Dashboard (PR B) | Two more tabs. **Corrections** (`/attendance/corrections`, shown to a holder of `attendance.correction.create` or `.approve`): a cursor-paged queue, pending by default, with a Status filter and a Mine toggle (`mine=true`); each row shows the student, date, period, the change field by field (old value to new), the reason, the requester and, once decided, the reviewer and note. Approve and Reject, each with an optional note, show only on a pending request from someone else to a holder of `.approve`. A 409 keeps the server's sentence in the dialog and reloads the queue; a 422 shows inline. **Leave** (`/attendance/leave`, shown to a holder of `attendance.leave-request.view`): a cursor-paged queue, pending by default, filtered by status, leave type and a date range; each row shows the student and admission number, section, type, dates, day part, days, status and level ("1 of 2"). A row opens a detail sheet with the reason, the approval chain (each level's required permission by name, or its raw key when it has no label, decision, approver, date and note; a level a rejection or cancellation cut off reads "Not reached") and the attachment, downloaded through the request's own `POST /leave-requests/{id}/attachment:download` by anyone who can read the request. Approve and Reject show on a pending request the viewer did not submit and decided no level of; level 2's scope rule is the server's, shown inline when it refuses. The approval toast says whether the request moved to the next level or how many days were marked. Leave is review-only: submission is the student's or guardian's, through parent-portal |
| Dashboard (PR C) | Two more tabs and an import. **Staff** (`/attendance/staff`, shown to a holder of `attendance.staff-attendance.view`): a holder of `.mark` gets Register and History tabs (`?view=history`), anyone else the history alone, and the register is never read. **Register:** the date in the URL; one row per staff member with a status (Present, Absent, Late, Half day), a check-in time, remarks and its own Save, enabled once the row differs from its record. A save is the upsert, so it sends the saved check-out back; Absent clears the day's times, and a row that holds one says so. A refused save shows the server's sentence on its row while the other rows keep their edits; a 409 reloads the register. A checked-in, unlocked row offers Check out (a dialog with the departure time, later than the check-in). A locked row is read-only with Request correction (the staff target: the four statuses and the times, no remarks; Absent clears and disables the times, as on the register); an on-leave row and a future date are read-only. No department filter yet. **History:** the cursor-paged records, the last 30 days by default, filtered by date range and status (Holiday included), with times, late and early-leave minutes, source and lock, and Request correction on a locked row. **Reports** (`/attendance/reports`, shown to a holder of `attendance.report.view`): the six reports, with a date (daily register) or a range, class and section for the student reports, a period for the daily register (hidden once a response says the tenant marks daily), and the defaulters threshold (0–100, one decimal, default 75), all in the URL. A report runs on Run report, or on arrival from a link naming its kind; inline rows show in a table per kind (rates to one decimal), a `202` in a panel that polls to Download CSV (or offers to run the report again when the poll is refused), and a hint says when the form no longer matches the report on screen. Export CSV, XLSX and PDF export the report on screen and need `attendance.report.export`; an export goes on when the user changes page. **Import:** the Records tab is shown to a holder of `attendance.student-attendance.view` or `.import`; the toolbar's Import (shown to a holder of `.import`) opens the shared import dialog with the template's headers and a session picker, the current session by default; Upload waits for a session. An import-only holder (`it_admin`'s default grant, without `.view`) sees Import and a short note in place of the records table, which is never read for them. **Corrections** gains a "Student or staff" filter (`?subject=`), and a staff row reads "Staff · {employee number}" with "Whole day (staff)" for its period. **Shared pieces:** Records, Corrections, Leave and the Staff history read and render through one cursor list (`src/hooks/use-cursor-list.ts`, `src/components/cursor-data-grid-card.tsx`: Previous/Next, the load-failure card whose Try again starts over); the correction and leave decisions are one dialog (`src/components/decision-dialog.tsx`: the optional note, inline refusals, the 409 that keeps the server's sentence and reloads the queue) and one Approve/Reject column (`src/components/decision-actions-column.tsx`) |
| §11 validations (leave) | `start_date ≤ end_date` · no overlap with a *live* (pending or approved) request · attachment required where the type demands one · requester is the student or a portal-enabled linked guardian · `days_count` computed net of holidays and non-working days · `max_consecutive_days` honoured · approver ≠ submitter, **and no one person decides two levels of the same request** |
| §7.2 approval chain | One level by default; a second when `days_count` exceeds `academic.student_leave_approval.escalation_threshold_days` (default 10, §8's fortnight). Approval auto-marks `on_leave` for the working days in range, skipping any date already marked. Cancellation before `start_date` withdraws the rows it wrote |
| §12 notifications | Five of six wired: `absence-alert`, `late-alert` (portal-enabled guardians, on commit, only for a date inside the lock window), `leave-submitted` (whoever holds the current step's key), `leave-decision` (the submitter), `chronic-absence` (staff) |
| §5.5 lock window | `tenant_settings.academic.attendance_lock_window_days`, clamped to §19's 0–7, set through `/attendance-settings`. Persisted nightly by `apps.attendance.tasks.lock_expired_attendance`; the service recomputes from the date and never trusts the column alone |
| "Today" | The school's date, `Tenant.local_date()`, in every rule: the future-date check, the lock window and its nightly sweep, corrections, the alerts, the import, cancelling leave before it starts, and which leave days get cover. The Register, Records, Staff and Reports screens open on the same date, from the school's time zone |
| Feature flag | `module.attendance`, `default_enabled=False` |
| §13 reports | All six — daily register, student summary, defaulters, student late arrivals, staff punctuality, leave — behind one `kind`-parameterised endpoint, with a 202 + job export lane in all three of §6's formats (CSV, XLSX, PDF). Every one asserted with `assertNumQueries`. Each row carries `kind`, the discriminator of one typed row per kind in the generated contract, with rates and day counts as JSON numbers. The defaulters `threshold` reaches the query inline and in the export job (it used to be validated and then dropped, so every defaulters list used 75%), and the job's payload and `result` carry the tenant's mode, as the inline `meta` does |
| Register progress | `register.register_progress(user=, permission=, on_date=)` counts the registers due on a day and those complete, for the home page's `attendance.today` figure ([`reporting-analytics.md`](reporting-analytics.md) §20). One register per section in daily mode, one per lesson in period mode. Holidays, non-working days and days outside an open session expect none, and students on approved leave are not waited for |
| §9 import | `POST /student-attendance-imports` → 202 + job, CSV or .xlsx, exact template headers, per-row error report on `GET /jobs/{id}` (`{total, succeeded, failed, errors}`, the shape every importer reports) |
| Staff attendance and corrections | The staff register (`GET /staff-attendance/register`): active staff who had joined by the date, with the day's record and leave flag, scoped as the list is. A correction names exactly one target, a student row or a staff row; a staff one changes status and times but not remarks, resolves through the caller's scope on staff attendance, and on approval recomputes `late_minutes` and `early_departure_minutes` through `services.staff_minutes`, the helper marking uses. A campus approver's queue holds both kinds (`AttendanceCorrection.filter_by_campus`) |
| §18 outbound | Marking a teacher absent proposes cover for each published slot they hold that day, via `timetable.services.propose_substitutions_for_absence` |
| Tests | Django: models, marking, leave, staff attendance, reports, API, leave API, cross-tenant, notifications, review regressions, the register and its scopes (`test_register_api.py`), the mode and period rules (`test_attendance_mode.py`). E2E: `attendance-marking` (with the register and `my-registers`), `attendance-leave` and `attendance-staff-reports` (live API lane); `attendance-register-journey` (live browser lane: the seeded `all`-scoped class teacher marks today's register and reads it back in Records); `attendance-register` (mocked lane: marking from My registers, an on-leave refusal on its row, a locked register with Request correction, a reader with Records and no Register, the settings' timetable refusal); `attendance-approvals` (mocked lane: a principal approves a correction and is offered no decision on their own, a correction decided elsewhere first shows the 409 sentence, a teacher sees only their own corrections, a class teacher approves a short leave and moves an escalated one to level 2, is refused a level 2 by scope, a leave step decided elsewhere first is refused with the step it moved to, a rejected request's level 2 reads "Not reached", an attachment downloads); `attendance-staff-reports` (mocked lane: HR marks two staff, checks one out and requests a correction on a locked staff row; a staff member without the mark key reads only their own history; a defaulters report at 90%; an export that downloads; an `it_admin` holding the import key alone sees no records table and imports a file with one bad row). The live API lane's `attendance-staff-reports` also covers the staff register's joining-date rule, a staff correction raised on a locked row and approved by a second identity with its minutes recomputed, and a defaulters export at 90% whose job reports the inline report's row count. The approvals contract (who reads the correction queue, the correction target's record scope, the name fields, `section_name`'s session, `mine`) is pinned in `tests/test_approvals_api.py`; a stale or missing leave `level` in `tests/test_leave_api.py`; the staff register in `tests/test_staff_register_api.py`; staff corrections (both targets, scope, minutes) in `tests/test_staff_corrections.py`; typed rows and the threshold through the export in `tests/test_reports.py`. Jest: the services, the register, Records, Settings, Corrections, Leave, Staff, Reports, the import button, the Records import-only state and the shared cursor list, decision dialog and action column |

### Corrected in review

Ten findings, worth recording because three of them describe rules the module now
depends on:

- **`:bulk-mark` keeps `DenyRestrictedPrincipals`; the reads drop it.** A
  viewset-wide portal exemption covered the write action too. Marking writes a
  whole section's register, and the marker check (now `register.may_mark_register`)
  grants `all`/`campus` scope before it looks for a `Staff` row — correctly, since
  many admin users have none — so the principal check has to sit in front of it,
  not inside it. The register read and `my-registers` are staff-only the same way.
- **A correction cannot set `on_leave`,** and its times are validated when the
  correction is *raised* rather than when approved days later. Approving a
  correction now **recomputes `late_minutes`**, which is not a correctable field
  and was previously carried over stale — a row corrected from absent to late
  reported zero minutes late and §13's punctuality report summed those zeros.
- **Alerts fire on a status *transition*, not on current status.** §6 requires
  retries to be safe, so alerting on current status meant the module's own
  idempotency promise re-sent every guardian the same message on every retry.
- A re-mark after a mid-session section change now moves the row's
  `section`/`academic_session` to the section it was marked in; a soft-deleted
  student is no longer markable; a genuinely simultaneous first insert is merged
  rather than 409'd; and `is_locked` on the wire is the *effective* lock the
  write path enforces, not the nightly-swept column.

### Two design decisions worth carrying forward

- **Marking is an upsert, not an insert.** §6 requires idempotency per (student,
  date, period), so `POST :bulk-mark` updates rows that already exist rather than
  failing on the unique index. A rejected row rejects the *whole* submission and
  is reported through `error.meta.rows` — partial commit is never the outcome.
- **`student` and `guardian` hold real permission keys here**, which makes this
  the first module whose viewsets are not uniformly behind
  `DenyRestrictedPrincipals`. The *record scope*, not the key, keeps a guardian to
  their own children: `StudentAttendance.filter_owned_by_user` delegates to
  `Student.filter_owned_by_user` rather than restating the portal-enabled
  guardian join.

### Where `/leave-types` lives

`/leave-types` is served by `hr_leave` (`apps/hr_leave/leave_types/`), so one module owns the
route. It keeps the portal-readable reads this module's leave form depends on: `GET` needs
`module.attendance` and the key of anyone who works with leave (`attendance.leave-request.create` or
`.approve`, `hr.leave-request.create`, `hr.leave-type.create`), and answers a guardian with HR
switched off. Writes
(`POST`/`PATCH`/`DELETE`) are keyed `hr.leave-type.create/.update/.delete`, and a student-only
type needs only `module.attendance` where a type staff can use needs `module.hr` too
([`hr-leave.md`](hr-leave.md) §16 and §20 "Built (PR A)"). Leave policies and balances are `hr_leave`'s as well.

### Deliberately not built

- **`leave_policies` and `leave_balances` have tables and no behaviour.** They are
  staff concepts governed by hr-leave; nothing in this module reads or writes
  them. The tables exist so hr-leave adds none.
- **Staff leave endpoints.** `leave_requests` holds both kinds because both module
  docs describe one table, but only the student half has endpoints here:
  `LeaveRequestViewSet` filters to `requester_type = student`, so an attendance key
  never reads staff leave. Staff leave is served by `hr_leave` at
  `/staff-leave-requests`, through this module's services (see "Built (hr-leave PR B)").
- **`ApprovalDecision.skipped`** is never written here. `hr_leave` writes it when a
  staff step becomes current and no one is eligible; `decide_leave_step` moves the
  pointer past it.
- **`SubstitutionStatus.completed` is still unreachable.** The cover *feed* now
  exists, but "the covered period actually ran" needs a signal nothing emits —
  the register records the student's presence, not the substitute teacher's
  delivery of that period. Closing it means deciding what evidence counts, which
  is a module-doc decision rather than a code one. Period mode gives a candidate: the
  substitute submitting the covered period's register. It is recorded in
  `docs/deferred-work.md`, not wired, because a register says who marked the period,
  not that the lesson was taught.
- **Cover picks the first free substitute, not the best one.** §14's AI-TTB-03
  is the ranked suggestion (workload balance, subject match) and is Phase 3 work
  behind the `core/ai` gateway that does not exist. An arbitrary pick a human
  approves is honest; a hand-rolled ranking would be a worse version of a
  feature the doc already specifies properly.
- ~~**Exports are CSV only.**~~ **All three of §6's formats now ship** —
  `core/exports/tabular.py` renders one row shape as CSV, XLSX or PDF (it began
  as this module's own `exports.py` and moved to `core/` when `examinations`
  became its second caller). Only the PDF carries a row cap (`PDF_ROW_LIMIT`,
  2000): a 40,000-row register is hundreds of pages nobody opens, and the caller
  is told rather than handed a truncated document that looks complete. PDF
  values are escaped through `core.documents.html`, which is escape-by-default
  — these are student and staff names, and one containing `&` would otherwise
  break the table silently.
  **CSV and XLSX text is neutralised against formula injection**: `remarks` is
  free text a teacher types, so a remark reading `=HYPERLINK(...)` executes when
  the export is opened in Excel or Sheets — a client-side execution vector that
  starts inside our own data. openpyxl also writes a leading `=` as a real
  formula, so the guard stops us authoring one as well as defending the reader.
  Numbers are left as they are, so a negative one still counts in a sum: a CSV
  holds the plain figure, and an XLSX cell is a number that shows its decimals.
  This covers whole and decimal figures; `average_late_minutes` is a float and is
  still written as text in XLSX.
- ~~**§9's historical CSV import.**~~ **Built**, as
  `POST /student-attendance-imports`. It refuses an **on-leave** row, or a
  **locked row it did not itself write**, into the error report rather than
  overwriting it — a migration must not silently rewrite what the correction
  workflow or an approved leave request owns. The discriminator is `source`, not
  the lock: the import writes its own rows locked by design, so a bare
  locked-row refusal would block the re-run §9's journey depends on. It deliberately does **not** apply three other rules the register does, and each omission is why it is a separate path rather
  than a flag on `bulk_mark_student_attendance`:
  no calendar gate (today's working week and holidays describe *this* year; a
  register migrated from three years ago was kept against that year's, and
  refusing rows against today's would rewrite what the school's records say
  happened), no lock-window check (every imported row is historical by
  construction, so the window has passed for all of them), and — the important
  one — **no guardian alerts**: importing a year of history must not email a
  parent about an absence from last March. Imported rows land locked and
  `source=import`, which makes `AttendanceSource.IMPORT` reachable for the first
  time. Keyed to `it_admin`, not the marking roles: giving import to `teacher`
  would make "rewrite any past register, bypassing the lock window and the
  correction workflow" a routine classroom permission.
- **§13's scheduled monthly register export** (§6) is a `reporting-analytics`
  schedule of an attendance report, not an endpoint of this module
  (`reporting-analytics.md` §20).
- **`attendance.correction-decision`** (§12). The correction flow ships here, but
  its recipient is a member of staff working inside the dashboard, with no
  off-platform channel to reach; it waits on the in-app inbox surface rather than
  on any backend piece. Persisting rows nothing renders would be worse than the
  omission.
- **`AttendanceSource.DEVICE`** — §6 and §21 reserve it for biometric/RFID so it
  arrives without a schema change. Nothing writes it.
- **§14's four AI capabilities.** `core/ai` does not exist, and AGENTS.md hard
  rule 6 forbids reaching a provider SDK directly. Phase 3 work, the same shape as
  `timetable`'s `:generate-draft`.
- ~~**Period mode is supported by the schema but has no tenant switch.**~~ **Built**
  ([ADR-0028](../decisions/0028-one-attendance-mode-per-tenant.md)): one mode per
  tenant, switched through `PATCH /attendance-settings` and the dashboard's Settings
  tab. Still open, in `docs/deferred-work.md`: mapping a half-day leave to periods
  (a half-day leave writes a daily row and blocks every period that day), and two
  simultaneous period submissions for one student, which can each send an alert. The
  platform console now refuses to switch `module.timetable` off for one school while it is
  in period mode (409 `toggle_refused`), whether through an override or by putting the
  school on a plan without it (`:change-plan`, `:activate`, a trial at `:provision`):
  attendance registers `services.timetable_disable_refusal` as the flag's disable guard
  from `AttendanceConfig.ready()`. The guard and a switch to period mode both hold the
  settings row's lock. A platform-wide disable (a plan edit, the flag's default or kill
  switch) still asks no guard; `docs/deferred-work.md` records it.
- **The staff register's department filter, a report viewer's mode read, and a `holiday`
  staff correction.** The API takes `department_id`, but the dashboard has no departments
  reference list yet; the Reports tab learns the tenant's mode only from a report's response;
  and the staff correction dialog offers the four statuses the register marks. All three are
  in `docs/deferred-work.md`.
- **Staff-on-behalf leave submission and the home widget.** Leave stays review-only
  in the dashboard: a student or guardian submits (§4, §11) and parent-portal brings
  that screen. A staff member entering leave for a family that phoned in needs a
  requester rule §11 does not have: the user chose review-only leave in the dashboard
  (2026-10-24), and submission waits for parent-portal. The
  dashboard home has no attendance widget yet. Both are in `docs/deferred-work.md`.

### Built (parent portal PR B)

A guardian submits and withdraws student leave from the dashboard's portal
([`parent-portal.md`](parent-portal.md) §20), which closes the "staff-on-behalf leave submission and
the portal screen" note above for the portal half.

| Area | State |
| ---- | ----- |
| Screen | `/portal/{studentId}/leave` (a tab under the attendance flag): the child's requests newest first (`GET /leave-requests?student_id=`), a New request dialog and Cancel on a pending one (`POST /leave-requests/{id}:cancel`, keyed `attendance.leave-request.create`) |
| Form | A type from `GET /leave-types` (active and not staff-only), dates, day part (a half day only on one date, mirroring `leave_days_between`), a reason (500 characters), and an attachment when the chosen type has `requires_attachment`. The file is uploaded first (`attendance.leave-attachment`, the portal-uploadable purpose) and sent as `attachment_file_id`; a 422 shows under the field it names (`student_id` folds into the form message: the child is fixed by the page) |
| Attachment | A request with a document shows a Download button named for its type and dates; it calls `POST /leave-requests/{id}/attachment:download` and opens the signed URL. A failure is said under the button. The staff detail sheet uses the same route, so the request's scope, not `platform.file.view`, decides who may read the file. Tests: `attendance/tests/test_leave_attachment_download.py` (own child, a student whose guardian uploaded, another family, another campus, another tenant, a pending, deleted or wrong-purpose file, and `/files` refusing the purpose) |
| Tests | Jest `features/portal/leave/__tests__/portal-leave.test.tsx`; mocked `e2e/tests/dashboard/portal-leave-vouchers.spec.ts`; live `e2e/tests/live/api/portal-leave.spec.ts` (real upload, submit, cancel; the guardian and an approver both read the uploaded bytes back through the signed URL, and `/files` refuses it; another family's request and its attachment are a 404, their child a 422 on `student_id`, their file a 422 on `attachment_file_id`) |

### Built (hr-leave PR B: staff subjects)

The leave services serve a staff subject as well as a student, so `hr_leave` builds
`/staff-leave-requests` on them without importing anything else from this module
([`hr-leave.md`](hr-leave.md) §20). `hr_leave` passes its rules in as callables; this
module never imports `hr_leave` (ADR-0013).

| Area | State |
| ---- | ----- |
| Create | `services.create_leave_request(subject=Student \| Staff, …, steps=[LeaveStepDef], leave_balance=None)` writes the request and its whole chain, with `days_count` computed. Student submission now validates and then calls it, with `step_kind=None` on each step |
| Decide | `decide_leave_step(…, eligibility=None, on_step_current=None)`. Without `eligibility` the student level-2 scope rule applies as before; with it, the callable replaces that rule (it raises to refuse). The submitter rule, the subject rule (a staff request's own subject never decides a step, even when HR filed it) and "one person, one step" hold either way. After an approval, `move_to_next_pending_step` moves the pointer to the next pending step, runs `on_step_current` on it, and passes any step that is or becomes `skipped`. No pending step left means approved |
| Staff register | Approval writes `staff_attendance` rows `on_leave`, `source = system`, with the `leave_request` back-link, on the subject's campus working days. A day already marked is never overwritten. A half-day writes no row (hr-leave decision 15). Approval writes these rows on past and locked dates too, by design: a retroactive unpaid request is how HR records loss of pay (hr-leave decision 9). Each written day from today on queues a cover proposal carrying the request's `leave_request_id`, as marking a teacher absent does; a past day needs no cover. The task proposes nothing when the request was cancelled or revoked before it ran |
| Cancel and revoke | `_withdraw_auto_marked_rows` withdraws both registers' rows by `leave_request`. Revoke withdraws rows past the lock window too, by design: an LOP day filed in error must come off the register (hr-leave decision 9). Cancelling or revoking an approved staff request also cancels its open `proposed` cover from today on, through `apps.timetable.services.cancel_cover_proposals_for_leave` (ADR-0013); confirmed cover stays an approver's to cancel. `revoke_leave_request(request, actor_id, reason)` is staff only and approved requests only (a pending one is a 422: it is cancelled instead), works after the start date, withdraws the rows and sets `cancelled` (hr-leave decision 9). It returns `RevokedLeave(request, previous_status, withdrawn_rows)`; the caller (`hr_leave`'s `:revoke` view) audits it with `record_audit(request, "revoke", leave_request, before=…, after=…)`, the reason included. Balances are `hr_leave`'s to release |
| Overlap | `assert_no_overlapping_leave(student=… \| staff=…)` takes exactly one subject |
| Attachments | A staff request's document has its own purpose, `hr.leave-attachment`, declared and signed by `hr_leave`. `attendance.leave-attachment` stays the student purpose, so a staff document can never be attached to a student request |
| Scope hooks | `LeaveRequest.filter_owned_by_user` adds the user's own staff requests; `filter_assigned_to_user` adds the requests of staff who report to the user. The student endpoints still filter to `requester_type = student`, so their lists do not change |
| Notifications | `attendance.leave-submitted` and `attendance.leave-decision` return early for a staff request; `hr_leave` sends its own (hr-leave decision 14) |
| Read services for hr_leave's reports | `leave_days_inside(spans, *, start, end)` gives each `LeaveSpan`'s share of `leave_days_between` that falls inside a range, reading the calendar once for the whole list (hr-leave's LOP summary). `staff_exceptions(*, staff, start, end)` lists `StaffException(staff_id, date, exception, minutes, check_in_time, check_out_time)` for the given staff queryset: `late` (status late or `late_minutes > 0`), `early_departure` (`early_departure_minutes > 0`) and `uninformed_absence` (absent with no pending or approved staff leave covering the date). Both are read-only; hr_leave calls them instead of `reports` (ADR-0013) |
| Tests | `tests/test_staff_leave.py`; `staff_exceptions` through hr_leave's `reports/tests/test_reports.py` |

