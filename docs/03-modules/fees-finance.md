# Module: Fees & Finance

> **Agent Context** — Load this block first.
> **Summary:** Complete money module for a tenant school: fee configuration (heads, structures, schedules), invoice generation, collection with receipts, discounts/scholarships/fines, refunds with approval, outstanding/aging and student ledger, double-entry general ledger, expenses/income, budgeting, financial reporting, and payroll (salary structures, allowances/deductions, tax-configurable processing, payslips). Used daily by `accountant`/`finance_staff`, monthly by `hr_staff` (payroll inputs), and by `guardian`/`student` for fee visibility and payment. Business value: predictable cash flow and auditable school finances in one place.
> **Co-load with:** `../02-architecture/auth-and-rbac.md` · `../05-database/entities/finance.md` · `../02-architecture/api-architecture.md` · `student-management.md` · `hr-leave.md`
> **Owns entities:** `fee_heads`, `fee_structures`, `fee_schedules`, `fee_invoices`, `fee_invoice_lines`, `discounts`, `scholarships`, `fines`, `payments`, `receipts`, `refunds`, `fee_vouchers`, `voucher_collection_imports`, `payment_gateway_accounts`, `gateway_reconciliation_issues`, `ledger_accounts`, `ledger_entries`, `expenses`, `expense_categories`, `budgets`, `salary_structures`, `salary_components`, `payroll_runs`, `payslips`
> **Depends on modules:** student-management, academics, staff-management, hr-leave, admissions, parent-portal, communication, library, transport, platform-admin (plans/flags)

## 1. Purpose

The Fees & Finance module manages every monetary flow of a tenant school. On the income side it defines what students are charged (fee heads, structures, and installment schedules), generates invoices, records collections through cash, bank, and online gateway channels, issues receipts, applies discounts/scholarships/fines, and processes refunds through an approval workflow. On the accounting side it maintains a double-entry general ledger, tracks expenses against categories and budgets, and produces financial reports. It also runs payroll: salary structures composed of allowances and deductions, tax-configurable processing, and payslip generation.

All monetary amounts are stored as `numeric(12,2)` in the tenant's configured currency; currency symbol, tax rules, and fiscal-year boundaries come from tenant settings (see [`../02-architecture/multi-tenancy.md`](../02-architecture/multi-tenancy.md)) — no country or tax regime is assumed.

## 2. Business Objective

- Reduce fee leakage and manual reconciliation: every rupee/dollar collected maps to an invoice line and a ledger entry.
- Improve on-time collection through scheduled invoicing, automated reminders, and aging visibility (target: measurable reduction in >30-day outstanding).
- Give owners real-time financial health (income vs. expense, budget variance) without exporting to spreadsheets.
- Replace standalone payroll tooling: one system for salary structures, processing, and payslips, fed by attendance/leave data.

## 3. Target Users

| Role            | How they use this module                                                                                 |
| --------------- | -------------------------------------------------------------------------------------------------------- |
| `accountant`    | Full fee cycle: structures, invoicing, collection, refund approvals, ledgers, closing, financial reports |
| `finance_staff` | Data entry: record payments, issue receipts, enter expenses; cannot approve refunds or waivers           |
| `school_owner`  | Approves budgets and payroll runs; consumes all financial reports                                        |
| `school_admin`  | Configures fee heads/structures and approval chains; monitors collection dashboards                      |
| `hr_staff`      | Maintains salary structures and payroll inputs (allowances, deductions, leave data)                      |
| `guardian`      | Views children's invoices, outstanding balance, and payment history; pays online; downloads receipts     |
| `student`       | Views own fee status and receipts (read-only)                                                            |
| `principal`     | Views collection and defaulter summaries for oversight                                                   |

## 4. Permissions

Permissions follow the RBAC model in [`auth-and-rbac.md`](../02-architecture/auth-and-rbac.md). Permission keys use `<module>.<resource>.<action>`. This module declares two namespaces — `fees.*` and `payroll.*` — and the module-specific verbs `collect`, `refund`, `waive`, `summarize`, `pay-online` and `manage`. Financial mutations require record-level scope ≠ `own` and are always audited with before/after amounts. The one exception is `fees.payment.pay-online`: a guardian or student pays their own child's invoice online, at scope `own`, because it moves money *in* and only for the caller's own child.

| Permission key                                      | Description                                                                           | Default roles                                                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `fees.fee-structure.create` / `.update` / `.delete` | Manage fee heads, structures, schedules                                               | `school_admin`, `accountant`                                                                                     |
| `fees.invoice.create`                               | Generate invoices (single or bulk)                                                    | `accountant`, `finance_staff`                                                                                    |
| `fees.invoice.view`                                 | View invoices (guardians/students scoped `own`)                                       | `accountant`, `finance_staff`, `school_owner`, `principal`, `guardian`, `student`                                |
| `fees.invoice.update`                               | Cancel/adjust draft or issued invoices                                                | `accountant`                                                                                                     |
| `fees.payment.collect`                              | Record payments and issue receipts                                                    | `accountant`, `finance_staff`                                                                                    |
| `fees.payment.refund`                               | Request a refund                                                                      | `accountant`, `finance_staff`                                                                                    |
| `fees.refund.approve`                               | Approve/reject refund requests                                                        | `accountant`, `school_owner`                                                                                     |
| `fees.payment.pay-online`                           | Pay one's own invoice online through the school's payment gateway                     | `guardian`, `student` (scoped `own`)                                                                             |
| `fees.gateway.manage`                               | Configure the school's payment gateway account; resolve gateway reconciliation issues | `school_owner`, `accountant`                                                                                     |
| `fees.discount.create` / `fees.scholarship.create`  | Grant discounts/scholarships                                                          | `accountant`, `school_admin`                                                                                     |
| `fees.discount.waive` / `fees.fine.waive`           | Waive fines or invoice lines                                                          | `accountant`, `school_owner`                                                                                     |
| `fees.fee-structure.view` †                         | View fee heads, structures and schedules                                              | `school_admin`, `accountant`, `finance_staff`, `principal`, `school_owner`                                       |
| `fees.ledger.view`                                  | View general ledger and student ledgers                                               | `accountant`, `school_owner`                                                                                     |
| `fees.ledger.create` †                              | Create ledger accounts and post a manual journal entry                                | `accountant`                                                                                                     |
| `fees.discount.view` † / `fees.fine.view` †         | View discounts, scholarships and fines                                                | `accountant`, `finance_staff`, `school_admin`, `school_owner`, `guardian`, `student` (scoped `own`)              |
| `fees.charge.view` † / `fees.charge.waive` †        | View / waive charges other modules raise for a student                                | `accountant`, `school_owner`                                                                                     |
| `fees.payment.view` †                               | View payments, receipts and vouchers                                                  | `accountant`, `finance_staff`, `school_admin`, `school_owner`, `principal`, `guardian`, `student` (scoped `own`) |
| `fees.expense.view` †                               | View expenses, categories and budgets                                                 | `school_admin`, `accountant`, `finance_staff`, `principal`, `school_owner`                                       |
| `fees.expense.create` / `.update`                   | Record expenses                                                                       | `accountant`, `finance_staff`                                                                                    |
| `fees.expense.approve`                              | Approve submitted expenses                                                            | `accountant`, `school_owner`                                                                                     |
| `fees.budget.create` / `fees.budget.approve`        | Define / approve budgets                                                              | `accountant` / `school_owner`                                                                                    |
| `fees.report.view` / `fees.report.export`           | Financial reports and exports                                                         | `accountant`, `school_owner`, `principal`                                                                        |
| `fees.report.summarize` †                           | Ask for an AI-generated summary of a financial report (AI-FEE-02, §14)                | the same roles as `fees.report.view` as registered: `accountant`, `school_owner`, `principal`, `school_admin`    |
| `payroll.salary-structure.create` / `.update`       | Manage salary structures and components                                               | `hr_staff`, `accountant`                                                                                         |
| `payroll.run.create`                                | Prepare/process a payroll run                                                         | `accountant`, `hr_staff`                                                                                         |
| `payroll.run.approve`                               | Approve a payroll run for payment                                                     | `school_owner`, `school_admin`                                                                                   |
| `payroll.payslip.view`                              | View payslips (staff scoped `own`)                                                    | `hr_staff`, `accountant`, all staff roles (`own`)                                                                |
| `payroll.payslip.publish`                           | Publish payslips to staff                                                             | `hr_staff`, `accountant`                                                                                         |

Segregation of duties: the user who processed a payroll run or requested a refund cannot approve it (see auth-and-rbac §2.4).

† Added during implementation. This table granted create/update/delete on fee
configuration with no way to _read_ it; §5.8's automatic postings plus §8's
accountant journal with no key for either; and the `create`/`waive` halves of
discounts and fines with no `view` — while §3 gives a guardian a view of
"children's invoices, outstanding balance" and §13 specifies discount and fine
registers. All capabilities the doc grants in prose above and the table had no
row for. A parent who can see a bill but not the discount that explains it is
being shown a number they cannot check. Registered with the row added in the same
PR, which is how `attendance.student-attendance.import` and examinations' five
gap keys were resolved. `fees.ledger.create` is `accountant`-only and
deliberately excludes `finance_staff`: §3 makes them a data-entry role, and a
manual journal is the one operation that moves money between accounts with no
invoice or payment behind it. `fees.report.summarize` was added with AI-FEE-02 (§14): a POST
needs a key of its own rather than the read key, and a school can grant reports without AI.
`fees.charge.view` and `fees.charge.waive` came with ADR-0052. The module that raises a charge
cannot waive it: a transport manager holds neither key.

## 5. Main Features

1. **Fee configuration** — define fee heads (tuition, transport, exam, admission, etc.), per-class/per-session fee structures, and installment schedules (monthly, per-term, annual, one-time).
2. **Invoice generation** — scheduled or on-demand bulk generation of student invoices from structures; per-student ad-hoc invoices; automatic application of discounts, scholarships, and pending fines.
3. **Discounts, scholarships & fines** — student-level grants (percent or fixed, optionally per fee head), scholarship lifecycle, and fines raised manually or by other modules (library, transport, late payment).
4. **Payment collection & receipts** — record cash/cheque/bank/card/gateway payments against invoices; auto-numbered receipts with PDF; gateway payments via the integrations layer with idempotent confirmation.
5. **Fee vouchers & bank/wallet collection** _(recommendation)_ — printable voucher per invoice carrying a tenant-configurable consumer/reference number, payable off-platform at a bank branch or via a mobile-wallet agent (e.g. Easypaisa, JazzCash); a billing period's vouchers can be issued and printed in one run (§7.2); daily settlement-file import matches paid vouchers back to invoices (§7.2).
6. **Refunds with approval workflow** — request → approve/reject → process, with reason, method, and full audit trail.
7. **Outstanding & aging + student ledger** — real-time balance per student, aging buckets (0–30/31–60/61–90/90+), defaulter lists, and a chronological student ledger (invoices, payments, refunds, adjustments).
8. **General ledger** — double-entry, immutable `ledger_entries` posted automatically from payments, refunds, expenses, and payroll; chart of accounts per tenant; corrections by reversal only.
9. **Expenses & income** — categorized expense entry with approval, receipt attachments; income beyond fees recorded via ledger accounts.
10. **Budgeting** — per-category/per-account budgets by fiscal period with variance tracking.
11. **Financial reporting** — collection, outstanding, income vs. expense, budget variance, trial balance, payroll register (see §13).
12. **Payroll** — salary structures per staff member composed of earning/deduction components (allowances, statutory deductions, tax lines configured per tenant), monthly runs with attendance/leave inputs, approval, payslip generation and publishing.

## 6. Sub-features

