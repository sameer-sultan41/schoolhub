# 0072. An accountant can invoice one student directly, and it is issued at once

- **Status:** Accepted
- **Date:** 2026-12-28
- **Enforced by:** `fees_finance/tests/test_one_off_invoice.py`, `test_cross_tenant.py`

## Context

A school bills one student for a trip, a broken window or last year's balance. `POST /fee-invoices`
stored an empty draft with no lines and no number, and nothing could complete it.

## Decision

1. `POST /fee-invoices` takes a student, a session, a title, a due date and 1 to 20 lines, and issues
   the invoice in the same call. An `Idempotency-Key` is required. `:cancel` undoes a mistake.
2. The title is stored in `period_label`. The existing unique index on student, structure and label
   then refuses a second live bill with the same title.
3. `period_start` and `period_end` stay null. A charge source passes over a month it finds invoiced
   (ADR-0052), so a trip billed in October must not mark October as done.
4. No discount or scholarship applies. The amount typed is the amount owed.
5. A fee head for fines is refused: a fine has its own record, which can be waived.
6. The student must be one the caller may both read and bill. Anyone else reads as unknown.

## Alternatives considered

- **A `StudentCharge` billed at the next run.** A charge is one source record's amount for one month.
  A trip has neither, and the family would wait for the run.
- **A draft, line endpoints and `:issue`.** Three more routes, and a draft someone can forget.
- **A new `title` column.** It would need its own unique index, for a value the label already guards.

## Consequences

- A closed session and a student who has left can be billed, since an old balance names both.
- `finance_staff` can issue an invoice but not cancel one, as with a bulk run.
