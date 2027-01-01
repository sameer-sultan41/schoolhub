# A Second Approver for Discounts and Scholarships: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use `- [ ]`. Never run tests, lint or typecheck locally (ADR-0007): commit, push, read CI. Generators are not checks: `apps/api/scripts/generate-openapi.sh`, then `pnpm --filter @schoolhub/api-client generate`.

**Work tier:** 2

**Goal:** A discount or a scholarship reduces a bill only after a second person has approved it.

**Architecture:** A discount starts `pending`; `:approve` and `:reject` decide it. A scholarship starts `applied`, which already bills nothing, and gets the same two actions. Billing is unchanged, because it already reads only `active` discounts and `approved`/`active` scholarships. The refund decision (`decide_refund`) is the pattern.

**Tech stack:** Django 6.1, DRF, PostgreSQL, Next.js 16, TanStack Query 5, Playwright.

**Spec:** `docs/03-modules/fees-finance.md` §4, §5.3, §11, §13.4, §16, §20; audit finding M12 (`docs/07-quality/2026-12-phase-2-exit-audit.md`); auth-and-rbac §2.4. The user approved the design on 2027-01-02.

## Context

`DiscountViewSet.perform_create` records the person who adds a discount as its approver, and the discount is live at once. `ScholarshipViewSet` does the same for an award created as `approved`, and lets the person who added an `applied` one approve it. One person can therefore reduce any bill with nobody checking.

## Decisions

| # | Decision | Why |
| - | -------- | --- |
| 1 | The user's: a new discount is `pending` and bills nothing until approved. | M12 |
| 2 | The user's: the accountant and the school owner approve, through a new key `fees.discount.approve`. It covers both kinds of grant. | `fees.discount.waive` has the same holders, but it takes a reduction away; a school may want to give the two to different people. |
| 3 | The user's: whoever added the grant (`created_by`) cannot approve or reject it. **While it waits, only that person may edit it** (422 for anyone else, who can reject it instead). | Otherwise B edits A's 5% to 50% and approves their own figure. Checking `updated_by` is not enough: a later edit by C replaces B's id. The dashboard has no edit screen, so nobody loses one. |
| 4 | The user's: a discount is edited only while `pending` (409 afterwards, as `lock_fine_for_edit`). A scholarship's student, session, coverage type and value are edited only while `applied`; its name, type, sponsor and notes stay editable. | A 5% discount approved and then changed to 50% is the same hole. |
| 5 | `:approve` and `:reject` must send the `updated_at` the approver saw; a different one is a 409. | Without it the adder can change the value while the approver's screen is open. Purchase orders do the same. |
| 6 | A rejection needs a reason and has its own end state: `rejected` for a discount and, new, for an award. The reason goes in a new `decision_note` on both tables; `reason` and `notes` still say why it was asked for. `approved_by` stays empty; the audit log names who decided. `scholarships_decision_is_attributable` is relaxed to allow an empty approver for `applied` and `rejected`. | One text column must not hold two meanings (`revoke_discount`). An award turned down as `revoked` would look like one approved and then ended, and the CHECK refuses it without an approver. |
| 7 | `POST /scholarships` accepts no status but `applied`, and the model default moves from `approved` to `applied`. `SCHOLARSHIP_TRANSITIONS` stays the table of PATCH moves, so `applied` and `rejected` have none (422 under `status`, which names the two actions); the moves after approval are unchanged. `applied -> revoked` goes: it is now `:reject`. | One door for the decision. |
| 8 | `:revoke` takes only an `active` discount (422 otherwise). | Today it accepts any status; it would turn a rejection or a pending request into a revocation. |
| 9 | A guardian or student is not shown `pending` or `rejected` discounts, nor `rejected` awards (`is_restricted_principal`). Applied awards stay visible to them, as today. | A family must not read an undecided reduction as a promise, or staff's note on a refusal. |
| 10 | The grants register (§13.4, both forms, and so the AI summary) leaves out undecided and rejected grants of both kinds, through `NOT_GRANTED_DISCOUNT_STATUSES` and `NOT_GRANTED_SCHOLARSHIP_STATUSES` in `models.py`. | It lists what was granted, each with its approver; these would show a blank one. |
| 11 | Existing rows are untouched: an active discount and an approved award keep working. | Re-approving them would raise the next bills. |
| 12 | The person who added a grant by mistake asks an approver to reject it; they cannot withdraw it themselves. The waiting text says so. Recorded in `deferred-work.md`. | It follows from the user's rule that the adder decides nothing. |
| 13 | Nobody is notified that a grant is waiting. Recorded in `deferred-work.md`. | The refund and expense queues work this way today; one notice for all three is separate work. |

## Alternatives considered (why not)

- **Send an edited discount back to `pending`.** The family would lose an approved discount on the next bill because someone fixed a spelling mistake.
- **Approve only above a limit.** Needs a setting and a rule for many small grants to one student. The user asked for every discount.
- **Reuse `fees.discount.waive`.** Decision 2.
- **A CHECK that `approved_by <> created_by`.** Every existing row breaks it, and it says nothing the service does not.

