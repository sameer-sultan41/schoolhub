# 0046. Modules hand finance a submitted expense, once per source record

- **Status:** Accepted
- **Date:** 2026-12-22
- **Enforced by:** the partial unique index `expenses_source_unique` and the CHECK `expenses_source_is_complete` on `expenses`; `apps/fees_finance/tests/test_module_expenses.py`; `apps/fees_finance/tests/test_cross_tenant.py` (receipt route); the cross-app import contract ([ADR-0013](0013-cross-app-dependencies.md))

## Context

Inventory pays supplier invoices and asset repairs, and transport will pay for vehicle
maintenance. Each cost has to reach finance's `expenses`, where it is approved, posted to the
ledger and paid. Three things can go wrong: a retried or repeated request records the same bill
twice, a module bypasses finance's approval, or finance approves a cost without seeing the bill.

Fines already solve a similar problem: a module raises a fine under
`(source_module, source_reference)`, and a repeat call returns the first one.

## Decision

1. **One service.** Another module records a cost by calling
   `fees_finance.services.record_module_expense`. It never writes `expenses` itself.
2. **Created and submitted, never posted.** The expense is created with status `submitted`.
   Nothing reaches the ledger until finance approves it through `decide_expense`. The user who
   recorded it is both creator and submitter, so that user cannot approve it.
3. **One live expense per source.** `expenses.source_module` and `expenses.source_reference` name
   the record that caused the cost. A partial unique index allows one row per tenant and source
   that is not deleted, rejected or reversed. A rejected or reversed expense can be replaced.
4. **A repeat call is safe.** It returns the live expense. If the category, amount, tax or payment
   method differs, it is refused with 422, because the approver may already have read the first
   version. Two simultaneous first calls create one expense and use one number.
   *Amended by [ADR-0076](0076-expense-payment-method-at-approval.md):* a call without a payment
   method matches any recorded one.
5. **The source is read-only in the API.** It is returned on an expense and ignored when sent.
6. **Finance can open the bill.** `GET /expenses/{id}/receipt` returns a download link under
   `fees.expense.view`, so an approver needs no key from the module that uploaded the file.
   Another school's expense, a campus outside the viewer's scope and an expense without a receipt
   all answer 404. An expense entered by hand opens only a file the generic `/files` routes would
   sign, because there the client chose the file id. `source_module` tells the two apart.
   A receipt attached before its purpose was gated still opens
   ([ADR-0060](0060-file-purposes-closed-by-default.md), point 6).
7. **No finance, no expense.** When `module.fees_finance` is off the service answers 422
   `finance_disabled`. The calling module keeps its own record and says the cost was not sent.

## Alternatives considered

- **One expense per goods receipt** — why not: finance would see the cost sooner, but at the
  ordered price and not the billed one. Every difference would have to be rejected and re-entered.
- **Post straight to the ledger, or approve automatically** — why not: one person could record
  and approve a payment, which finance's segregation of duties forbids.
- **Let modules write `expenses` directly** — why not: numbering, validation and audit would be
  repeated in each module, and ADR-0013 allows changes to another module's data only through its
  services.
- **Store the link only on the caller's row (`expense_id`)** — why not: the database could not
  stop a second expense for the same bill, and finance could not tell where an expense came from.

## Consequences

- A module that adds a cost passes its own record's id as the source and needs no table in finance.
- The calling module checks that its user may use the campus and the file. The service checks only
  that they belong to the tenant and that the upload finished.
- The caller should pass `payment_method` when it knows it. The approver has to choose one when it is
  missing ([ADR-0076](0076-expense-payment-method-at-approval.md)).
- To correct a submitted cost, finance rejects it (or reverses an approved one) and the module
  records it again.
