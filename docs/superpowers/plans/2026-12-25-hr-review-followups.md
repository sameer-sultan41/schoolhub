# HR review follow-ups: Implementation Plan

> **For agentic workers:** execute inline (superpowers:executing-plans). Never run tests, lint,
> typecheck or `manage.py` locally (ADR-0007): push and read CI. Regenerate the contract after the
> serializer change (`apps/api/scripts/generate-openapi.sh`, then
> `pnpm --filter @schoolhub/api-client generate`, Node 24 on PATH). Load `schoolhub-testing`,
> `schoolhub-backend-module` (task 1) and `schoolhub-api-services` (dashboard tasks).

**Work tier:** 2

**Goal:** Fix the 8 review findings left open on the merged HR PRs #223, #224 and #228, in one PR
from `main`. All 8 were checked against `main` at `de2df206` and reproduce from the code.

**Architecture:** One backend change (task 1: decisions carry the step the user saw, and a stale one
is refused with 409). The other seven tasks are dashboard-only.

**Tech stack:** Django 6.1 + DRF, drf-spectacular; Next.js 16, TanStack Query, react-hook-form,
next-intl, Jest.

**Spec:** `docs/03-modules/hr-leave.md` (§7 approval workflow, §11 validations, §16 endpoints);
the review threads on #223, #224 and #228; ADR-0005 (generated contract), ADR-0024 (URL state).

**Revision:** v2 answers the plan-reviewer's REVISE (10 findings, all taken; see the review block).

**Workspace:** worktree `../schoolhub-hr-followups` on `fix/hr-review-followups`, from
`origin/main` at `de2df206`.

## Global Constraints

- A decision on a step the user did not see must never land; the refusal is `409`, as the existing
  "already decided" refusal is.
- No raw server identifier reaches the screen; every label goes through `messages/{en,ur}.json`.
- A selected applicability id is never dropped silently: dropping the last one widens the policy to
  every staff member.
- Each `fix` commit has a `Root cause:` line (ADR-0016). No `Co-Authored-By` trailer.
- Each reviewer-caught mistake gets a lesson in `docs/07-quality/agent-lessons.md` (next free
  number: L161).

## Review Focus

1. Two approvers on the same request at once, both at level 1: the second gets 409, not a step-2
   decision. (Task 1 test.)
2. A different user, eligible for step 2 but acting from a queue that still shows step 1, approves:
   409, step 2 still pending. (Rule 3 already refuses the user who decided step 1, so that case
   proves nothing; Task 1 test.)
3. A policy whose only department was deleted: removing that entry must not save silently as "all
   departments" without the user seeing it. (Task 2 test.)
4. Switching tabs Leave register → Staff history with a campus filter set: the history runs without
   it. (Task 3 test.)
5. An AI fact key the dashboard has no message for: it is not shown, rather than shown raw. (Task 4
   test.)

---

### Task 1: Decisions carry the step level the user saw (#224, important)

**Root cause:** `:approve`, `:reject`, `:decide-as-admin`, `:reassign` and `:bulk-approve` act on
whatever step is current when the request arrives. The request stays `pending` between steps, so the
existing `Conflict("already {status}")` never fires for a stale queue.

**Files:**
- Modify: `apps/api/apps/attendance/services.py` (`decide_leave_step`: optional
  `expected_level: int | None = None`, checked right after the `select_for_update` re-read and the
  status check, before the submitter, subject and rule-3 checks, so a stale submit is always 409).
- Modify: `apps/api/apps/hr_leave/leave_requests/serializers.py`: required `level`
  (`IntegerField(min_value=1)`) on `StaffLeaveDecisionSerializer`, `StaffLeaveRejectSerializer`,
  `StaffLeaveAdminDecisionSerializer` and `StaffLeaveReassignSerializer`. Bulk approve takes
  `items: [{id, level}]` in place of `ids`.
- Modify: `apps/api/apps/hr_leave/leave_requests/services.py` and `viewset.py`: pass `level`
  through. `reassign_step` checks it after its own `select_for_update`. A bulk item whose level is
  stale gets outcome `refused` with a reason.
- Regenerate: `apps/api/openapi.yaml`, `packages/api-client/src/schema.d.ts`.
- Modify: `apps/dashboard/src/services/modules/staff-leave-requests/*`: send `level`
  (`current_approval_level` of the row the user opened).
- Modify: `approval-decision-dialog.tsx` and `admin-decision-dialog.tsx`: pass `level` in `decide`
  only. Both wrap `DecisionDialog` (`features/attendance/decision-dialog.tsx`), which already
  reloads the queue on 409; that logic is not copied.
