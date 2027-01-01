# Module: Library Management

> **Agent Context** — Load this block first.
> **Summary:** Full library operations: catalog of titles vs. physical copies, authors/categories, member management (students and staff), issue/return/renew with due dates, overdue and loss fines (posted into the finance ledger), and real-time availability tracking. Used daily by the `librarian`; students and guardians see own loans via the portal. Business value: zero lost-book ambiguity and automated fine collection through the existing fee rails.
> **Co-load with:** `../02-architecture/auth-and-rbac.md` · `../05-database/entities/library-transport-inventory.md` · `fees-finance.md`
> **Owns entities:** book_titles, book_copies, book_categories, library_members, book_issues, library_fines, library_stock_audits, library_stock_audit_scans
> **Depends on modules:** student-management, staff-management, fees-finance, communication, school-organization

## 1. Purpose

Manages the school library end-to-end: a bibliographic catalog where a **title** (one ISBN/work) is distinct from its **physical copies** (accession-numbered, barcoded items), a hierarchical category tree, memberships for students and staff, circulation (issue → renew → return) with due-date and quota policies, and fines for overdue/lost/damaged items. Availability is tracked per copy so search results always show how many copies are on the shelf.

## 2. Business Objective

- Cut book loss and shelf-audit effort with per-copy accession/barcode tracking.
- Automate fine assessment and collect it through fees-finance instead of cash-in-drawer.
- Raise catalog utilization (issues per student per term) — measurable via §13 reports.
- Keep circulation fast: barcode-scan issue/return in under 10 seconds per transaction.

## 3. Target Users

| Role | How they use this module |
| ---- | ------------------------ |
| `librarian` | Catalog CRUD, member management, issue/return/renew, fines, stock audits, library policy, reports |
| `school_admin` | Library policy configuration (quotas, loan days, fine rates), oversight reports |
| `teacher` | Searches catalog, borrows as a staff member, recommends titles (recommendation) |
| `student` | Searches catalog, views availability and own loans/fines via the portal |
| `guardian` | Sees child's loans, due dates, and fines in the parent portal |
| `accountant` | Sees posted library fines inside fees-finance (collection handled there) |

## 4. Permissions

Permissions follow the RBAC model in [`auth-and-rbac.md`](../02-architecture/auth-and-rbac.md). Module-specific action verbs declared here: `issue`, `return`, `renew`, `waive`, `query`.

| Permission key | Description | Default roles |
| -------------- | ----------- | ------------- |
| `library.book.view` | Search catalog & availability; students and guardians through `/library-catalogue` only | all tenant roles |
| `library.book.create/update/delete` | Manage titles, copies, categories; `update` also merges two titles | `librarian` |
| `library.book.import/export` | Bulk catalogue import (CSV, XLSX) and export (CSV, XLSX); `export` also prints copy labels and downloads the finished files | `librarian`, `it_admin` |
| `library.member.view/create/update` | Manage library members | `librarian` |
| `library.book.issue` / `library.book.return` / `library.book.renew` | Circulation desk actions | `librarian` |
| `library.issue.view` | See loans: a student sees their own, a guardian their children's, and staff without `library.member.view` only their own. One account that is both staff and guardian sees both sets | all tenant roles |
| `library.fine.view` | See fines. Guardians and students see only their own or linked children's, without drafts nobody has confirmed (§11) | `librarian`, `school_admin`, `principal`, `accountant`, `guardian`, `student` |
| `library.fine.create/update` | Charge a damaged or lost book, change a pending amount; `create` also posts to fees | `librarian` |
| `library.fine.waive` | Waive a pending fine; refused to whoever set its amount, and for an overdue fine while the book is out (§11) | `school_admin`, `principal` |
| `library.settings.view/update` | Read and change the library policy (§5.8) | `librarian`, `school_admin` |
| `library.stock-audit.view` | See stock audits and their differences | `librarian`, `school_admin`, `principal` |
| `library.stock-audit.create/update` | Start, scan into and close a stock audit | `librarian` |
| `library.report.view/export` | Circulation, utilization and stock audit reports (§13) | `librarian`, `school_admin`, `principal` |
| `library.fine-report.view/export` | Overdue & fines report (§13) | `librarian`, `school_admin`, `principal`, `accountant` |
| `library.catalogue.query` | Natural-language catalog search (`AI-LIB-02`) | all staff roles |

The module is gated by the `module.library` feature flag, off by default.

## 5. Main Features

1. **Catalog management** — titles with authors, ISBN, publisher, edition, language, category; physical copies with accession number, barcode, shelf location, condition, and per-copy status.
2. **Categories & authors** — hierarchical `book_categories`; authors captured on the title (see §19).
3. **Membership** — student and staff members with per-type quotas (max concurrent books, loan days) from tenant library policy.
4. **Circulation** — barcode-driven issue with computed due date, renew (limit-checked), return with condition check; reservation queue (recommendation, phase 2).
5. **Fines** — auto-assessed overdue fines (per-day rate, cap), lost/damage charges (cost-based); posted into fees-finance `fines` for collection; waivable by someone other than the assessor.
6. **Availability tracking** — live available/total counts per title; copy states `available/issued/reserved/lost/damaged/withdrawn`.
7. **Inventory / stock audit** — a shelf check of a campus, a category (with its subcategories), both, or the whole school. Staff scan what is on the shelves, compare it with the catalogue at any time, and mark missing copies `lost` or `withdrawn` when they close the audit (§11).
8. **Library policy** — one policy per school in `tenant_settings.library`, read and changed at `/library-settings`:

| Key | Default | Accepted | Meaning |
| --- | ------- | -------- | ------- |
| `student_max_books` / `staff_max_books` | 3 / 5 | 1–100 | Books on loan at once |
| `student_loan_days` / `staff_loan_days` | 14 / 30 | 1–366 | Days until a loan is due |
| `max_renewals` | 2 | 0–50 | Renewals per loan |
| `overdue_rate_per_day` | 0.00 | 0 or more | Fine per day late; students only, so 0 charges nobody |
| `grace_days` | 0 | 0–90 | Days late before a fine starts |
| `overdue_fine_cap` | null | 0.01 or more | Most one overdue fine can reach; null is no cap |
| `blocking_threshold` | null | 0.01 or more | Unpaid fines at which borrowing stops; null never blocks |
| `reminder_days_before` | `[2, 0]` | up to 5 values, 0–30 | Days before the due date to send a reminder |
| `fine_fee_head_id` | null | an active fee head in the `fine` category | Fee head that fines post to |
| `accession_pattern` / `member_no_pattern` | `ACC-{seq:06d}` / `LIB-{seq:05d}` | up to 40 characters | Number formats |

