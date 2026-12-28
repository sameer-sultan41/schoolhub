# An accountant can bill one student for one thing

**Work tier:** 2

**Goal:** An accountant can raise an invoice for one student with their own lines, such as a trip or last year's balance. Finding M10 of the [Phase 2 exit audit](../../07-quality/2026-12-phase-2-exit-audit.md).

## What is wrong today (origin/main `0e6851ead`)

- `POST /fee-invoices` is the plain `ModelViewSet` create. `FeeInvoiceSerializer.lines` is read-only, so the call stores a draft with no lines, a zero total and an empty `invoice_no`. Nothing can add a line or issue it.
- The student comes from the body and is not checked against the caller's record scope.
- The dashboard therefore offers no way to do it (`fees-finance.md` §20, "Generate invoices").

## Design

1. **Request.** `POST /fee-invoices` takes `CreateFeeInvoiceSerializer`: `student`, `academic_session`, `title` (1 to 40 characters), `due_date`, and `lines` (1 to 20 of `fee_head`, `description`, `amount`). It requires an `Idempotency-Key`, and answers 201 with the full invoice. Same URL and same key, `fees.invoice.create`.
2. **Issued at once**, dated today in the school's timezone, as `:invoice-charges` does. There is no draft to forget, and `:cancel` already undoes a mistake.
3. **Service** `issue_one_off_invoice` in `services.py`, on the existing `_issue_invoice` and `numbering.allocate_invoice_no`. Lines use `InvoiceLineSource.ADJUSTMENT`, which exists and is unused. `fee_structure`, `period_start` and `period_end` are null: `invoiced_months` reads the period, and transport would skip a month it finds invoiced. The caller's student is found through both `students.student.view` and `fees.invoice.create` scopes, then locked, then the key is checked for a replay, so a second click waits and gets the first answer. A closed session and a leaver are allowed.
4. **`title` is stored in `period_label`.** The duplicate guard is unique on (student, structure, label) with nulls equal, so a second live "Museum trip" for one student is refused with an error on `title`. Two different titles are allowed.
5. **Refusals, each on its own field:** a student outside the caller's scope or in another school (the unknown-id error, never a 403), a session or fee head of another school, an inactive fee head, a fee head of the fine category (a fine has its own record and waiver), a fee head whose income account is archived (its payment could not be posted), an amount of zero or less, a total above the money column, a due date before today.
6. **No grants.** A discount or scholarship applies to the fees of a period. The accountant types the final amount, and the form says so.
7. **The family is told** through the existing `notify_invoice_issued` task, on commit. The creation is audited.
8. **Dashboard.** A "New invoice" button beside "Generate invoices", on `fees.invoice.create`, `students.student.view`, `school.academic-session.view` and `fees.fee-structure.view` (the key that reads fee heads). `CreateInvoiceDialog`: student picker, session, title, due date and repeatable lines with a running total. On success it opens nothing and shows the invoice number, and the list and reports reload. The picker offers active heads that are not for fines. The form warns that only someone who may cancel can undo it (`finance_staff` cannot). The portal invoice page shows the title. Text in both languages.
9. **Docs.** `fees-finance.md` §16 and §20, the ad-hoc entry in `deferred-work.md`, the audit's M10, ADR-0072.

## Alternatives considered (why not)

- **Raise a `StudentCharge` and bill it at the next run (the audit's suggestion).** A charge is a month's amount owned by a source module, with one row per source record and month. A trip has no source record, and the family would wait for the next run.
- **Keep the draft and add line endpoints and `:issue`.** Three more routes and a state nobody needs; every other invoice in the product is issued when it is made.
- **A new route such as `/fee-invoices:create-one-off`.** §16 already names `POST /fee-invoices` for this, and today's behaviour there is of no use to anyone.
- **Apply the student's discounts.** A 50% sibling discount on tuition would silently halve a trip or an old balance.
- **Null label.** The guard treats nulls as equal, so a student could have only one such invoice.

## Out of scope

- `PATCH /fee-invoices/{id}` can still change the student, session, dates and label of an issued invoice. No screen uses it. It goes to `deferred-work.md` as its own fix.
- Billing one thing to many students at once.

## Tests

| Lane | Proves |
| ---- | ------ |
| Backend | Two lines give an issued, numbered invoice with the right total and balance, no structure, and an audit entry |
| Backend | The same key and body replays; no key is refused; the same title again is refused on `title`, and allowed after a cancel |
| Backend | Each refusal in point 5, on its field |
| Backend | A campus-scoped accountant cannot bill another campus's student; another school's student, session or fee head reads as unknown |
| Backend | A discount on the student changes nothing |
| Backend | Without `fees.invoice.create` 403; a guardian 403 |
| Backend | No month reads as invoiced; a closed session and a leaver work; two connections with one key get one invoice, and with one title the second is refused |
| Backend | The invoice can be paid, and the guardian is notified |
| Jest | Add and remove a line, the running total, a server error on a line's amount, the body and key sent, the button hidden without a key |
| E2E mocked | An accountant raises a two-line invoice and sees it in the list |

## Steps

- [x] Backend: serializer, service, view, contract, tests.
- [x] Dashboard: service, dialog, button, both languages, Jest, E2E.
- [x] Docs.
- [ ] `change-reviewer`, then the PR.

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-28
- **Verdict:** REVISE — right approach; the invoice must carry no billed period, or transport skips that month, and the student needs both scopes and a lock before the replay check
- **Findings addressed:** all. No period; the student narrowed by the read and the billing scope; the lock first, with two-connection tests; one path format for line errors; only usable fee heads offered; an archived income account refused; the session key in the button's gate; the title on the portal page; ADR-0072
- **Unresolved:** none. Accepted: `finance_staff` can issue but not cancel, and lines are listed by fee-head code. Deferred: `PATCH /fee-invoices/{id}` on an issued invoice; the title on reminders, receipts and vouchers
