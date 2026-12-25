# 0045. The library's boundary with finance, students and staff

- **Status:** Accepted
- **Date:** 2026-12-22
- **Enforced by:** `apps/api/apps/library/fines/tests/test_services.py` (`FinanceStateTests`: decisions 1 and 6), `apps/api/apps/library/fines/tests/test_endpoints.py` (`WaiveTests`: decision 7), `apps/api/apps/fees_finance/tests/test_module_fines.py` (decision 2), `apps/api/apps/library/tests/test_leaving.py` (decisions 3 and 4), and the constraints `library_fines_loan_type_unique` and `library_fines_posted_fine_unique`. The import rule in decision 2 is [ADR-0013](0013-cross-app-dependencies.md)'s.

## Context

The library lends books and charges fines. Finance owns invoices, payments and the ledger.
Student-management and staff-management own what happens when a person leaves. The library
needs answers from all three, and each of them needs an answer from the library.

Four facts about the existing code limit the choices:

- Finance never sets `FineStatus.PAID`. Whether a fine is paid follows from its invoice.
- Finance allocates a payment to an invoice, not to a line of it.
- Invoice generation reads only active enrolments, and no route bills a single fine.
- Student withdrawal has a clearance check with a waiver, and staff exit has blockers. An
  outgoing transfer has no waiver, and graduation runs for a whole class at once.

## Decision

1. **`paid` is computed, not stored.** `library_fines.status` stores `pending`, `posted` and
   `waived`. Whether a posted fine is paid is read from finance each time it is shown.
2. **The library reaches fines in finance through three services.** Finance gains `raise_fine`,
   which creates a fine for another module, `with_fine_state`, which reports the state of
   fines that module raised, and `open_fine_invoices`, which gives the unsettled invoice carrying
   each fine and its balance. The library never queries finance models. Transport can use them.
3. **Student-management and staff-management each gain a registry** for clearance checks and exit
   handlers. The library registers with them, so the dependency runs from the library to those
   modules and neither imports the library. Inventory and transport need the same registry;
   whichever module lands first creates it.
4. **Open loans block some exits and not others.**

   | Event | Open loans | Unsettled library fines |
   | --- | --- | --- |
   | Student withdrawal | Blocked, can be waived | Blocked, can be waived |
   | Staff exit | Blocked | Staff are not fined |
   | Outgoing transfer, graduation | Allowed; the membership is suspended | Allowed |
   | Deleting the student or staff record | 409 | 409 for a student; staff are not fined |

5. **A posted fine is billed on the student's next invoice run.** If the student leaves before
   that run, finance cannot bill it. An invoice for a single fine is a finance feature, recorded
   in [deferred-work.md](../deferred-work.md).
6. **A fine on an invoice counts as unpaid until the whole invoice is paid.** The message that
   refuses a loan shows the invoice balance, so the desk can say what is owed. The unpaid-fines
   limit that stops borrowing is off by default.
7. **An overdue fine can be waived only after its book is returned or marked lost.** A loan has one
   overdue fine, so a waiver covers the whole loan. Until the loan ends, waiving is refused with
   409, as editing and posting are.

## Alternatives considered

| Decision | Rejected | Why |
| --- | --- | --- |
| 1 | Store `paid` on `library_fines` | A stored copy becomes wrong after a refund or a cancelled invoice. |
| 2 | Query finance models from the library | It breaks ADR-0013 and ties the library to finance's columns. |
| 3 | Student-management and staff-management call the library | Each new module would need an edit in both, and the imports would become circular. |
| 4 | Block transfer and graduation too | Transfer has no waiver, and one unreturned book would stop a whole class's promotion. |
| 5 | Bill a fine on its own when it is posted | Finance has no such invoice. Building it in the library would put invoicing in two modules. |
| 6 | Count a fine as paid once payments cover its amount | Payments are not allocated to lines, so any rule for which line was paid would be a guess. |
| 7 | Allow a waiver while the book is out | The nightly job would never charge that loan again, however long the book is kept. |

## Consequences

- Listing fines needs finance's answer for the whole page in one query, not one per row.
- A family that has paid most of an invoice can still be refused a loan if the school turned the
  limit on.
- A graduate or transferred student can leave with a book. The loan stays open.
- An overdue fine on a book that is still out counts towards the borrowing limit and a student's
  clearance, and cannot be waived to clear either. The withdrawal's own waiver still works.
- A fine posted shortly before a student leaves may never be collected.
- The rule that the person who set the amount cannot waive it applies while the fine is pending in
  the library. After posting, finance's own waiver rules apply, and they do not check who set the
  amount. `librarian` holds `library.fine.create` and `accountant` holds `fees.fine.waive`, but
  `school_owner` holds every tenant permission. A school owner, or a custom role with both keys,
  could set, post and then waive the same fine.
