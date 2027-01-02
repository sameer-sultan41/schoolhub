# Approval for a Register Filled In Late: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use `- [ ]`. Never run tests, lint or typecheck locally (ADR-0007): commit, push, read CI. Generators are not checks: `apps/api/scripts/generate-openapi.sh`, then `pnpm --filter @schoolhub/api-client generate`.

**Work tier:** 2

**Goal:** Once a day is locked, its unmarked students can be marked only after a second person approves the register.

**Architecture:** A new table, `late_registers`, holds the marks a teacher sends with a reason. `:approve` runs the checks marking runs today, then writes the rows; `:reject` writes nothing. `:bulk-mark` refuses every date past the lock window. `decide_correction` is the pattern.

**Tech stack:** Django 6.1, DRF, PostgreSQL with RLS, Next.js 16, TanStack Query 5, Playwright.

**Spec:** `docs/03-modules/attendance.md` §4, §5.5, §11, §15, §16, §20; audit finding M17 (`docs/07-quality/2026-12-phase-2-exit-audit.md`). The user approved the design on 2027-01-02.

## Context

`bulk_mark_student_attendance` checks the lock only on rows that already exist. Changing a locked row needs a correction and an approver. An unmarked student on the same old day can be marked by one person, with nobody checking. `attendance.md` records this as intended; the user has now decided against it.

## Decisions

| # | Decision | Why |
| - | -------- | --- |
| 1 | The user's: after the lock, the teacher fills in the register, gives a reason and sends it. It is one request for the class, and the marks are saved only on approval. | M17 |
| 2 | The user's: principal, vice principal and school admin approve (`attendance.correction.approve`, as today); never the sender. | The same people already decide corrections. |
| 3 | The user's: teachers, class teachers and the school admin send. Sending takes `attendance.correction.create` **and** passes `may_mark_register`. `school_admin` is added to `CORRECTION_REQUESTERS`, and to `MARKERS` with the same lines as #371, so either PR can merge first. It can then also raise ordinary corrections. | A sender must be someone who could have marked the register. `hr_staff` holds the request key for staff rows but may mark no section, so it gets a 404. |
| 4 | `:bulk-mark` on a date past the window is a 409 for every row, new or existing, after `assert_register_entries` (so a holiday or a wrong session keeps its 422). The per-row `is_locked` check stays: an imported row for today is locked. | One rule for the day. The 409 already makes the screen reload. |
| 5 | A request names only students with no row for that day and period. Order, when sending and approving: `assert_register_entries` (422), leave (422 with `meta.rows`), then any other row (409). | A saved row has its own route, the correction. An approval must not overwrite one. |
| 6 | At most one pending request per section, date and period, by a unique constraint on `tenant, section, attendance_date, period` where `status = pending` and `deleted_at` is null, with `nulls_distinct=False` (a daily register has no period). | Two pending copies could both be approved. |
| 7 | Approval repeats every check: session open, markable date, the period's shape, enrolment, leave, and no row written since. If one fails, nothing is saved and the request stays pending, to be rejected and sent again. Rejecting and withdrawing check only the status and the person, so a request that no longer fits can always be closed. Approval does not recheck the lock: a school that widens its window while a request waits can still decide it, and the screen stays read-only until then. | Days can pass between sending and deciding. Writing only the rows that still fit would save a register nobody approved. |
| 8 | Saved rows carry `marked_by` = the sender. The request names the approver. Each row gets a `mark` audit entry, as in direct marking. | The sender took the register. `assigned` scope also shows a teacher the rows they marked. |
| 9 | The user's: no guardian alert for an old day. | Already the rule for a backfill. |
| 10 | The list shows a count per status; the detail adds each student's name and mark. | An approver has to see what they approve; a list of whole classes would be heavy. |
| 11 | `meta.late_register` on the register read says who sent the pending request and when, or null. The screen is then read-only. | A reload must not invite the teacher to fill it in again. |
| 12 | The sender may withdraw a pending request (`:cancel`, `cancelled`, from the waiting notice). | Decision 6 makes a pending request block the register. Without this, a mistake, or a request from the school's only approver, would block it for good. Nothing is saved, so it is not an approval. |
| 13 | A caller reads their own requests, plus those their **approve** key reaches (`own_or_wider_scope`). | Under `CORRECTION_READ` alone, HR staff with `all` scope would read whole class registers. |
| 14 | The queue is a second view of the Corrections tab (`?view=late`), as Staff has Register and History. | Same people, same keys. |
| 15 | Not changed: the historical import, approved leave writing past days, the lock window setting. | The user's. |
| 16 | `staff_attendance` has the same gap (`mark_staff_attendance` checks only existing rows). It goes in `deferred-work.md` and is reported to the user. | The approved design is for class registers. |
| 17 | No notification of a waiting or decided request. Recorded in `deferred-work.md`. | Corrections work this way today. |