## Review focus

1. The approver's screen is stale: 409, and the list reloads.
2. Two people decide at once: the second gets 422, and only one `approve` audit row exists.
3. An accountant who added the discount sees no Approve button, and the API refuses them anyway.
4. An invoice run while a discount is pending bills the full amount; the next run after approval reduces.
5. A single-approver school: the refusal says that someone else must approve.

## Global constraints

Text in `en.json` and `ur.json`; theme tokens only; OpenAPI and client in the same commit; `docs/` in this PR; each test's docstring or the PR body says what makes it fail; files under 400 lines on the dashboard; no new permission suppression.

---

### Task 1: API

**Files:** modify `apps/api/apps/fees_finance/{models,services,serializers,views,urls,permissions,reports}.py`; create `migrations/0017_discount_approval.py`; tests `tests/test_grant_approval.py` (new), `tests/{test_invoice_api,test_cross_tenant,base}.py`.

**Produces:**
- `DiscountStatus.PENDING = "pending"`, `.REJECTED = "rejected"`; default `PENDING`; `NOT_GRANTED_DISCOUNT_STATUSES = frozenset({PENDING, REJECTED})`; `ScholarshipStatus.REJECTED = "rejected"`, `NOT_GRANTED_SCHOLARSHIP_STATUSES = frozenset({APPLIED, REJECTED})`; `decision_note: TextField(null=True, blank=True)` on both models; `Scholarship.status` default `APPLIED`.
- `services.lock_discount_for_edit(*, discount, actor_id) -> Discount` (409 unless pending, 422 unless the adder). `perform_update` saves the locked row, inside `transaction.atomic`.
- `services.decide_discount(*, discount, approve: bool, note: str | None, seen_at: datetime, actor_id) -> Discount`
- `services.decide_scholarship(*, scholarship, approve: bool, note: str | None, seen_at: datetime, actor_id) -> Scholarship`
- `services.assert_award_editable(*, scholarship, changes: dict, actor_id) -> None`, on the locked row: while `applied`, 422 unless the adder; after, 422 naming each term that would change (an unchanged value passes).
- Both deciders share `_assert_second_person(grant, actor_id)` (422 under `approved_by`) and `_assert_seen(grant, seen_at)` (409, the wording of `inventory_assets/versions.py`; a third copy moves to `core`), and read the row with `select_for_update` first. Order: status, second person, seen.
- `GrantApprovalSerializer{updated_at: DateTime}` and `GrantRejectionSerializer{updated_at: DateTime, reason: CharField(max_length=2000)}`.
- `POST /discounts/{id}:approve|:reject`, `POST /scholarships/{id}:approve|:reject`, all `fees.discount.approve`; each records the audit action `approve` with `after={"status", "value"}` (and the reason on a rejection). Creates and award edits record their values too (`after`, and `before` on an edit).
- Read-only `requested_by` (source `created_by`) on both serializers, read-only `decision_note` on both.
- `fees.discount.approve` registered to `WAIVERS`.

