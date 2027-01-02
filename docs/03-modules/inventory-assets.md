# Module: Inventory & Asset Management

> **Agent Context** — Load this block first.
> **Summary:** Tracks everything the school owns and consumes: fixed **assets** (tagged equipment with assignment and maintenance history), consumable **stock** (quantities via an auditable movement ledger), **suppliers**, and **purchase orders** with approval and receiving. Assets can be assigned to staff or rooms; supplier invoices and maintenance costs go to finance as submitted expenses. **Built so far: settings, suppliers, asset categories, and the asset register with custody, disposal, maintenance, and each staff member's own items with fault reports, asset import, labels and the daily notices, and stock items with their movement ledger, adjustments, staff requests and audits, and purchase orders with receiving, supplier invoices, the three-way match and the PDF (§20), with a dashboard for all of it. What is deferred is in [`deferred-work.md`](../deferred-work.md).** Business value: no untracked school property, no stock-outs, and procurement with a paper trail.
> **Co-load with:** `../02-architecture/auth-and-rbac.md` · `../05-database/entities/library-transport-inventory.md` · `fees-finance.md`
> **Owns entities:** suppliers, asset_categories, assets, asset_assignments, asset_maintenance, stock_items, stock_movements, stock_adjustments, stock_requests, stock_request_items, stock_audits, stock_audit_items, purchase_orders, purchase_order_items, purchase_receipts, purchase_receipt_items, purchase_invoices
> **Depends on modules:** fees-finance, staff-management, school-organization, communication

## 1. Purpose

This module gives the school a single register of physical property and consumables. **Assets** are individually tagged items (projectors, lab equipment, furniture, IT hardware) with lifecycle status, custody (assigned to a staff member or a room), and maintenance history. **Stock items** are quantity-tracked consumables (stationery, cleaning supplies, lab chemicals, spare parts) whose balance is derived from an append-style `stock_movements` ledger. **Suppliers** and **purchase orders** cover procurement: request → approval → order → receiving into stock/assets, with costs handed to fees-finance.

## 2. Business Objective

- Eliminate asset loss: every item has a tag, a custodian, and an audit trail.
- Prevent stock-outs and over-purchasing via reorder levels and consumption history.
- Enforce procurement discipline (no unapproved POs; ordered vs. received reconciliation) and feed accurate expense/budget data to finance (scope §18 inventory reporting).

## 3. Target Users

| Role | How they use this module |
| ---- | ------------------------ |
| `store_keeper` | Daily operator: assets, stock issue/receive, POs, receiving, audits |
| `school_admin` | PO approvals (per threshold), category/policy setup, oversight |
| `school_owner` | High-value PO approval, asset register reports |
| `accountant` | Expense/budget posting review in fees-finance |
| `teacher` / staff roles | Request consumables; hold assigned assets; report faults |
| `it_admin` | IT asset subset management; import/export |

## 4. Permissions

Permissions follow the RBAC model in [`auth-and-rbac.md`](../02-architecture/auth-and-rbac.md). Module-specific action verbs declared here: `assign`, `receive`, `adjust`, `dispose`, `fulfil`, `report-fault`.

| Permission key | Description | Default roles |
| -------------- | ----------- | ------------- |
| `inventory.asset.view/create/update` | Asset register management | `store_keeper` (view also `school_admin`, `it_admin`) |
| `inventory.asset.assign` | Assign/return assets to staff/rooms | `store_keeper` |
| `inventory.asset.dispose` | Dispose/write off an asset (audited) | `school_admin` |
| `inventory.maintenance.view/create/update` | Asset maintenance records | `store_keeper` |
| `inventory.stock-item.view/create/update` | Stock catalog & reorder levels | `store_keeper` (view also `school_admin`, `school_owner`) |
| `inventory.stock-movement.create` | Issue, take back and transfer stock | `store_keeper` |
| `inventory.stock-movement.adjust` | Request an adjustment or write-off (audited, reason required) | `store_keeper`; another user approves it |
| `inventory.setting.view/update` | Number patterns, approval limits and tiers, stock request approval, default expense category | `school_admin` (view also `store_keeper`) |
| `inventory.supplier.view/create/update` | Supplier register | `store_keeper`, `school_admin` (view also `librarian`, `transport_manager`) |
| `inventory.asset-category.view/create/update` | Asset category tree | `store_keeper`, `school_admin` (view also `it_admin`) |
| `inventory.custody.view` | Assets assigned to me | all staff (own only) |
| `inventory.custody.report-fault` | Report a fault on an asset assigned to me | all staff (own only) |
| `inventory.stock-movement.view` | Stock ledger | `store_keeper`, `school_admin` |
| `inventory.stock-adjustment.view/approve` | Adjustments and write-offs awaiting a decision | view: `store_keeper`, `school_admin`, `school_owner`; approve: `school_admin`, `school_owner` |
| `inventory.stock-request.view/create` | Own consumable requests, and the catalog they are made from with its campuses; `create` also cancels | all staff (own only) |
| `inventory.stock-request.fulfil` | See the requests of a campus and issue against them | `store_keeper` |
| `inventory.stock-request.approve` | See the requests of a campus and approve or reject them | `school_admin` |
| `inventory.stock-audit.view/create/update` | Physical count sessions; `update` enters counts, closes and cancels | `store_keeper` (view also `school_admin`) |
| `inventory.insight.view` | Reorder and repair insights | `store_keeper`, `school_admin` |
| `inventory.purchase-order.view/create/update` | Draft and manage POs; `view` also opens supplier invoices, the match and the PDF, and `update` records invoices | `store_keeper` (view also `school_admin`, `school_owner`) |
| `inventory.purchase-order.approve` | Approve POs (threshold-tiered) | `school_admin`, `school_owner` |
| `inventory.purchase-order.receive` | Record goods receipt against a PO | `store_keeper` |
| `inventory.asset.import` | Bulk import | `store_keeper`, `school_admin`, `it_admin` |
| `inventory.stock-item.import` | Bulk import of stock items with their opening stock | `store_keeper` |
| `inventory.report.view/export` | Read reports; export them to a file and download it | `store_keeper`, `school_admin`, `it_admin`, `school_owner` |

Every role that approves or disposes by default also gets the view key of what it decides on:
`inventory.asset.view`, `inventory.stock-item.view` or `inventory.purchase-order.view`.

Every key above is registered, in `inventory_assets/permissions.py`. The custody keys reach only the
caller's own items, whatever scope the role is given. `inventory.stock-request.view` shows only the
caller's own requests, also at `all` scope; `fulfil` and `approve` add the requests their own scope
reaches.

## 5. Main Features

1. **Asset register** — tagged assets with category, serial number, campus/location, purchase data, warranty, condition, and status (`in_store/assigned/under_maintenance/disposed/lost`).
2. **Asset assignment** — custody handover to a staff member **or** a room; dated assign/return records with condition checks; current holder always queryable.
3. **Asset & equipment maintenance** — scheduled and reactive maintenance with costs, supplier/workshop, downtime, and next-due dates.
4. **Stock management** — consumable catalog with units, reorder levels, locations; balances derived from the movement ledger and denormalized for reads.
5. **Stock movements** — typed ledger: `purchase_in`, `issue_out`, `return_in`, `adjustment`, `transfer_in/out`, `write_off`; every quantity change is a row.
6. **Suppliers** — vendor register shared with transport (workshops) and library (book vendors).
7. **Purchases** — purchase orders with line items (stock or asset lines), threshold-based approval, partial receiving, and one submitted finance expense per supplier invoice (R1).
8. **Stock audit** — periodic physical count sessions producing reconciliation adjustments (approved, audited).

## 6. Sub-features

- **Assets:** auto asset-tag sequences; QR/barcode label printing (PDF); photo/document attachments via `files`; warranty-expiry alerts; depreciation rate per category (financial depreciation computation is a fees-finance concern — recommendation, phase 2).
- **Assignments:** bulk assign (e.g. 30 tablets to a lab room); overdue-return chase list; a fault report by the holder opens a repair and puts the asset `under_maintenance` at once.
- **Stock:** minimum/reorder level alerts; consumption trends per item; expiry dates for perishables (recommendation).
- **POs:** request-to-PO conversion from staff consumable requests (deferred); supplier price history; PO PDF for the vendor; three-way check (ordered vs. received vs. billed).
- **Receiving:** partial receipts advance PO status `ordered → partially_received → received`; asset lines create `assets` rows with status `in_store` on receipt, listed under "needs details" until the serial number is entered (R9).

## 7. Workflows

**Purchase order lifecycle:**

```mermaid
flowchart TD
    A[store_keeper drafts PO with supplier and lines] --> B{Submitted: total within the auto-approve limit?}
    B -- yes --> C[Approved automatically]
    B -- no --> D[Pending approval by the tier's roles]
    D --> E{school_admin / school_owner approves?}
    E -- no --> F[Returned to draft with a note]
    E -- yes --> C
    C --> G[store_keeper places the order; PO PDF downloaded for the supplier]
    G --> H[Goods arrive: receiving against lines]
    H --> I{All quantities received?}
    I -- no --> J[Status partially_received; reminder to chase]
    I -- yes --> K[Status received]
    H --> L[Each receipt: stock_movements purchase_in / assets created in_store]
    L --> M[Supplier invoice recorded: one submitted finance expense per invoice]
```

