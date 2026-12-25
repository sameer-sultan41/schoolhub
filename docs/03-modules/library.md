# Module: Library Management

> **Agent Context** — Load this block first.
> **Summary:** Full library operations: catalog of titles vs. physical copies, authors/categories, member management (students and staff), issue/return/renew with due dates, overdue and loss fines (posted into the finance ledger), and real-time availability tracking. Used daily by the `librarian`; students and guardians see own loans via the portal. Business value: zero lost-book ambiguity and automated fine collection through the existing fee rails.
> **Co-load with:** `../02-architecture/auth-and-rbac.md` · `../05-database/entities/library-transport-inventory.md` · `fees-finance.md`
> **Owns entities:** book_titles, book_copies, book_categories, library_members, book_issues, library_fines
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
| `library.book.view` | Search catalog & availability | all tenant roles |
| `library.book.create/update/delete` | Manage titles, copies, categories | `librarian` |
| `library.book.import/export` | Bulk catalog import/export (CSV) | `librarian`, `it_admin` |
| `library.member.view/create/update` | Manage library members | `librarian` |
| `library.book.issue` / `library.book.return` / `library.book.renew` | Circulation desk actions | `librarian` |
| `library.issue.view` | See loans; without `library.member.view`, only the caller's own | all tenant roles |
| `library.fine.view` | See fines (guardian/student scope `own`) | `librarian`, `school_admin`, `principal`, `accountant`, `guardian`, `student` |
| `library.fine.create/update` | Assess/adjust fines pre-posting | `librarian` |
| `library.fine.waive` | Waive a fine (audited, segregation of duties) | `school_admin`, `principal` |
| `library.settings.view/update` | Read and change the library policy (§5.8) | `librarian`, `school_admin` |
| `library.stock-audit.view` | See stock audits | `librarian`, `school_admin`, `principal` |
| `library.stock-audit.create/update` | Start, scan into and close a stock audit | `librarian` |
| `library.report.view/export` | Library reports (§13) | `librarian`, `school_admin`, `principal` |
| `library.fine-report.view/export` | Fine reports (§13) | `librarian`, `school_admin`, `principal`, `accountant` |
| `library.catalogue.query` | Natural-language catalog search (`AI-LIB-02`) | all staff roles |

The module is gated by the `module.library` feature flag, off by default.

## 5. Main Features

1. **Catalog management** — titles with authors, ISBN, publisher, edition, language, category; physical copies with accession number, barcode, shelf location, condition, and per-copy status.
2. **Categories & authors** — hierarchical `book_categories`; authors captured on the title (see §19).
3. **Membership** — student and staff members with per-type quotas (max concurrent books, loan days) from tenant library policy.
4. **Circulation** — barcode-driven issue with computed due date, renew (limit-checked), return with condition check; reservation queue (recommendation, phase 2).
5. **Fines** — auto-assessed overdue fines (per-day rate, cap), lost/damage charges (cost-based); posted into fees-finance `fines` for collection; waivable with approval.
6. **Availability tracking** — live available/total counts per title; copy states `available/issued/reserved/lost/damaged/withdrawn`.
7. **Inventory / stock audit** — periodic shelf audit by barcode scan; discrepancy list drives `lost`/`withdrawn` updates.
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

## 6. Sub-features

- **Catalog:** ISBN lookup autofill (via `AI-LIB-03`/external ISBN API), cover images via `files`, duplicate-ISBN merge tool, bulk CSV import with per-row error report.
- **Copies:** accession-number sequences per tenant, printable barcode/spine labels (PDF), campus-level location.
- **Circulation desk:** member lookup by card/ID scan; block issue when member is at quota, suspended, or holds unpaid fines above a threshold (tenant-configurable); due-date override with reason (audited).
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

Actors: `librarian` (issue/return/assess), nightly Celery job (overdue detection), `school_admin`/`principal` (waiver approval gate — approver ≠ initiator). Fine **collection** always happens in fees-finance; the library only originates the charge.

**Stock audit:** librarian starts audit session → scans shelves → system diffs scans vs. expected copies → discrepancy report → librarian marks copies `lost`/`withdrawn` (bulk, audited) → summary report to `school_admin`.

## 8. User Journeys