## Alternatives considered (why not)

- **Let `attendance_corrections` point at no row.** Two CHECKs require exactly one target, and its before/after values describe one student. Forty rows for one class would need forty decisions.
- **Save the marks at once with an "unapproved" status.** Every report, portal page and exam rule that reads attendance would have to leave them out; one that forgot would show unapproved marks.
- **Refuse late marking outright.** A teacher who was ill yesterday would leave a permanent hole.
- **A new permission pair.** A school would have to grant two keys for one job. The holders are the same.
- **A new per-resource package.** ADR-0010 keeps new code in a flat app in that app's shape. `register.py` is the precedent for a topic file.

## Review focus

1. A student leaves the section, or gets approved leave, between sending and approval: 422 or 409, nothing saved, still pending.
2. Two approvers at once: one 200, one 409, one set of rows.
3. Some students already have rows: only the others are sent, and the rest keep Request correction.
4. A teacher double-clicks Send, or two teachers send the same register: one request, the other a 409 that reloads into "waiting for approval".
5. A school with one leader: that person cannot approve their own, and can withdraw it.

## Global constraints

Text in `en.json` and `ur.json`; theme tokens only; OpenAPI and client in the same commit; docs in this PR; dashboard files under 400 lines; the branch sits on #356, which edits the same files.

---

### Task 1: API

**Files:** modify `apps/api/apps/attendance/{models,services,register,permissions,serializers,filters,views,urls}.py`; create `late_registers.py`, `migrations/0009_late_registers.py`, `migrations/0010_rls_policies.py`; tests `tests/test_late_registers.py` (new), `tests/{test_cross_tenant,test_marking,test_school_date}.py`.

**Produces:**
- `LateRegister(TenantOwnedModel)`, table `late_registers`: `section`, `academic_session`, `period` (null) as PROTECT foreign keys; `attendance_date`; `entries` JSON; `reason` (500); `status: CorrectionStatus`; `requested_by`; `reviewed_by`, `reviewed_at`, `review_note` (500), all null. Constraints: `late_registers_one_pending` (decision 6) and `late_registers_second_person` (`reviewed_by` null or not equal to `requested_by`). Index `(tenant, status)`. Scope hooks: `own` and `assigned` are the caller's requests; campus through `scope_campus_field = "section__campus_id"`.
- `entries` is stored as `BulkMarkEntrySerializer(entries, many=True).data` and read back through the same serializer, so ids and times return as `UUID` and `time`.
- `register.section_for_marking(...)`, moved out of `StudentAttendanceViewSet`, used by the register read, `:bulk-mark` and the new create.
- In `services.py`, taken out of `bulk_mark_student_attendance` unchanged: `assert_register_entries(*, section, session, on_date, period, entries, lessons=None) -> set[UUID]` (every check before the rows are read) and `assert_not_on_leave(*, entries, existing, period, on_date)`. `bulk_mark` then refuses a past date with `REGISTER_NEEDS_APPROVAL`, and its alert branch on `past_window` goes.
- `late_registers.request_late_register(*, section, session, on_date, period, entries, reason, actor_id, lessons=None) -> LateRegister`: 422 on `attendance_date` while the day is still open.
- `late_registers.decide_late_register(*, late_register, approve, reviewer_id, note=None) -> tuple[LateRegister, list[StudentAttendance]]`: locks the request first; 409 if decided; 422 on `reviewed_by` for the sender; an `IntegrityError` on either insert (each in its own savepoint) is a 409, and the status rolls back with it.
- `late_registers.cancel_late_register(*, late_register, actor_id)`: 404 for anyone but the sender, 409 if decided.
- `GET /late-registers` (filters `status`, `mine`; cursor), `GET /late-registers/{id}`, `POST /late-registers` (the bulk-mark body plus `reason`, with plain UUID `section_id` and `academic_session_id`, so a foreign one is a 404; `Idempotency-Key`), `POST /late-registers/{id}:approve|:reject` (`CorrectionDecisionSerializer`) and `:cancel`. Read key `CORRECTION_READ`.
- `LateRegisterSerializer`: section, class and period names, date, session id, `counts` (a typed object with one integer per markable status), reason, status, the two people and names, the times and note. `LateRegisterDetailSerializer` adds `entries[]` with `student_name` and `admission_number`, read in one query that keeps deleted students, so the approver sees who blocks it.