- **Fee configuration:** clone structure across sessions; campus-specific structures; effective-dating; sibling-aware structures via discounts.
- **Invoicing:** invoice numbering sequence per tenant; proration on mid-term enrollment; cancellation with reason; regeneration guard (no duplicate invoice per student/schedule/period).
- **Collection:** partial payments; advance payment held against next invoice (recommendation); daily collection register per cashier; gateway checkout links delivered via notifications.
- **Fee vouchers:** per-provider numbering pattern for the consumer/reference number; PDF and thermal (80mm) print layouts from the same voucher data (§10); voided automatically once the underlying invoice is settled by any other channel.
- **Fines:** auto late fee per schedule policy; waiver with permission + reason; cross-module fines land as invoice lines on the next invoice.
- **Refunds:** partial or full; refund against a specific payment; processed via original method where the gateway supports it.
- **Payroll:** components fixed or percent-of-basic; taxable/statutory flags; loss-of-pay days from hr-leave; off-cycle runs (recommendation); payslip PDF per staff member; bank-transfer export file (CSV).
- **Ledger:** system accounts seeded at tenant provisioning; account mapping per fee head and expense category; period lock after closing (recommendation).

## 7. Workflows

### 7.1 Fee billing & collection cycle

```mermaid
flowchart TD
    A[Fee structure + schedule active] --> B[Scheduled job or accountant triggers invoice generation]
    B --> C[Draft invoices: lines from schedule + fines + other modules' charges - discounts/scholarships]
    C --> D{Review required?}
    D -- yes --> E[Accountant reviews & issues]
    D -- no --> F[Auto-issue]
    E --> G[Invoices issued - guardians notified]
    F --> G
    G --> H{Payment before due date?}
    H -- gateway --> I[Guardian pays online - signed callback, re-fetched from the provider, confirms]
    H -- counter --> J[finance_staff records payment]
    H -- no --> K[Reminder sequence - late fee fine per policy]
    I --> L[Receipt issued + ledger entries posted]
    J --> L
    K --> H
    L --> M{Fully paid?}
    M -- yes --> N[Invoice status: paid]
    M -- no --> O[partially_paid - balance in aging]
```

Steps: (1) generation runs as a background job (`202 Accepted` + job resource); (2) each invoice is atomic — lines, discount application, totals; (3) every confirmed payment posts balanced debit/credit `ledger_entries`; (4) overdue invoices feed the reminder schedule and aging report.

**Charges from other modules** ([ADR-0052](../decisions/0052-student-charges.md)). A run first asks each registered charge source, such as transport, what its students owe for the period. Each answer is a pending row in `student_charges`, and the run bills it as its own line, reduced by the student's grants. Cancelling the invoice returns the charge to pending. `POST /students/{id}:invoice-charges` bills one student at once, for a leaver or a charge that starts after the session's last run.

**Online payment** ([ADR-0034](../decisions/0034-online-fee-payments.md)). The school is the merchant of record, through its own account with the aggregator, saved by an owner or accountant at `PUT /payment-gateway-accounts/current` (credentials write-only and encrypted). With `fees.online-payments` on:

1. A guardian or student (`fees.payment.pay-online`, own children only) calls `:initiate-payment` with an `Idempotency-Key`. Under the invoice lock a `pending` `online_gateway` payment is created for the **available balance** (balance due less any checkout still pending) and committed; then the provider is called, and the guardian is redirected to its checkout. If the provider is down the payment is failed, its key is released (the same key starts a new attempt) and the call answers `503`. While another request is still starting the invoice's checkout, a second call answers `409 checkout_in_progress` without calling the provider. The callback URL the provider is given comes from the `API_PUBLIC_URL` setting, never the request's Host header.
2. The provider posts a signed callback to the school's own callback URL. The signature and its timestamp are checked with the school's secret, the transaction is **re-fetched from the provider**, and what the provider says is applied: `paid` at the expected amount confirms the payment (receipt, ledger, notification, as at the counter); any other amount confirms nothing and opens an `amount_mismatch` issue; `failed` fails a payment only while it is pending; `paid` on a canceled invoice confirms nothing and opens `paid_on_canceled_invoice`. Replays and out-of-order events change nothing. A callback the provider cannot confirm yet answers `503 transaction_not_found`, so the provider retries it. While a checkout is pending, `:cancel` is refused with `409 pending_online_payment` naming the payment.
3. A checkout left pending past `PAYMENT_PENDING_TTL_MINUTES` is failed by a 15-minute sweep, so it stops holding the balance. Money that arrives later still posts (`paid_after_failed`, and `overpaid` if the invoice was settled meanwhile).
4. **Nightly reconciliation** (05:40 UTC) compares each account's transactions for the previous day with ours. A missed callback confirms here; our confirmed payment the provider has no record of is `missing_at_gateway`; two provider transactions for one order are `duplicate_at_gateway`. Each account is checked only when it owns payments in the window (`payments.gateway_account`), and one account failing does not stop the others. An issue is raised once, open or resolved: re-running a day, or a replayed callback, never reopens a dismissed one.
5. Staff with `fees.gateway.manage` work the issues list and `:resolve` each issue once: `book_at_gateway_amount` posts the money the provider verified (with receipt and ledger), or `dismiss` with a note saying what was done instead.

### 7.2 Voucher collection & reconciliation _(recommendation)_

```mermaid
flowchart TD
    A[Invoice issued] --> B[Voucher generated - consumer/reference number, due date, amount]
    B --> C[Guardian pays off-platform<br>bank branch or wallet agent]
    C --> D[Provider settlement file imported - CSV, daily]
    D --> E{Row matches an open voucher<br>by provider + consumer_number + transaction_reference?}
    E -- yes --> F[Payment posted - idempotent on the match key<br>invoice closed, receipt issued, ledger entries posted]
    E -- no --> G[Row lands in exceptions queue<br>accountant matches manually or rejects]
    B --> H{Due date passed unpaid?}
    H -- yes --> I[Voucher void - re-issue required]
```