- **Librarian (daily):** morning return bin — scan-in 30 books, two flagged overdue and fined automatically; issues books over lunch break; afternoon: imports 40 new titles from the vendor CSV and prints barcode labels.
- **Student:** searches "physics grade 9" in the portal, sees 2 of 5 copies available, visits the desk, borrows one; gets a push reminder two days before due date; renews once online.
- **Guardian:** sees a PKR-equivalent fine (tenant currency) on the child's portal fee card — pays it together with the monthly invoice.
- **School admin:** reviews the utilization report at term end; approves three fine waivers with reasons.

## 9. Inputs

- Title/copy forms; bulk catalog CSV imports; cover-image uploads.
- Barcode/member-card scans at the circulation desk.
- Library policy configuration: quotas, loan days, fine rates, grace days, caps, blocking threshold.
- Audit scan sessions; waiver requests with reasons.

## 10. Outputs

- Records: `book_titles`, `book_copies`, `book_issues`, `library_fines` (+ posted `fines` in finance).
- Documents: barcode/spine labels (PDF), issue slips (optional), audit discrepancy reports, catalog exports (CSV/XLSX).
- Events emitted: `library.book.issued`, `library.book.overdue`, `library.fine.posted` (webhook-eligible).
- Availability data consumed by portal search.

## 11. Validations

- `isbn` unique per tenant on titles (may be empty, for legacy/local books); `accession_no` unique per tenant on copies.
- An ISBN is stored without hyphens and spaces, in capitals, and its ISBN-10 or ISBN-13 check digit must be right. The two forms of one ISBN are not converted into each other. Any number of titles may have no ISBN, and any number of copies no barcode.
- `accession_no` and `barcode` are compared without regard to case, and surrounding or repeated spaces are removed. An accession number is never used again, even after its copy is deleted. A duplicate is a 400 on the field, including when two requests arrive together.
- Optional text (`description`, `subtitle`, `isbn`, `publisher`, `edition`, `language`, `barcode`, `shelf_location`) is `""` when unset, never null. Blank input clears it, and a null is a 400 on the field.
- A copy added without an `accession_no` gets the next number of the school's `accession_pattern` (§5.8). Numbers already typed by hand are skipped.
- A category cannot be placed under itself or one of its descendants, and its name is unique among the categories with the same parent.
- Deleting a title that has any copy, or a category that has titles or child categories, returns 409. A copy cannot be deleted; its status becomes `withdrawn`.
- `issued` is never set or cleared by editing a copy; only a loan and its return do that. `total_copies` counts copies that are not `lost` or `withdrawn`; `available_copies` counts copies that are `available`.
- A copy with no campus is shared by every campus. A campus-scoped user sees and edits copies of their own campuses and shared copies, and cannot put a copy in another campus. A copy cannot be added to or moved to a deleted campus; a copy already there can still be edited.
- A copy can be in at most one open `book_issues` row (partial unique on open status).
- Issue blocked: member inactive/suspended, quota reached, copy not `available`, blocking unpaid fines over threshold.
- Renewals ≤ policy limit and refused when a reservation queue exists (phase 2).
- Returns require condition selection; `damaged` triggers a fine draft, never an automatic post without librarian confirmation.
- Fine waivers require `library.fine.waive`, a reason, and approver ≠ assessor; already-posted fines are waived through the fees-finance waiver flow (cross-module consistency).
- A student member has a `student_id` and no `user_id`; a staff member has a `user_id`. Each person has at most one membership. Student members are suspended when the student transfers out, graduates or withdraws ([ADR-0045](../decisions/0045-library-fines-and-clearance.md)).

## 12. Notifications

| Event | Recipients | Channels | Template ref |
| ----- | ---------- | -------- | ------------ |
| Book issued | Member (guardian if student) | in-app, push | `library.book-issued` |
| Due-date reminder (D-2, D0) | Member (guardian if student) | push, SMS | `library.due-reminder` |
| Overdue + fine assessed | Member + guardian | push, SMS, email | `library.overdue-fine` |
| Fine posted to invoice | Guardian | per preferences | `library.fine-posted` |
| Reservation available (phase 2) | Member | push | `library.reservation-ready` |

Channels and delivery behavior follow [`notifications.md`](../02-architecture/notifications.md).

## 13. Reports

- **Circulation report:** issues/returns/renewals by period, class, member type; filters: date range, category, campus; export CSV/XLSX.
- **Overdue & fines report:** outstanding items, aging, fine realization vs. waived (visibility: `librarian`, `accountant`, `school_admin`).
- **Utilization report:** most/least issued titles, idle stock, issues per student per term.
- **Stock audit report:** expected vs. scanned, loss rate trend.
- Role visibility per RBAC; guardian/student see only own history.