Actors: `store_keeper` (draft/receive), `school_admin`/`school_owner` (approval gates by amount tier; approver ≠ initiator per RBAC §2.4). States: `draft → pending_approval → approved → ordered → partially_received → received` (or `canceled`, or `closed_short` with a reason when the rest will not arrive).

**Asset assignment/return:** staff/room selected → open `asset_assignments` row, asset `assigned` → on return: condition check → damaged items branch to maintenance or write-off approval → asset `in_store`.

**Stock issue:** requester (any staff role) submits request → `school_admin` approves, when the school requires it → `store_keeper` issues all or part → one `issue_out` movement per item, naming the recipient → balance decremented → reorder alert when balance ≤ reorder level. States: `submitted → approved → partially_issued → issued`, or `rejected` or `canceled`. Without approval, `submitted` goes straight to `partially_issued` or `issued`.

## 8. User Journeys

- **Store keeper (daily):** morning reorder digest shows chalk and A4 paper below level → drafts one PO for the stationery supplier (auto-approved under threshold) → issues lab supplies against a teacher request → receives last week's furniture PO partially (8 of 10 desks) → prints asset tags for the 8 desks.
- **School admin:** approves a projector PO above threshold; reviews the quarterly audit variance report; approves one write-off with reason.
- **Teacher:** requests markers via the portal form; reports the projector assigned to her faulty — asset flips to maintenance queue and she sees status updates.

## 9. Inputs

- Asset registrations (manual or spawned from PO receipts); bulk CSV or XLSX import for the opening register.
- Stock catalog entries, reorder levels, typed or imported from CSV or XLSX; movement entries (issue/receive/transfer/adjust) with references.
- Supplier records; purchase orders and receiving confirmations; vendor invoices (amount + file upload).
- Audit count sheets; fault reports; assignment/return forms.

## 10. Outputs

- Records: `assets`, `asset_assignments`, `asset_maintenance`, `stock_items`, `stock_movements`, `suppliers`, `purchase_orders`, `purchase_order_items`, `purchase_invoices` (+ submitted `expenses` in finance).
- Documents: PO PDFs, asset tag labels, handover/receipt slips, audit variance reports, register exports (CSV/XLSX).
- Events emitted: `inventory.stock-reorder-alert`, `inventory.po-approval-request`, `inventory.po-decision`, `inventory.asset.assigned`. They are sent as notifications; outgoing webhooks are deferred (R13).

## 11. Validations

- `asset_tag` (ignoring case) and `po_no` unique per tenant; `stock_items.sku` (ignoring case) unique per campus where set (R3). Supplier names are unique per tenant, and asset category names unique under one parent; both ignore case and deleted rows.
- An asset has at most one **active** assignment; assignment must target exactly one of staff/room; disposed/lost assets cannot be assigned.
- A fault report needs a description (up to 1,000 characters) and an asset the caller holds. It is refused while the asset has an open fault report or work in progress.
- A stock item's campus never changes, and its unit is fixed once a stored quantity is in it: once it has a movement, and while it is on a stock request in `submitted`, `approved` or `partially_issued`, on a `pending` adjustment, counted on a `counting` audit, or on an order in `pending_approval`, `approved`, `ordered` or `partially_received`. Its balance and average cost are read-only; opening quantity and unit cost are accepted on create only. A wrong opening cost can be corrected while every movement of the item is its opening balance or an earlier correction of it; the new cost must differ from the current one.
- Stock issue cannot drive balance negative (hard block); adjustments and write-offs need a reason and the approval of a user other than the requester, a write-off must reduce stock, and a rejection needs a note. A request that nobody else could approve at the item's campus is refused on `decided_by`; every movement row is immutable once posted (corrections are counter-movements).
- A stock request is always for the caller's own staff record, at an active campus: their own staff campus whatever the scope of their role, or one the scope of `inventory.stock-request.create` reaches. It lists 1 to 100 items, each once, all active and on the request's campus; an item that is unknown, inactive or on another campus gets one message. The quantity issued never exceeds the quantity requested. The requester cannot decide their own request, a rejection needs a note, and only the requester can cancel, before the first issue.
- A stock audit covers one active campus within the caller's scope, and one asset category or all of them; a category's subcategories are not included. It is refused when there is no item to count, or when one of the items is on another open audit. Counts are zero or more with at most two decimals, 1 to 200 lines at a time, each item once and on the audit; one bad line refuses them all. An item with a pending adjustment cannot be counted. Only an open (`counting`) audit accepts counts, a close or a cancel, and a close needs at least one count. A close that finds differences is refused on `decided_by`, and the audit stays open, when nobody but the user closing it could approve the adjustments.
- A purchase order names an active supplier and an active campus within the scope of the key being used. It has up to 100 lines. A stock line names an active stock item of the order's campus, each once per order, and nothing else; an asset line names an asset category, a description and a whole quantity from 1 to 200, and may repeat. Every bad line is reported at once, and one bad line refuses them all. An edit checks a reference or the lines again only when it changes them, or when the campus changes.
- A campus with a purchase order, whatever its status, cannot be deleted; it is deactivated instead.
- A campus with a stock item, a stock request or a stock audit cannot be deleted, whatever the status of those rows: a finished request or audit still names its campus. Deactivate the campus instead.
- A campus that holds assets, disposed and lost ones included, cannot be deleted; it is deactivated instead.
- The number, line totals, subtotal and total of an order are the server's; values the client sends for them are ignored. A line total or order total above 9,999,999,999.99 is refused.
- Only a `draft` order can be changed. Sent `lines` replace all lines; left out, they stay. A campus change without new lines is refused while the order has stock lines. A supplier, campus or expense category is checked again only when it changes, so a draft whose supplier became inactive stays editable.
- Each action on an order is allowed from these statuses only; any other is refused on `status`: submit from `draft`; approve and reject from `pending_approval`; order from `approved`; cancel from `draft`, `pending_approval`, `approved` and `ordered`.
- Submit, approve, reject and receive send the `updated_at` of the order as the user saw it. When the order changed since, the answer is 409 and nothing is written ([ADR-0051](../decisions/0051-stale-action-version-conflict.md)).
- An order needs a line to be submitted, and its supplier, campus, expense category and lines are all checked again then. Each stock item's name and unit are copied onto its line, and the order, its receipts, `/match` and the PDF show that copy. The supplier is checked once more when the order is placed.
- The order date is optional when an order is placed: today in the school's time zone unless given, and never after it. It may be before the order was drafted or approved, for a purchase entered late.
- A total up to the auto-approve limit is approved on submission. With the limit at 0, the default, every order needs a decision, one with a total of 0 included.
- Neither the creator nor the submitter of an order approves or rejects it. An order that nobody else could approve is refused on submission.
- A rejection needs a `decision_note` and a cancellation a `cancel_reason`, each up to 500 characters.
- Goods are received against an order that is `ordered` or `partially_received`. A receipt has at least one line of the order, each once, with a quantity above zero, at most two decimals (whole on an asset line) and no more than is left to receive. It registers at most 500 assets over all its lines; the rest go in another receipt. One bad line refuses the whole receipt. `received_on` is not after today in the school's time zone, nor before the order date. A stock line whose item was made inactive or deleted is refused.
- Only a `partially_received` order can be closed short, with a `closed_short_reason` of up to 500 characters. An order with a receipt can no longer be canceled.
- An order can be billed once it has a receipt: `partially_received`, `received` or `closed_short`. The supplier is the order's, and the order of an invoice cannot be changed.
- An invoice number is required, up to 50 characters, and unique per supplier ignoring case. The amount is net of tax and above zero, the tax is zero or more, and the date is not after today in the school's time zone.
- A `variance_note` is required when all invoices of the order together, net of tax, exceed the value of the received goods at the order's prices. It is checked when an invoice is recorded and when its amount or note changes. A correction that raises the amount of such an invoice has to send the note with it; the text may be the same.
- An expense category is required only while fees and finance is on: the invoice's, else the order's, else the default in the settings. An invoice file is an upload of the caller's own.
- PO approval tiers by amount are tenant-configured; each supplier invoice has at most one live finance expense ([ADR-0046](../decisions/0046-module-expenses.md)).
- Amounts are in the tenant's configured currency ([`multi-tenancy.md`](../02-architecture/multi-tenancy.md) §5); no currency assumed.
- Cross-module references (staff, rooms, expense categories) re-validated against the tenant.

## 12. Notifications