- A pattern is literal text around exactly one `{seq:0Nd}` token, N from 1 to 9, with no other braces.
- The response adds `fine_fee_head_options` (id, code, name), because a librarian cannot list fee heads. It is empty, and no new head can be chosen, while the fees-finance module is off. Sending back the stored head always saves, even if that head is no longer active.
- `PATCH` changes only the keys it is sent, and is audited with the policy before and after.
- A stored value that is malformed or out of range is read as that key's default.

9. **Bulk catalogue work** — import from a CSV or XLSX file, export to either, print QR labels for up to 200 copies as one PDF, and merge a duplicate title into the one to keep (§11).

## 6. Sub-features

- **Catalog:** ISBN lookup autofill (via `AI-LIB-03`/external ISBN API), cover images via `files`, merge tool for duplicate titles, bulk import with per-row error report.
- **Copies:** accession-number sequences per tenant, printable QR labels (PDF), campus-level location.
- **Circulation desk:** member lookup by card/ID scan; block issue when member is at quota, suspended, or has unpaid fines at or above the school's limit (§5.8); due-date override with reason (audited).
- **Stock audits:** scan by barcode or accession number; live lists of missing, unexpected and on-loan copies; the audit stays open across days and devices until it is closed; closing keeps the counts and the lists.
- **Fines:** grace days, one overdue rate charged to students only, automatic stop at cap; replacement-cost charge for `lost`.
- **Member self-service:** loan history, due dates, renew-online where allowed (recommendation).

## 7. Workflows

**Issue → return → fine posting:**

```mermaid
flowchart TD
    A[Librarian scans member card] --> B{Member active and under quota, no blocking fines?}
    B -- no --> C[Issue refused with reason]
    B -- yes --> D[Scan copy barcode]
    D --> E{Copy status available?}
    E -- no --> C
    E -- yes --> F[book_issues row created; due_on = issued_on + loan days]
    F --> G[Copy status = issued; availability count decremented]
    G --> H{Returned by due date?}
    H -- yes --> I[Return scan: condition check, status returned, copy available]
    H -- no --> J[Nightly job marks overdue; reminder notifications]
    J --> K[Return or declared lost]
    K --> L[library_fines row: overdue rate or replacement cost]
    L --> M[Posted to fees-finance: fines row, collected via fee_invoices / payments]
    M --> N{Waiver requested?}
    N -- yes --> O[school_admin approves waive - audited]
    N -- no --> P[Paid via fees-finance; receipt issued there]
```

Actors: `librarian` (issue/return/assess), nightly Celery job (overdue detection), `school_admin`/`principal` (waiver — never by the person who set the amount). Fine **collection** always happens in fees-finance; the library only originates the charge.

**Stock audit:** librarian starts an audit for a campus, a category or the whole school → scans the shelves, in one sitting or several → reviews the missing, unexpected and on-loan lists → closes the audit, choosing which missing copies to mark `lost` or `withdrawn` (each audited) → `school_admin` and `principal` read the stored counts and lists. The stock audit report (§13) compares closed audits over time.

## 8. User Journeys

- **Librarian (daily):** morning return bin — scan-in 30 books, two flagged overdue and fined automatically; issues books over lunch break; afternoon: imports 40 new titles from the vendor CSV and prints barcode labels.
- **Student:** searches "physics grade 9" in the portal, sees 2 of 5 copies available, visits the desk, borrows one; gets a reminder two days before the due date; renews once online.
- **Guardian:** sees a PKR-equivalent fine (tenant currency) on the child's portal fee card — pays it together with the monthly invoice.
- **School admin:** reviews the utilization report at term end; approves three fine waivers with reasons.

## 9. Inputs

- Title/copy forms; bulk catalogue imports (CSV, XLSX); cover-image uploads.
- Barcode/member-card scans at the circulation desk.
- Library policy configuration: quotas, loan days, fine rates, grace days, caps, blocking threshold.
- Audit scan sessions; waiver requests with reasons.

## 10. Outputs

- Records: `book_titles`, `book_copies`, `book_issues`, `library_fines` (+ posted `fines` in finance).
- Documents: copy labels with a QR code (PDF), issue slips (optional), audit discrepancy reports, catalog and report exports (CSV/XLSX).
- Events: `library.book.issued`, `library.book.overdue` and `library.fine.posted` (webhook-eligible) are planned but not built, because the repository has no event bus. Notifications (§12) and audit rows cover today's consumers ([deferred-work.md](../deferred-work.md)).
- Availability data consumed by portal search.

## 11. Validations

