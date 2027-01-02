# Entities: Attendance & Leave

> **Agent Context**
> **Summary:** Column-level specifications for the attendance domain: student and staff attendance records, the correction workflow, and the shared leave system (types, policies, balances, requests, approvals) used by both the attendance module (student leave) and hr-leave (staff leave). Every table below is tenant-owned.
> **Co-load with:** `../../03-modules/attendance.md` · `../../03-modules/hr-leave.md` · `../../02-architecture/multi-tenancy.md`

Every table implicitly carries `id UUID PK`, `tenant_id FK`, `created_at/updated_at`, `created_by/updated_by`, `deleted_at` (soft delete) per the platform convention — these are not repeated below; exceptions are stated per table. Referenced tables owned elsewhere: `students`, `staff` ([`people.md`](people.md)); `sections`, `academic_sessions`, `periods` ([`academics.md`](academics.md)); `users`, `files` ([`tenancy.md`](tenancy.md)).

### student_attendance

One row per student per date (per period when the tenant enables period mode) recording presence status.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| student_id | UUID | no | — | FK → students |
| section_id | UUID | no | — | FK → sections; section at time of marking |
| academic_session_id | UUID | no | — | FK → academic_sessions |
| period_id | UUID | yes | NULL | FK → periods; NULL = daily attendance |
| attendance_date | DATE | no | — | Tenant-timezone calendar date |
| status | VARCHAR(20) | no | — | Enum: `present`, `absent`, `late`, `half_day`, `excused`, `on_leave` |
| check_in_time | TIME | yes | NULL | Set for `late` (late-arrival capture) |
| check_out_time | TIME | yes | NULL | Set for early departure / `half_day` |
| late_minutes | INTEGER | yes | NULL | Computed server-side from tenant day window |
| leave_request_id | UUID | yes | NULL | FK → leave_requests; set when status = `on_leave` |
| source | VARCHAR(20) | no | `manual` | Enum: `manual`, `import`, `device` (reserved for biometric/RFID) |
| marked_by | UUID | no | — | FK → users; the marking actor |
| is_locked | BOOLEAN | no | false | True after lock window; changes then require a correction |
| remarks | VARCHAR(255) | yes | NULL | |

Indexes: unique partial `(tenant_id, student_id, attendance_date)` where `period_id IS NULL`; unique partial `(tenant_id, student_id, attendance_date, period_id)` where `period_id IS NOT NULL`; `(tenant_id, section_id, attendance_date)`; `(tenant_id, attendance_date, status)`.
Relationships: N:1 students, sections, academic_sessions, periods, leave_requests; 1:N attendance_corrections.

### staff_attendance

One row per staff member (including teachers) per date with check-in/out times.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| staff_id | UUID | no | — | FK → staff |
| attendance_date | DATE | no | — | |
| status | VARCHAR(20) | no | — | Enum: `present`, `absent`, `late`, `half_day`, `on_leave`, `holiday` |
| check_in_time | TIME | yes | NULL | |
| check_out_time | TIME | yes | NULL | Must be > check_in_time |
| late_minutes | INTEGER | yes | NULL | Computed vs tenant work-day window |
| early_departure_minutes | INTEGER | yes | NULL | Computed |
| leave_request_id | UUID | yes | NULL | FK → leave_requests; set when status = `on_leave` |
| source | VARCHAR(20) | no | `manual` | Enum: `manual`, `self`, `import`, `device` (reserved), `system` (written by approved leave) |
| marked_by | UUID | no | — | FK → users |
| is_locked | BOOLEAN | no | false | |
| remarks | VARCHAR(255) | yes | NULL | |

Indexes: unique `(tenant_id, staff_id, attendance_date)`; `(tenant_id, attendance_date, status)`.
Relationships: N:1 staff, leave_requests; 1:N attendance_corrections. Absence rows feed teacher_substitutions ([`academics.md`](academics.md)).

### attendance_corrections

A requested change to a locked attendance record, with approval outcome; approved corrections update the target row and remain as audit trail.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| subject_type | VARCHAR(10) | no | — | Enum: `student`, `staff` |
| student_attendance_id | UUID | yes | NULL | FK → student_attendance; exactly one target FK set (CHECK) |
| staff_attendance_id | UUID | yes | NULL | FK → staff_attendance |
| requested_by | UUID | no | — | FK → users |
| old_values | JSONB | no | — | Snapshot: status/times before |
| new_values | JSONB | no | — | Proposed status/times |
| reason | VARCHAR(500) | no | — | Mandatory justification |
| status | VARCHAR(20) | no | `pending` | Enum: `pending`, `approved`, `rejected`, `cancelled` |
| reviewed_by | UUID | yes | NULL | FK → users; must differ from requested_by |
| reviewed_at | TIMESTAMPTZ | yes | NULL | |
| review_note | VARCHAR(500) | yes | NULL | |