- [ ] **Step 1: tests.** `test_late_registers.py`, with a teacher (`assigned`) and a principal:
  - `test_a_locked_day_cannot_be_marked_directly`: `:bulk-mark` for yesterday is 409 and writes no row; today is 200.
  - `test_a_day_inside_a_longer_window_is_still_marked_directly`: window 3, two days ago: 200, and a request for it is 422 on `attendance_date`.
  - `test_sending_saves_no_marks`: 201, `pending`, no attendance row, counts as sent.
  - `test_approval_saves_the_marks_as_the_senders`: rows equal the entries, times and remarks included; `late_minutes` computed; `marked_by` the teacher; one `mark` audit row per student.
  - `test_approval_alerts_nobody`: with a reachable guardian, `_queue_alerts` is not called.
  - `test_rejection_saves_nothing_and_lets_the_teacher_send_again`.
  - `test_the_sender_cannot_decide_it`: 422 on `reviewed_by`, both actions; the school admin is the sender.
  - `test_a_second_request_for_the_same_register_is_refused`: 409, daily and per period; another period is 201.
  - `test_a_student_with_a_row_is_refused`: 409 when sending; and 409 at approval when the row was written after sending, still `pending`, nothing saved.
  - `test_a_student_who_left_stops_the_approval`: 422, still `pending`, no row for anyone.
  - `test_leave_approved_since_stops_the_approval`: 422 with `meta.rows`, daily and per period.
  - `test_a_request_that_no_longer_fits_can_be_rejected`: session closed, and the mode switched.
  - `test_the_sender_can_withdraw_and_send_again`; another person's `:cancel` is a 404, a decided one a 409.
  - `test_a_retry_with_the_same_key_returns_the_first_answer`.
  - `test_the_sender_must_be_able_to_mark_the_section`: another section is 422 on `section_id` for an assigned teacher; `hr_staff`'s keys give 404; no request key gives 403.
  - `test_default_roles`: a real default `school_admin` role (`grant_default_role`) sends a register; the approvers are unchanged.
  - `test_what_each_role_reads`: a teacher only their own; a campus approver only their campus; `hr_staff` with `all` scope lists nothing and gets a 404.
  - `test_the_register_says_it_is_waiting`: `meta.late_register` names the sender, and is null after the decision.
  - `test_two_approvers_at_once` and `test_two_senders_at_once` (`LockWaitMixin`, `core/tenancy/tests/concurrency.py`): one success, one 409.
  - Cross-tenant: list, detail, create with a foreign section, and both decisions are 404.
  - Changed: `BackfillAlertTests.test_a_register_backfilled_past_the_window_writes_rows_but_alerts_no_one` becomes the 409; its alert rule moves to the approval test.
- [ ] **Step 2: implement**, generate the migration, write the RLS migration, regenerate the contract.
- [ ] **Step 3: commit** `feat(attendance): ask for approval before an old register is filled in`.

### Task 2: Dashboard