- `isbn` unique per tenant on titles (may be empty, for legacy/local books); `accession_no` unique per tenant on copies.
- An ISBN is stored without hyphens and spaces, in capitals, and its ISBN-10 or ISBN-13 check digit must be right. The two forms of one ISBN are not converted into each other. Any number of titles may have no ISBN, and any number of copies no barcode.
- `accession_no` and `barcode` are compared without regard to case, and surrounding or repeated spaces are removed. An accession number is never used again, even after its copy is deleted. A duplicate is a 400 on the field, including when two requests arrive together.
- Optional text (`description`, `subtitle`, `isbn`, `publisher`, `edition`, `language`, `barcode`, `shelf_location`) is `""` when unset, never null. Blank input clears it, and a null is a 400 on the field.
- A copy added without an `accession_no` gets the next number of the school's `accession_pattern` (§5.8). Numbers already typed by hand are skipped.
- A category cannot be placed under itself or one of its descendants, and its name is unique among the categories with the same parent.
- Deleting a title that has any copy, or a category that has titles, child categories or an open stock audit, returns 409. A copy cannot be deleted; its status becomes `withdrawn`.
- `issued` is never set or cleared by editing a copy; only a loan and its return do that. `total_copies` counts copies that are not `lost` or `withdrawn`; `available_copies` counts copies that are `available`.
- A copy with no campus is shared by every campus. A campus-scoped user sees and edits copies of their own campuses and shared copies, and cannot put a copy in another campus. A copy cannot be added to or moved to a deleted campus; a copy already there can still be edited.
- **Import.** The file needs the columns `title` and `authors`; without them the job fails. The optional columns are `subtitle`, `isbn`, `publisher`, `edition`, `publication_year`, `language`, `description`, `category`, `copies`, `accession_no`, `barcode`, `campus_code`, `shelf_location`, `purchase_date`, `purchase_price` and `condition`. Other columns are ignored. Values are checked as in the forms above. A file is at most 5 MB and can ask for at most 10,000 copies; over either limit nothing is imported. An export with more copies than that must be split before it is imported again.
  - Each row is saved on its own, title and copies together or neither, and a refused row does not stop the others. The job's result has `total`, `succeeded`, `skipped` and `failed`, with the row, field and reason of each refused row in `errors` and of each skipped row in `skipped_rows`.
  - A title already in the catalogue is found by its ISBN or, when the row has none, by title, authors and edition without regard to case. It is never edited. When no title matches, the import looks for a title of that name or ISBN that was merged away, and uses the title it was merged into. If that title was deleted since, the row is a new title.
  - A row with an `accession_no` adds that one copy to the title, creating the title if needed. If any copy, a deleted one included, has that number, the row is skipped.
  - A row without one adds `copies` copies (1 when blank, 100 at most) with generated numbers, but only when the title is new; otherwise it is skipped. A generated number is never one typed anywhere in the same file, on a refused row included. Importing the same file twice therefore adds nothing the second time, even while the first import is still running: rows of one school are saved one at a time. The same holds after some of its titles were merged: a row that names a merged title and has no `accession_no` is skipped, because the title it was merged into already exists, and a row with one is skipped because the moved copy kept its number.
  - `barcode` and `accession_no` are allowed only on a row that adds one copy.
  - `category` is matched by name. An unknown name, or one that several categories share, is an error; the import never creates a category. `category` and `campus_code` are checked only on a row that adds something, so an unchanged export is skipped even where two categories share a name or a copy's campus was deleted. A blank `campus_code` makes shared copies. A campus-scoped user can import into their own campuses and shared copies only.
- **Export.** It takes the title list's filters and gives one row per copy, under the import's column names plus `status`; a title without copies has one row. A campus-scoped user gets the copies of their own campuses and shared copies, and a title whose copies are all elsewhere has one row with blank copy columns. Cells that a spreadsheet would run as a formula are written as text, with a leading apostrophe that the import removes again.
- **Labels.** One request prints 1 to 200 copies. The QR code holds the barcode, or the accession number when there is no barcode. If any copy is unknown or outside the user's campuses, the whole request is a 400 that does not say which copy or why. A scan tries barcodes first, so if a copy without a barcode has an accession number that is another copy's barcode, its label is read as that other copy. Give such a copy its own barcode and print the label again.
- **Generated files.** An export or label file can be downloaded only by the user who asked for it, through `/library-exports/{job_id}:download`; `/files` neither lists nor signs it.
- **Merge.** Every copy of the source title, withdrawn and lost ones included, moves to the target, and the source is deleted. The source keeps a link to the target that only the import uses; titles merged into the source earlier are linked to the new target. Loans and fines stay with their copy. The target's own fields do not change. Merging a title into itself is a 422; a title or copy that changed at the same moment is a 409, and nothing is merged. Titles belong to the whole school, so a campus-scoped user who may edit titles can merge them, which moves other campuses' copies to the kept title but not to another campus.
- **Stock audit.**
  - An audit expects every copy that matches its campus and category and is not `withdrawn` or `lost`. A category includes its subcategories. With no campus and no category it covers the whole school. One audit can be open per campus and category at a time; starting a second is a 409.
  - A scan takes one `code`, matched without regard to case on the barcode first, then on the accession number. An unknown code, or a copy outside the user's campuses, is a 400 on `code`. Scanning a copy again returns the first scan with 200 and counts once, even when two scans arrive together.
  - While the audit is open its lists are worked out from the copies as they are now:

    | List | Copies |
    | ---- | ------ |
    | `missing` | Expected, not scanned, not on loan |
    | `on_loan` | Expected, not scanned, with status `issued` |
    | `unexpected` | Scanned, but of another campus or category, `withdrawn`, `lost`, or still `issued` (the book is on the shelf, so its return was never recorded) |

  - A campus audit does not expect the copies every campus shares, and finding one there is not unexpected for its campus.
  - Closing can mark up to 200 missing copies `lost` and 200 `withdrawn`. An id in both lists is a 400. If any listed copy is no longer missing, because it was issued, scanned or changed since the list was read, the close is refused with 422 naming it, and nothing changes. Copies beyond the limit, or found later, are changed one at a time with `PATCH /book-copies/{id}`.
  - Closing stores the counts and the three lists, so they stay as they were when copies change later. A closed audit takes no scans and cannot be closed again (409). An audit is never edited or deleted.
  - An audit never creates a fine, because a missing copy has no borrower.
  - A campus-scoped user works on audits of their own campuses. They can open a whole-school audit but cannot start, scan into or close one (400 on `campus_id`, or 403), its lists show them only copies of their own campuses and shared copies, and its `summary` is null for them. In their own campus's audit, a copy of another campus that someone else scanned is neither listed nor counted for them: `scanned`, `missing`, `unexpected` and `on_loan` in `summary` cover only copies they may read. The stored result and the audit trail keep the full counts.