- [ ] **Step 1: tests.** `test_grant_approval.py`, with a second user `self.approver` holding `fees.discount.view` and `.approve`, each for both kinds of grant where it applies:
  - `test_a_new_discount_is_pending_and_names_no_approver`: 201, `pending`, `approved_by` null, `requested_by` the caller, and a body `status`/`approved_by` ignored.
  - `test_an_invoice_run_ignores_a_pending_discount_and_applies_an_approved_one`: `discount_total` 0.00, then, for the next period, the discount.
  - `test_a_second_person_approves`: 200, `active` (`approved` for an award), `approved_by` the approver, one `approve` audit row.
  - `test_the_person_who_added_it_cannot_decide_it`: 422 under `approved_by` for both actions; the status is unchanged.
  - `test_only_the_person_who_added_it_can_edit_it_while_it_waits`: another holder of the create key gets 422 and the value is unchanged, so nobody can write a figure and approve it.
  - `test_an_edit_that_lost_to_an_approval_is_refused`: a stale `get_object`, as `test_a_racing_...` in `ScholarshipTransitionTests`, for a discount PATCH and for an award's value.
  - `test_a_grant_changed_since_it_was_read_is_a_409`: the old `updated_at` after an edit.
  - `test_a_decided_grant_cannot_be_decided_again`: 422 under `status`, for approve then reject.
  - `test_rejecting_needs_a_reason_and_keeps_the_request_reason`: 400 without; then the stored row is `rejected` with `decision_note` set, no approver, and `reason`/`notes` unchanged.
  - `test_an_approved_discount_cannot_be_edited`: PATCH `value` is 409 and the stored value is unchanged; a pending one is 200.
  - `test_an_approved_award_keeps_its_terms`: PATCH `value` 422; PATCH `sponsor` 200; PATCH with the same `value` 200.
  - `test_an_award_cannot_start_approved` (400) and `test_a_patch_cannot_approve_an_award` (422).
  - `test_only_an_active_discount_can_be_revoked`: pending and rejected, 422 under `status`.
  - `test_deciding_needs_the_approve_key`: 403 without it, 200 with it.
  - `test_default_approvers_are_the_accountant_and_the_owner`: registry grants equal `{"accountant", "school_owner"}`; an owner who added the grant is refused too.
  - `test_a_guardian_does_not_see_an_undecided_or_rejected_discount`: list and detail (404); the same for a rejected award, while an applied one is listed.
  - `test_the_grants_register_lists_only_granted_reductions`: both kinds, rows and counts.
  - Concurrency (the pattern of `tests/concurrency.py`): two approvers at once give one 200 and one 422.
  - `test_cross_tenant.py`: all four actions are 404 for the other school's grant.
  - Update the existing tests that assert the old behaviour (`test_a_discount_stamps_its_granter_from_the_request`, `test_deciding_an_applied_scholarship_stamps_the_approver`, the transition table's `applied -> approved` cell over PATCH).
- [ ] **Step 2: implement**, generate the migration (`makemigrations`, named `discount_approval`), regenerate the contract.
- [ ] **Step 3: commit** `feat(fees-finance): ask a second person to approve a discount or an award`.

### Task 2: Dashboard

**Files:** `services/endpoints.ts`, `services/modules/{discounts,scholarships}/*`, `features/fees/shared/grant-labels.ts`, `features/fees/grants/{discounts-tab,discount-columns,scholarships-tab,scholarship-columns,scholarship-form-dialog}.tsx`; create `features/fees/grants/{grant-decision-dialog,grant-decision-buttons,grant-facts}.tsx` and `features/fees/shared/grant-decision.ts`; both message files; tests `grants-discounts.test.tsx`, `grants-scholarships.test.tsx`, helper and service tests.

**Produces:** `approveDiscount(id, updatedAt)`, `rejectDiscount(id, updatedAt, reason)` and the scholarship pair; `isDiscountUndecided(record)`, `isScholarshipUndecided(record)` and `isOwnGrant(record, userId)`, which also decides the waiting text.

- Approve opens a confirm dialog showing the student, value, fee head, session, validity and reason (an award: coverage, session, sponsor and notes), because the table has no reason column; Reject uses `ReasonDialog` with `refreshOnRefusal`. A 409 shows the server's sentence and reloads the list.
- The award form loses its status field. The award row no longer offers Approve through PATCH; `applied` offers only Approve and Reject, to an approver.
- After adding, the message says the discount is waiting for approval by someone else. A row the viewer added shows "Someone else must approve this" in place of the buttons.
- [ ] **Step 1: tests**: the approval dialog shows the reason and the scope; the buttons by key, status and requester; the payload carries `updated_at`; a 409 reloads; the award form sends no `status`; an edit-only user sees no Approve.
- [ ] **Step 2: implement. Step 3: commit** `feat(dashboard): approve or reject discounts and scholarships`.

### Task 3: E2E and docs

- [ ] `e2e/src/data/factories.ts` (the new key) and `fee-grants.page.ts` (approve and reject). `e2e/src/mocks/domains/fees.ts`: new discounts are `pending`, the four actions with the second-person and `updated_at` rules. `fees-invoicing.spec.ts`: add a discount and see it waiting; approve one added by another person; reject with a reason.
- [ ] `e2e/tests/live/api/fees-invoicing.spec.ts`: the accountant's own approve is 422, `accountantApproverSession()` approves, then revoke; the same for the award; the other tenant gets 404 on all four.
- [ ] Docs: `fees-finance.md` §4, §5.3, §11, §13.4, §16, §20; `docs/05-database/entities/finance.md` (`discounts`, `scholarships`); ADR-0080 with its README row; the docstrings in `permissions.py` and `reports.py` that describe the register; `deferred-work.md` (decisions 12 and 13); `project-status.md`. The audit report's M12 row is changed in #368, which already edits it.
- [ ] `change-reviewer` with this plan, one fix pass, push, PR, CI, then the review session.

## Risks

| Risk | Handling |
| ---- | -------- |
| A school with one finance person cannot approve its own discounts | The owner holds the key by default; the refusal says who can |
| A pending discount is forgotten and the full bill goes out | The Pending filter and badge; decision 13 records the notice as later work |
| #350 also adds a migration `0017` | Whichever merges second renumbers its migration and its dependency |
| #350, #353, #358 and #367 also edit `fees_finance/views.py` or `services.py` | Small edits inside the grant classes; merge `main` when they land |

## Independent review

- **Reviewer:** plan-reviewer agent, 2027-01-02
- **Verdict:** REVISE. The approach is right; rejecting an award broke a database CHECK, and the last-editor rule could be bypassed by a later edit.
- **Findings addressed:** all. Rejection is its own state with the CHECK relaxed (decision 6); only the adder edits a waiting grant (3); the register and the family's view leave out both kinds (9, 10); `decision_note` on both tables (6); the approval dialog shows what is being approved; stale-edit tests; audit values; the migration clash with #350; the missing E2E files; the wrong sentence about the school owner.
- **Unresolved:** none. Two consequences of the user's rule were settled here and are reported to the user with the PR: nobody but the adder may edit a waiting grant (3), and the adder cannot withdraw one (12).
