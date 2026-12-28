# 0052. Other modules charge a student through a pending charge on the normal invoice

- **Status:** Accepted
- **Date:** 2026-12-25
- **Enforced by:** the partial unique index `student_charges_source_month_unique` and the CHECKs on `student_charges`; `apps/fees_finance/tests/test_student_charges.py`, `test_student_charge_api.py`, `test_invoice_period_migration.py` and `test_cross_tenant.py`; the cross-app import contract ([ADR-0013](0013-cross-app-dependencies.md))

## Context

A transport fee is owed by some students of a class, at a price that depends on the stop, and for
part of a month when a ride starts or ends in it. Finance could not bill that. A `fee_schedules`
row bills every student its structure covers, and a fine accepts only a `fine` head and takes no
discount.

A school may bill monthly or by term, may skip a holiday month, and may run two structures for one
student in the same month. Whatever adds the charge must bill each month once in all of those.

## Decision

1. **Finance owns the table.** `student_charges` holds one month's charge for one student: fee
   head, full-month price, amount, month, source record and status (`pending`, `invoiced`,
   `canceled`, `waived`, `covered`). It follows the pending
   [invoice item](https://docs.stripe.com/api/invoiceitems) that Stripe adds to a customer's next
   invoice.
2. **Modules register a source.** A module calls `charge_sources.register_charge_source` from its
   `AppConfig.ready()`. Finance imports no module. The module may pass `applies`, a cheap check of
   whether the school can have such charges. Where no source applies, a run locks no student.
3. **Charges are raised inside the invoice run.** `generate_invoices` calls each source with the
   students it is about to bill and the period. The source raises charges through
   `raise_student_charge` and returns the ids the run may bill. A pending charge that no source
   returns stays unbilled, so a module that is switched off bills nothing.
4. **One live charge per source record and month.** The unique index ignores only canceled rows, so
   an invoiced or waived month cannot be raised again.
5. **An invoiced charge is never edited.** Raising a pending charge again updates its price.
   Raising an invoiced or waived one returns it unchanged. Cancelling the invoice returns its
   charges to `pending`.
6. **Runs take turns.** Every run, and every bill-now request, holds one advisory lock per school
   (`STUDENT_CHARGES`) before it reads charges. It then locks the row of every student it bills,
   by id, before it calls a source or writes. It then reads the enrollments again, so a student
   who left while it waited is not invoiced; `:invoice-charges` bills what they owe.
7. **Grants apply.** Charge lines are added before grants, so a discount on every head or on the
   charge's own head reduces them. On an invoice that holds only charges, a fixed grant on every
   head is skipped, because the month's fee invoice already spends it. A fixed discount on the
   charge's own head is given at most once a month and once an invoice. `fixed_discount_given` on
   the charge records that its line took it, and cancelling the invoice clears it. A later line
   for the same month and head then skips the discount or gets it, by that fact alone.
8. **Invoices store the period they bill.** `fee_invoices.period_start` and `period_end` are set by
   every run. `invoiced_months` reads them, so a source can catch up a month that was invoiced
   before its charge existed, and never bills a month the school did not invoice. The source also
   sets the first month it bills, so switching a module on mid-session charges nothing for the
   months before.
9. **Finance can waive a charge or bill one student now.** `:waive` needs a reason and a pending
   charge. `POST /students/{id}:invoice-charges` issues an invoice with no fee structure, for a
   student who has left or whose charge starts after the session's last run.
10. **A record whose share is already paid for is stored as `covered`.** When a student changes
    route, the first ride's full-month charge can already pay for the second ride's days. The
    source then keeps a charge of zero, at that day's price, which is never billed or waived.
    Without it, a later run cannot tell that ride from one that had no price.

A source that splits a month between records keeps these rules. Transport's are in one pure
function, `transport/billing.py: settle_month`, and `test_settle_month.py` checks them over every
short sequence of runs, route changes, cancellations and waivers:

- The month's live charges never exceed what its records add up to, unless they already did.
- A later month's run never bills a record that an earlier run passed over, because it had no price
  then or owed nothing by the rule then in force. Every run settles the invoiced months before its
  own, so the newest invoice of the month or a later one says when it was last looked at. Two rare
  cases break this, because a run is known only by its invoice; `docs/deferred-work.md` has both.
- Cancelling every invoice of the month and running it again charges exactly what is owed, or what
  was waived if that is more.
- Running again with nothing changed charges nothing.

## Alternatives considered

- **A monthly job that creates charges** — why not: it has to guess which months a school bills. It
  would charge for a holiday month and miss a run made early.
- **Sources return invoice lines and nothing is stored** — why not: nothing would record what was
  billed, so a student covered by two structures would be charged twice.
- **A fee structure per route or stop** — why not: structures cover a class or a campus, not
  individual students, and cannot price part of a month from a ride's dates.
- **Raise the fee as a fine** — why not: grants do not apply to fines, and a fine posts to penalty
  income.
- **Work out what was covered from the amounts** (the month's charges less what their records owe)
  — why not: a ride that had no price then and has one now gives the same amounts as a covered one,
  so the family would be charged for it. It also reads today's price, not the one in force.
- **Read the months already billed from `period_label`** — why not: the label holds a term's name,
  which a school can change.

## Consequences

- A school where no source is registered, or none returns a charge, is billed exactly as before. A
  test compares every field of the invoice.
- Invoice runs of one school no longer overlap. Runs are background jobs, so the second waits.
- A source reads and writes inside the run's transaction. It must work for the whole cohort in a
  fixed number of reads, and must not call an outside service.
- A record that a source charges must not commit unseen while a run is in progress, or a later run
  will treat its month as already billed. The module takes the same lock (`lock_student_charges`)
  when it creates the record, before any row lock.
- A change that already holds a student's row must not ask for the charges lock: a run holds it
  while it waits for that row. The student's row is enough to make the two take turns.
- An edit to a student waits while a run that bills them is in progress, in a school where a
  source applies.
- Invoices issued before this change get their period from their label. A label that matches no
  current term stays without a period, and that month is not caught up.
- Lines cannot be negative, so a ride that ends after its month was invoiced gives no automatic
  credit.

## Amendment (2026-12-28): a run says what a source could not bill

A source that does not apply is not called (point 2), and a source skips what it cannot price. The
run said nothing in either case: a school that invoiced before it chose a transport fee head billed
no rider and saw a success message.

- **A source may register notes** next to `applies`: a function that takes the run and returns
  `(code, number of students)` pairs. Finance puts them in the job's result as
  `warnings: [{source, code, count}]`, without zero counts, and knows no code. Finance still imports
  no module; the dashboard has the words, and does not show a code it has no words for.
- **Notes are read whether or not the source applies**, because not applying can be the problem. A
  module that is switched off returns nothing.
- **Notes cover every student the run covers**, those already invoiced too, so a repeated run still
  warns. `ChargeRun.student_ids` holds only the students being billed when a source is called.
- **Notes only read.** They take no lock and make a fixed number of queries, so point 2 holds: where
  no source applies, a run locks no student.
- **Transport returns** `no_fee_head`, the riders who owe for the period while the school has no
  usable fee head; `no_price`, those with a ride that has no price; and `passed_over`, those with a
  priced ride that was left off an invoice and that no later run bills. The third keeps the warning
  alive after the head or the price is set, when running the month again skips everyone. The last two
  leave out months before `billing_starts_on`. A student counts under one code only.

Refusing the run was the alternative. A school may charge no transport fee on purpose, and its
tuition must not wait for transport's settings.

**Bill now in bulk.** The students a warning counts are already invoiced, so they need Bill now, and
one at a time does not scale to a whole school's riders. The module that owns the charges chooses
the students and calls `bill_charges_now` for each, in a transaction per student. Finance offers no
bulk endpoint, because it cannot tell which students a source would bill.