- A copy can be in at most one open `book_issues` row (partial unique on open status).
- Issuing is refused with 422 when the member is not `active`, the person has left the school, the member already has `max_books` open loans (overdue ones count), or the copy is not `available`. Two requests for one copy give one loan and one refusal. It is also refused when `blocking_threshold` is set and the member's unpaid fines total that much or more. Unpaid means `pending`, or `posted` and neither paid nor waived in finance. When such a fine is on an invoice, the message gives the invoice number and balance, because the fine stays unpaid until the whole invoice is paid.
- `due_on` defaults to the issue date plus the member's `max_loan_days`. Any other date needs an `override_reason` and is audited as `due_date_overridden`; a date before today is refused.
- "Today" is the date in the school's time zone. An open loan is overdue when its `due_on` is before today, and the API reports and filters it as `overdue` from that moment, whatever status is stored.
- **Nightly job** (`run_library_overdue`, 07:20 UTC, for each school with the module on): it stores `overdue` on open loans past their due date, brings each pending overdue fine up to today's amount, and sends the reminders and overdue notices in §12. Loans are updated in batches; if one batch fails, it is logged and left unchanged, the later batches still run, and the school is counted as failed for that night. Amounts are worked out from the dates, so the next run corrects overdue statuses and fine amounts after a missed night or a failed batch. A due reminder missed that way is not sent later. A school that is not operational (provisioning, suspended or deprovisioned) is skipped: no status change, fine or notice, because its staff cannot record a return. After reinstatement the next run works from the dates again, so a fine then includes the days the school was suspended. A second run on the same day changes nothing and sends nothing.
- A renewal sets `due_on` to today plus `max_loan_days` and the stored status to `issued`. It is refused with 422, and no renewal is used, when the loan is overdue, has used the school's `max_renewals`, or already has a due date on or after the new one (a later date set at issue, or a second renewal on the same day). Refusal when a reservation queue exists is phase 2.
- A return needs a `condition`. `damaged` makes the copy `damaged`; any other condition makes it `available` and is recorded on the copy. A lost loan makes the copy `lost`. Both can draft fines, described below.
- A loan that is `returned` or `lost` never changes again: returning, renewing or losing it is a 409. When a lost book is found, the loan stays `lost` and the librarian sets the copy back to `available`.
- Suspended members and people who have left can still return a book, renew a loan that is not overdue, or have a book marked lost.
- Only student loans are fined. A loan has at most one fine of each type, and a fine is posted to fees only when a librarian calls `:post`:
  - **Overdue:** `overdue_rate_per_day` for each calendar day after `grace_days`, up to `overdue_fine_cap`. The nightly job updates it while it is `pending`. Returning the book or marking it lost sets the final amount. Before that the fine cannot be edited, posted or waived (409), because a waiver covers the whole loan and would stop it being charged again however long the book is kept. It is never added by hand.
  - **Damage:** a `damaged` return drafts a fine of 0 for the librarian to price.
  - **Lost:** marking a loan lost drafts a fine at the copy's `purchase_price`, or 0 when that is unknown.
- A librarian can also charge a returned loan for damage, or a lost loan for the loss, when no such fine exists. A second one is a 409.
- Only a `pending` fine can be edited, posted or waived. A fine of 0 cannot be posted (422). A waived or posted fine is never recalculated or raised again.
- Posting needs `module.fees_finance` (403 `module_disabled`) and an active `fine_fee_head_id` (422, in words that name the setting as the settings screen does). It creates one finance fine however often it is called, and finance bills that on the student's next invoice. A withdrawn student can still be charged, but an invoice run bills only active enrollments, so the fine stays unbilled until they are enrolled again; a deleted student cannot be charged.
- `status` is shown as `pending`, `posted`, `paid` or `waived`. For a posted fine, `paid` and `waived` are read from finance each time ([ADR-0045](../decisions/0045-library-fines-and-clearance.md)).
- Students and guardians do not see a pending damage or lost fine, which nobody has confirmed. They do see a pending overdue fine. They do not receive who set a fine's amount, who waived it or the waiver reason; staff do.
- A waiver needs a reason. Where it is made depends on how far the fine has gone:

  | Fine | Where to waive it | Who |
  | ---- | ----------------- | --- |
  | Overdue, book still out | Nowhere yet: 409 until the book is returned or marked lost | Nobody |
  | Any other pending fine | `POST /library-fines/{id}:waive` | `school_admin` or `principal`, but not the last person who set the amount (403) |
  | Posted, not on an invoice | Fees: `POST /fines/{id}:waive`. The library answers 409 and says so | Holders of `fees.fine.waive` |
  | On an invoice | Fees: cancel the invoice or add an adjustment. The library answers 409 and says so | Finance staff |

- A student member has a `student_id` and no `user_id`; a staff member has a `user_id`. Each person has at most one membership. A member is suspended when the student withdraws, transfers to another school, graduates or is deleted, or when the staff member exits or is deleted, even while `module.library` is off ([ADR-0045](../decisions/0045-library-fines-and-clearance.md)). A transfer between campuses changes nothing.
- An open loan, overdue or not, blocks a student withdrawal (422, waivable with `students.withdrawal.approve`), a staff exit (422, no waiver) and the deletion of either (409, no waiver). The message names up to five books by title and accession number and counts the rest. A book marked lost is no longer an open loan, but its fine counts as below.
- An unsettled fine (`pending`, or `posted` and neither paid nor waived) blocks a student withdrawal (422, waivable with `students.withdrawal.approve`) and the deletion of a student (409, no waiver). The message gives the count, the total, how many are not priced yet, and the balance of any invoice carrying one. Staff have no fines.
- A transfer to another school and a graduation are allowed with books or fines outstanding. With `module.library` off, nothing blocks.
- A membership's person and type never change. A staff member is one with a live staff record and an account. A new membership starts `active` and needs an active student or a staff member who has not exited; so does making a membership `active` again, which is how a closed member rejoins. A campus-scoped user cannot add a student of another campus.
- Graduation suspends the membership and makes the student `graduated`, so a graduate's membership cannot be made `active` again and a new one is refused (422). A student brought back by a reverted promotion or a new enrolment keeps the suspended membership until a librarian reactivates it.
- `max_books` (1-100) and `max_loan_days` (1-366) left out at creation are copied from the school's limits for the member type (§5.8). Later policy changes do not alter existing members.
- A status change over one committed since the record was read returns 409 and asks the user to reload; a limits-only change still succeeds.
- A membership with a loan still `issued` or `overdue` cannot be closed (422). `member_no` follows `member_no_pattern`, skipping numbers already taken.