Indexes: `(tenant_id, status)`; `(tenant_id, student_attendance_id)`; `(tenant_id, staff_attendance_id)`.
Relationships: N:1 student_attendance, staff_attendance, users (requester/reviewer).

### late_registers

A locked day's register as its sender filled it in, saved to `student_attendance` only when someone else approves it ([ADR-0081](../../decisions/0081-late-registers-need-approval.md)).

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| section_id | UUID | no | — | FK → sections |
| academic_session_id | UUID | no | — | FK → academic_sessions |
| period_id | UUID | yes | NULL | FK → periods; NULL = daily register |
| attendance_date | DATE | no | — | Past the lock window when sent |
| entries | JSONB | no | — | The marks as sent: `student_id`, `status`, times, `remarks` |
| reason | VARCHAR(500) | no | — | Why the register is late |
| status | VARCHAR(20) | no | `pending` | Enum: `pending`, `approved`, `rejected`, `cancelled` (withdrawn by the sender) |
| requested_by | UUID | no | — | FK → users |
| reviewed_by | UUID | yes | NULL | FK → users; must differ from requested_by (CHECK) |
| reviewed_at | TIMESTAMPTZ | yes | NULL | |
| review_note | VARCHAR(500) | yes | NULL | |

Indexes: `(tenant_id, status)`; unique `(tenant_id, section_id, attendance_date, period_id)` where pending and not deleted, NULL periods equal.
Relationships: N:1 sections, academic_sessions, periods, users (sender/reviewer).

### leave_types

Tenant-configured leave categories, applicable to staff, students, or both.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| name | VARCHAR(100) | no | — | e.g. "Sick Leave", "Casual Leave" |
| code | VARCHAR(20) | no | — | Unique per tenant |
| applies_to | VARCHAR(10) | no | `both` | Enum: `staff`, `student`, `both` |
| is_paid | BOOLEAN | no | true | Staff payroll relevance only |
| requires_attachment | BOOLEAN | no | false | e.g. medical note |
| max_consecutive_days | INTEGER | yes | NULL | NULL = unlimited |
| is_active | BOOLEAN | no | true | |

Indexes: unique `(tenant_id, code)`.
Relationships: 1:N leave_policies, leave_requests.

### leave_policies

Quota and accrual rules for a leave type applied to a staff population. Business semantics governed by the hr-leave module; students have no policies/balances.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| leave_type_id | UUID | no | — | FK → leave_types (applies_to must include staff) |
| name | VARCHAR(100) | no | — | |
| annual_quota_days | NUMERIC(5,1) | no | — | Entitlement per cycle; half-days supported |
| accrual_frequency | VARCHAR(20) | no | `annual` | Enum: `annual`, `monthly` |
| carry_forward_max_days | NUMERIC(5,1) | no | 0 | |
| min_notice_days | INTEGER | no | 0 | |
| applicability | JSONB | yes | NULL | Who the policy covers: `{campus_ids, department_ids, designation_ids, staff_types}`. A key that is null or missing means "all" for that dimension; NULL means everyone |
| effective_from | DATE | no | — | |
| effective_to | DATE | yes | NULL | NULL = open-ended |
| approval_chain | JSONB | yes | NULL | Staff leave: 1-5 approval steps (`reports_to`, `role` by role id, `any`); NULL = the school's default chain |
| is_active | BOOLEAN | no | true | |

Indexes: `(tenant_id, leave_type_id, is_active)`.
Relationships: N:1 leave_types; 1:N leave_balances.

### leave_balances