## 14. AI Capabilities

Cross-referenced to [`ai-features.md`](../04-ai/ai-features.md).

- **`AI-LIB-01` Reading recommendations** — suggests titles per student from grade level, borrow history, and curriculum subjects; shown in the portal; recommendations only, no auto-reservations.
- **`AI-LIB-02` Natural-language catalog search** — "story books in Urdu for class 3" resolved to catalog filters; falls back to standard full-text search on low confidence.
- **`AI-LIB-03` Catalog OCR/metadata extraction** — extracts title/author/ISBN/publisher from cover or copyright-page photos during cataloging; librarian confirms every field before save (human approval required).

## 15. Database Entities

Owned tables (tenant-scoped, RLS; column specs in [`entities/library-transport-inventory.md`](../05-database/entities/library-transport-inventory.md)):

- `book_titles` — bibliographic works (one row per title/edition).
- `book_copies` — physical accession-numbered items of a title.
- `book_categories` — hierarchical category tree.
- `library_members` — membership + quota state for students/staff.
- `book_issues` — circulation transactions (issue/renew/return lifecycle).
- `library_fines` — assessed fines; posting reference into finance's `fines` ([`entities/finance.md`](../05-database/entities/finance.md)); collection via `fee_invoices`/`payments`/`ledger_entries` there.

## 16. API Requirements

Conventions per [`api-architecture.md`](../02-architecture/api-architecture.md).

- `GET/POST /api/v1/book-titles` · `GET/PATCH/DELETE /api/v1/book-titles/{id}` — filters: `search`, `category_id`, `language`, `available=true`. `search` finds titles whose title, subtitle and authors contain a word starting with each search word, and an exact ISBN, barcode or accession number
- `GET/POST /api/v1/book-copies` · `GET/PATCH /api/v1/book-copies/{id}` — filters: `book_title_id`, `status`, `campus_id`, `search` (accession number, barcode or title)
- `GET/POST /api/v1/book-categories` · `GET/PATCH/DELETE /api/v1/book-categories/{id}` — filters: `search`, `parent_id`
- `GET/POST/PATCH /api/v1/library-members` — filters: `member_type`, `status`, `search`
- `POST /api/v1/book-copies/{id}:issue` · `POST /api/v1/book-issues/{id}:return` · `POST /api/v1/book-issues/{id}:renew` — colon-actions, permission-guarded, audited
- `GET /api/v1/book-issues?member_id=…&status=overdue`
- `GET /api/v1/library-fines` · `POST /api/v1/library-fines/{id}:waive` · `POST /api/v1/library-fines/{id}:post` (creates the finance `fines` row; idempotent via `Idempotency-Key`)
- `GET/PATCH /api/v1/library-settings` — the library policy (§5.8)
- `POST /api/v1/book-titles:import` — 202 + job resource (bulk CSV, api-architecture §2.7)

## 17. Integration Requirements

- **fees-finance** (internal): fine posting and collection; waiver state sync.
- **Notification service** for reminders/overdues ([`notifications.md`](../02-architecture/notifications.md)).
- **Object storage** for cover images and label PDFs; **WeasyPrint** for labels/slips.
- External ISBN metadata lookup (e.g. OpenLibrary) — optional, flagged per tenant (recommendation).
- Barcode scanners are plain keyboard-wedge input — no special integration.

## 18. Dependencies on Other Modules

| Module | Direction | What is shared |
| ------ | --------- | -------------- |
| student-management / staff-management | reads | member identity (students, staff), withdrawal/transfer events |
| fees-finance | writes | posted `fines`; reads collection/waiver status |
| communication | uses | all reminder/overdue notifications |
| school-organization | reads | campuses (copy location), classes (recommendations, reports) |
| parent-portal | serves | own-loan and fine visibility, catalog search |

## 19. Open Questions / Recommendations

- **Authors as a field, not a table:** `book_titles.authors` holds author names (multi-value) — a normalized `authors` table is deferred until author-centric browsing is needed (recommendation; keeps the locked entity map intact).
- Reservations/holds queue: **phase 2 recommendation** (adds `reserved` state already present on copies).
- Staff members never accrue overdue fines. The blocking-fine threshold is tenant-configurable and off by default (§5.8).
- E-book/digital resource management is out of scope for v1 (future enhancement, scope §21).