- Modify: `reassign-dialog.tsx`: pass `level`; `useFormDialogSubmit`'s `onError` invalidates
  `STAFF_LEAVE_QUERY_MODULE` on a 409.
- Modify: `bulk-approve-dialog.tsx`: build `items` from the selected rows' ids and levels.
- Modify (mocked E2E lane): `e2e/src/mocks/domains/hr-approvals.ts` requires `level` (and
  `items[].level` for bulk) and answers 409 when it does not match the store's
  `current_approval_level`; `e2e/tests/dashboard/hr-approvals.spec.ts:126` asserts the `items`
  body; `apps/dashboard/src/test-fixtures/hr-leave.ts` as needed.
- Test: `apps/api/apps/hr_leave/leave_requests/tests/test_endpoints.py`:
  - `test_approve_with_stale_level_is_409_and_changes_nothing`: a two-step request; user A
    approves step 1; user B (who did not decide step 1 and is eligible for step 2) approves with
    `level=1`: exactly 409, step 2 still pending, no balance moved.
  - `test_same_user_double_submit_is_409`: user A approves step 1, then sends the same `level=1`
    again: 409 (the level check runs before rule 3).
  - The same for `decide-as-admin` (approve) and `reassign`.
  - `test_bulk_approve_stale_item_is_refused`: one fresh item and one stale item: outcomes
    `approved`/`pending` and `refused`.
  - `test_level_is_required`: no `level` gives 400.
- Test: the dashboard service and dialog tests assert that `level` is sent; the bulk dialog test
  asserts the `items` body; the reassign test asserts a 409 invalidates the queue.

**Student leave:** `decide_leave_step` and `DecisionDialog` are shared, and the student chain
escalates to level 2, so student `:approve`/`:reject` have the same stale-step race. This PR leaves
student callers unchanged (they pass no `expected_level`) and adds a `docs/deferred-work.md` entry:
student decisions should send `level` the same way; the server parameter is already in place.

### Task 2: Applicability lists show deleted entries (#224, important)

**Root cause:** `ApplicabilityField` draws a checkbox only for ids that still have an option. A
deleted record's id stays in the form value with no way to untick it, and the server refuses any
id that no longer exists.

- Modify: `features/hr/config/leave-policies/applicability-field.tsx`: a selected id with no
  matching option renders as a ticked, removable entry labelled
  `hr.leavePolicies.applicability.deleted`, whatever the length of `options`. "None set up yet"
  shows only when there are no options and nothing is selected.
- Modify: the server's `validate_applicability` (`leave_policies/serializers.py`) on update: an id
  already stored on the policy is accepted even if its record is gone; a newly added unknown id is
  still refused. So an unrelated edit (quota, `effective_to`, switching off) saves, while the
  deleted entry stays visible for HR to remove.
- Messages: `en` and `ur`.
- Test: Jest: a policy with a deleted department shows the "deleted" entry, also with an empty
  `options` list; unticking it removes the id. API: (a) PATCH quota keeping the stored deleted id →
  200 and the id is still stored; (b) PATCH adding an unknown id → 400; (c) remove the stored
  deleted id, then a later PATCH re-adding it → 400; (d) create with a deleted id → 400.

### Task 3: Staff history sends only its own filters (#228, important)

**Root cause:** `toHrReportQuery` gates `leaveTypeId`, `staffId` and `view` by kind, but not the
campus, department and designation filters, which the Staff history tab hides but still sends.

- Modify: `services/modules/hr-reports/hr-reports-helper.ts`: send `campusId`, `departmentId` and
  `designationId` only when `!fields.staff`.
- Modify: `features/hr/reports/hr-report-kind-tabs.tsx`: do not carry `from`/`to` into the Staff
  history tab (its default range applies); correct the `SHARED_KEYS` comment.
- Test: `hr-reports-helper.test.ts`: a staff-history query built from values with all three filters
  set has none of them. A tabs test: switching to Staff history keeps the organisation filters in
  the URL but not the dates.

### Task 4: AI summary facts use translated labels (#228, important)

**Root cause:** the panel renders `Object.entries(facts)` with each server key as the label.

- Modify: `features/hr/reports/hr-report-summary-panel.tsx`: a fact is shown only when its key is
  in a known-facts list with an `hr.summary.facts.<key>` message. The list is the keys
  `ai.summary_facts` emits (not the table columns in `CONTEXT_ALLOWLIST`), minus `rows_shown`, with
  a comment pointing at `apps/api/apps/hr_leave/ai.py`. Dates use `formatDate`
  (`lib/helpers.ts`), numbers `formatDecimal` (`lib/format-decimal.ts`).