## 12. Notifications

| Event | Recipients | Channels | Template ref |
| ----- | ---------- | -------- | ------------ |
| Book issued | Staff member, or student and guardians with portal access | in-app, email | `library.book-issued` |
| Due-date reminder, on each of `reminder_days_before` (default two days before and on the day) | Staff member, or student and guardians with portal access | in-app, email | `library.due-reminder` |
| Loan became overdue, with the fine so far if there is one | Staff member, or student and guardians with portal access | in-app, email | `library.overdue-fine` |
| Fine posted to fees | Student and guardians with portal access | in-app, email | `library.fine-posted` |
| Reservation available (phase 2) | Member | push | `library.reservation-ready` |

Channels and delivery behavior follow [`notifications.md`](../02-architecture/notifications.md). All but `library.reservation-ready` are built. Each is sent after the loan or fine is saved, and a failed notice does not undo it or get sent again. A loan returned or marked lost before its nightly notice is prepared gets none. Posting the same fine again sends nothing. A loan gets at most one reminder a day. The overdue notice is sent once, when the nightly job first stores `overdue`, whether or not a fine is charged; a loan renewed after that and overdue again gets another. No push or SMS adapter exists yet, so notices go in-app and by email only.

## 13. Reports

All four are built, as is the catalogue export (§11). Each answers one page of `rows` and the `totals` over every row the filters match. An export holds the same rows as CSV or XLSX, without the totals, and its requester downloads it through `/library-exports/{job_id}:download`.

| Report | Rows | Totals | Filters |
| ------ | ---- | ------ | ------- |
| Circulation | one per month, member type and class: issues, returns, losses, renewals | the same four counts | dates, campus, category, class, member type |
| Overdue & fines | one per loan overdue today, oldest first: borrower, book, days late, ageing bucket (1–7, 8–30, 31 or more days), pending fines | overdue loans, loans per bucket, count and amount of fines per status | campus, category, class, member type |
| Utilization | titles by `view`: `most_issued` (default), `least_issued` (at least one issue) or `idle` (in stock, no issue) | issues, titles issued, idle titles, titles and copies in stock, issues per active student | dates, campus, category, `view` |
| Stock audit | one per closed audit, oldest first: expected, scanned, missing, marked lost, marked withdrawn, loss rate | the same counts, the number of audits, the loss rate over all of them | dates (of closing), campus, category |

- **Dates** are the school's, and both ends count. Without dates, circulation and utilization cover the last 30 days and stock audit the last 365, today included. The stock audit report goes by the day an audit was closed. The overdue report takes no dates: it shows loans overdue now and every fine ever recorded. An unknown value, one date without the other, a period that ends before it starts, or a parameter the report does not take, a misspelt filter included, is a 400.
- **Class** is the class a student is in now, not when the book was borrowed: student-management offers no lookup by past date. Staff, and students in no class, have none. A category includes its subcategories.
- **Renewals** are counted on the loan, not per date, so the report gives the renewals so far of the loans issued in the period.
- **A loss** counts on the day the loan was last changed, which is the day it was marked lost ([deferred-work.md](../deferred-work.md)).
- **Fines** use the status the fines screen shows, so paid and waived come from finance (§11). A loan with several fines is one row.
- **Stock** leaves out lost and withdrawn copies. An active student is one whose record is active and who is in a class; issues per active student counts only the loans issued to them.
- **Loss rate** is missing copies divided by expected copies, and null when none were expected. It can read low for a reader without access to every campus if copies moved to another campus after the audit: expected copies stay as counted at close, while missing copies cover only those the reader can still read.
- **Stock audit totals add up audits, not distinct copies.** A copy covered by two audits in the period, such as a campus audit and a whole-school one, counts in both, so the totals can be higher than the number of copies the school has.
- **Campus scope** narrows rows, totals and exports to the reader's campuses and the copies every campus shares. Another campus's id gives an empty report, not an error. Choosing a campus leaves out shared copies. A reader without access to every campus does not see whole-school audits here, because their counts cover other campuses. An export needs only the export key, but holds only rows the view key also lets its requester read.
- **In the reporting catalog** ([reporting-analytics](reporting-analytics.md) §20) the same four reports hold the same rows, by the same keys and record scope. The catalog's reports always need a period, except the overdue one.
- Role visibility is in §4. The accountant reads the overdue report, borrower names included, and no other. Guardians and students have no reports; they see their own loans and fines.

## 14. AI Capabilities

Cross-referenced to [`ai-features.md`](../04-ai/ai-features.md).

- **`AI-LIB-01` Reading recommendations** — suggests titles per student from grade level, borrow history, and curriculum subjects; shown in the portal; recommendations only, no auto-reservations.
- **`AI-LIB-02` Natural-language catalog search** — "story books in Urdu" resolved to catalog filters; falls back to standard full-text search on low confidence. Backend built, for staff only, behind the flag `ai.library_catalogue_search` (off by default) and `ai.gateway`.
  - **What the model does.** It proposes four filters (`search`, `category_id`, `language`, `available`) and a confidence. The server checks them and runs the same query as `GET /book-titles`. The model never sees or returns a title. There is no class or grade filter, because titles have none.
  - **What is sent to the provider.** The question, up to 100 category names and up to 30 languages, those with the most titles first. Each category has a short key (`c1`, `c2`) for that one question instead of its id, to save tokens; the server turns the key back into the id. Never a title, copy, member, loan, fine or user. Categories without titles are not offered.
  - **Personal data in the question.** Email addresses and numbers of seven digits or more are replaced by aliases before the call. Up to three spaces, brackets, dots, slashes, underscores, hyphens, dashes or minus signs may stand between the digits, so a full date such as 12/05/2014 is replaced too. **A person's name, a shorter number such as an admission number, a range of years such as 2019-2024, an eight-digit phone number that reads as two years, and a postal address are not recognised and are sent as typed.** This is an exception to the "Always removed" and "Pseudonymized" rows of [`ai-governance.md`](../04-ai/ai-governance.md) §1.2. The screen should tell staff not to type them.
  - **Cost.** The call runs at `low` effort with a cap of 1,024 output tokens, the model's thinking included.
  - **Checks.** An answer that is not exactly the agreed JSON object is refused. A category or language that was not offered, or a search over 255 characters, is dropped and the other filters still apply.
  - **Fallback.** The question itself is searched for, with `used_fallback: true` and 200, when confidence is below 0.6, no filter is left, the answer is refused, the provider fails or is not configured, or the token budget is spent. The catalogue search needs every word to match, so a whole sentence such as "story books in Urdu" usually finds nothing this way; a title or author's name does.
  - **Before a school turns it on:** no eval baseline is committed yet ([`deferred-work.md`](../deferred-work.md)).
