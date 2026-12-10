# 0044. hr-leave: per-policy approval chains resolved late, one balance per year, a year close that sets the carry, and deterministic AI detectors

- **Status:** Accepted
- **Date:** 2026-12-10
- **Enforced by:** `hr_leave/leave_policies/tests/test_chain.py` (chain shape, 1 to 5 steps, role ids of this school only), `hr_leave/leave_balances/tests/test_accrual.py` (entitlement computed, never incremented; one balance across a policy change), `hr_leave/leave_balances/tests/test_year_close.py` (the carry rule, idempotency, overdrawn flagged and not clamped, deferral, the sweep, late resolution), `hr_leave/tests/test_cross_tenant.py`; the request-time behaviour (steps copied at submission, the person resolved when a step becomes current) enforced by the tests of PR B, and the detectors by `hr_leave/analytics/tests/` (`test_anomalies.py`, `test_coverage.py`, PR D)

## Context

Staff leave runs on tables attendance already owns (`leave_policies`, `leave_balances`,
`leave_requests`, `leave_approvals`). The module doc left four things open: who approves a
request when the school has more than one rule, what a "balance" is when policies and
departments change during a year, what year close does when it runs twice or the next year does
not exist yet, and what the AI features may do with HR data. Plan:
[`2026-12-09-hr-leave.md`](../superpowers/plans/2026-12-09-hr-leave.md).

## Decision

1. **The approval chain is a list of 1 to 5 step definitions on the policy**
   (`reports_to`, `role` by role id, `any`), falling back to
   `tenant_settings.hr.default_leave_approval_chain`, then to one `any` step. At submission only
   the **definitions** are copied into `leave_approvals`, so editing a policy never changes a
   request in flight. **The person is resolved when the step becomes current**, so a manager
   change before then is followed. A step with nobody to decide it is written `skipped`; HR's
   `:reassign` is the way out when an assignee leaves.
2. **One balance per staff member, leave type and leave year.** `leave_policy` points at the
   policy governing it now; a policy-version change or a transfer re-points it and recomputes
   `entitled_days` on the same row, so usage carries over and the entitlement is never doubled.
   Entitlement is computed (`accrued + adjustment_days`), never incremented, and every writer
   takes the staff member's advisory lock first.
3. **Year close sets the carry; it never adds to it.**
   `carry = min(max(entitled + carried - used - pending, 0), cap)`, after the ended year's
   entitlement is recomputed to its last day. Pending days are reserved, not carried. A new
   year already spent past `entitled + carry` is **flagged, never clamped**: the carry stays
   `min(unused, cap)` and HR is told in the `hr.year-close` notice, then fixes it with `:adjust`.
   A balance counts as **closed** when the next year's `carried_forward_days` equals the carry the
   rule gives now (no new column), which lets the daily sweep catch up every ended, unclosed
   year and makes a re-run harmless. When the next leave year has no session yet, close stops and
   asks HR to create it. A request decided after the close re-runs close for that one balance.
4. **AI-HRL-01 and AI-HRL-02 are deterministic detectors**, not model calls: advisory, shown only
   to HR and approvers, never blocking, with sick types read from
   `tenant_settings.hr.anomaly_rules`. AI-HRL-03 (the report summary) goes through the
   `core/ai` gateway under its own key. AI-HRL-02's high-absence-day forecast is deferred; only
   the per-request coverage warning ships.

## Alternatives considered

- **One approval chain per tenant.** Rejected: a sick-leave rule and a maternity rule differ in
  who must approve, and the module doc already hangs the chain on the policy.
- **Copy the resolved approver into every step at submission.** Rejected: a manager who changes
  before the step is current would be bypassed, and a deactivated person would strand the request.
- **A balance row per policy version.** Rejected: usage would split across rows and the
  entitlement would double on every version change.
- **A `closed_at` column for year close.** Rejected: a second source of truth that can disagree
  with the balances, and a migration, to answer a question the data already answers.
- **Raise the carry to cover an overdrawn new year.** Rejected by the product owner: it would give
  more than the policy's cap.
- **A model call to find anomalies.** Rejected: the rules are known and auditable, and a detector
  that can be wrong silently on staff data is worse than one HR can read.

## Consequences

- A year that ended more than `CATCH_UP_WINDOW` (800 days) ago is not revisited by the sweep;
  `POST /leave-balances:year-close` closes it by hand.
- The sweep re-runs a year that ended in the last 35 days whatever its state, because a missed
  accrual tick on its last day leaves the stored entitlement short.
- Monthly accrual on a session shorter than 12 months never reaches the full quota. The plan
  mandates it (`quota x completed months / 12`); it is recorded as a known behaviour in the
  module doc §20.
- Beat runs in UTC; there is no per-school clock.