- Messages: `en` and `ur`, one entry per emitted fact key.
- Test: the fixture uses real keys (`period_start`, `total_entitled_days`, an unknown key): the
  labels are the messages, the date is formatted, and the unknown key is absent.

### Task 5: Settings save leaves out `anomaly_rules` (#224, nit)

- Modify: `services/modules/hr-settings/hr-settings-helper.ts`: drop `anomaly_rules` from
  `buildHrSettingsUpdate` (and the now-unused `settings` argument if nothing else needs it).
- Test: the "keeping the anomaly rules" test asserts that the key is absent.

### Task 6: Settings save refreshes leave policies (#224, nit)

- Modify: `features/hr/config/hr-settings/hr-settings-form.tsx`: `onSuccess` also invalidates
  `LEAVE_POLICIES_QUERY_MODULE`.
- Test: the form test asserts that the leave-policies query is invalidated after a save.

### Task 7: Re-running a report clears its AI summary (#228, nit)

- Modify: `features/hr/reports/hr-reports-screen.tsx`: add `report.dataUpdatedAt` to the summary
  panel's `key`.
- Test: the screen test re-runs the same report and asserts that the summary is gone.

### Task 8: A refused cancel refreshes the list (#223, nit)

- Modify: `hooks/use-confirm-action.ts`: optional `onError(error)` callback.
- Modify: `features/hr/my-leave/cancel-request-dialog.tsx`: `onError` calls `invalidate()`.
- Test: a 409 on cancel invalidates the my-leave queries and keeps the dialog open with the message.

### Task 9: Docs and lessons

- `docs/03-modules/hr-leave.md` §16 and the bulk paragraph (~line 283): the `level` body field and
  the 409; the bulk `items` shape.
- New ADR `docs/decisions/0045-stale-action-version-conflict.md`: an action on a multi-step or
  versioned record sends the domain version the user saw and gets 409 when it is stale; a domain
  field (here the step level) when one exists, `updated_at` otherwise; why not RFC 9110
  `If-Match`/412 (no ETags in this API yet; the version rides in the body for mobile clients too).
  Indexed in `docs/decisions/README.md`.
- `docs/deferred-work.md`: the student-leave entry (Task 1).
- `docs/07-quality/agent-lessons.md`:
  - **L161:** an action on a multi-step record sends the step the user saw, and the server refuses a
    mismatch.
  - **L162:** a form over a list of references shows a stored id whose record is gone.

## Alternatives considered (why not)

| Alternative | Why not |
|---|---|
| Refetch the queue on window focus instead of sending the level | It narrows the race window but doesn't close it. Two people can still act within seconds of each other. |
| An `ETag` / `If-Match` on the request row | It's the general form of the same idea, but no endpoint in this repo uses ETags yet. The step level is already the exact version the user saw. |
| Make `level` optional on the decision endpoints | A client that forgets it gets the old, unsafe behaviour silently. The dashboard is the only client, and the contract is generated. |
| Task 2 in the dashboard only (removable "deleted" entries, as the reviewer suggested) | It forces HR to resolve the deleted entry before saving any unrelated change. Accepting already-stored ids on the server removes that block while keeping the entry visible. |
| Task 2: block deleting a department or campus a policy names | It moves the problem to the delete screen, and a policy's JSON can still name a record deleted before this change. |
| Task 4: show the facts as the server sends them, with keys turned into readable text | Turning `total_entitled_days` into "Total entitled days" still isn't translated, which the dashboard's AGENTS.md requires. |

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-25
- **Verdict:** REVISE — the approach is sound (a required step `level` answered with 409, per-item levels on bulk, the server keeping already-stored deleted ids), but the mocked E2E lane is missing and the stale-approve test would pass without the fix.
- **Findings addressed:** all 10 in v2. (1) The mocked E2E mock, spec and fixture were added to Task 1. (2) The stale test now uses a different eligible user; the level check runs before rule 3; the same-user double submit gets 409. (3) Student leave is deferred in `deferred-work.md`. (4) The applicability field shows orphaned ids when `options` is empty. (5) The dialogs pass `level` only; reassign uses `onError`; the bulk dialog was added. (6) ADR-0045 was added. (7) Facts are limited to the emitted keys, using `formatDate`/`formatDecimal`. (8) A tabs test was added and the `SHARED_KEYS` comment fixed. (9) API tests for the deleted-id safety claims were added. (10) The bulk paragraph in the module doc was added to Task 9.
- **Unresolved:** none. Student leave is deferred (the user approved v2 with it in `deferred-work.md`), and ADR-0045 is added.