| Event | Recipients | Channels | Template ref |
| ----- | ---------- | -------- | ------------ |
| Stock reaches its reorder level | Holders of `inventory.stock-movement.view` whose scope reaches the item's campus | in-app, email | `inventory.stock-reorder-alert` |
| Stock adjustment or write-off requested | Holders of `inventory.stock-adjustment.approve` whose scope reaches the item's campus, except the requester | in-app, email | `inventory.stock-adjustment-request` |
| Stock adjustment or write-off approved / rejected | Requester | in-app, push | `inventory.stock-adjustment-decision` |
| Stock request submitted, approval required | Holders of `inventory.stock-request.approve` whose scope reaches the request's campus, except the requester | in-app, email | `inventory.stock-request-submitted` |
| Stock request ready to issue (submitted without approval, or approved) | Holders of `inventory.stock-request.fulfil` whose scope reaches the request's campus, except the requester | in-app, email | `inventory.stock-request-to-issue` |
| Stock request approved / rejected | Requester | in-app, push | `inventory.stock-request-decision` |
| Stock request issued, in part or in full | Requester | in-app, push | `inventory.stock-request-issued` |
| Stock audit closed with differences | Holders of `inventory.stock-adjustment.approve` whose scope reaches the audit's campus, except the user who closed it; one notice per audit | in-app, email | `inventory.stock-audit-closed` |
| PO pending approval / approved / rejected | Everyone who can approve it / its creator and submitter, except whoever decided | in-app, email | `inventory.po-approval-request`, `inventory.po-decision` |
| Asset assigned | Holder | in-app, push | `inventory.asset-assignment` |
| Return overdue | Holder with an account; holders of `inventory.asset.assign` whose scope reaches the asset's campus | in-app, push | `inventory.asset-overdue-return` |
| Fault reported | Holders of `inventory.maintenance.update` whose scope reaches the asset's campus, except the reporter | in-app, push | `inventory.asset-fault` |
| Maintenance due | Holders of `inventory.maintenance.update` whose scope reaches the asset's campus | in-app | `inventory.asset-maintenance-due` |
| Warranty expiring (T-30) | Holders of `inventory.asset.view` whose scope reaches the asset's campus | in-app, email | `inventory.asset-warranty-expiry` |

**Built:** the notice to a staff member that assets were assigned to them. A bulk assignment sends
one notice with a count; rooms and staff without an account get none. Also built: the fault notice,
which carries the asset tag, not the reporter or the description. Push is recorded as skipped until
it has an adapter.

The stock adjustment notices give the item and the change, and name nobody.

The stock request notices give the campus, the number of items or the new status, and name nobody.
Canceling a request sends none.

The warranty, overdue return and maintenance due notices are built too. A daily task sends them at
5:50, by the school's own date, as one digest per campus or per holder: a count and up to ten tags,
never a staff name. Each date is told once, and a changed date is told again. A campus with nobody
to tell is tried again the next day. A keeper who also holds an overdue asset gets both notices:
one for the campus and one for their own items. There is no notice for returned assets or completed
maintenance, because the keeper does both.

Channels and delivery behavior follow [`notifications.md`](../02-architecture/notifications.md).

## 13. Reports

Seven reports, each at `GET /inventory/reports/{kind}`. The movement history of an item is not one of
them: it is `GET /stock-movements`.

| Kind | One row per | What it holds |
| ---- | ----------- | ------------- |
| `asset-register` | Asset | Category, campus, status, condition, holder, supplier, purchase cost and `value`: the cost, 0 for a disposed or lost asset, blank without a cost |
| `stock-valuation` | Item that had moved by `as_of` | Balance and average cost after its last movement by then ([ADR-0048](../decisions/0048-stock-ledger.md)), and their product |
| `stock-consumption` | Department and item | Issues minus returns, at the unit cost of each movement. Transfers, write-offs and adjustments are not consumption |
| `procurement` | Supplier and order status | Orders created in the period: ordered, received, outstanding, received but not billed, average lead time |
| `procurement-spend` | Expense category | Only orders sent to the supplier, so no draft, pending, approved or canceled ones: ordered and received by the order's category, billed by the invoice's own |
| `audit-variance` | Counted item of an audit closed in the period | Expected, counted, variance, and its value at the item's average cost when it was counted |
| `maintenance-cost` | Asset | Work completed in the period with its cost and tax, and days out of service |

- **Dates.** `date_from` and `date_to` are days in the school's time zone, both included. `as_of` is
  the end of that day; without it the valuation is of now, and a future day is refused.
- **Department.** Consumption counts under the department the staff member has now, so a later
  department change moves their past consumption with them. Movements without a staff member, and staff
  without a department, form one group with a null id and a blank name.
- **Missing costs.** A movement without a cost adds its quantity and no value. A row with no known cost
  at all has a null value, not 0.
- **Procurement.** Orders of every status are listed, but only an ordered or partially received one has
  an outstanding value; for every other status it is 0. Received but not billed is worked out per
  order as in the three-way match, never below 0, then summed. Lead time runs from the order date to
  the first receipt; orders without a receipt are left out of the average.
- **Out of service.** From the start of the work, or from the report for a fault a staff member
  reported, to its finish, or to now while it is open. Only the part inside the period counts, and
  overlapping repairs count once. Canceled work is left out: no end is stored for it.
- **Totals.** `meta` holds `kind`, `row_count` and `totals`, the sums of the money columns.
  The totals of `procurement` count only orders sent to the supplier, as `procurement-spend` does, so
  both give the same ordered value; the rows still list every status.
- **Rows.** Limited by the campus scope of the key the route needs. A `campus_id` out of scope answers
  as an unknown one, with no rows. Over 1,000 rows, `GET` is refused with 422 and asks for an export.
- **Export.** CSV, XLSX or PDF (up to 2,000 rows), made by a job under the scope the request was
  admitted on. The title and the file name carry the date or period, and the campus when one was
  chosen: `inventory-stock-valuation-2026-03-31-north-campus.pdf`. A valuation without `as_of` names
  the school's today; the sheet name of an XLSX is cut at 31 characters, so rely on the file name. Only the user who asked for the file can download it; the request and each download are
  audited.

**In the reporting catalog** ([reporting-analytics](reporting-analytics.md) §20) the same seven
reports hold the same rows and totals, by the same keys and record scope. The reports over a period
always need one there, of at most 366 days. The holder filter is only in this module, because the
catalog has no list of people to choose from. The home page's low-stock figure counts active items
at or below their reorder level. The stock list's "Low stock" filter shows inactive ones too, unless
the status filter is set.

## 14. AI Capabilities

Cross-referenced to [`ai-features.md`](../04-ai/ai-features.md).

`AI-INV-01` and `AI-INV-03` are built as calculations from the school's own records, with no model
call. Both are advisory: they write nothing, send nothing and create no purchase order. Each needs
the AI gateway flag (`ai.gateway`) and its own flag, which is off by default; otherwise the answer
is 403 `module_disabled`. `AI-INV-02` is deferred (R2).

**`AI-INV-01` Reorder suggestions** (`ai.inventory-reorder`). One row per active stock item, the
soonest to run out first:

| Figure | How it is calculated |
| ------ | -------------------- |
| Net use | Issued less returned in the last 90 days of the school's calendar, today included; never below 0. Adjustments, write-offs and transfers are not use |
| History days | Days since the item's first movement, at most 90 |
| Average daily use | Net use divided by history days |
| Days until empty | Current quantity divided by average daily use; 0 when nothing is in stock, and not given for an item in stock that was not used |
| On order | Ordered less received on orders that are waiting for approval, approved, placed or partly received; drafts are not counted |
| Suggested quantity | 30 days of use plus the reorder level, less the current quantity and what is on order; never below 0, rounded up to a whole number |

An item with under 30 days of history is marked `insufficient_history`, has no average, days until
empty or suggestion, and comes last. The store keeper decides and creates every order. The academic
calendar is not used yet, so a rise in use before exams is not foreseen.

**`AI-INV-03` Repair insights** (`ai.inventory-maintenance`). The assets that match at least one
rule, counting completed maintenance of the type `repair` that finished in the last 12 months:

- `repair_count` — 3 or more repairs.
- `repair_cost` — repairs cost more than 50% of the purchase cost. The cost is without tax, as in the
  maintenance cost report. An asset without a purchase cost, or with 0, is judged on the count only.

Each row names the rules it matched, with the repair count, the repair cost, the purchase cost and
their ratio. Disposed and lost assets are left out. Whether to repair or replace is for the school
to decide.

**`AI-INV-02` Document extraction for procurement** — OCR extraction of supplier invoices/quotes into
PO/receiving fields; all extracted values reviewed before save.

## 15. Database Entities

Owned tables (tenant-scoped, RLS; column specs in [`entities/library-transport-inventory.md`](../05-database/entities/library-transport-inventory.md)):

- `suppliers` — vendor register (shared consumer: transport workshops, library vendors).
- `asset_categories` — hierarchical category tree (also used to classify stock items).
- `assets` — tagged fixed assets with lifecycle status and purchase data.
- `asset_assignments` — dated custody records (staff or room).
- `asset_maintenance` — maintenance events with cost posting to finance `expenses`.
- `stock_items` — consumable catalog with reorder levels and denormalized balance.
- `stock_movements` — immutable quantity ledger (all movement types).
- `purchase_orders` / `purchase_order_items` — procurement headers and lines (stock or asset lines).
- `purchase_receipts` / `purchase_receipt_items` — one goods receipt and its quantities.
- `purchase_invoices` — supplier bills, each linked to its latest finance expense.
- `stock_adjustments` — requested adjustments and write-offs, and their decisions.
- `stock_requests` / `stock_request_items` — staff requests for consumables.
- `stock_audits` / `stock_audit_items` — physical count sessions and counted quantities.