Per-staff entitlement and usage for one leave type in one leave year; maintained by hr-leave (accrual, holds, adjustments) and consumed by payroll. `leave_policy_id` is the policy governing the row now: a policy change re-points it and usage carries over.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| staff_id | UUID | no | — | FK → staff |
| leave_type_id | UUID | no | — | FK → leave_types |
| leave_policy_id | UUID | no | — | FK → leave_policies; the policy governing the row now |
| period_start | DATE | no | — | Balance cycle start (session/calendar year per tenant) |
| period_end | DATE | no | — | |
| entitled_days | NUMERIC(5,1) | no | — | Computed accrual plus `adjustment_days`; never incremented |
| carried_forward_days | NUMERIC(5,1) | no | 0 | Set (never added to) by hr-leave's year close from the ended year's unused days, capped by the policy's `carry_forward_max_days` |
| adjustment_days | NUMERIC(5,1) | no | 0 | HR's signed manual correction, with a reason in the audit log |
| used_days | NUMERIC(5,1) | no | 0 | Incremented on approval, decremented on cancellation; CHECK >= 0 |
| pending_days | NUMERIC(5,1) | no | 0 | Days in pending requests (soft hold); CHECK >= 0 |

Indexes: unique `(tenant_id, staff_id, leave_type_id, period_start)`.
Relationships: N:1 staff, leave_types, leave_policies; 1:N leave_requests.

### leave_requests

A leave application by (or on behalf of) a staff member or student.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| requester_type | VARCHAR(10) | no | — | Enum: `staff`, `student` |
| staff_id | UUID | yes | NULL | FK → staff; exactly one of staff_id/student_id set (CHECK) |
| student_id | UUID | yes | NULL | FK → students |
| submitted_by | UUID | no | — | FK → users; guardian may submit for a student |
| leave_type_id | UUID | no | — | FK → leave_types |
| start_date | DATE | no | — | ≤ end_date (CHECK) |
| end_date | DATE | no | — | |
| day_part | VARCHAR(20) | no | `full` | Enum: `full`, `first_half`, `second_half` |
| days_count | NUMERIC(5,1) | no | — | Computed net of holidays |
| reason | VARCHAR(1000) | no | — | |
| attachment_file_id | UUID | yes | NULL | FK → files |
| status | VARCHAR(20) | no | `pending` | Enum: `pending`, `approved`, `rejected`, `cancelled` |
| leave_balance_id | UUID | yes | NULL | FK → leave_balances; staff requests only, the row holds and usage move against |
| current_approval_level | INTEGER | no | 1 | Step pointer into the tenant's approval chain |
| decided_at | TIMESTAMPTZ | yes | NULL | Terminal decision timestamp |

Indexes: `(tenant_id, staff_id, start_date)`; `(tenant_id, student_id, start_date)`; `(tenant_id, status)`.
Relationships: N:1 leave_types, staff, students, files; 1:N leave_approvals; 1:N student_attendance / staff_attendance rows via leave_request_id.

### leave_approvals

One row per approval step per leave request (tenant-configurable chains).

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| leave_request_id | UUID | no | — | FK → leave_requests |
| level | INTEGER | no | — | 1-based step order |
| required_permission | VARCHAR(100) | no | — | e.g. `attendance.leave-request.approve`, `hr.leave-request.approve` |
| step_kind | VARCHAR(20) | yes | NULL | Staff leave: `reports_to`, `role`, `any`; NULL on a student step |
| assignee_role_id | UUID | yes | NULL | roles(id) for a `role` step, copied from the chain at submission |
| assignee_user_id | UUID | yes | NULL | users(id); filled when the step becomes current (the manager for `reports_to`) |
| approver_id | UUID | yes | NULL | FK → users; set on decision; must differ from submitted_by |
| decision | VARCHAR(20) | no | `pending` | Enum: `pending`, `approved`, `rejected`, `skipped` (staff leave: a step with no eligible person) |
| decided_at | TIMESTAMPTZ | yes | NULL | |
| note | VARCHAR(500) | yes | NULL | |

Indexes: unique `(tenant_id, leave_request_id, level)`; `(tenant_id, approver_id, decision)`; `(tenant_id, assignee_user_id, decision)`.
Relationships: N:1 leave_requests, users.

## Relationship Overview

```mermaid
erDiagram
    students ||--o{ student_attendance : has
    staff ||--o{ staff_attendance : has
    student_attendance ||--o{ attendance_corrections : "corrected by"
    staff_attendance ||--o{ attendance_corrections : "corrected by"
    leave_types ||--o{ leave_policies : governs
    leave_policies ||--o{ leave_balances : accrues
    leave_types ||--o{ leave_balances : "balance per type"
    leave_balances ||--o{ leave_requests : "holds against"
    staff ||--o{ leave_balances : holds
    leave_types ||--o{ leave_requests : categorizes
    leave_requests ||--o{ leave_approvals : "decided via"
    leave_requests ||--o{ student_attendance : "auto-marks"
    leave_requests ||--o{ staff_attendance : "auto-marks"
```