**Files:** `services/endpoints.ts`, `services/modules/late-registers/*` (new), `services/index.ts`, `services/types*.ts`, `student-attendance-{type,helper}.ts` (the meta); `features/attendance/register/{register-table,register-summary}.tsx`, `late-register-dialog.tsx` (new); `features/attendance/corrections/{corrections-screen,late-registers-table,late-register-columns,late-register-sheet,late-register-decision-dialog}.tsx` (new); `app/(app)/attendance/corrections/page.tsx`; both message files; tests beside each.

- On a locked day with unmarked students the footer's button is **Send for approval**. It opens a dialog with a required reason. Without the request key there is a notice and no button. While a request waits, the rows are read-only and a notice names the sender and date, with Withdraw for the sender.
- Corrections gets two views, Records and Late registers. A row shows class, date, period, counts, reason, sender and status; it opens a sheet listing every student's mark, with Approve and Reject in the sheet and on the row for an approver who did not send it.
- [ ] **Step 1: tests**: the button by lock, key and pending request; the reason is required; the payload leaves out students with rows; a 409 reloads; the sheet lists the marks; no decision buttons on the viewer's own; approval reloads the attendance records.
- [ ] **Step 2: implement. Step 3: commit** `feat(dashboard): send a late register for approval and decide it`.

### Task 3: E2E and docs

- [ ] Mocks: `attendance-register.ts` refuses a past date and takes the request; the decision side in `attendance-approvals*.ts`. `attendance-register.spec.ts`: fill in a locked day, send, reload, see it waiting. `attendance-approvals.spec.ts`: open the sheet, approve; reject with a note.
- [ ] Live: `attendance-marking.spec.ts`: a past day is 409, the teacher sends, the teacher's own approval is a 403, the admin approves, the rows are there; the other tenant gets 404. `attendance-staff-reports.spec.ts` fills four past days directly: its set-up sends as the owner and approves as the school admin instead. `seed_e2e_data.py`: the class teacher gains the request key. Dispatch `e2e-live` on the branch.
- [ ] Docs: `attendance.md` §4, §5.5, §7, §11, §12, §15, §16, §20; `docs/05-database/entities/attendance.md`; `users-and-roles.md` and `auth-and-rbac.md` where they list the request key; ADR-0081 with its README row; `deferred-work.md` (16, 17, and the two races that exist today: leave approved, or a row imported, between the check and the write); `project-status.md`. #368 carries the audit's M17 row.
- [ ] Text that becomes false: the register's OpenAPI description, `register_meta`'s docstring, `attendance.md` lines 210 and 286, the name of the locked-day test in `test_register_api.py`.
- [ ] `change-reviewer` with this plan, one fix pass, push, PR, CI, then the review session.

## Risks

| Risk | Handling |
| ---- | -------- |
| A school with the default lock (same night) now needs approval for every forgotten register | The window can be set to 7 days; the screen explains the rule |
| A request nobody decides leaves the day unmarked | It is pending at the top of the queue; decision 17 records the notice as later work |
| The request stores students' statuses and remarks as JSON | Tenant RLS; only the sender and those who may approve it read it |
| #371 edits `permissions.py` and `views.py`; #356 is not merged | Built on #356; #371's one-line change to `MARKERS` merges cleanly |

## Independent review

- **Reviewer:** plan-reviewer agent, 2027-01-02
- **Verdict:** REVISE. Right approach; four High findings to fix first: the school admin cannot send without #371, the live class-teacher seed lacks the request key, the read scope shows class registers to HR, and a pending request can block a register for good.
- **Findings addressed:** all 19. `MARKERS` is carried here (decision 3); the seed is changed (Task 3); reads follow the approve key (13); the sender can withdraw (12); the check order, storage format, savepoints, constraint fields, 404s, idempotency, the moved marker check and the false texts are written out above.
- **After the code review:** the attendance endpoints and their types moved to `services/endpoints-attendance.ts` and `services/types-attendance.ts` (`endpoints.ts` had passed 400 lines), and the cross-tenant cases are in `test_late_registers.py`.
- **Unresolved:** none. Withdrawal is an addition to the approved design and is reported to the user with the PR. A widened lock window does not change a waiting request (7).