All of these tables exist.

Related but not owned: `expenses`, `expense_categories`, `budgets` ([`entities/finance.md`](../05-database/entities/finance.md)); `rooms` ([`entities/academics.md`](../05-database/entities/academics.md)); `staff` ([`entities/people.md`](../05-database/entities/people.md)).

## 16. API Requirements

Conventions per [`api-architecture.md`](../02-architecture/api-architecture.md).

**Built:**

- `GET/PATCH /api/v1/inventory/settings`
- `GET /api/v1/inventory/approver-roles` — with `inventory.setting.view`; `id` and `name` of the roles an approval tier accepts: live staff roles of the school or shared defaults that hold `inventory.purchase-order.approve`; ordering: `name`
- `GET/POST/PATCH /api/v1/suppliers`
- `GET/POST/PATCH /api/v1/asset-categories`
- `GET/POST/PATCH /api/v1/assets` — filters: `status`, `asset_category_id`, `campus_id`, `supplier_id`, `holder_staff_id`, `room_id`, `needs_details`, `search`
- `GET /api/v1/assets/{id}/photo` — a short-lived link to the photo
- `POST /api/v1/assets/{id}:assign` · `POST /api/v1/assets:bulk-assign` — one staff member or one room; up to 100 assets, all or none
- `GET /api/v1/asset-assignments` — filters: `asset_id`, `staff_id`, `room_id`, `assignee_type`, `status`, `overdue`, `search`
- `POST /api/v1/asset-assignments/{id}:return` — date and condition
- `POST /api/v1/assets:import` — 202 with a job; multipart `file` (UTF-8 CSV with any line ending, or XLSX), up to 1,000 rows and 5 MB
- `POST /api/v1/assets:print-labels` — `asset_ids`, 1 to 500; 202 with a job whose result is `{result_file_id, count, skipped}`
- `GET /api/v1/assets/label-jobs/{job_id}/file` — a short-lived link to the finished sheet, for the user who printed it; 404 for anyone else
- `POST /api/v1/assets/{id}:dispose` (outcome `disposed` or `lost`, with a reason) · `POST /api/v1/assets/{id}:recover` (with a reason)
- `GET/POST/PATCH /api/v1/asset-maintenance` — filters: `asset_id`, `status`, `maintenance_type`, `campus_id`, `supplier_id`, `next_due_before`, `search`
- `POST /api/v1/asset-maintenance/{id}:start` · `:complete` · `:cancel` — `:complete` takes no `Idempotency-Key`: it is accepted only from `in_progress`, so a repeat is refused and records no second expense
- `POST /api/v1/asset-maintenance/{id}:post-expense` — records the cost of completed work that has no live expense; safe to repeat
- `GET /api/v1/my-assets` — what the caller holds now, with the state of an open repair; ordering: `assigned_on`, `due_back_on`
- `POST /api/v1/my-assets/{asset_id}:report-fault` — `description`; 201 with the item, 404 for an asset the caller does not hold
- `GET/POST/PATCH /api/v1/stock-items` — filters: `below_reorder`, `asset_category_id`, `campus_id`, `status`, `search`
- `POST /api/v1/stock-items:import` — 202 with a job; the same file rules and result as `/assets:import`
- `POST /api/v1/stock-items/{id}:correct-opening-cost` — `unit_cost`; 200 with the item, 422 on `unit_cost` when it has no opening stock, other stock has moved, or the cost is the current one. Needs `inventory.stock-item.update`. Takes no `Idempotency-Key`: a repeat asks for the cost the item already has, so it is refused and posts nothing
- `GET/POST /api/v1/stock-movements` — immutable; `POST` takes `issue_out` and `return_in` only; filters: `stock_item_id`, `campus_id`, `movement_type`, `date__gte`, `date__lte` (the school's local dates), `search`
- `POST /api/v1/stock-movements:transfer` — `from_item_id`, `to_item_id`, `quantity`, `reason`; 201 with the `outgoing` and `incoming` movements
- `GET/POST /api/v1/stock-adjustments` — `stock_item_id`, `kind`, `quantity_delta` (signed), `reason`; filters: `status`, `kind`, `stock_item_id`, `campus_id`, `stock_audit_id`, `search`
- `POST /api/v1/stock-adjustments/{id}:approve` · `:reject` (with a `decision_note`) — accepted only while `pending`, so a repeat is refused with 422 and posts no second movement
- `GET /api/v1/stock-catalog` — active items at active campuses: the caller's own staff campus and those the scope of `inventory.stock-request.view` reaches; `id`, `name`, `unit`, `campus_id`, never a quantity or cost; filters: `campus_id`, `search` (name)
- `GET /api/v1/stock-catalog/campuses` — the active campuses a request of the caller's is accepted at, as `id` and `name`: their own staff campus and those the scope of `inventory.stock-request.create` reaches. Needs `inventory.stock-request.view`. Not paged. `GET /campuses` cannot serve this: it lists none for a role with `assigned` scope, such as a teacher
- `GET/POST /api/v1/stock-requests` — `campus_id`, `needed_by`, `purpose`, `items` (`[{item_id, quantity}]`); filters: `status`, `campus_id`, `mine` (`true` lists only the caller's own requests); ordering: `created_at`, `needed_by`
- `POST /api/v1/stock-requests/{id}:approve` · `:reject` (with a `decision_note`) · `:cancel` — a repeat is refused with 422
- `POST /api/v1/stock-requests/{id}:issue` — `updated_at` of the request as the user saw it, `items` (`[{item_id, quantity}]`); every line is issued or none is; 409 when the request changed since ([ADR-0051](../decisions/0051-stale-action-version-conflict.md))
- `GET/POST /api/v1/inventory-stock-audits` · `GET /api/v1/inventory-stock-audits/{id}` — `campus_id`, optional `asset_category_id`; each audit carries `item_count`, `counted_count` and `variance_count`; filters: `status`, `campus_id`; ordering: `started_at`, `closed_at`
- `GET /api/v1/inventory-stock-audits/{id}/items` — the count sheet by item name; `counted=false` lists what was not counted
- `PATCH /api/v1/inventory-stock-audits/{id}/items` — `items` (`[{stock_item_id, counted_quantity, note?}]`), all or none; a null `counted_quantity` clears the count; answers with the audit
- `POST /api/v1/inventory-stock-audits/{id}:close` · `:cancel` — a repeat is refused with 422

Both stock movement `POST` routes and `:issue` require an `Idempotency-Key` of up to 64 characters.
A repeat answers with the first result (201 for a movement, 200 for an issue) and posts nothing; the
same key with other values, or a key that any other movement of the school holds (another item, type
or route), answers 422 `idempotency_key_reused`.

- `GET /api/v1/purchase-orders` — without lines, with `line_count`; filters `status`, `supplier_id`, `campus_id`; `search` on the number and supplier name; `ordering` by `created_at`, `expected_date`, `total_amount` or `po_no`
- `POST /api/v1/purchase-orders` · `GET/PATCH /api/v1/purchase-orders/{id}` — a draft and its nested `lines` as one document (R12)
- `POST /api/v1/purchase-orders/{id}:submit` (`updated_at`) · `:order` (optional `order_date`) · `:cancel` (`cancel_reason`) — with `inventory.purchase-order.update`
- `POST /api/v1/purchase-orders/{id}:approve` (`updated_at`) · `:reject` (`updated_at`, `decision_note`) — with `inventory.purchase-order.approve`
- `POST /api/v1/purchase-orders/{id}:close` (`closed_short_reason`) — with `inventory.purchase-order.update`; this and the five actions above answer with the whole order
- `POST /api/v1/purchase-orders/{id}:receive` — with `inventory.purchase-order.receive`; `updated_at`, `received_on`, optional `delivery_note_no`, `lines` (`[{id, quantity}]`, the ids of order lines, at most 500 assets in total); answers with the receipt and its lines
- `GET /api/v1/purchase-orders/{id}/receipts` — the order's receipts with their lines, newest first
- `GET /api/v1/purchase-orders/{id}/match` — ordered, received and remaining per line, and the totals ordered, received, billed and received but not billed
- `GET /api/v1/purchase-orders/{id}/pdf` — the order for the supplier, as a PDF; only once it is approved
- `GET/POST /api/v1/purchase-invoices` · `GET/PATCH /api/v1/purchase-invoices/{id}` — writes with `inventory.purchase-order.update`; responses show finance's decision as `expense_status`
- `POST /api/v1/purchase-invoices/{id}:post-expense` — with `inventory.purchase-order.update`; safe to repeat
- `GET /api/v1/purchase-invoices/{id}/file` — a short-lived link to the supplier's bill
- `GET /api/v1/stock-items/{id}/purchase-history` — what was received of an item, newest first: date, supplier, quantity, unit price and order number; needs only `inventory.stock-item.view`

- `GET /api/v1/inventory/reports/{kind}` — with `inventory.report.view`; every kind takes `campus_id`. Also: `asset-register` takes `asset_category_id`, `status` and `holder_staff_id`; `stock-valuation` takes `as_of`; the other kinds (section 13) take `date_from` and `date_to`. A filter the kind does not take is refused with 400
- `POST /api/v1/inventory/reports/{kind}:export` — with `inventory.report.export`; the same filters and `format` (`csv`, `xlsx`, `pdf`); 202 with a job; optional `Idempotency-Key` of up to 64 characters: a key that was used before answers 409 and starts no job, a blank one counts as none
- `GET /api/v1/inventory/report-exports/{job_id}/file` — with `inventory.report.export`; a short-lived link to the finished file, for the user who asked for it; 404 for anyone else
- `GET /api/v1/inventory/insights/reorder` · `GET /api/v1/inventory/insights/maintenance` — with `inventory.insight.view`; the rows of section 14 for the caller's campuses, paged by `page` and `page_size`; both take `campus_id`

`:receive` requires an `Idempotency-Key` of up to 64 characters. A repeat answers 200 with the first
receipt and changes nothing, also after the order was completed or closed. The same key with another
order, date, delivery note or lines answers 422 `idempotency_key_reused`.

## 17. Integration Requirements

- **fees-finance** (internal): supplier invoices and maintenance costs are recorded through `record_module_expense` ([ADR-0046](../decisions/0046-module-expenses.md)); expense-category mapping.
- **Notification service** for alerts; **object storage** for photos/invoices; **WeasyPrint** for PO PDFs and labels; AI gateway for `AI-INV-*` per [`ai-architecture.md`](../02-architecture/ai-architecture.md).
- Barcode/QR scanners as keyboard-wedge input; no vendor EDI in v1 (future enhancement, scope §21).

## 18. Dependencies on Other Modules

| Module | Direction | What is shared |
| ------ | --------- | -------------- |
| fees-finance | writes/reads | submitted `expenses` through its service; `expense_categories` for the mapping |
| staff-management | reads, checks | `staff` as asset holders and requesters; a staff exit or delete is refused while they hold an asset |
| school-organization | reads | campuses, `rooms` as assignment targets |
| transport | serves | shared `suppliers`; vehicle spares as stock items |
| library | serves | shared `suppliers` for book vendors |
| communication | uses | all alerts/notifications |

## 19. Open Questions / Recommendations

- Financial depreciation schedules: category `depreciation_rate` is captured now; computation/ledger posting deferred to fees-finance phase 2 (recommendation).
- Valuation method for stock: **moving average cost** (decided); FIFO is not planned.
- Whether staff consumable requests need a lightweight approval before issue: decided: default no, and each school can turn it on (`stock_requests_need_approval`).
- Multi-store support is modeled as one stock row per item per campus plus a storage location (R3); formal store entities deferred until needed.

## 20. Implementation notes

Plan: [`2026-12-22-inventory-assets.md`](../superpowers/plans/2026-12-22-inventory-assets.md).

### Built

The app is `apps/api/apps/inventory_assets`, with one package per resource
([ADR-0010](../decisions/0010-backend-module-layout.md)). Every route needs the
`module.inventory` flag, which is off by default.

| Part | What it does |
| ---- | ------------ |
| Settings (`settings/`) | `GET/PATCH /inventory/settings` reads and writes `tenant_settings.inventory`: asset tag and PO number patterns, auto-approve limit, approval tiers, whether stock requests need approval, default expense category. A malformed stored value falls back to its default. Malformed approval tiers are the exception, and stored settings that are not an object count as such: the response flags them and orders above the auto-approve limit cannot be submitted until valid tiers are saved. A role named in a tier must hold `inventory.purchase-order.approve`; `GET /inventory/approver-roles` lists those roles from the same query the check uses |
| Suppliers (`suppliers/`) | Register with contact details, tags and an active/inactive status. No delete: a supplier is made inactive. `resolve_supplier` is how other modules accept a supplier id; a missing, foreign, deleted or inactive one gets the same 422. `supplier_summaries` names suppliers on existing rows, inactive ones included |
| Asset categories (`asset_categories/`) | Tree with an optional yearly depreciation rate (0–100). A category cannot sit under itself or its own subcategories |
| Assets (`assets/`) | Register of tagged items. A blank tag takes the next number of the school's pattern and skips tags already in use, so numbers can have gaps. Campus is required, must be active and within the caller's scope when chosen, and changes only while the asset is `in_store`; an asset at a campus that became inactive stays editable and can move out. Status and disposal fields are read-only; descriptive fields stay editable in every status, disposed and lost included. A supplier that became inactive stays on its assets but cannot be newly chosen. `needs_details=true` lists assets with no serial number that are neither disposed nor lost. `asset_summaries` names assets for other modules. No delete |
| Asset photo (`uploads.py`) | Purpose `inventory.asset-photo` (JPEG, PNG or WebP, up to 10 MB). It is module-gated: only `GET /assets/{id}/photo` serves it, with `inventory.asset.view` |
| Custody (`asset_assignments/`) | An `in_store` asset goes to one staff member who has not left, or to one active room on the asset's campus. Assignment and return dates are not in the future, by the school's local date. An assignment starts no earlier than the asset's latest return; the same day is allowed. A bulk assignment is all or none: a refusal over an asset's status, campus or latest return names its tag, and an asset that does not exist or is out of the caller's scope gets one message that names none. A return copies the condition to the asset and puts it back `in_store`, unless it is `under_maintenance`; the asset gets its own audit entry with the condition and status before and after. Assigning writes only the assignment's audit entry, because it can change the asset only from `in_store` to `assigned`. The asset list and detail show the holder. A staff exit that commits first refuses the assignment, and an assignment that commits first refuses the exit |
| Staff exit (`clearance.py`) | While a staff member holds an asset, one in repair included, `POST /staff/{id}:exit` is refused with 422 and `DELETE /staff/{id}` with 409. The message counts the assets and names up to five with their tags. It is registered through `staff_management/exit_hooks.py`, and does nothing while `module.inventory` is off. An asset held by a room does not count. An asset the leaver lost is returned first and then marked `lost`, because an assigned asset cannot be disposed |
| Disposal (`assets/disposal.py`) | An `in_store` asset becomes `disposed` or `lost`, and a lost one can be disposed. Both record the date, the user and the reason. An assigned asset, one `under_maintenance`, or one with a `scheduled` or `in_progress` maintenance record is refused. `disposed` is final. `:recover` puts a lost asset back `in_store` and clears those details; the audit entry keeps both reasons |
| Maintenance (`asset_maintenance/`) | A record goes `scheduled` → `in_progress` → `completed`, or is canceled before it is completed. `:start` puts the asset `under_maintenance`. When the work is completed or canceled the asset goes back to its holder (`assigned`) or `in_store`, unless another record keeps it out of service: one in progress, or a `scheduled` fault report. Canceling a `scheduled` fault report frees the asset too; canceling any other `scheduled` record leaves the asset as it is. A `scheduled` record does not stop an assignment. A disposed or lost asset takes no new record and none can be started on it. The asset of a record cannot be changed, and a canceled record cannot be edited. The completion date is the school's today unless given, never in the future, and the next due date is after it. The asset gets its own audit entry when its status changes |
| My items (`my_assets/`) | `GET /my-assets` lists the assets assigned to the caller's own staff record, whatever the role's scope; an asset held by a room is not listed, and a user without a staff record gets an empty list. It shows no cost, supplier or repair notes. `:report-fault` opens a `scheduled` repair with the reporter and the description, and puts the asset `under_maintenance` at once; the keeper then uses the usual maintenance actions. An open fault report or work in progress refuses a second report; another `scheduled` record does not. Keepers who can act at the asset's campus are notified |
| Maintenance cost (`asset_maintenance/expenses.py`) | Completing work with a cost records one submitted expense, in the supplier's name and on the campus the asset has when the expense is posted, which may be later than the completion. The cost is net of tax. The category is the record's, else the default in the settings; with neither, the completion is refused and nothing is saved. With fees and finance off, the work completes without an expense and `:post-expense` records it later. While the expense is live, the cost, tax, category, payment method, supplier and completion date cannot change. After finance rejects or reverses it, correct them and call `:post-expense` for a new one. Responses show finance's decision as `expense_status` |
| Finance link (`expenses.py`) | Shared by maintenance and supplier invoices: the source name, the category fallback, the check for a live expense and the renaming of finance's refusals. Both call `record_module_expense` in fees-finance and read `live_module_expense` to know whether what they sent can still change. The payment method may be left empty: finance's approver then chooses it on the expense ([ADR-0076](../decisions/0076-expense-payment-method-at-approval.md)) |
| Imports (`spreadsheet_imports.py`) | What the asset and the stock item import share: `queue_import` for the request and `RowImporter` for the job. Each row is saved on its own, so good rows stay when others fail; the job lists `{row, field, issue}`. Other columns are ignored. A category is a name, or `Parent / Child` when the name alone is ambiguous. A cell with a NUL character is refused on its own column, and the message does not repeat it. A campus out of the user's scope gets the same message as an unknown one. Each created record gets the same `create` audit entry as one made by hand; a refused row gets none |
| Asset import (`assets/import_assets.py`) | Needs `name`, `category` and `campus_code`; also reads `asset_tag`, `serial_no`, `condition`, `purchase_date`, `purchase_cost` and `warranty_expiry`. A status or a holder is ignored: every asset starts `in_store`. The first row with a tag wins, ignoring case. A blank tag is never given a tag that the file lists, not even one whose row was refused |
| Stock item import (`stock_items/import_stock_items.py`) | Needs `name`, `unit` and `campus_code`; also reads `sku`, `category`, `storage_location`, `reorder_level`, `opening_quantity` and `opening_unit_cost`. Creates items only: a SKU the campus already has is refused, and the first row with a SKU on a campus wins, ignoring case. Opening stock is posted as by the form, through `create_stock_item` |
| Labels (`assets/labels.py`) | A PDF with a QR code, the tag and the name for each asset. The QR code holds the tag only. An id that is unknown or out of the user's scope is skipped and counted, not named. The file's purpose `inventory.asset-labels` is module-gated, so the general files endpoints do not serve it |
| Daily notices (`daily_notices.py`) | Finds what is due, sends the digests of §12 and stamps each row with the date it told, in one transaction per notice. A notice that fails is logged, the school's others are still sent, and the sweep counts the school as failed. Maintenance due reads an asset's latest completed record of each type, so a repair without a next date does not cancel a service that has one. A later record of the same type without a next date does cancel it. It is not sent while the asset has an open record of any type. An asset due for two types is counted once in the digest. Schools with the module off are skipped, and a school that fails does not stop the others |
| Stock items (`stock_items/`) | One row per item per campus. Campus must be active and within the caller's scope when chosen. Opening quantity and unit cost are posted as an adjustment with the reason "Opening balance" and `is_opening` set. `:correct-opening-cost` posts that stock out at the wrong cost and in at the right one, with `is_opening` on both, so the average cost is exactly the new one and the ledger keeps the mistake. The marker, not the reason, decides whether a correction is still allowed. A valuation as of a day before the correction still shows the wrong cost. No delete: an item is made inactive. An inactive item takes no purchase or incoming transfer, but what it still holds can be issued, returned, adjusted, written off or transferred out |
| Stock movements (`stock_movements/`) | The ledger and its only writer ([ADR-0048](../decisions/0048-stock-ledger.md)). Other modules call `post_movement`, `issue_stock` or `transfer_stock` from `services.py`, or `record_posting` and `record_transfer` when they pass a `request_key`; the caller audits. An issue may name a staff member who has not left; a return may name one who has. A transfer needs the same SKU, ignoring case, and the same unit, and is refused for a blank SKU or an inactive destination item or campus. An item that is unknown, or out of the caller's scope, gets one message with 422. The reorder notice is sent when a movement takes the balance from above the level to it or below, and a notice that fails does not undo the movement. An opening movement sends none: a cost correction passes through a balance of zero, and nothing ran low. Known limit: a `return_in` needs no approval and is not capped by what was issued; the movement records who posted it |
| Stock adjustments (`stock_adjustments/`) | A request moves nothing, reserves no stock and does not check the balance; an item may have several pending, and may be inactive. Approval by another user posts one `adjustment` or `write_off` movement, whose `reference` is the request's id. When the stock is too low by then, the approval is refused with 422 and the request stays pending. A new request locks its item, so the item's unit cannot change meanwhile. Decisions lock the request, then its item. Other modules call `request_adjustment` from `services.py`; the caller checks scope and audits |
| Stock requests (`stock_requests/`) | A request reserves no stock. The approval setting is read when an issue is attempted, not when the request was made: turning it off lets the store issue what was waiting, and an approved request stays issuable when it is turned on. An approver can decide a `submitted` request whatever the setting. With approval off, a keeper cannot decline a request; only an approver or the requester can close it. A partly issued request that nobody will complete stays open. A new request locks the requester's staff row, then its items by id, so no item's unit changes meanwhile. An issue locks the requester's staff row, the request, then its items by id, and posts one `issue_out` movement per line whose `reference` is the request's id. A repeated `Idempotency-Key` is answered before the version and the status are checked, and writes no audit entry and no notice. The version stops a second keeper from recording one handover again under another key while the request still has room for it. Low stock is the ledger's refusal, named by line. Nothing can be issued to a requester who left the school. The requester comes from the caller's account, so a user without a staff record gets 422. The catalog and a new request share one campus rule, `request_campuses` in `services.py`; the catalog also hides items of an inactive campus, where a request is refused. Reading uses `own_or_wider_scope` in `core/rbac/permissions.py` |
| Stock audits (`stock_audits/`) | Starting writes one line per item on the campus that is active or still holds stock; an item created later is not on the sheet. A count is compared with the balance of the moment it is **entered**, so enter each count straight after counting: stock moved between the two looks like a difference. The expected quantity shows only once an item is counted. Sending the same count again keeps the balance it was compared with; to count an item afresh, clear it first. Closing changes no balance: it requests one adjustment per difference, for counted minus expected, and another user approves each one. Items that were not counted get none, and are never taken as zero. An item with a pending adjustment has to have it decided before it is counted, because that request may explain the shortage already; one requested after the count is a separate request. **Approving both can remove one loss twice:** with 10 on record and 8 counted, someone also requests -2 for the same loss before the audit closes; approving that and the audit's own -2 leaves 6. Check an item's other pending adjustments before approving. An item deleted since the audit started cannot be given a new count. Canceling keeps the counts and requests nothing. Locks run audit, then items by id |
| Purchase orders (`purchase_orders/`) | Drafts are in `services/drafts.py`, the steps from submission to placing or canceling in `services/approval.py`, receiving and closing short in `services/receiving.py`, the match in `services/billing.py`, the PDF in `document.py`; there is no delete. A new order takes the next number of the school's `po_no_pattern` after every check has passed, and skips numbers in use, deleted orders included. An edit locks the order and reads its status again. The audit entry of an edit holds only what changed, with the old and new lines when those did; an edit that changes nothing writes no row and no entry. Receiving sets `assets.purchase_order` and `stock_movements.purchase_order_item`, and both responses show them |
| Reports (`reports/`) | One builder per report; `services.py` maps each kind to its builder and sums the totals, `filters.py` turns local days into moments. `GET` and the export job (`tasks.py`) call the same `build_report_rows`, so a file holds what the screen shows. The last-movement lookup in `measures.py` serves the valuation and the audit variance; `with_billing` in `purchase_orders/services/billing.py` is the one definition of received but not billed, for the match and the report. `job_files.py` finds a finished job's file for its requester, for reports and asset labels. Each report runs a fixed number of queries; only the merging of overlapping repairs is done in Python |
| Insights (`insights/`) | `reorder.py` and `maintenance.py` add the figures of section 14 as annotations, so rows are ordered and paged in the database and a page takes a fixed number of queries. Movements and order lines are summed in a subquery each, because joining both would multiply the sums. That subquery is `per_row` in the root `expressions.py`, which the order billing uses too. Net use and completed maintenance come from the reports' own definitions. `detector_enabled` in `features.py` checks the gateway flag and the insight's own |

`numbering.py` allocates asset tags and purchase order numbers. `references.py` resolves the
campus and category ids that assets and stock items accept.

### Amendments to the original specification

These rulings were agreed with the plan, and the sections above already reflect them. They hold
today with one exception: the library half of R8, because `book_copies.supplier_id` is not built
([`deferred-work.md`](../deferred-work.md)). R2 and R13 name what is deferred.

| # | Ruling | Reason |
| - | ------ | ------ |
| R1 | One submitted finance expense per supplier invoice, recorded by the store keeper; nothing is posted on receipt. A PO may have several invoices, from its first receipt on, and shows "received, not billed" | Finance approves the billed amount with the bill attached |
| R2 | Reading invoices by OCR (`AI-INV-02`) is deferred | The AI gateway accepts text only |
| R3 | One stock row per item per campus, with campus required. SKU is unique per tenant and campus. A transfer needs the same SKU and unit at both campuses | Balances and reorder levels belong to a campus |
| R4 | PO approval is one step: an auto-approve limit (default 0) plus amount tiers that name the roles allowed to decide | Covers the thresholds without a chain of approvals |
| R5 | Eight extra tables: adjustments, requests and audits for stock, receipts and invoices for purchasing | Each holds a state the original nine tables could not |
| R6 | A PO carries `expense_category_id`, not `budget_id` | Budget variance is computed from posted ledger entries |
| R7 | `campus_id` is required on a PO | Received stock needs a campus |
| R8 | `/suppliers` needs `module.inventory`. Library and transport treat the supplier as optional and hide the field when the module is off | A school may use either module without inventory |
| R9 | Received assets are created `in_store` with a blank serial number and a "needs details" filter | A separate draft status would add nothing |
| R10 | PO status `closed_short`, with a reason | An order that will never be completed must be closable |
| R11 | Opening quantity and unit cost are entered with a new stock item, by form or import, without approval, and audited. The cost can be corrected until other stock moves | A school starts with stock on its shelves |
| R12 | PO lines are nested in the PO body | An order is edited as one document |
| R13 | Deferred: printed handover and receipt slips, more than one document per asset, outgoing webhooks, the academic calendar in `AI-INV-01` | Not needed for the first release |

### Purchase order approval

- **Tier.** Submission copies the first tier whose `up_to` covers the total onto the order. Later
  settings changes do not touch it. With no tiers set, `approval_tier` stays null and anyone with the
  approve key at the campus decides.
- **Who approves.** The same role assignment must be to one of the tier's roles, carry the approve
  key and reach the order's campus. A tier role at one campus and the key at another do not add up.
- **Who rejects.** Anyone with the approve key at the campus, also without a tier role. An order whose
  tier can no longer be used, for example because its role was deleted, is rejected and submitted
  again.
- **After a rejection** the order is a draft without a submission or tier. The note stays until the
  next submission. The copied item names and units are cleared, so the draft shows today's, and the
  next submission copies them again.
- **Items at submission.** Submitting locks the order, then its stock items by id, before it checks and
  copies them. A unit change at the same moment is either copied or refused.
- **Placing** sets `order_date` to the day given, or to today in the school's time zone.
- **Version.** Every edit, action and receipt gives the order a new `updated_at`. `assert_version`
  (`versions.py`) compares it with the one sent as soon as the order is locked, before any other rule.
  So nobody approves an order that was rejected, changed and submitted again behind an open page.
- **Notices** hold the number, supplier, total and status, never a staff name or the note. A failed
  notice does not undo the action. Placing and canceling send none.
- The database refuses a status whose submission, approval, order date or reason is missing, and an
  approval by the creator or submitter.

### Purchase order receiving

- **Stock lines** post one `purchase_in` movement each, at the line's unit price without tax, whose
  `reference` is the receipt's id.
- **Asset lines** create one asset per unit, `in_store` in new condition, with the next tag and a blank
  serial number. It takes the line's category and unit price, the order's supplier and campus, and
  `received_on` as its purchase date. Its name is the line's description, cut to 150 characters.
  One receipt registers at most 500 assets (`MAX_RECEIPT_ASSETS`), because it does so in one request.
- **Deactivated since the order.** An inactive supplier or a deleted asset category does not stop
  receiving, because the goods have arrived. An inactive stock item does, as for any purchase:
  activate it first.
- **Status.** The order is `received` once every line is complete, else `partially_received`.
- **Audit.** `receive` and `close` are recorded on the order with what changed, and each new asset has
  its own entry, all written in one insert (`record_audits`). A repeated request writes none.
- **Locks** run order, stock items by id, then the tag counter. The key is looked up after the order is
  locked and before its version and status are checked, so a retry with the old `updated_at` still gets
  its first answer. A second page with a new key and that version gets 409.
- The database refuses any change to a receipt or its lines.

### Supplier invoices, match and PDF

- **Expense.** With fees and finance on, recording an invoice (`purchase_invoices/`) also records one
  submitted expense, with the order's campus, the supplier's name and the bill as its receipt. When
  finance refuses it, nothing is saved. With finance off the invoice is saved alone, and
  `:post-expense` records the expense later.
- **An excess reaches finance.** The accountant cannot open the invoice or `/match`. So when the
  order's invoices exceed the received goods, the expense's description starts with the excess, net
  of tax, and the `variance_note`: finance's list cuts a long description.
- **Corrections.** While the expense is live, nothing on the invoice can change. After finance rejects or
  reverses it, correct the invoice and call `:post-expense` for a new one; an edit never records one.
- **Billing is a total only.** An invoice bills an order, not its lines, so `/match` compares quantities
  per line and money per order. All its amounts are net; the billed tax is shown apart.
- **A rejected invoice still counts as billed**, in the match and in the variance check, because the
  supplier has still sent it.
- **File.** The purpose `inventory.invoice` is module-gated. A keeper opens the bill with
  `GET /purchase-invoices/{id}/file`, finance with `GET /expenses/{id}/receipt`.
- **Locks** run order, then invoice, so two invoices recorded at once are both counted.
- **PDF.** Orders print from `approved` on, `canceled` excluded. The order's notes are not printed.
- **Audit.** Recording and each real change of an invoice get an entry, and so does `:post-expense` when
  it recorded an expense.

### Dashboard screens

The screens are in `apps/dashboard/src/features/inventory`, and their API calls in
`apps/dashboard/src/services/modules/inventory`. `inventory-sections.ts` is the one list behind the
tabs, the landing page and the sidebar. Each section needs its view key; a user who can open none
gets no sidebar entry. The sidebar does not read the module flag: with the module off, a screen
shows the API's refusal.

| Route | Screen |
| ----- | ------ |
| `/inventory/assets` | The register: server paged, sorted and searched, with status, category, campus, supplier, holder and "needs details" filters kept in the URL. Add, edit, assign, import, bulk assign and print labels |
| `/inventory/assets/[id]` | One asset: its facts, purchase, custody history and repairs, and its actions |
| `/inventory/maintenance` | The maintenance records: server paged, sorted and searched, with status, type, campus, supplier, asset and "next due before" filters kept in the URL. Schedule maintenance |
| `/inventory/maintenance/[id]` | One record: the work, the reported fault, the cost and what finance did with it, and its actions |
| `/inventory/stock` | Stock items: server paged, sorted and searched, with status, category, campus and "Low stock" filters kept in the URL. Add with opening stock, import, and edit |
| `/inventory/stock/[id]` | One stock item: its balance and average cost, the movement ledger and the purchase history. Edit, deactivate, reactivate, correct the opening cost, issue, return and transfer |
| `/inventory/suppliers` | Server-paged list with search, status and tag filters kept in the URL. Add, edit, deactivate and reactivate; no delete |
| `/inventory/purchase-orders` | Server-paged list with search, status, supplier and campus filters kept in the URL. A new draft opens on its own page |
| `/inventory/purchase-orders/approvals` | Orders waiting for approval, for holders of the approve key |
| `/inventory/purchase-orders/[id]` | One order: lines, totals, its next step, deliveries, supplier invoices, and ordered against received against billed |
| `/inventory/categories` | The category tree. Add, add under, rename, move and set the yearly rate. The parent picker leaves out the category and everything under it |
| `/inventory/requests` | Everyone's stock requests in the user's reach, with status and campus filters. Approve, reject with a note, and issue all or part of what is owed |
| `/inventory/adjustments` | Adjustments, write-offs and stock count differences, by item and campus. Ask for one, review it with its resulting balance, approve or reject |
| `/inventory/stock-counts` | Stock counts by campus with their progress. Start one for a campus, or for one category there |
| `/inventory/stock-counts/[id]` | The count sheet: enter counts, save, close or cancel, and open the adjustments it asked for |
| `/inventory/reports` | The seven reports of section 13, one at a time. The report, its filters and the page are kept in the URL. Shows the server's totals, and exports to CSV, XLSX or PDF |
| `/inventory/insights` | The two lists of section 14: stock to reorder, and assets to consider replacing. Each row shows the figures behind it. They only advise and create no order |
| `/inventory/settings` | Number patterns, auto-approve limit, approval tiers, stock request approval, default expense category |
| `/inventory/my-items` | What the signed-in staff member holds, and "Report a fault" |
| `/inventory/my-requests` | The user's own stock requests. Ask for items by name and unit, and cancel before the first issue. With "My items", the sections a teacher has |

- **Asset actions** show only to their key and only from a status that allows them. Assign needs
  `in_store`. Return needs an active assignment, so an asset under repair can still be returned.
  Dispose needs `in_store` or `lost`, mark as lost needs `in_store`, recover needs `lost`. The API's
  refusal shows in the dialog.
- **The ticked assets** stay ticked across pages and sorts, with their count shown. A new search or
  filter clears them, so an action never reaches an asset that is no longer in the list. Up to 100
  are assigned at once, and up to 500 labels are printed.
- **A bulk assignment that is refused** assigns none, names the asset by its tag and keeps the
  selection. Assets on two campuses can go to a staff member but not to a room.
- **Rooms** are listed with their code first, because two rooms of a campus can share a name.
- **Custody dates** start at today in the school's time zone (`GET /school-settings`), and a later
  date is refused. While that date is unknown the field starts blank and the API alone checks it.
- **The asset form** follows a refetch while it is untouched. Once touched it keeps what was typed,
  and saving sends only what the user changed. The campus is locked unless the asset is in store.
- **Import**, of assets and of stock items, lists what goes in each column, then the created count and each refused row with its
  line, field and issue. Rows already created stay, and the dialog says so.
- **A stock request** shows item names and units, never what is in stock or what it costs. Its
  campuses come from `GET /stock-catalog/campuses`. One campus is chosen already; with none, the form
  says whom to ask. "My requests" always sends `mine=true`, as the list returns more to a fulfiller
  or an approver.
- **Issuing a request** reads what is still owed each time the dialog opens. It is sent and retried
  as every stock move is (see "A stock move under way").
- **An adjustment** takes a positive amount and a direction. The requester sees it without Approve
  and Reject. The review reads the balance again and adds up the other pending adjustments to the
  same item. If that read fails it shows no balance. The stock item page opens the same form.
- **The count sheet** hides the expected quantity until a count is stored. Counts are saved in
  batches of 200, and those not stored stay on the sheet. Closing waits until every count is saved,
  reads the count again and says how many items were not counted.
- **Two people on one count.** A save reads the sheet first. A count stored since the user typed
  theirs is not replaced: the user keeps their own or takes the stored one. The screen says only that
  a different count is stored, as it may be the user's own after a lost save. If someone
  else ends the count, the unsaved counts stay in view as a list.
- **Unsaved counts** are also kept in `sessionStorage`, per count and user, and put back with a note
  when the sheet opens again, as the browser's Back button cannot be held. They go once saved, when
  the count ends, on sign-out and with the tab. A link and a reload ask first.
- **Maintenance actions** show only to `inventory.maintenance.update` and only from a status that
  allows them: start from `scheduled`, complete from `in_progress`, cancel from either, post expense
  from `completed` with a cost and no live expense. A canceled record cannot be edited. The asset's
  page links to its records and offers "Schedule maintenance", unless the asset is lost or disposed.
- **Completing** asks for the day it was done (today in the school's time zone, not later), the next
  due date (after it) and the cost. A category is required when the cost is above zero and the
  settings have no default. The screen checks that only when the user can read finance's categories;
  otherwise it says which category is used, and the API's refusal shows in the dialog.
- **The cost in finance** shows as text with what it means: waiting for finance, approved, paid,
  rejected or reversed. While finance has it, the cost fields, the supplier and the day it was done
  are read-only. After a rejection or reversal they can be changed and sent again.
- **With fees and finance off** the work still completes. The screen says the cost was kept and can be
  sent later with "Post expense".
- **Low stock** is an item at or below its reorder level, marked with a text badge in the list and on
  its page. The list filter uses the same rule.
- **The balance and the average cost** are read-only everywhere. Opening stock is entered only on a new
  item, by form or import, and posts as its first movement. "Correct opening cost" shows only while the
  newest movement in the ledger is an opening one, so it also needs `inventory.stock-movement.view`.
  The campus never changes, and a used unit is refused by the
  API, which the form shows under the unit.
- **Issue and transfer** are offered while there is stock, and refuse more than the balance shown.
  They and the return read the balance as they open, and send nothing until that read is in. A refusal
  by the API re-reads it.
- **A stock move under way** (issue, return, transfer, or the issue of a request) cannot be edited or
  closed. One `Idempotency-Key` covers one attempt. After a lost answer (network error or 5xx) the
  form stays locked as it was sent, says that the stock may already have moved, and offers "Try
  again", which sends the same request with the same key: the stock moves once. While the browser is
  offline a send ends the same way at once; it never waits to go out later. The user can also
  close it. That re-reads the balance and the ledger, and the next open waits for its own read. If the
  read fails, the page and the dialog say so.
- **Issuing a request** sends the version (`updated_at`) of the request that the dialog showed. When
  someone else changed the request since, nothing is issued. The dialog stays open with the
  quantities as typed, reads the request again, and offers Issue once what is still owed is up to
  date. If the request can no longer be issued, it says so and offers only Cancel. "Try again" after a lost answer sends the version of the first send.
- **A new stock item, asset or maintenance record whose answer was lost** may already exist. The form
  says so and the lists are read again, as adding one has no `Idempotency-Key`.
- **A transfer** goes to an active item with the same SKU and unit on another active campus. The dialog
  offers only those the user can see, and says why when there is none or the item has no SKU.
- **A campus filter from a link** stays visible and can be cleared, even when the user cannot see that
  campus or the campus list. This covers requests, adjustments and stock counts.
- **The stock ledger** needs `inventory.stock-movement.view`; without it the item page leaves it out.
  A reference that is a record's id is never shown: an issue says "Stock request", a purchase says
  "Delivery", and an adjustment or write-off shows none.
- **My items** shows the tag, the name, the two dates and "In repair" while a repair is open. A fault
  can be reported on an item with no open repair. It shows no cost, supplier or keeper.
- **A reported fault** shows its description but not who reported it: the API gives only an id.
- **A list the user cannot read** (staff, rooms, suppliers) is replaced by a sentence. If the form
  needs a choice from that list, Save stays off.
- **After a refused action** the screen reads the record again, so it offers only what the record now
  allows. The refusal stays in the open dialog.
- **Edits send only what changed.** The settings form compares with the values it started from, so
  it does not undo another user's change to a different setting. The approval tiers are saved as one
  list. If the screen reads tiers that another user changed during an edit, it says so and holds
  Save until the new tiers are loaded. The other edits are kept.
- **Approval tiers.** The last tier has no limit input. Only roles from `GET
  /inventory/approver-roles` are offered. A stored role no longer in that list shows as "Unavailable
  role" and can be removed.
- **Malformed tiers** show a warning. Saving another setting leaves them alone. Replacing them with no
  tiers takes a separate checkbox, because then anyone who may approve orders can approve any total.
- **Default expense category** needs `fees.expense.view` and the finance module. Without either, a
  sentence replaces the picker and the stored value is kept.
- **Whole lists.** The tree, the role list and the supplier and category lists load every page, up to
  2,000 rows, and say so when they stop there. The asset, staff and stock item pickers show 10 matches and say
  when there may be more.
- **Order totals** in the form are worked out in hundredths for display and are not sent. An edit
  sends `lines` only when they changed. Changing the campus asks before it removes the stock lines.
- **A stock line's item** is found by searching the active stock items of the order's campus. An item
  on another line of the order is not offered.
- **Marking an order as ordered** asks for the order date, today by default. A later date is refused,
  and the date cannot be changed afterwards.
- **Order lines are saved as one list.** If the form reads lines or a campus that another user changed
  during an edit, it says so and holds Save until they are loaded. The other edits are kept. A change
  the page has not read yet is still replaced, because the API has no version check on a draft.
- **Order actions** show only to their key and from a status that allows them. Approve and reject are
  hidden from whoever wrote or submitted the order. When nobody can approve, the refusal is shown in
  full with a pointer to the approval settings.
- **Submitting, approving and rejecting** send the version (`updated_at`) of the order that the dialog
  showed when it opened; a refetch behind the dialog does not replace it. When someone else changed
  the order since, nothing happens. The dialog stays open with any note, reads the order again, shows
  the new total, and waits for the user to confirm again. If the order is at another step by then, it
  says so and offers only Cancel.
- **Receiving** starts each line at what is still owed. A retry after a lost answer reuses the
  `Idempotency-Key`. An edited or reopened form can be sent only once the order was read again. A
  delivery sent while offline counts as a lost answer at once. The form also sends the version of the
  order its quantities come from. When someone else received on the order since, the delivery is
  refused: the quantities stay as typed, and Receive returns once the order was read again, unless the order
  takes no more deliveries by then. So a
  delivery sent before cannot be recorded a second time by one typed over the older order. When the
  form says that an own earlier delivery is now recorded, it takes the version of that one read; a
  later change by someone else is refused again.
- **Supplier invoices** cannot change while finance holds a live expense; Edit then only shows the
  invoice. A raised amount is sent together with the variance note, even when the note is unchanged.
  The note field shows once the bills pass the received value or the server asks for it. After a
  rejection or a reversal the invoice is corrected, saved, then sent to finance as its own step.
  A correction can be saved without an expense category; only recording and sending need one.
- **An invoice whose answer was lost** is looked for among the order's invoices before it is sent
  again, because its route takes no `Idempotency-Key`. A new order draft takes none either: the form
  points to the list instead.
- **Links between the screens.** A stock item's purchase history links to the order, and the reorder
  insight to the stock item, each for a viewer who may open it.
- **Report filters.** Each report offers only the filters it takes, and changing the report clears the
  others. Dates that end before they start are not sent.
- **A report over the row limit** is replaced by a message with the limit, which offers the export, or
  tells a user without the export key to narrow the report.
- **Exports** follow the filters on screen and need `inventory.report.export`. A second click joins the
  request in flight, and a retry after a lost answer keeps its `Idempotency-Key`. A failed job shows a
  fixed message. An export keeps running when the report or its filters change.
- **Insights that are off.** The API does not tell the dashboard which `ai.*` flags are on. A 403
  `module_disabled` hides that list; with both off the page says insights are turned off.
- **Live journey.** `e2e/tests/live/inventory-purchase-to-stock.spec.ts` takes an order from draft to a
  part receipt and its bill on the real stack: the author may not approve it, a repeated receipt posts
  once, the balance, the finance expense and the stock valuation agree, and another school gets 404. It
  runs nightly and on manual dispatch, not on pull requests.

### Pull requests

| PR | Content | State |
| -- | ------- | ----- |
| A | App, settings, suppliers, asset categories, finance service | Merged (#231) |
| B | Asset register, custody, disposal | Merged (#245) |
| C | Maintenance, my items, fault reports, import, labels, daily notices | Merged (#246) |
| D | Stock items, movements, adjustments, requests, audits | Merged (#247) |
| E | Purchase orders, receipts, invoices | Merged (#248) |
| F | Reports and insights | Merged (#249) |
| G | Dashboard: asset register, maintenance, my items, suppliers, asset categories, settings | Merged (#252) |
| H | Dashboard: stock items and movements, stock requests, adjustments, stock counts | Merged (#257) |
| I | Dashboard: purchase orders, invoices, reports and insights; the live purchase journey | Merged (#259) |
| J | Staff exit check on held assets | Merged (#268) |

What is left out on purpose is in [`deferred-work.md`](../deferred-work.md), "Inventory & assets".