- **`AI-LIB-03` Catalog OCR/metadata extraction** — extracts title/author/ISBN/publisher from cover or copyright-page photos during cataloging; librarian confirms every field before save (human approval required).

## 15. Database Entities

Owned tables (tenant-scoped, RLS; column specs in [`entities/library-transport-inventory.md`](../05-database/entities/library-transport-inventory.md)):

- `book_titles` — bibliographic works (one row per title/edition).
- `book_copies` — physical accession-numbered items of a title.
- `book_categories` — hierarchical category tree.
- `library_members` — membership + quota state for students/staff.
- `book_issues` — circulation transactions (issue/renew/return lifecycle).
- `library_stock_audits` — shelf checks, with the counts and lists stored at close.
- `library_stock_audit_scans` — the copies found in each audit.
- `library_fines` — assessed fines; posting reference into finance's `fines` ([`entities/finance.md`](../05-database/entities/finance.md)); collection via `fee_invoices`/`payments`/`ledger_entries` there.

## 16. API Requirements

Conventions per [`api-architecture.md`](../02-architecture/api-architecture.md).

- `GET/POST /api/v1/book-titles` · `GET/PATCH/DELETE /api/v1/book-titles/{id}` — filters: `search`, `category_id`, `language`, `available=true`. `search` finds titles whose title, subtitle and authors contain a word starting with each search word, and an exact ISBN, barcode or accession number
- `GET/POST /api/v1/book-copies` · `GET/PATCH /api/v1/book-copies/{id}` — filters: `book_title_id`, `status`, `campus_id`, `search` (accession number, barcode or title), `code` (one scanned code: an exact barcode, else an exact accession number)
- `GET/POST /api/v1/book-categories` · `GET/PATCH/DELETE /api/v1/book-categories/{id}` — filters: `search`, `parent_id`
- `GET/POST/PATCH /api/v1/library-members` — filters: `member_type`, `status`, `search` (member number or name), `member_no` (exact, any letter case); PATCH changes `status`, `max_books` and `max_loan_days` only
- `GET /api/v1/library-catalogue` — read-only title list for every role, students and guardians included; title, subtitle, authors, category name, language, cover and available count only. Same filters as `/book-titles`
- `POST /api/v1/book-copies/{id}:issue` — `{member_id, due_on?, override_reason?}`; returns the loan
- `POST /api/v1/book-issues/{id}:return` — `{condition}` (`good`, `fair` or `damaged`)
- `POST /api/v1/book-issues/{id}:renew` · `POST /api/v1/book-issues/{id}:mark-lost` — no body; `:mark-lost` uses `library.book.return`
- `:issue`, `:return` and `:renew` accept `Idempotency-Key`; a repeated key returns the first answer and changes nothing. Every action is audited
- `GET /api/v1/book-issues` · `GET /api/v1/book-issues/{id}` — filters: `member_id`, `student_id`, `book_title_id`, `book_copy_id`, `status`, `due_before` (exclusive)
- `GET /api/v1/library-fines` (filters `member_id`, `student_id`, `book_issue_id`, `fine_type`, `status`, where `status` takes the shown value) · `GET /api/v1/library-fines/{id}`; both leave out `assessed_by_id`, `waived_by_id`, `waived_reason` and `loan_status` (the status shown on the fine's loan) for students and guardians
- `POST /api/v1/library-fines` (`damage` or `lost` only) · `PATCH /api/v1/library-fines/{id}` (`amount` only)
- `POST /api/v1/library-fines/{id}:waive` (`reason`; 409 for an overdue fine while the book is out) · `POST /api/v1/library-fines/{id}:post` (creates the finance `fines` row; idempotent via `Idempotency-Key`)
- `GET/PATCH /api/v1/library-settings` — the library policy (§5.8)
- `POST /api/v1/book-titles:import` — multipart `file`; 202 + job resource (api-architecture §2.7). Needs `library.book.import`
- `POST /api/v1/book-titles:export` — `{search?, category_id?, language?, available?, format?}`, `format` being `csv` (default) or `xlsx`; 202 + job
- `POST /api/v1/book-titles:ask` — AI-LIB-02 (§14): `{question}`, up to 255 characters. Returns `{interpreted_filters, results, used_fallback}`: the four list filters that were applied (null when not), and the first 25 titles in the `/book-titles` shape and order. `meta` has `total_count`, `ai_request_id` (for `POST /ai/requests/{id}:feedback`; null when AI gave no answer) and `budget_warning`. For more pages, send `interpreted_filters` to `GET /book-titles`. Needs `library.catalogue.query`, and shows only titles the caller may list under `library.book.view`; students and guardians get 403. 403 `module_disabled` when either flag is off. Limited to 10 requests a minute per user
- `POST /api/v1/book-copies:labels` — `{copy_ids}`; 202 + job for one PDF. Needs `library.book.export` and `library.book.view`
- `POST /api/v1/library-exports/{job_id}:download` — a signed link to the file of the caller's own finished catalogue export, label or report export job. Needs the key that queued the job. 404 for anyone else's job, 409 before it has succeeded
- `POST /api/v1/book-titles/{id}:merge` — `{source_id}`; returns the kept title. Needs `library.book.update`
- `GET/POST /api/v1/stock-audits` (`{campus_id?, book_category_id?}`; filters `status`, `campus_id`, `category_id`) · `GET /api/v1/stock-audits/{id}`
- `POST /api/v1/stock-audits/{id}:scan` — `{code}`; 201 for a new scan, 200 for a repeated one. Needs `library.stock-audit.update`
- `GET /api/v1/stock-audits/{id}/differences` — `kind` is `missing` (default), `unexpected` or `on_loan`; one page of copies by accession number, with the size of all three lists in `meta.counts`
- `POST /api/v1/stock-audits/{id}:close` — `{mark_lost_ids?, mark_withdrawn_ids?}`; returns the audit with its `summary`. Needs `library.stock-audit.update`
- `GET /api/v1/library-reports/{kind}` — `kind` is `circulation`, `overdue`, `utilization` or `stock-audit`; `{rows, totals}` with `meta.pagination`. Filters (§13): `start_date`, `end_date`, `campus_id`, `category_id`, `class_id`, `member_type`, `view`. `overdue` needs `library.fine-report.view`, the others `library.report.view`
- `POST /api/v1/library-reports/{kind}:export` — the same filters and `format` (`csv` by default, or `xlsx`); 202 + job. `overdue` needs `library.fine-report.export`, the others `library.report.export`

## 17. Integration Requirements

- **fees-finance** (internal): fine posting and collection; payment and waiver state is read when shown, never copied.
- **Notification service** for reminders/overdues ([`notifications.md`](../02-architecture/notifications.md)).
- **Object storage** for cover images and label PDFs; **WeasyPrint** for labels/slips.
- External ISBN metadata lookup (e.g. OpenLibrary) — optional, flagged per tenant (recommendation).
- Barcode scanners are plain keyboard-wedge input — no special integration.

## 18. Dependencies on Other Modules

| Module | Direction | What is shared |
| ------ | --------- | -------------- |
| student-management / staff-management | reads | member identity (students, staff); registers the open-loan check and the membership suspension in each module's `exit_hooks.py` from `LibraryConfig.ready()` |
| fees-finance | writes | posted `fines`; reads collection/waiver status |
| communication | uses | all reminder/overdue notifications |
| school-organization | reads | campuses (copy location), classes (recommendations, reports) |
| parent-portal | serves | own-loan and fine visibility, catalog search, on the read-only `/portal/{studentId}/library` ([`parent-portal.md`](parent-portal.md) §20) |

## 19. Open Questions / Recommendations

- **Authors as a field, not a table:** `book_titles.authors` holds author names (multi-value) — a normalized `authors` table is deferred until author-centric browsing is needed (recommendation; keeps the locked entity map intact).
- Reservations/holds queue: **phase 2 recommendation** (adds `reserved` state already present on copies).
- Staff members never accrue overdue fines. The blocking-fine threshold is tenant-configurable and off by default (§5.8).
- E-book/digital resource management is out of scope for v1 (future enhancement, scope §21).

## 20. Dashboard Screens

The staff dashboard has a **Library** group, shown while the viewer holds a key for one of its sections. `/library` opens the first section the viewer may read.

| Section | Route | Read key | What it does |
| ------- | ----- | -------- | ------------ |
| Catalogue | `/library/catalogue` | `library.book.view` | The title directory with covers, search, a category filter and an availability filter. Titles are added, edited and deleted here. `?book=<id>` opens one title's details with its copies. Import, export, merging, copy labels and the AI search ("Ask a question") are here too |
| Lending desk | `/library/desk` | `library.book.issue` or `library.book.return` | Issue and return by barcode scanner or keyboard. Issue also needs `library.book.view` and `library.member.view`; Return needs those and `library.issue.view` |
| Loans | `/library/loans` | `library.member.view` | Every loan with its member and due date, filtered by status. Renew, mark lost, and add a damage fine to a returned student loan. Everyone holds `library.issue.view` for their own loans, so that key does not open this list |
| Members | `/library/members` | `library.member.view` | Who may borrow, with search and filters. Add a member, change limits, suspend and reinstate, and open one member's loans or fines |
| Fines | `/library/fines` | `library.fine.view` | Fines filtered by status and type. Change a pending amount, post to fees, waive with a reason |
| Categories | `/library/categories` | `library.book.view` | The category list with its parent filter. Categories are added, edited, moved and deleted here |
| Stock audits | `/library/stock-audits` | `library.stock-audit.view` | The audits with their status. An audit is started here, and `/library/stock-audits/<id>` scans copies into it, lists the differences and closes it |
| Reports | `/library/reports` | `library.report.view`, or `library.fine-report.view` for overdue loans | Circulation, overdue loans, use of the collection and stock audits, a tab each, with CSV and XLSX exports. A viewer sees only the tabs their keys open, so an accountant sees overdue loans alone |
| Settings | `/library/settings` | `library.settings.view` | Loan limits, the fine policy, reminders and number patterns. Read-only without `library.settings.update` |

- **Actions follow their own key.** Add needs `library.book.create`, edit `library.book.update` and delete `library.book.delete`, each together with the read key. Import needs `library.book.import`, export and labels `library.book.export`, merging `library.book.update`. Starting an audit needs `library.stock-audit.create`; scanning and closing need `library.stock-audit.update`. Each report's export has its own key beside its view key.
- **Desk: issuing.** The member box has the focus when the page opens. The member found, or the loan on the return side, is read out. Once a member is found the focus moves to the copy box, and it returns there after each issue, so several books go to one member without the mouse. "Next member" starts again. A different due date needs its reason; both are sent together and stay for that member's next books.
- **Desk: returning.** Scan the copy, choose the condition it came back in and confirm. No condition is chosen beforehand.
- **Desk: refusals.** The dashboard decides nothing about who may borrow. The API's reason shows beside the box and is read out, the member stays, and the refused code is selected so the next scan replaces it. A code that matches nothing says so.
- **A code is used whole or not at all.** Keys typed while a box waits for an answer, before the boxes appear, or while no box has the focus, are lost. The rest of that code is then refused wherever it lands, and the desk says "Scan it again" and reads it out. That holds between the member box and the copy box, on either half, and for a scanner that ends with Enter, Tab or nothing. It tells codes apart by a pause of a second, so for text typed by hand more slowly than that, what the box shows is what is sent. Scans are not queued: a queued copy could go to a member after a refusal nobody has read. An answer on one half never takes the focus from the other, nor from a text field elsewhere on the page. A refusal that arrives meanwhile empties its box, so the next scan is not added to the refused code; its reason still shows.
- **One request per scan.** A second Enter while a request runs is ignored. Issue, return, renew and post send an `Idempotency-Key`, and only a retry of the same attempt after no answer reuses it. A return ends the issue attempt beside it as soon as it is sent, before any answer, so issuing that copy again is a new request, which the API refuses while the copy is still on loan.
- **Adding a fine.** The API drafts the fine for a lost book and for one returned damaged, and allows one fine of each type per loan. So "Add fine" shows only on a student's loan returned in good or fair condition; a lost or damaged one links to the member's fines, where the drafted fine is priced.
- **An overdue fine waits for its book.** While the loan is open, the fine is not final, so its amount, Post and Waive are disabled and the row says why.
- **A fine with no amount waits for one.** A drafted damage fine, or a lost book with no purchase price, starts at 0. Post is disabled until the amount is set, and the row says why.
- **Waiving.** Waive is not offered to the person who set the amount. The API's refusal still shows in the dialog.
- **A posted fine links to fees**: to the student's fines for a holder of `fees.fine.view`, to the student's statement for a holder of `fees.invoice.view`, and to neither for anyone else.
- **Closing a membership has no screen.** Suspend and Reinstate are offered; Reinstate also reopens a closed membership.
- **Module switched off.** The routes stay reachable, and each screen shows the API's "not enabled" message, as the other gated modules do.
- **The view is in the URL.** Search, filters, sort, page, the open title, and that title's copy filter and page survive a reload and can be shared.
- **Cleared text is sent as `""`.** Only a blank year, date, price, limit or reference is sent as `null`.
- **An edit sends only what changed.** For titles, copies, categories and settings, a field the user did not change is left out, so a save cannot undo another person's change to it, and an old reference the API would now refuse cannot block an unrelated edit. In the title, copy and category forms a value that only looks different (spaces at the ends, or a price of `12` for `12.00`) is not a change. Save is off until something is edited.
- **A dash means "none".** A category or parent whose name is not known shows "Name unavailable" instead, or a placeholder while the names load. When the names fail to load, a notice with a retry shows beside the filters and in the title's details.
- **Refusals keep the form open.** A field error shows on its field with what was typed. A refused delete shows the API's own reason in the dialog.
- **Copies.** A new copy with no accession number gets the next one. `issued` is never offered as a status, and a copy on loan has its status locked until it is returned. "Shared by all campuses" is always offered, because the dashboard does not know which campuses a key covers; the API's refusal shows on the campus field.
- **Fine fee head.** A stored fee head that is no longer active stays in the form as unavailable, and a save leaves it as it is unless another choice is made. A daily rate with no fee head shows a warning and can still be saved: fines are recorded, but cannot be posted to finance until a head is chosen.
- **Settings stay current.** A cached copy shows first and is replaced when the newer settings arrive. Unsaved edits are kept, and only the fee head choices refresh under them. The fields stay editable during a save; what is typed meanwhile stays in the form as unsaved, and the message says so.
- **Import.** The shared import dialog, which names the columns the file needs and has no template to download. Good rows are saved even when others fail. The result counts the rows added, failed and skipped, and gives the reason for each row not added, naming the column or saying it is about the whole row.
- **Export.** The titles file holds what the current search and filters show. The buttons are not offered beside an AI search, whose question they could not apply. Each report also exports as shown, with its own export key. An export that is running finishes and downloads under the name of the report it was started for, whatever is changed on the page. Other reports and the other format can be exported beside it; the same report and format waits for it. Leaving the page stops the download.
- **Merging.** It starts from the duplicate's details, where the title to keep is chosen; the picker says when more titles match than it lists. The dialog names both titles and what moves, and says that it cannot be undone. The details of the kept title then open.
- **Labels.** Copies are picked in the titles' details, and the picks are kept from one title to the next. One sheet takes 200 copies; above that the dialog says how many to clear and sends nothing.
- **AI search.** Shown only with `library.catalogue.query`. The answer shows the filters the question was read as, in words and under the "AI-generated" label, with a notice in place of the label when AI could not answer and its words were searched for, and another near the monthly AI limit. A school without the feature sees the "not enabled" message, and ordinary search keeps working. The field says not to type people's names (§14), and the question is never put in the URL. A title deleted, merged or renamed on the page is taken out of the answer or renamed there too.
- **Scanning.** The code field keeps the focus, so a scanner's code and Enter record one copy and the next can follow at once; codes read faster than the server answers wait their turn. A new copy, a repeat and an unknown code are told apart in words and announced to screen readers. A refused code stays selected, so the next scan replaces it. Every scan that was refused or never answered also stays in a "Not recorded" list with its reason until it is scanned again or dismissed, and the panel counts the scans still waiting, such as those read offline. The focus returns to the field after a choice for a missing copy, a removed choice and a cancelled close; a label says whether the field is ready to scan.
- **Resuming an audit.** Each scan is saved as soon as the server answers, and an audit and its lists are read from the server every time they are opened, so it continues after a reload or on another device. A reload loses the scans still waiting and the "Not recorded" list. Only the choices for missing copies are held on the page until the audit is closed.
- **Closing an audit.** Each missing copy can be left as it is (the default), marked lost or marked withdrawn. Close is held back, with the reason, while a scan is waiting or listed as not recorded. The confirmation reads the missing copies again, counts all three from that read, and can't be confirmed if it fails. A choice whose copy is no longer missing is removed and named there, and the others are kept. If the lists keep changing during that read, no choice is removed and the API decides. Above 200 copies in either list the close is held back, and the page says to set some back and change them in the catalogue. A closed audit is read-only and shows its saved result; a viewer limited to some campuses is told that a whole-school audit's totals are not shown to them. They are still offered scan and close on an open whole-school audit, and the API's refusal says why.
- **Report periods.** The filters are in the URL. With no dates the server's own period applies and is written out: 30 days, or 365 for stock audits. One date without the other is not sent. A filter list that could not be loaded is named, with a retry.
- **Urdu text.** In the tables and the title's detail sheet, titles, authors and category names are isolated from the text around them, so each reads in its own direction in either layout. Dialogs, toasts and select options show them as plain text. ISBNs, accession numbers and barcodes always read left to right.