Vouchers are never edited once issued: a correction voids the voucher and issues a new one (mirrors BR-03's append-only money rule). A settlement-file row can never post twice — the match key is `(provider, consumer_number, transaction_reference)`.

**A whole period in one run** ([ADR-0086](../decisions/0086-voucher-run.md)). An accountant picks a session, one of its billing periods and a provider, and optionally a class, a section and the days of validity. A background job issues a voucher for every invoice of that period that still has a balance, and prints them in one A4 PDF, one a page, in class, section and name order. In place of a period the accountant can pick the invoices Bill now made, which are one entry and one run however many there are. It covers the invoices the person may both view (`fees.invoice.view`) and collect for (`fees.payment.collect`), by the student's campus today. One run prints at most 500.

| The invoice's open vouchers from that provider | The run |
| --- | --- |
| none | issues one |
| past their date | marks them expired, as the nightly sweep does, then issues one |
| any for another amount | skips the invoice and names the voucher; staff void it, then run again |
| all for today's balance | prints the newest again, with its own last day |

An invoice paid or canceled during the run is skipped. One that fails does not stop the others. A run that stops keeps the vouchers it issued, and running it again prints them all.

A matched row is money already received, so it always posts, even while an online checkout is pending on the same invoice or when it takes the invoice past what is due. That case raises an `overpaid` gateway issue for staff rather than landing in the exceptions queue ([ADR-0034](../decisions/0034-online-fee-payments.md)). A row for a canceled invoice still goes to the exceptions queue.

### 7.3 Refund approval

```mermaid
flowchart TD
    A[finance_staff or accountant requests refund<br>payment, amount, reason] --> B[Status: requested]
    B --> C{Approver holds fees.refund.approve<br>and is not the requester}
    C -- approve --> D[Status: approved]
    C -- reject --> E[Status: rejected - requester notified]
    D --> F[Processed via original method / bank / cash]
    F --> G[Status: processed - reversal ledger entries posted<br>guardian notified, audit logged]
```

### 7.4 Payroll run

```mermaid
flowchart TD
    A[hr_staff finalizes month inputs:<br>attendance, approved leave, LOP days, one-off components] --> B[accountant creates payroll run for period]
    B --> C[System computes payslips per staff:<br>structure components + tax config + LOP deductions]
    C --> D[Review: exceptions & anomalies flagged]
    D --> E{school_owner approves?}
    E -- changes --> B
    E -- approve --> F[Run approved - payslips locked]
    F --> G[Payment executed - bank export / gateway]
    G --> H[Payslips published to staff - ledger entries posted]
```

## 8. User Journeys

- **Accountant:** starts the month by generating invoices for all active enrollments → monitors the collection dashboard → approves two refund requests → enters vendor expenses → at month end processes payroll, reviews flagged anomalies, sends the run to the owner for approval → closes with the collection and budget-variance reports.
- **Finance staff:** works the fee counter — searches student, records payment, prints receipt; enters expense bills with attachments; cannot approve anything.
- **Guardian:** receives an invoice notification → opens the parent portal → sees the consolidated balance across children → pays by gateway → receipt lands in-app and by email.
- **HR staff:** before payroll cutoff, updates a teacher's salary structure (new allowance), confirms leave-without-pay days synced from hr-leave, and publishes payslips after approval.
- **School owner:** reviews income vs. expense and aging each week; approves the payroll run and the annual budget.

## 9. Inputs

- Fee head/structure/schedule forms; discount, scholarship, and fine entries with reasons.
- Bulk invoice-generation parameters (session, classes, schedule period); CSV import of opening student balances and opening ledger balances (migration).
- Payment forms (method, reference no., amount) and gateway webhooks; refund requests.
- Expense forms with receipt file uploads (per api-architecture §2.8); budget definitions. `receipt_file` accepts only a finished `fees.expense-receipt` upload (PDF or image, 10 MB) that the caller made themselves, or the file the expense already has. Anything else is refused with 400 on `receipt_file`, in the words used for an unknown id. `GET /expenses/{id}/receipt` is the only route that opens it. An expense entered by hand whose file has any other private purpose answers 404. An expense another module recorded may carry that module's private file, and finance can open it. A receipt attached before these rules still opens on its own expense ([ADR-0060](../decisions/0060-file-purposes-closed-by-default.md)). No `fees.*` file is listed or opened through `/files`.
- Salary structures/components; payroll-period inputs (LOP days from hr-leave, one-off adjustments); tenant tax configuration tables.

## 10. Outputs

- Issued invoices and receipt PDFs (WeasyPrint); fee vouchers (bank/wallet collection) and receipts in both A4/letter PDF and 80mm thermal layouts, generated from the same template data so content never diverges between the two _(recommendation)_; refund vouchers; payslip PDFs; bank-transfer export files.
- Immutable ledger entries; aging snapshots; report exports (CSV/XLSX/PDF).
- Events for webhooks/notifications: `fee.invoice.issued`, `fee.paid`, `fee.overdue`, `fee.refund.processed`, `payroll.payslip.published`.

## 11. Validations

- No duplicate invoice for the same student + fee schedule + period; invoice totals must equal the sum of lines minus discounts plus fines.
- A payment *taken* (at the counter, or a new online checkout) ≤ the invoice's **available balance**, i.e. the balance due less any online checkout still pending (unless advance-payment feature enabled); money already received (a gateway confirmation, a settled voucher, a booked gateway issue) posts and raises an `overpaid` issue when it overpays ([ADR-0034](../decisions/0034-online-fee-payments.md)). Refund amount ≤ refundable paid amount of the referenced payment.
- A settlement-file row can post at most once, keyed on `(provider, consumer_number, transaction_reference)`; a voucher past its due date is void and must be re-issued, never edited (mirrors BR-03's append-only money rule).
- One live charge per source record and month; an invoiced charge is never edited, and only a pending one can be waived, with a reason. A `covered` charge is kept at zero because the month's other charges pay for it. A fee head with a charge cannot be deleted ([ADR-0052](../decisions/0052-student-charges.md)).
- Discounts/scholarships cannot reduce a line below zero; percent values 0–100.
- A fine is a positive amount on a fee head in the `fine` category. Only a pending fine raised by hand can be edited; a billed or waived fine, or one another module raised, answers 409. A source record in another module has at most one fine.
- Ledger postings must balance (Σ debit = Σ credit per transaction); posting to archived accounts rejected; entries are append-only.
- Payroll: one payslip per staff per run; run periods cannot overlap for the same campus scope; structures must have exactly one active version per staff member at a time.
- Cross-tenant references re-validated per [`multi-tenancy.md`](../02-architecture/multi-tenancy.md) §3; money mutations require an `Idempotency-Key`.

## 12. Notifications

| Event                                     | Recipients                               | Channels            | Template ref                |
| ----------------------------------------- | ---------------------------------------- | ------------------- | --------------------------- |
| Invoice issued                            | `guardian` (and `student` where enabled) | email, push, in-app | `fees.invoice-issued`       |
| Payment received / receipt                | `guardian`, cashier                      | email, in-app       | `fees.payment-receipt`      |
| Due-date reminder (T-7/T-1, configurable) | `guardian`                               | email, SMS, push    | `fees.due-reminder`         |
| Overdue + late fee applied                | `guardian`; summary to `accountant`      | email, SMS, in-app  | `fees.overdue`              |
| Refund requested / decided / processed    | requester, approver, `guardian`          | in-app, email       | `fees.refund-status`        |
| Expense pending approval                  | approver                                 | in-app              | `fees.expense-approval`     |
| Payroll run pending approval              | `school_owner`                           | in-app, email       | `payroll.run-approval`      |
| Payslip published                         | each staff member                        | email, in-app       | `payroll.payslip-published` |

Channels and delivery behavior follow [`notifications.md`](../02-architecture/notifications.md).

## 13. Reports

Role visibility per RBAC (`fees.report.view`); all reports filterable by campus, session, class/section, date range; exports CSV/XLSX/PDF; scheduled delivery supported.

1. **Collection report** — by day/cashier/method/fee head: payments taken, refunds paid out, and the net.
2. **Outstanding & aging** — buckets 0–30/31–60/61–90/90+, defaulter list with guardian contacts. For today only.
3. **Student ledger statement** — chronological per student, printable.
4. **Discount/scholarship/fine registers** — grants and waivers with approvers.
5. **Income vs. expense** — by period and category; **budget variance** per account/category.
6. **Trial balance / general ledger extract** — by account and period.
7. **Payroll register** — gross/deductions/net per staff, component breakdown, period comparison; **tax/statutory deduction summary** per tenant configuration.

**Filters as built.** `GET /reports/finance-summary` takes the report in `kind` and `date_from` and `date_to`, and narrows the reports that have a student or invoice dimension by `campus_id` (the student's campus), `academic_session_id` (the invoice's session) and `class_id` (the class the invoice was billed to, from its enrollment snapshot). They apply to the collection, outstanding and aging, student ledger and grant register; the grant register reads a discount's or scholarship's own session and a fine's student enrollment, since a fine has no session. The expense register takes `campus_id` alone (the expense's campus). The income vs expense, budget variance and trial balance have no student or invoice, so a filter on them is a 400 under its field (`This report cannot be filtered this way.`). Filters apply after the caller's record scope, so one can only shrink what the caller may read, and an id from another tenant matches nothing. **A fine has no session of its own**, so it is placed by its student's enrollment, exclusively: with `academic_session_id` it is the enrollment in that session, and with `class_id` alone it is the enrollment in the current session (`is_current`), so one fine counts under one class and an older class never claims it. The student statement takes `academic_session_id` and `class_id` but not `campus_id` (one student's statement has no campus dimension, a 400 like the other kinds without one), and its running balance covers only the lines the filters kept, which the screen labels "Balance (within filters)". The collection counts a payment on its day in the school's own timezone, for the range as well as the day rows, and the AI summary (§14) reads the same days, so the two agree. The collection also takes `group_by=day|method|cashier`; the cashier grouping is §6's daily register per cashier. A report over 1,000 rows is a 422 whose `meta.row_limit` names the ceiling, and `POST` with the same parameters and a `format` (`csv`, `xlsx` or `pdf`) is a `202` + job whose file honours the same filters. Scheduled delivery and the payroll register are not built.

**Refunds and dates as built** ([ADR-0075](../decisions/0075-fee-reports-today-and-refunds.md)). A collection row has `total` (confirmed payments), `count`, `refunded` and `net`. A refund counts on the school's day it was paid out, under the method it was paid out by and the person who paid it out (`refunds.processed_by`), not those of its payment, so a day with only a refund has a negative net. The outstanding and aging report reads balances kept only as they are now: a `date_to` other than the school's today is a 400 under `date_to`, on the report, its export and its summary.

**In the reporting catalog** ([reporting-analytics](reporting-analytics.md) §20). `report_catalog.py` offers every report here except the student ledger, which is one family's statement. The collection is three reports, by day, method and cashier, because its columns change. Each uses the keys, record scope and rows of `GET /reports/finance-summary`; a cashier or approver is shown by name.

## 14. AI Capabilities

Cross-referenced to [`ai-features.md`](../04-ai/ai-features.md); all outputs advisory — no AI decision mutates money without human action.

- **`AI-FEE-01` Fee/payment prediction** — per-student late/default likelihood from payment history, invoice size, and engagement signals; surfaces a prioritized follow-up list on the accountant dashboard. Human approval required before any communication is sent.
- **`AI-FEE-02` Natural-language finance queries & report summaries** — "collection this term vs last, by campus" answered from report data; AI-generated narrative summaries attached to scheduled reports. Read-only.
  - **Built: on-demand report summaries.** `POST /reports/finance-summary:summarize` takes a §13 `kind`, a period and (for collection) a `group_by`, and returns `{data: {summary, facts, model, prompt_version, ai_request_id, ai_generated: true}, meta: {budget_warning}}`. Behind `fees.report.summarize` (§4), the module flag and the default-off `ai.fee-report-summary` flag, under the gateway's `ai.gateway` kill switch ([ADR-0035](../decisions/0035-ai-gateway-shape.md)).
  - **What the model sees:** SQL aggregates over the caller's scoped set (scoped by both `fees.report.view` and `fees.report.summarize`), never the inline report rows, so a report too large to return inline still gets its summary; a table of at most fifty grouped rows (first, last and largest kept). Only the fields `apps/fees_finance/ai.py`'s per-kind `CONTEXT_ALLOWLIST` names: no names, admission numbers, user ids, expense numbers, descriptions, vendors, grant or budget names, or row ids. Cashiers and budgets appear as `Cashier-N` / `Budget-N` and are restored in the answer. Ledger-account and category names are fenced in `<report_data>` as untrusted. `student-ledger` is refused (`422` on `kind`).
  - **Numbers are the server's:** the model cites `{{fact:<key>}}` and the server substitutes the value; an answer with a figure of its own is refused (`503 ai_unavailable`) and still metered. An empty report returns `summary: ""` with its facts, records an `ok` row with zero tokens and calls no model.
  - **Errors:** `403 module_disabled` (a flag off), `429 ai_quota_exceeded` with `meta.scope` `tenant` or `user`, `503 ai_unavailable` (provider down, not configured, or the answer refused). Every call leaves one `ai_requests` row.
  - **Not built yet:** free-form NL questions, summaries attached to scheduled reports, the dashboard panel (`docs/deferred-work.md`).
- **`AI-FEE-03` Smart reminder suggestions** — recommended reminder timing/wording per guardian (ties to automated parent-communication suggestions); drafts require staff approval before sending.
- **`AI-FEE-04` Payroll & expense anomaly detection** — flags outlier payslip deltas and unusual expense patterns during review (recommendation).

## 15. Database Entities

All tables tenant-scoped with the implicit audit/soft-delete columns; full column specs in [`../05-database/entities/finance.md`](../05-database/entities/finance.md).

| Table                           | Purpose                                                                                                                                         |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `fee_heads`                     | Chargeable fee categories mapped to ledger accounts                                                                                             |
| `fee_structures`                | Named fee set per session/class/campus                                                                                                          |
| `fee_schedules`                 | Structure lines: fee head, amount, frequency, due rule                                                                                          |
| `fee_invoices`                  | Student invoice header with status and totals                                                                                                   |
| `fee_invoice_lines`             | Invoice line items (schedule, fine, charge, adjustment origins)                                                                                 |
| `discounts`                     | Student-level discount grants                                                                                                                   |
| `scholarships`                  | Scholarship awards and lifecycle                                                                                                                |
| `fines`                         | Fines raised manually or by other modules                                                                                                       |
| `student_charges`               | One month's charge another module raises for one student (ADR-0052)                                                                             |
| `payments`                      | Payments received against invoices                                                                                                              |
| `receipts`                      | Numbered receipts (1:1 with confirmed payments)                                                                                                 |
| `refunds`                       | Refund requests and approval state                                                                                                              |
| `fee_vouchers`                  | Printable bank/wallet collection vouchers per invoice: consumer/reference number, provider, due date, status (`issued`/`paid`/`void`/`expired`) |
| `voucher_collection_imports`    | Imported provider settlement files: provider, imported by, row/match counts, exceptions                                                         |
| `payment_gateway_accounts`      | The school's own payment-gateway merchant account: provider, encrypted credentials, masked merchant id, callback token                          |
| `gateway_reconciliation_issues` | Online-payment discrepancies for staff to book or dismiss                                                                                       |
| `ledger_accounts`               | Tenant chart of accounts                                                                                                                        |
| `ledger_entries`                | Immutable double-entry journal lines                                                                                                            |
| `expenses`                      | Expense records with approval state                                                                                                             |
| `expense_categories`            | Expense taxonomy mapped to ledger accounts                                                                                                      |
| `budgets`                       | Budget amounts per account/category and period                                                                                                  |
| `salary_structures`             | Per-staff salary structure versions                                                                                                             |
| `salary_components`             | Earning/deduction components of a structure                                                                                                     |
| `payroll_runs`                  | Payroll processing batches per period                                                                                                           |
| `payslips`                      | Computed per-staff payslips with snapshots                                                                                                      |

## 16. API Requirements

Conventions per [`api-architecture.md`](../02-architecture/api-architecture.md): cursor pagination, whitelisted filters, RFC 9457 errors. Money mutations (marked ⚿) require the `Idempotency-Key` header.

- `GET/POST /api/v1/fee-heads` · `GET/POST/PATCH /api/v1/fee-structures` · `GET/POST /api/v1/fee-schedules`
- `POST /api/v1/fee-invoices:generate` — bulk generation (202 + job); `GET /api/v1/fee-invoices?student=&status=&due_date__lte=` · `POST /api/v1/fee-invoices` (one student, own lines, issued at once; `Idempotency-Key` required) · `POST /api/v1/fee-invoices/{id}:cancel`
- ⚿ `POST /api/v1/payments:record` (404 for an invoice outside the caller's record scope, as for a voucher) · `GET /api/v1/payments?invoice=&method=` (each row carries its `receipt` id, null until issued) · `GET /api/v1/receipts?student=&payment=` · `GET /api/v1/receipts/{id}/download?format=pdf|thermal`
- `POST /api/v1/fee-invoices/{id}/vouchers` — generate a voucher (`fees.payment.collect` and `fees.invoice.view`; 404 for an invoice outside the caller's record scope); ⚿ `POST /api/v1/vouchers:issue-run` — a period's vouchers in one PDF (`academic_session_id`, `provider`, exactly one of `period_label` and `charges_only: true` (400 otherwise), optional `class_id`, `section_id`, `validity_days`; 202 + job; 422 for no invoice, or for more than 500 with `meta.invoice_count` and `meta.invoice_limit`); `GET /api/v1/voucher-run-periods?academic_session_id=` — the periods to choose from, with counts, and one `charges_only` row with no label for the invoices Bill now made; `POST /api/v1/voucher-runs/{job_id}:download` — the requester's link to the PDF; `GET /api/v1/vouchers/{id}/download?format=pdf|thermal`; ⚿ `POST /api/v1/voucher-collection-imports` — upload a provider settlement file (`multipart/form-data`: `file` + `provider`; 202 + job; matched/exception counts on completion)
- ⚿ `POST /api/v1/refunds` · `POST /api/v1/refunds/{id}:approve` · `POST /api/v1/refunds/{id}:reject` · ⚿ `POST /api/v1/refunds/{id}:process`
- `GET/POST /api/v1/discounts` · `GET/POST /api/v1/scholarships` · `GET/POST /api/v1/fines` · `PATCH /api/v1/fines/{id}` (pending, hand-raised fines only, else 409; `source_module` and `source_reference` are read-only) · `POST /api/v1/fines/{id}:waive`
- `GET /api/v1/student-charges?student_id=&status=&source_module=` (`fees.charge.view`) · `POST /api/v1/student-charges/{id}:waive {reason}` (`fees.charge.waive`)
- ⚿ `POST /api/v1/students/{id}:invoice-charges {academic_session, through}` (`fees.invoice.create`) — bills the student's charges for the month of `through`, plus any month its source still catches up, on an invoice with no fee structure: 201 with the invoice, or 200 with `data: null` when nothing is owed. Transport bills a month's riders in bulk through the same function, `fees_finance/bill_now.py` ([transport](transport.md) §13)
- `GET /api/v1/students/{id}/ledger` — student ledger statement: the lines (`date`, `kind` invoice, payment or refund, `reference`, `description`, `debit`, `credit` and the running `balance`) and `meta.closing_balance`, the server's last balance; a student in another school or outside the caller's record scope is a 404, never an empty statement
- `GET /api/v1/reports/finance-summary?kind=&date_from=&date_to=&student=&group_by=&campus_id=&academic_session_id=&class_id=` — §13's eight reports as typed rows (one serializer per `kind`, a `oneOf` discriminated by `kind` in the contract, ADR-0022); `POST` the same parameters with `format=csv|xlsx|pdf` for a `202` + job (`fees.report.export`); `POST /api/v1/finance-report-exports/{job_id}:download` (`fees.report.view`) signs the finished file, for the person who started the job only
- `GET/POST /api/v1/ledger-accounts` · `GET /api/v1/ledger-entries?account=&date__gte=`
- `GET/POST /api/v1/expenses` · `GET /api/v1/expenses/{id}/receipt` · `POST /api/v1/expenses/{id}:approve {payment_method?}` (`payment_method` is required when the expense has none) · `GET/POST /api/v1/expense-categories` · `GET/POST /api/v1/budgets` · `POST /api/v1/budgets/{id}:approve`
- `GET/POST /api/v1/salary-structures` · `GET/POST /api/v1/salary-components`
- `POST /api/v1/payroll-runs` · `POST /api/v1/payroll-runs/{id}:process` (202 + job) · `POST /api/v1/payroll-runs/{id}:approve` · `GET /api/v1/payslips?run=&staff=` · `POST /api/v1/payroll-runs/{id}:publish-payslips`
- Online payments ([ADR-0034](../decisions/0034-online-fee-payments.md)): `GET/PUT /api/v1/payment-gateway-accounts/current` (`fees.gateway.manage`; credentials write-only, the response carries `merchant_id_masked` and `callback_url`) · ⚿ `POST /api/v1/fee-invoices/{id}:initiate-payment {return_path}` (`fees.payment.pay-online`, flag `fees.online-payments`; returns `{payment_id, redirect_url}`) · `POST /api/v1/public/payment-callbacks/{tenant_slug}/{callback_token}` (unauthenticated, signature-verified, then re-fetched from the provider — see api-architecture §2.6) · `GET /api/v1/gateway-reconciliation-issues` · `GET /api/v1/gateway-reconciliation-issues/{id}` · `POST /api/v1/gateway-reconciliation-issues/{id}:resolve {action, note}` (`fees.gateway.manage`)

## 17. Integration Requirements

- **Payment gateways** — via `core/integrations/payments` (provider-agnostic `PaymentAdapter`: initiate, verify a callback, fetch one transaction, list a day's). The school is the merchant of record and saves its own account; credentials are encrypted (`core/integrations/crypto.py`) and write-only, and only a server-derived masked merchant id is shown. Checkout initiation from the parent portal; confirmation by a signed callback re-fetched from the provider; a nightly reconciliation against the provider's list. Pakistan first, with one aggregator (PayFast or Safepay); until it ships only the fake provider is enabled, in dev and test. See [ADR-0034](../decisions/0034-online-fee-payments.md).
- **Bank/wallet voucher collection** _(recommendation)_ — a batch file-import adapter, not a live callback: each provider (bank branch network, Easypaisa, JazzCash) delivers a daily settlement file in its own format; a per-provider adapter normalizes rows before matching (§7.2). Distinct from the gateway-adapter's initiate/callback pattern in `08-future/extensibility.md` §3, though it follows the same adapter-interface principle — a new provider is a new adapter, never a fees-module change.
- **Notifications** — reminders, receipts, payslip delivery via [`notifications.md`](../02-architecture/notifications.md) (email/SMS/push/in-app; delivery per webhook conventions in api-architecture).
- **Object storage** — receipt/payslip/expense-attachment PDFs via presigned uploads and signed download URLs.
- **Internal** — hr-leave (LOP days), attendance (staff attendance for payroll), library/transport (fines and transport fees as invoice lines), admissions (application fees), platform-admin (plan limits, feature flags).

## 18. Dependencies on Other Modules

| Module              | Direction | What is shared                                                                        |
| ------------------- | --------- | ------------------------------------------------------------------------------------- |
| student-management  | inbound   | `students`, `student_guardians`, enrollments to bill                                  |
| student-management  | outbound  | unpaid invoices, which block a withdrawal or deletion (`clearance.py`)                |
| academics           | inbound   | `academic_sessions`, `terms`, `classes`, `sections`, `campuses` for structure scoping |
| staff-management    | inbound   | `staff`, `designations` for payroll                                                   |
| hr-leave            | inbound   | approved leave / LOP days → payroll deductions                                        |
| admissions          | inbound   | application-fee invoices raised on submission                                         |
| library / transport | inbound   | fines (`services.raise_fine`) and transport fees as invoice lines                     |
| parent-portal       | outbound  | fee visibility and online payment for guardians                                       |
| communication       | outbound  | reminder/receipt/payslip notifications                                                |
| reporting-analytics | outbound  | financial KPIs for dashboards                                                         |

## 19. Open Questions / Recommendations

- **Advance payments/wallet** per student is a recommendation, not client-confirmed; default is payment ≤ balance.
- **Accounting period locking** and fiscal-year close procedure recommended; confirm the tenant's audit expectations.
- **Payroll statutory templates** (per-country tax/pension presets) are recommended as configurable tenant templates rather than hardcoded regimes; only the generic engine is in scope initially.
- **Gateway settlement reconciliation** granularity (per transaction vs. per settlement batch) needs client confirmation.
- **Bank/wallet voucher file formats** are a recommendation, not client-confirmed: exact per-provider settlement-file layout (Easypaisa, JazzCash, and any partnered bank) needs confirmation with the chosen providers at Phase 4.
- Multi-currency per tenant is out of scope (single tenant currency); flagged for future phases.

## 20. Implementation status

Built as four stacked backend PRs, then five stacked dashboard PRs (see "Built (staff dashboard, PRs A-E)"). This section was updated by each.

**PR A — ledger and fee configuration.** The chart of accounts, the
append-only double-entry ledger and its posting engine, fee heads, structures
and installment schedules.
**PR B — invoicing.** Bulk generation as a 202 + job, gapless invoice
numbering, the duplicate guard, discounts, scholarships, fines with their
waiver, cancellation, and §12's three invoicing notifications.
**PR C — collection.** Payments with their receipts and ledger
postings in one transaction, §7.3's refund workflow with segregation of duties,
bank/wallet vouchers in both print layouts, and the settlement import with its
match key and exceptions queue.
**PR D — spend and reports.** Expenses under an approval gate that
posts on approval, budgets whose variance comes from the ledger, and §13's
reports with the 202 export lane. **The module is complete apart from payroll,
which is deferred with hr-leave.**
**Online payments, PR 1 ([ADR-0034](../decisions/0034-online-fee-payments.md)).** The school's gateway account,
:initiate-payment, the signed and re-fetched callback, the available-balance
rule, booked reconciliation issues and the nightly reconciliation, end to end
against the fake provider. **PR 2** adds the real aggregator's adapter, the
portal Pay button and the staff gateway and issues screens.

**Dashboard collection gaps closed in the contract.** `GET /receipts?student=` (through `payment__student`), a read-only `receipt` id on each payment, `?format=pdf|thermal` declared on both download routes, and the settlement upload's multipart body (`file` + `provider`) declared on its `create`. `requested_by` was already on a refund.

### Built (PRs A-D)

| Area                       | State                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entities                   | 5 of §15's 22 tables — `ledger_accounts`, `ledger_entries`, `fee_heads`, `fee_structures`, `fee_schedules` — tenant-owned with RLS policies                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Ledger                     | Double-entry postings through one write path (`ledger.post_transaction`), balance asserted per transaction, archived accounts refused, corrections as reversals, one-query trial balance                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Append-only                | `ledger_entries` enforced at three levels: model `save`/`delete`, queryset `update`/`delete`, and `REVOKE UPDATE, DELETE` from `schoolhub_app` — with a column-level `GRANT UPDATE (reversed_by_transaction_id)` as the single exception                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Fee configuration          | Fee heads mapped to income accounts, structures scoped by session/class/campus with a draft→active→archived lifecycle, and installment schedules whose due rule must match their frequency                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Endpoints                  | §16's `/ledger-accounts`, `/ledger-entries` (read-only), `/fee-heads`, `/fee-structures` (+ `:activate`, `:archive`), `/fee-schedules`, plus `/ledger-entries:post-journal`                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Seeding                    | `manage.py seed_finance_accounts` — idempotent system accounts per tenant                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Entities (PR B)            | `fee_invoices`, `fee_invoice_lines`, `discounts`, `scholarships`, `fines` — 10 of §15's 22 tables now built                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Invoicing                  | `POST /fee-invoices:generate` (202 + job, `Idempotency-Key`), one-off invoices for one student ([ADR-0072](../decisions/0072-one-off-invoice.md)), `:cancel` with a required reason, gapless numbering via `core.tenancy.sequences`, proration on mid-term enrollment, and a duplicate guard that makes a re-run skip rather than double-bill                                                                                                                                                                                                                                                                                                                                                                                |
| Grants                     | Discounts scoped to a session and optionally one head, scholarships with their five-state lifecycle, both attributable to a granter by CHECK; `:revoke` is forward-looking. The scholarship lifecycle is one table, `SCHOLARSHIP_TRANSITIONS` (`models.py`): applied → approved or revoked, approved → active or revoked, active → ended or revoked, and ended and revoked are final. A PATCH naming any other move is a 422 under `status` (`services.assert_scholarship_transition`); a PATCH that repeats the current status is not a move. Ending or revoking still needs `notes` (400). Each row carries a read-only `student_name`, as invoices do |
| Fines                      | Raised by hand or by a source module through `services.raise_fine` (idempotent on `(source_module, source_reference)`), folded onto the next invoice, `:waive` behind `fees.fine.waive` with actor and reason by CHECK                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Notifications              | §12's `fees.invoice-issued`, `fees.due-reminder` and `fees.overdue`, one `notify()` per trigger with the whole recipient list, plus the nightly `send-fee-reminders` sweep                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Entities (PR C)            | `payments`, `receipts`, `refunds`, `fee_vouchers`, `voucher_collection_imports` and `voucher_settlement_rows` — 16 of §15's 22 tables now built, plus one addition explained below                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Collection                 | ⚿ `POST /payments:record` — the invoice locked `FOR UPDATE`, balance checked, gapless receipt allocated, ledger posted and the five money columns recomputed, all in one transaction                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Refunds                    | §7.3's request → approve/reject → process, with the requester barred from approving, the refundable _remainder_ bounding the amount, and non-refundable heads refused at request time                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Vouchers                   | Issued per invoice with the balance snapshotted, voided-never-edited, auto-voided when the invoice settles elsewhere, expired nightly, and rendered in A4 and 80mm thermal from one template                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Settlement                 | `POST /voucher-collection-imports` (202 + job), one generic-CSV adapter behind a provider registry, §11's match key as a unique index, and an exceptions queue that keeps one bad row from failing a file                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Entities (PR D)            | `expense_categories`, `expenses`, `budgets` — **18 of §15's 22 tables built**, plus `voucher_settlement_rows`; only payroll's four remain                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Spend                      | Expenses with a gapless number, `:submit` → `:approve`/`:reject` → `:mark-paid`, the creator and the submitter (whoever ran `:submit`, stamped as `submitted_by`) both barred from approving or rejecting, and the ledger posted **on approval** rather than on payment                                                                                                                                                                                                                                                                                                                                                                                  |
| Budgets                    | Per account or category (exactly one, by CHECK), approved by the owner alone, with variance computed from posted ledger entries                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Reports                    | §13's eight kinds behind one `kind`-parameterised endpoint — collection, outstanding/aging, student ledger, grant register, income vs expense, budget variance, expense register, trial balance — serving inline under 1000 rows and 202 + job past it                                                                                                                                                                                                                                                                                                                                                                                                   |
| Permissions                | **§4's table is now fully registered**, plus the six gap keys added across the four PRs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Entities (online payments) | `payment_gateway_accounts`, `gateway_reconciliation_issues`, and `payments.provider_txn_id` with unique order-id and provider-id indexes and one pending online payment per invoice                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Online payments            | `:initiate-payment`, the public callback (signature, timestamp tolerance, re-fetch, two throttles), the 15-minute pending sweep, `:resolve` with booked resolutions, and the nightly `reconcile-gateway-payments` (05:40 UTC), all behind `fees.online-payments`; credentials encrypted with rotation (`manage.py rotate_integration_credentials`)                                                                                                                                                                                                                                                                                                       |
| Keys (online payments)     | `fees.payment.pay-online` (guardian, student, own) and `fees.gateway.manage` (school_owner, accountant)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Module expenses | `record_module_expense` lets another module record and submit an expense; finance approves it like any other. `source_module` and `source_reference` allow one live expense per source record, and a repeat call returns it. A cost sent without a payment method gets one from the approver ([ADR-0076](../decisions/0076-expense-payment-method-at-approval.md)). `GET /expenses/{id}/receipt` gives an approver the bill under `fees.expense.view`. 422 `finance_disabled` when the module is off ([ADR-0046](../decisions/0046-module-expenses.md)) |

### Decisions worth carrying forward

**Invariant 4 needed a new base class, not a convention.** `ledger_entries` is
the platform's first append-only _tenant-owned_ table. `core/audit` had
established the shape — Python guards plus `REVOKE UPDATE, DELETE`, with the
argument in its own migration docstring — but `AuditLog` is platform-scoped,
with a nullable tenant and no RLS policy, so a ledger could not reuse it. And
`TenantOwnedModel` could not be used either: it inherits `deleted_at`, and
**soft delete is an UPDATE**, which is exactly the grant append-only revokes.

The resolution is `core.tenancy.models.AppendOnlyTenantModel`, a sibling of
`TenantOwnedModel` sharing a new abstract `TenantScopedModel`. That shared base
is what `tenant_owned_tables()` now enumerates, so an append-only table is
caught by `tests/test_rls_coverage.py` exactly like any other — narrowing the
predicate to the soft-deletable base would have let the money tables out of the
isolation check. `tests/test_append_only_coverage.py` is the matching guard for
the grants, and it also asserts the model's `MUTABLE_FIELDS` and the migration's
`mutable_columns` name the same columns, because two declarations of one rule
drift.

**The single mutable column is a database fact, not a comment.**
`reversed_by_transaction_id` is stamped on the original lines when a reversal
supersedes them, and it is allowed by a PostgreSQL _column-level_ `GRANT UPDATE`
rather than by convention. An ordinary `save()` writes every column and is still
refused; only `save(update_fields=["reversed_by_transaction_id"])` gets through.
The alternative considered was dropping the column and deriving reversal from
`reference_type='reversal'` + `reference_id`; that is purer but contradicts the
entities doc's column list, and the grant states the intent more strongly than
its absence would.

**Balance is a service rule and says so.** Σ debit = Σ credit is a property of
the _set_ of lines sharing a `transaction_id`, and a CHECK cannot see a sibling
row — the same shape examinations' grade-band contiguity rule has, resolved the
same way. The database holds what it can (exactly one side positive, neither
negative) and `core.money.assert_balanced` holds the rest, naming both sums when
it refuses. A negative debit is arithmetically a credit, so allowing one would
let a posting balance while every account balance computed from it came out
wrong — the worst available failure, because it is silent.

**One write path, asserted rather than hoped for.**
`ledger.post_transaction` refuses to run outside the caller's transaction, the
same way `core.tenancy.sequences.allocate_number` does and for the same class of
reason: a confirmed payment whose posting rolled back separately is
unreconcilable, and by then the receipt is in a parent's hand.

**Both duplicate guards need `NULLS NOT DISTINCT`, and the tests are what
found it.** `fee_structures` is unique on
`(tenant, session, class, campus, name)` and `fee_schedules` on
`(tenant, structure, head, frequency, term)` — and in both, a nullable column
carries real meaning: `class_id`/`campus_id` NULL means "all campuses / all
classes", and `term` is NULL on every non-per-term line. PostgreSQL treats
NULLs as _distinct_ in a unique index by default, so both guards were no-ops
for exactly their most common input: two identical session-wide structures, or
the same monthly charge priced twice into one structure and then billed twice,
every month, to a whole class.

`nulls_distinct=False` (PostgreSQL 15+, Django 5.0+) makes "no class" a value
that collides with itself. Worth recording because the first version of this
module shipped the constraints without it and the model docstring even
_described_ the NULL-distinctness while drawing the wrong conclusion from it —
the constraint tests are what turned that into a failure rather than a
production surprise.

`services.activate_fee_structure` still holds the narrower rule the index
cannot express: no two _active_ structures may cover one scope. The key includes
`name`, so two differently named structures at one scope are legitimately
storable and only one of them may be active — otherwise invoice generation would
have to guess which price applies.

**`ledger_entries.reference_type` is NOT NULL, narrowing the entities doc.**
Every posting has an origin: the enum carries `manual` for an accountant's
journal with no platform record behind it and `reversal` for a correction, so
there is no state a NULL would describe. It also keeps a `NullEnum` union — for
a case that cannot arise — out of the generated TypeScript client, which is
where the dead nullability first became visible.

**Approval posts to the ledger; payment does not.** §13's income-vs-expense
report should describe the period a school _committed_ a cost in rather than
whenever the cheque cleared, so `:approve` is the posting moment and
`:mark-paid` records only that the money has left the bank. Posting again there
would double-count it.

**Approval needs a payment method.** The method decides whether cash or the bank
is credited. An expense without one is approved only with `payment_method` in the
`:approve` request (422 on that field otherwise); one already recorded cannot be
changed there. To correct it, reject the expense and send it again from inventory with
`:post-expense`; the cost of a completed vehicle job cannot be sent again, so finance enters it
by hand. Rejecting needs none ([ADR-0076](../decisions/0076-expense-payment-method-at-approval.md)).

**Budget variance reads posted entries, never expense rows.** That is the whole
reason the ledger is the source of truth: a rejected or reversed expense stops
counting against a budget automatically, where summing the source documents
would require every report to know each document's lifecycle.

**Expense tax rides on the expense account.** §19 leaves the tenant tax regime
unconfirmed, and inventing an input-tax liability account for a school whose
jurisdiction may not have one is a guess an auditor would have to unpick. The
`tax_amount` column is kept separate on the row, which is what a return needs,
so a real regime can be added later without a migration.

**A budget names exactly one target.** One against both an account and a
category is double-counted by the variance report; one against neither
describes nothing. Both a CHECK and a serializer error, so the person filling in
the form is told which field.

**The report endpoint requests `limit + 1`.** That is how it decides "inline or
job?" without building a term-scale result twice — the fix attendance's review
produced. The export task then recomputes the rows **and the record scope, from
the requesting user**: an export must not widen what its requester could see
inline, which for money would put one family's balance in another's spreadsheet.

**`voucher_settlement_rows` is a table §15 does not list, added deliberately.**
§11 requires that "a settlement-file row can post at most once, keyed on
`(provider, consumer_number, transaction_reference)`" — and a rule about what
may happen _at most once_ needs somewhere to record that it happened. Resting
the guarantee on the voucher's status instead cannot distinguish "already
posted by this exact row" from "paid by some other channel", and re-importing
yesterday's file is a normal operational event rather than an error. The match
key is a unique index on that table, so a re-import is a no-op.

**A settlement match goes through `record_payment`, not a shortcut.** It gets
the same balance check, receipt, ledger posting and total recomputation as a
payment taken at a counter. Two paths to the same outcome drift; one path with
two callers does not.

**A short or over payment is an exception, not a posting.** Whether to accept
it, chase the difference or re-issue is a decision a person makes, and posting
it automatically would make that decision silently.

**Payments split the income side across the heads the invoice charged.** A
school that maps transport to its own account expects the transport share to
land there rather than in general fee income; the rounding remainder goes to the
largest share so Σ credit equals the debit exactly.

**Cash debits `1000`, everything else `1010`.** A school reconciling a bank
statement needs the two separated, and that mapping is made in exactly one
place.

**A full refund reverses; a partial refund posts its own transaction.** A
partial cannot mirror the original because it moves a different amount, so it is
a balanced posting of its own tagged `refund` — which also keeps a full refund
and its original visibly paired in the ledger.

**Scholarships apply before discounts, and the order is fixed in code.** A 50%
scholarship and a fixed 600 discount on a 1000 line: scholarship first takes
500, then the discount is clamped to the remaining 500, so the line is fully
covered. Applying the discount first would take 600 and leave only 400 for the
scholarship to cover — **the sponsor pays less and the school absorbs more.**
Nothing in §5 states an order, so `invoicing.apply_grants` states one and its
docstring says why, rather than leaving it to whichever list happened to be
iterated first.

**Fines are never prorated and never discounted.** A late-payment or library
charge is a fixed penalty, and reducing it with a sibling discount would be a
policy nobody wrote down. Likewise a one-time admission fee is not half-owed by
a student who joined mid-month — proration applies only to recurring charges,
because prorating a one-off is a discount nobody granted.

**An invoice's due date is the earliest across its lines.** A single invoice
whose charges fall due on different days is due on the first of them; anything
later would let part of it go quietly overdue outside the aging report.

**The period label is derived, never typed.** It is half the duplicate guard, so
a hand-entered "Sept 2026" beside a generated "2026-09" would let the same month
be billed twice.

**A run that owes nothing raises nothing.** A per-term-only structure billed in
a month with no term produces no lines, and that is neither an error nor a skip:
raising a zero invoice would put an empty statement in front of a parent.

**The overdue sweep notifies on the transition, not on current status.** The
`UPDATE` to `overdue` and the notification are in one transaction and only
invoices that actually moved are notified — a sweep alerting on current status
re-sent every guardian the same message on each run, which is the bug
attendance's review found. A suspended school is skipped (`operational_tenant_ids`),
so its invoices move to `overdue`, with one notice each, after it is reinstated.

**Cancelling returns billed fines to the queue.** A cancelled invoice must not
quietly forgive a library charge. And a part-paid invoice cannot be cancelled at
all: money already received cannot be un-received, so §7.3's refund workflow is
the route, and cancelling would leave the payment pointing at a void charge.

**Another module charges a student through three services.** It may not import
finance models ([ADR-0045](../decisions/0045-library-fines-and-clearance.md)), so
`services.raise_fine`, `services.with_fine_state` and
`services.open_fine_invoices` are the whole interface.
`raise_fine` posts a pending fine for one source record. Calling it again returns
the same fine whatever its status, so a waived fine stays waived. Calling it with
a different student, fee head or amount is a 409. The fine type must be a
`FineKind`, and `source_module` must be 1 to 30 characters; anything else is a
422. It does not check `module.fees_finance`; `fine_fee_heads` returns no heads
when that is off.

**Whether a fine is paid is computed, never stored.** `with_fine_state` adds
`finance_state` to the caller's queryset in the same query: `pending` and
`waived` come from the fine; a billed fine is `paid` when the invoice carrying it
is `paid`, and `invoiced` otherwise. A part-paid invoice therefore leaves its
fines `invoiced`, a refund returns them from `paid` to `invoiced`, and cancelling
the invoice returns them to `pending`. The value is null when there is no fine.
`open_fine_invoices` gives the number and balance of the unsettled invoice that
carries each fine, so another module can say what must be paid.

**Billing locks the pending fines it reads.** A waiver or an edit made during a
run waits for the run, and is then refused only if the run billed that fine. A
run that starts during a waiver waits for it and leaves the fine out. Without
the lock, a run could bill the old amount or overwrite the waiver.

**`due_day` is capped at 28.** Day 29-31 is not a rule February can honour. The
generator clamps to the month's last day, and the constraint keeps that clamp a
rare path rather than the normal one.

### Deliberately not built

**Payroll is deferred with hr-leave.** §15's `salary_structures`,
`salary_components`, `payroll_runs` and `payslips`, §5.12, §7.4, §13's payroll
register and §12's two payroll notification rows are all out of scope for this
module. `payslips.lop_days` is spec'd as coming from hr-leave's
`leave_requests` outcomes, and hr-leave is Tier 6 and unbuilt — the five leave
tables exist in `attendance`, so the input has a home, but staff leave policy and
accrual do not exist yet. §19 also calls per-country statutory templates a
recommendation with no confirmed shape. Building a tax engine against an
unconfirmed spec is how a money module acquires rules nobody can justify later.

**Online payments ship without a real provider yet.** `core/integrations`
now exists, with the adapter interface, encrypted credentials and a fake
provider, and PR 1 runs the whole flow against the fake ([ADR-0034](../decisions/0034-online-fee-payments.md)).
`RecordPaymentSerializer` still refuses `online_gateway`: an online payment is
only ever created by `:initiate-payment` and confirmed by the gateway. Still
deferred ([`deferred-work.md`](../deferred-work.md)): the real aggregator's
adapter, the portal Pay button and the staff screens (PR 2), partial online
payments, provider refunds (refunds stay on §7.3's manual flow), an API
public-URL setting for the callback URL (built from the request host today),
and splitting the online-payment services out of `services.py`.

**§14's four AI capabilities (AI-FEE-01 to 04) are out of scope.** `core/ai`
does not exist. All four are advisory by §14's own framing, and invariant 5
would require a human-approval gate in any case.

**No receivable posting on invoice issue.** §5.8 lists the posting origins as
"payments, refunds, expenses, and payroll" — invoices are not among them, so an
issued invoice creates no ledger entry. A receivable posting is defensible
accounting and several charts of accounts do it, but inventing one here would
make §13's reports disagree with the spec they are written against. The
`1100 Fees receivable` system account is seeded so the choice can be revisited
without a migration.

**§19's open recommendations are all left open**, each because it is
unconfirmed rather than difficult: advance payments/wallet per student (default
stays payment ≤ balance, and `record_payment` refuses an overpayment outright),
accounting-period locking and the fiscal-year close procedure (gateway
reconciliation is now daily, per [ADR-0034](../decisions/0034-online-fee-payments.md)), the per-provider voucher settlement-file
layouts, and multi-currency per tenant.

**No scheduled report delivery.** §13's closing line offers it; there is no
per-tenant scheduling primitive on the platform — the static Celery beat dict
can run a sweep but has nowhere to deliver a per-tenant subscription to — and
`attendance`'s §13 records the same gap. It arrives with reporting-analytics.

### Where payroll would go

Named rather than left implicit, since it is the one substantial part of §15
this module does not build. `salary_structures`, `salary_components`,
`payroll_runs` and `payslips`; §5.12; §7.4's four-step run; §13's payroll
register and statutory summary; §12's two payroll notification rows; and
`payroll.*`'s five permission keys. The ledger side already exists —
`LedgerReferenceType.PAYROLL_RUN` is registered and `post_transaction` takes it
today — so payroll is additive rather than a change to anything here.

`payslips.lop_days` is the dependency that decides the timing: it comes from
hr-leave's approved-leave outcomes, and while `attendance` owns the five leave
tables, staff leave _policy_ and accrual do not exist yet.

### Built (parent portal PR B)

| Area                   | State                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vouchers in the portal | `GET /vouchers` and `GET /vouchers/{id}/download?format=pdf` were already portal-readable (`fees.payment.view`, `PORTAL_READABLE_ACTIONS`, record-scoped). The guardian's fees page asks for `student=` and `status=issued` and offers each outstanding invoice its slips as a PDF through `ApiClient.downloadBlob` (bearer header); an invoice with none says "Ask the school office for a voucher." A guardian never issues or voids a slip (`fees.payment.collect`, staff-only) |
| Tests                  | Jest `features/portal/fees/__tests__/portal-fees.test.tsx`; mocked `e2e/tests/dashboard/portal-leave-vouchers.spec.ts`; live `e2e/tests/live/api/portal-leave.spec.ts` (the school issues a slip, the guardian lists and downloads it)                                                                                                                                                                                                                                             |

### Built (student charges)

[ADR-0052](../decisions/0052-student-charges.md). Transport is the first module to register a source ([`transport.md`](transport.md) §20 "Built (PR D: billing)").

- **Sources** (`charge_sources.py`). A source registers with `applies`, a cheap check of whether the school can have its charges. `generate_invoices` calls every source that applies with a `ChargeRun`: the school, session, students about to be billed, period and actor. It bills only the pending charges a source returns, and only for those students and that session.
- **Warnings** (`charge_sources.run_warnings`). A source may also register notes: a read-only function, called on every run whether or not the source applies, that says how many of the covered students it could not bill and why. The job's result carries them as `warnings: [{source, code, count}]`, and the Generate invoices dialog shows those it has words for.
- **Services for a source.** `raise_student_charges` (and `raise_student_charge` for one), `cancel_pending_charges`, `charges_for_source` (waived ones included) and `invoiced_months`, which says when each earlier month was last invoiced for a student.
- **Locks.** A run takes the school's charges lock (`lock_student_charges`), then the row of every student it bills, by id, before it calls a source or writes. An edit to one of those students waits for the run. The run then reads the enrollments again and leaves out a student who left while it waited. Where no source applies, no student is locked. A module takes `lock_student_charges` before any row lock when it starts something its source charges for.
- **Fixed discounts.** One on a charge's own head is given at most once a month and once an invoice. The charge that took it is marked (`fixed_discount_given`), and cancelling its invoice clears the mark. A discount granted after the month's first invoice applies to a later charge for the month, unless the month already had one.
- **Billing one student now** issues the invoice today and makes it due at the end of the month billed, or today if that has passed. Its label is `Charges <invoice number>`. The student may have no active enrolment. Pending fines are left for a normal run. The family gets the usual invoice notice.
- **Period on old invoices.** Migration `0016` fills `period_start` and `period_end` from the label of invoices a run created. An invoice entered by hand, or one named after a term that has since been renamed, has none.
- **Route order.** `config/api_v1.py` includes this module before student-management, whose `students/{pk}` route would otherwise take `students/{id}:invoice-charges`.

### Built (staff dashboard: student charges)

**`/fees/charges`** ("Student charges", `apps/dashboard/src/features/fees/charges/`) opens to a holder of `fees.charge.view`.

- **The list** opens on pending charges, latest month first, and can show any status or all of them. A covered charge is labelled, says that another charge pays for the month, and has no button.
- **Waive** (`fees.charge.waive`) shows on a pending charge and asks for a reason.
- **Bill now** (`fees.invoice.create`) issues one invoice for the chosen month, not for one row, plus earlier invoiced months that missed a charge (none while the school has set no first month to bill). An earlier month that was never invoiced is left out and needs its own Bill now. The dialog says so. One `Idempotency-Key` covers double clicks and retries.
  - The button above the list picks any student and session, because the server raises charges as it bills: a leaver may have no row yet. It also needs `students.student.view` and `school.academic-session.view`.
  - When there is nothing to bill for the month, no invoice is issued and the screen names the month.
- `finance_staff` hold `fees.invoice.create` but not `fees.charge.view`, so they do not have this screen.
- **Tests.** Jest `features/fees/__tests__/charges.test.tsx`; mocked `e2e/tests/dashboard/fees-charges.spec.ts`.

### Built (AI gateway: AI-FEE-02)

| Area | State |
| ---- | ----- |
| Endpoint | `POST /reports/finance-summary:summarize` (`FinanceReportSummaryView`), `non_atomic_requests`: its auth, flag and key checks run in one short transaction, its facts are read in a `tenant_atomic`, and the gateway calls the model with no transaction open ([ADR-0035](../decisions/0035-ai-gateway-shape.md)). Throttled by the defaults plus the per-user `ai` rate |
| Key and flag | `fees.report.summarize` (§4 †, the report roles) and `ai.fee-report-summary` (default off, the per-school opt-in) |
| Context | `services.report_summary_facts`: one aggregate per kind over the scoped set (`reports.collection_totals`, `aging_totals`, `grant_register_counts`, `expense_totals`, and the existing grouped income, budget and trial-balance reports), shaped by `ai.py`'s `CONTEXT_ALLOWLIST`; the aging buckets are shared with §13.2's report (`reports._aging_sums`) so day thirty lands in the same bucket in both. The collection's facts include `total_refunded` and `net_collected` |
| Prompt | `apps/fees_finance/prompts/report_summary_v1.txt`, `prompt_version` `fees.report-summary@1`, tier `fast`, at most 600 output tokens |
| Evals | `tests/evals/report_summary_golden.json` (21 cases, 7 adversarial, one of them a figure spelled in words, which grounding cannot see), scored by `run_ai_evals --feature fees.report-summary` in the `ai-evals` workflow; `tests/evals/baseline.json` is committed before any school's flag is turned on, from the run the PR label `ai-evals:write-baseline` triggers (ADR-0035 decision 6) |
| Tests | `tests/test_report_summary.py` (narrative, campus scope, allowlist per kind, fencing, grounding, the row cap, the empty report, access and flags), `tests/test_ai_evals_golden.py`, and the cross-tenant case in `tests/test_cross_tenant.py` |

**`school_admin` holds `fees.report.summarize`.** §4's row for `fees.report.view` lists three roles,
but the registry grants it to `school_admin` as well (`REPORT_VIEWERS`). The summary key reuses that
tuple, so it can never be granted to someone the report itself is not.

### Built (staff dashboard, PRs A-E)

The staff dashboard is built as five stacked PRs on top of the backend (A #165 setup, B #166
invoices and grants, C #169 collection, D #171 spend and journal, E reports and the student
statement, pending); the module is full-stack once they merge. The subsections below record each PR in order and share one
vocabulary: every amount is the server's string through `formatMoney`, every action is shown by
the key that gates it and decided by the server, and the L55 and L59 reference-read rules apply.
The ends left open are in `docs/deferred-work.md`, under "Fees dashboard (staff screens)".

### Built (staff dashboard, PR A)

| Area                    | State                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/fees/structures`      | Two sub-tabs in `?tab=`: **Structures** (default) and **Fee heads**, each a cursor-paged list with its filters in the URL. Structures filter by session, class, campus and status; a name links to the structure's page. Fee heads filter by category and status; the income-account picker lists only `account_type=income` accounts, so New and Edit need `fees.ledger.view` as well as the structure key (a `school_admin` authors structures but cannot pick an account; see `docs/deferred-work.md`), and the server's in-use refusal on delete shows inline                |
| `/fees/structures/{id}` | The structure's scope and status, its schedules (amount via `formatMoney`: always two decimals, no currency symbol) and the header actions, each on its key **and** the structure's state: Activate (a draft) and Archive (an active one) follow `fees.fee-structure.update`; Edit and schedule add/edit/remove need a draft; Delete (a draft) follows `.delete`. The server's activate refusals (no schedules, or another active structure at the same scope) show inline in the confirm; a schedule's frequency and due rule errors land under `term`, `due_day` or `due_date` |
| `/fees/ledger`          | **Accounts** tab (one entry now; the journal joins it): filter by type, status and system; create and edit with a parent picker limited to the chosen type (`fees.ledger.create`); Delete is hidden for a system account and the server's postings refusal shows inline                                                                                                                                                                                                                                                                                                          |
| Tests                   | Jest `features/fees/__tests__/` (permission matrix, status-gated actions, server errors on the right field, delete refusals); mocked `e2e/tests/dashboard/fees-setup.spec.ts`; live `e2e/tests/live/api/fees-setup.spec.ts` as the seeded accountant (create → activate, a second active structure at one scope is 422, another tenant's structure is 404)                                                                                                                                                                                                                       |

### Built (staff dashboard, PR B: invoices)

| Area                  | State                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/fees/invoices`      | The first Fees & Finance section, on `fees.invoice.view`. A cursor-paged list (number, student, structure or "Ad hoc", period, issued, due, balance due, status) filtered in the URL by search (invoice number or student name), session, structure and status, plus a **Defaulters only** switch that writes `?outstanding=true` (`outstanding_invoices`: a balance owing on an invoice that is not canceled). Issued, due and balance sort. Amounts are the server's strings through `formatMoney`                                                                                                                                                                                                                                    |
| `/fees/invoices/{id}` | The invoice's lines (charge, discount, net, source: schedule, fine or adjustment) and the server's own totals (subtotal, discounts, fines, paid, balance due), never summed in the client. Discounts and fines are read from the invoice itself, so they need no key beyond `fees.invoice.view`. Payments (with their receipt numbers) and vouchers are read-only and read only for a holder of `fees.payment.view` (L55); issuing, voiding and downloading belong to the collection screens. **Cancel** follows `fees.invoice.update` and shows only while nothing is paid and the invoice is not canceled; the reason is required, and the server's 422 (paid meanwhile, or already canceled) shows inline in the dialog              |
| New invoice           | One student, a session, a title, a due date and 1 to 20 lines, for something outside the fee structures: a trip, last year's balance. Needs `fees.invoice.create`, `students.student.view`, `school.academic-session.view` and `fees.fee-structure.view` (it reads the fee heads). `POST /fee-invoices` issues it at once and tells the family. A title works once per student unless that invoice was cancelled, no discount applies, a fine head is refused, and the billed period stays empty, so charge sources still bill that month. `finance_staff` can issue one but not cancel it, and the form says so |
| Generate invoices     | `fees.invoice.create`. An active structure (only an active one prices invoices) and one period, a calendar month or a term, then `POST /fee-invoices:generate` with an `Idempotency-Key` held for one intent and dropped when the form changes. The `202` job is polled in the dialog and its **created** (`issued`) and **skipped** counts are the job's own. Its `warnings` say what was left unbilled (students who ride with no transport fee head or no price, or whose existing invoice lacks a transport fee that no later run adds), with a link to the transport settings, the routes or Student charges for someone who may open them. A re-run that skips everyone is a success that says nobody was left to bill; a failed job shows the server's sentence |
| Tests                 | Jest `features/fees/__tests__/invoices-list.test.tsx`, `generate-invoices.test.tsx`, `create-invoice.test.tsx`, `invoice-page.test.tsx` (permission matrix, rendered amounts equal the fixture's server fields, the defaulters switch in the URL, a generation with skips, the cancel 422 inline); mocked `e2e/tests/dashboard/fees-invoicing.spec.ts` (generate, re-run skips, open, cancel; cancel refused once paid; one student billed once, the same title refused); live `e2e/tests/live/api/fees-invoicing.spec.ts` as the seeded accountant on a run-unique scope (generate and poll the job, a re-run skips, cancel, a draft structure is refused, another tenant's invoice is 404)                                                                                                                        |

### Built (staff dashboard, PR B: grants)

| Area           | State                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/fees/grants` | The Grants section, shown to a holder of either `fees.discount.view` or `fees.fine.view` (`ModuleSection.permission` takes a list). Three sub-tabs in `?tab=`, each only for a holder of its own read key: **Discounts** and **Scholarships** read with `fees.discount.view` (the API's key for both), **Fines** with `fees.fine.view`. Each is a cursor-paged list filtered in the URL by search (student or record text), status and `?student=` (set by a link, cleared by a button); the student is named by the row's `student_name`, so no student read is needed                                                                                                                                               |
| Discounts      | Value (a percent or a fixed amount), fee head or "Every head", session, validity and status. **Grant discount** follows `fees.discount.create`; **Revoke** follows `fees.discount.waive`, needs a reason and shows only on an active discount; a refusal shows inline. There is no edit and no delete (the route does not exist)                                                                                                                                                                                                                                                                                                                                                                                      |
| Scholarships   | Type, coverage, sponsor, session and status. **Add scholarship** follows `fees.scholarship.create`. Each row offers only the moves the server's table allows from its status (applied: Approve, Revoke; approved: Activate, Revoke; active: End, Revoke; ended and revoked: none), through PATCH `status`; ending or revoking asks for the required `notes`, and the server's 422 on `status` or 400 on `notes` shows inline                                                                                                                                                                                                                                                                                          |
| Fines          | Type, fee head, amount, reason and status. **Raise fine** follows `fees.fine.create`; **Waive** follows `fees.fine.waive`, needs a reason and shows only on a pending fine, and an invoiced one's 422 shows inline                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Create forms   | Student through the shared searchable `StudentPicker` (`components/student-picker.tsx`) (needs `students.student.view`), session (needs `school.academic-session.view`) and, for a fine, a fee head in the `fine` category (needs `fees.fee-structure.view`). A writer who cannot read what a required picker lists sees no create button (L59); the discount's head picker is optional, so it alone is hidden                                                                                                                                                                                                                                                                                                        |
| Tests          | Jest `features/fees/__tests__/grants-*.test.tsx` and `fees-sections.test.tsx` (each lifecycle's legal next states, actions hidden without the key and by status, the terminal dialog requiring notes, server refusals inline, create payloads) and the service and helper tests; mocked `e2e/tests/dashboard/fees-invoicing.spec.ts` (grant then revoke a discount, waive a pending fine and one invoiced meanwhile, a scholarship through approve, activate and end, a fine-only viewer); live `e2e/tests/live/api/fees-invoicing.spec.ts` as the seeded accountant (revoke a discount, waive a fine once, an illegal scholarship move is 422 on `status`, revoked is final, another tenant's three records are 404) |

### Built (staff dashboard, PR C: counter)

| Area            | State |
| --------------- | ----- |
| `/fees/counter` | The Counter section, on `fees.payment.collect`. A student through the shared searchable `StudentPicker` (needs `students.student.view`), then that student's invoices that still owe money (`/fee-invoices?student=&outstanding=true`, oldest due first, one page of 100), each with the server's `balance_due` through `formatMoney`. The screen also needs `fees.invoice.view` for that read; a collector missing either read key sees a short explanation instead of a picker that fails (L59), and Record is hidden without the collect key |
| Record payment  | `POST /payments:record` with an `Idempotency-Key` held in a ref for one dialog instance: a double submit sends one request, a retry after a network error reuses the key, and the key is dropped when the amount, method or reference changes (the server refuses a reused key with another body). The amount starts at `balance_due`; the method is the generated enum without `online_gateway` (the endpoint refuses it); a cheque or bank transfer needs its reference, as the server does. The API takes no notes field, so there is none. The server's 422 over the balance shows under the amount, and a canceled invoice's 422 as the form message |
| Receipt         | On success the form gives way to the amount and receipt number, with **Print PDF** and **Print thermal**, which download `/receipts/{payment.receipt}/download?format=` as a blob (bearer token) and save it. A payment with no receipt id says the receipt is still being issued and links the payments list for a holder of `fees.payment.view`. The invoices and payments lists reload, so the balance is the server's new one |
| Tests           | Jest `features/fees/__tests__/counter.test.tsx` (the over-balance 422 on `amount`, one key and one request for two submits, a retry reusing the key, a changed amount taking a new one, each print format calling `downloadReceipt` and `saveBlob`, gating) and the payments service and helper tests; mocked `e2e/tests/dashboard/fees-collection.spec.ts` (`feesCollectionModule` enforces the server's refusals and replays a key); live `e2e/tests/live/api/fees-collection.spec.ts` as the seeded `finance_staff` (one payment for two submits of one key, the server's balance arithmetic, a reused key with another body is 422, over-balance, cheque without a reference, gateway and canceled-invoice refusals, both receipt layouts render as PDF, another tenant's invoice and receipt are 404) |

### Built (staff dashboard, PR C: payments)

| Area               | State |
| ------------------ | ----- |
| `/fees/payments`   | The Payments section, on `fees.payment.view`, with five sub-tabs in `?tab=`: Payments, Receipts, Vouchers, Refunds and Settlement imports. All five lists read behind that one key, so a viewer who reaches the page may open each tab; every write control inside follows its own key. Each list is cursor-paged with its filters and sort in the URL (`useCollectionList`) |
| Payments tab       | Filters for method, status, a paid-on day range (offset-aware `paid_at__gte` and an exclusive `paid_at__lt`: the viewer's local midnights, as the dashboard does not hold the tenant's zone for a finance role) and cashier. Rows name the student and the invoice (read-only `student_name` and `invoice_no`, as the grants registers do). The record carries only the cashier's id, so the cashier filter offers **My collections** (the signed-in user's id as `received_by`, the daily register of the person at the counter) and honours a cashier id from a link; a row's **Open invoice** link needs `fees.invoice.view` |
| Receipts tab       | Searched by receipt number, sorted by issue date or amount, with **PDF** and **Thermal** downloads per row (the bearer-token blob, saved as `{number}-{layout}.pdf`) |
| Vouchers tab       | Filters for status and provider, downloads per row. **Void** follows `fees.payment.collect`, asks the reason, and shows only on an issued slip (a paid one is refused by the server). One voucher is issued from the invoice page. **Print vouchers** (`fees.payment.collect`) runs a whole period, or every invoice made with Bill now (§7.2): the page watches the job above its tabs, downloads the PDF, and keeps the counts and each skipped invoice, with its reason and a link, to open again |
| Refunds tab        | Filtered by status. **Approve** and **Reject** follow `fees.refund.approve`, show only on a requested refund and never to the person who requested it (the row's `requested_by` against the signed-in user; the server's 422 under `approved_by` still shows inline). A rejection asks for its note. **Process** follows the same key, shows only on an approved refund, asks how the money went back (never the gateway) and its reference, and holds one `Idempotency-Key` per dialog |
| Settlement imports | Filtered by status and provider. **Upload settlement file** follows `fees.payment.collect`: the provider and the CSV go as multipart with one `Idempotency-Key` per dialog, the server answers `202` and the dialog polls the job (`useJobPolling`) to the server's own counts (rows, matched, exceptions). **View** opens a sheet with the import's counts and the rows that did not post, each with the server's reason. Matched rows are a count only: the API lists no posted rows |
| Invoice page       | **Record payment** (the counter's dialog, moved to `features/fees/shared/`) and **Issue voucher** (provider and optional validity days) follow `fees.payment.collect` and show while the invoice is issued, partly paid or overdue. **Request refund** shows on a confirmed payment's row, follows `fees.payment.refund`, takes an amount (starting at the payment's) and a reason with one `Idempotency-Key` per dialog; an amount over what is still refundable shows the server's 422 under `amount` with the remainder from `meta.refundable_remainder` beside it |
| Tests              | Jest `features/fees/__tests__/payments-*.test.tsx` and `invoice-collection.test.tsx` (the decision gating including the requester, the self-approval 422 inline, Process and Request reusing their key on a retry and changing it when the form changes, void hidden on a paid voucher, the settlement import polled to done, the over-limit refusal with its remainder, permission matrices) and the service, helper and schema tests; `print-vouchers.test.tsx` (the run's form, counts, skipped invoices and tab change); mocked `e2e/tests/dashboard/fees-collection.spec.ts` (the stub enforces the self-approval, paid-void, over-remainder and settlement-exception rules in the server's words); live `e2e/tests/live/api/fees-collection.spec.ts` (refund bounded by the remainder, the requester's own approval 422, the second seeded accountant approving, process replaying under its key; voucher issue, download and void; the settlement upload with its exception and a paid voucher refused a void) and the browser journey `e2e/tests/live/fees-counter-journey.spec.ts` (the seeded `finance_staff` records a payment at the counter and a receipt PDF downloads) |
### Built (staff dashboard, PR D: spend)

| Area              | State |
| ----------------- | ----- |
| `/fees/expenses`  | The Expenses section, on `fees.expense.view`, between Structures and Ledger, with three sub-tabs in `?tab=`: Expenses, Categories and Budgets. All three read behind that one key; every write control inside follows its own key. Each list is cursor-paged with its filters and sort in the URL (`useCollectionList`) |
| Expenses tab      | Filters for search, status, category, campus (only for a holder of `school.campus.view`) and an expense-date range, and an **Awaiting approval** toggle (`awaiting_approval=true`, the approver's queue of submitted expenses). The total is the server's `gross_amount` (a number on the wire), stringified and formatted like every other money cell. **New expense** follows `fees.expense.create` and saves a draft. Each row offers only what its status and the viewer's keys allow: **Edit** on a draft (`fees.expense.update`), **Submit** on a draft (`.create`), **Approve** and **Reject** on a submitted expense (`.approve`), **Mark paid** on an approved one (`.update`), **Reverse** on an approved or paid one (`.approve`; asks the required reason). The server enforces every one again, and its refusals (a figure change on a non-draft under `status`, an expense that already moved on) stay inline. The Approve and Reject dialogs show the whole description, which the list cuts to two lines. Approve also shows how the expense is paid; when it has no payment method, the approver has to choose one (never the fee gateway) before Approve is enabled. |
| Self-approval     | **Approve and Reject are hidden on an expense the viewer created or submitted.** The expense carries read-only `created_by` and `submitted_by` (the latter stamped by `:submit`, so someone who edits and submits a colleague's draft is barred too) for exactly this; the server's 422 under `approved_by` is still the enforcement and still shows inline if one gets through. A row with neither recorded offers them. Reverse is not barred for either: the server does not bar it |
| Categories tab    | Filtered by status and searched by code or name. **New category** and **Edit** need `fees.expense.create` **and** `fees.ledger.view`: the required expense-account picker reads `GET /ledger-accounts?account_type=expense`, which needs the ledger key, so a writer without it sees neither (L59). **Delete** needs `fees.expense.create` alone; a category with an expense or a budget filed against it is refused (422 under `id`) and the reason shows inline. A non-expense account would be a 422 under `ledger_account`; the picker offers only expense accounts, so it shows only if the chart changes between the read and the save |
| Budgets tab       | Filtered by status. **New budget** and **Edit** follow `fees.budget.create`; **Approve** follows `fees.budget.approve` (the owner's key alone) and shows only on a draft. A budget names exactly one of an expense category or a ledger account: the account choice is offered only to a holder of `fees.ledger.view` (L59), and an account-targeted budget's Edit is hidden for one without it. The server's "name exactly one" refusal names no field, so it shows as the form's message |
| Ruling            | **A budget is editable only while a draft.** The server does not block editing an approved budget, but an approved one is the variance report's baseline (the report measures actuals against the figure the owner signed off), so the screen offers Edit only on a draft. Changing an approved figure belongs to a deliberate follow-up, not a button |
| Ledger journal    | `/fees/ledger` gains a **Journal** sub-tab (`?tab=journal`) beside Accounts, on the page's own key `fees.ledger.view`. It lists every posting line, cursor-paged, filtered by account, source (`reference_type`), a memo search and an entry-date range; `entry_date` is a date column, so the range goes as plain days (not the instants L60 requires of a datetime). Each line shows its account (named on the entry), debit and credit (a zero side blank), its source and a **Reversed** badge once a reversal supersedes it. **Post journal** follows `fees.ledger.create`: an entry date, a required memo and two or more debit and credit lines (account picker over the active accounts, which needs `fees.ledger.view`, the key the tab is gated on). One `Idempotency-Key` per dialog: a retry reuses it, any edit (a field, a line added or removed) renews it, success drops it. A running "debits, credits, difference" under the lines is a **hint only**: it sums whole cents (never floats) and never disables Post. The server decides the balance; its 422 ("This posting does not balance: debits total ... and credits total ...") shows above the form, and a refusal naming a line (`lines.i.…`) shows under that line, a line's own "exactly one of debit or credit" under its Debit |
| Tests             | Jest `features/fees/__tests__/expenses-list.test.tsx` (the status-by-key action matrix, a creator seeing no Approve or Reject, the Awaiting approval filter, each transition's call, the self-approval and non-draft refusals inline, the reversal reason), `expense-categories.test.tsx` (the L59 gate for a writer without the ledger read, the delete refusal inline, the account-type refusal under its field), `budgets-list.test.tsx` (Approve only with the owner's key and only on a draft, Edit only on a draft, the one-target refusal) `journal.test.tsx` (Post journal only with `fees.ledger.create`, the hint following the lines, an unbalanced entry still posted and the server's 422 shown in its words, a line refusal under its line, the memo and account required, one request for a double click, the key reused on a retry and renewed by an edit) and the services' tests; mocked `e2e/tests/dashboard/fees-spend.spec.ts` (`feesSpendModule` enforces the server's rules in its words, the journal's balance and memo rules among them; a balanced entry posts and an unbalanced one is refused with nothing posted); live API `e2e/tests/live/api/fees-spend.spec.ts` (the accountant's own approval is a 422, a second accountant's approval posts a balanced transaction, a reversal marks it reversed, a category on an income account is refused, a budget is approved by the owner alone and once, another tenant's expense and budget are 404; a balanced journal posts once for one `Idempotency-Key`, an unbalanced one is a 422 naming both totals) |

### Built (staff dashboard, PR E: reports)

| Area                | State |
| ------------------- | ----- |
| Report contract     | `GET /reports/finance-summary` answers typed rows: one row serializer per kind (`report_serializers.py`), a `PolymorphicProxySerializer` documenting the `oneOf` and a plain dict (`REPORT_ROW_SERIALIZERS`) serializing it (ADR-0022), `kind` a `ChoiceField` over `reports.REPORT_KINDS`. The wire names are clean (`admission_number`, `code`, `name`, `category_code`) while `reports.py`'s rows and the CSV columns are unchanged. A statement line's and a grant's own type move to `entry_type` and `grant_type` because `kind` is the discriminator. A collection row carries `day`, `method` and `received_by` together, null for the two it was not grouped by. `GET /students/{id}/ledger` has its own response serializer, and its OpenAPI response is the envelope (`StudentLedgerEnvelope`) so `meta.row_count` and `meta.closing_balance` (a decimal string) are typed in the generated client. `finance-summary`'s `meta` stays described in prose: its rows are a polymorphic `oneOf` that a serializer envelope cannot wrap. Money is a two-decimal string, as everywhere |
| Filters             | `campus_id`, `academic_session_id` and `class_id` on the kinds with a student or invoice dimension, `campus_id` on the expense register (see §13). A filter on any other kind is a 400 under its field. The export job carries them in its payload |
| `/fees/reports`     | The Reports section, last, on `fees.report.view`. It opens on today's collection (§8's collection dashboard); grouped by cashier it is §6's per-cashier register. The report follows the form, which lives in the URL (`kind`, `from`, `to`, `student`, `group`, `campus`, `session`, `class`), so a link opens on its own report; there is no Run button. The form offers only the inputs a kind takes: a date range, one "as of" date for the budget variance (the server reads `date_to`), none for the aging (always today, [ADR-0075](../decisions/0075-fee-reports-today-and-refunds.md)), the statement and the grant register (the server ignores them), the student a statement needs, the collection's grouping, and the campus, session and class pickers, each read only for a holder of its own view key (L55) |
| Tables              | One table per kind, columns typed on that kind's row (a `switch` on `kind`, `FinanceReportRow` narrowed by `financeRowsOfKind`), through the shared `ReportGrid`. Every amount is the server's string through `formatMoney`; the client sums nothing. A cashier or approver is shown by the first eight characters of the user id (the full id in a tooltip): the reports name a user by id and the fees screens have no read path that gives a name |
| Too large           | A 422 with `meta.row_limit` is not an error card: it shows "Too large to show — export instead" and, for a holder of `fees.report.export`, CSV, XLSX and PDF. Each is `POST /reports/finance-summary` with the same parameters and a `format`, a `202` + job, polled by the shared `ReportExportButtons`, then opened through `POST /finance-report-exports/{job_id}:download`; `/files` refuses it (the same buttons sit beside a table that did fit). An export goes on when the user changes page. Without the export key the card says to narrow the report and shows no buttons |
| Dates               | The report's dates are plain days (`date_from`, `date_to`): the server reads `paid_at` by its date in the school's timezone and the other date columns as dates, so L60's offset-aware bounds do not apply. The screen's "today" is the school's date (`useSchoolTimeZone` and `todayInZone`), and no report runs until it is known |
| Hoist               | `DateRangeInputs` moved from `features/attendance/` to `components/` for its second feature user (recorded in `apps/dashboard/AGENTS.md`); `useAcademicSessions` joined `hooks/use-reference-data.ts` |
| Student statement   | `/fees/students/{studentId}/ledger` (a non-UUID is a 404), on `fees.invoice.view`, linked from the invoice's header and from the counter once a student is picked (each link shown only to a holder of that key). It shows the server's lines (date, type, reference, description, debit, credit, and the running balance as sent) and the server's `meta.closing_balance` through `formatMoney`, through `Services.financeReports.fetchStudentStatement`; the client computes no balance and a response without a closing balance is an error, not zero. The heading names the student only for a holder of `students.student.view` (L55: the student read is not fetched otherwise); a student the API cannot find, in this school or another, is a not-found state with a way back |
| Tests               | Django `tests/test_report_filters.py` (each filter on each of the four student kinds with rows in and out, and the matrix on grants; campus on the expense register; every illegal combination a 400 under its field; another tenant's ids matching nothing; the 422 `row_limit` unchanged under a filter; the export job carrying the filters; every kind sending exactly its serializer's fields) and `tests/test_report_download.py` (the shared download-route checks); Jest `features/fees/reports/__tests__/` (each kind rendering the fixture's server fields, the default collection query, cashier grouping, the filters per kind and their URL, the L55 reference reads, the statement's student, the row-limit offer and its export polled to the file, export hidden without its key) and the service and helper tests; mocked `e2e/tests/dashboard/fees-reports.spec.ts` (`feesReportsModule` enforces the server's refusals in its words and groups the collection as the server does); live API `e2e/tests/live/api/fees-reports.spec.ts` (a campus, session and class filter narrowing real payments, the real field names, a foreign id matching nothing, a refused filter, the statement closing on the server's balance, an export job honouring the filters, its file opening from the finance route and refused by `/files`, the payment on a student's statement, another tenant's student statement a 404); the statement's Jest `features/fees/statement/__tests__/statement-page.test.tsx` (the server's lines and closing balance exactly, the name only with the student read, the 404 state, no fetch without the key) and the link tests in `invoice-page.test.tsx` and `counter.test.tsx`; mocked `fees-reports.spec.ts` opens the statement page |
