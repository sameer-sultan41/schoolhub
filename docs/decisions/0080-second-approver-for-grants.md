# 0080. A discount or a scholarship reduces a bill only after a second person approves it

- **Status:** Accepted
- **Date:** 2027-01-02
- **Enforced by:** `fees_finance/tests/test_grant_approval.py`, `test_cross_tenant.py`

## Context

The person who added a discount was recorded as its approver, and it reduced the next bill at once.
The same person could add a scholarship already approved. One person could therefore lower any bill
with nobody checking.

## Decision

1. A new discount is `pending` and a new award is `applied`. Neither reduces a bill.
2. `:approve` and `:reject` decide both kinds, under one key, `fees.discount.approve`, held by the
   accountant and the school owner. Whoever added the grant can do neither (422).
3. While a grant waits, only the person who added it may edit it. Anyone else could write a figure
   and then approve it.
4. After approval a discount cannot be edited, and an award's student, session, coverage and value
   cannot change.
5. The approver sends the `updated_at` they read. If the grant changed since, the answer is a 409.
6. A rejection needs a reason, is its own final status, and names no approver; the audit log records
   who decided. The reason is kept in `decision_note`, apart from the reason the grant was asked for.
7. A family does not see a pending or rejected discount, nor a rejected award. The grants register
   leaves out every grant that nobody approved.
8. Discounts and awards that existed before this keep working. Issued invoices do not change.

## Alternatives considered

- **Send an edited discount back to `pending`.** Fixing a spelling mistake would take an approved
  discount off the next bill.
- **Ask for approval only above a limit.** It needs a setting, and many small grants to one student
  would pass under it.
- **Reuse `fees.discount.waive`.** It takes a reduction away. A school may want different people to
  give and to take away.
- **A database check that the approver is not the adder.** Every existing row breaks it.

## Consequences

- A school needs two people who can work with fees. The owner holds the key by default.
- Someone who adds a grant by mistake asks an approver to reject it. They cannot withdraw it.
- A grant nobody decides leaves the full bill to go out. Nobody is notified yet (`deferred-work.md`).
