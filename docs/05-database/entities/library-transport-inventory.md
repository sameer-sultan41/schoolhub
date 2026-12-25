# Entities: Library, Transport, Inventory & Assets

> **Agent Context** — Load this block first.
> **Summary:** Column-level specs for three modules' tables — library (`book_*`, `library_*`), transport (`vehicles`, `drivers`, `routes`, `route_stops`, `student_transport_assignments`, `vehicle_maintenance`), and inventory/assets (`suppliers`, `asset_*`, `stock_*`, `purchase_order*`). All tables are tenant-owned and carry the implicit standard columns (id UUID PK, tenant_id FK, created_at/updated_at, created_by/updated_by, deleted_at) per [`../database-architecture.md`](../../02-architecture/database-architecture.md); only exceptions are stated. Monetary columns are `numeric(12,2)` in the tenant's configured currency — no currency assumed.
> **Co-load with:** `../../03-modules/library.md` · `../../03-modules/transport.md` · `../../03-modules/inventory-assets.md` · `people.md` (students, staff) · `academics.md` (campuses, rooms, academic_sessions) · `finance.md` (fines, expenses, budgets)

## Library

In `book_categories`, `book_titles` and `book_copies`, unset text is `''`, never NULL.

### book_categories

Hierarchical category tree for the catalog (also classifies stock via `asset_categories` — distinct tree).

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| name | varchar(100) | NO | — | UNIQUE `(tenant_id, parent_id, name)` on live rows |
| parent_id | uuid | YES | — | FK → `book_categories.id` (self-referencing) |
| description | text | NO | `''` | |

Indexes: UNIQUE `(tenant_id, parent_id, name) NULLS NOT DISTINCT WHERE deleted_at IS NULL`, so two top-level categories cannot share a name.
Relationships: self 1:N (parent/children); 1:N `book_titles`.

### book_titles

Bibliographic works — one row per title/edition; physical stock lives in `book_copies`.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| title | varchar(255) | NO | — | |
| subtitle | varchar(255) | NO | `''` | |
| authors | varchar(255) | NO | — | Comma-separated author names; normalized `authors` table deferred (module doc §19) |
| isbn | varchar(20) | NO | `''` | UNIQUE `(tenant_id, isbn)` on live rows where not empty; stored without hyphens or spaces, check digit validated |
| publisher | varchar(150) | NO | `''` | |
| edition | varchar(50) | NO | `''` | |
| publication_year | smallint | YES | — | 1 to next year |
| language | varchar(50) | NO | `''` | |
| book_category_id | uuid | YES | — | FK → `book_categories.id` |
| cover_file_id | uuid | YES | — | FK → `files.id` |
| description | text | NO | `''` | |
| total_copies | integer | NO | `0` | Denormalized; copies that are not `lost` or `withdrawn`. Written only by the `recount_title` service |
| available_copies | integer | NO | `0` | Denormalized; copies whose `book_copies.status` is `available`. Written only by the `recount_title` service |
| merged_into_id | uuid | YES | — | FK → `book_titles.id`; the title a merge moved this one's copies to. Set only on titles a merge deleted, and moved on when that title is itself merged. Not in the API; the import reads it |
| title_upper | text | NO | generated | `upper(title)`, stored. The import matches titles by it, because row-level security keeps PostgreSQL from using an index on `upper(title)` itself. Created by SQL in a migration, so it is not on the Django model or in the API |

Indexes: partial UNIQUE `(tenant_id, isbn)`; GIN full-text on `to_tsvector('simple', …)` over title, subtitle and authors; `(tenant_id, book_category_id)`; `(tenant_id, title_upper)`.
Relationships: N:1 `book_categories`; 1:N `book_copies`; N:1 `files` (cover); N:1 `book_titles` (merged into).

### book_copies

Physical, accession-numbered items of a title.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| book_title_id | uuid | NO | — | FK → `book_titles.id` |
| accession_no | varchar(50) | NO | — | UNIQUE `(tenant_id, upper(accession_no))`, deleted rows included: a number is never reused |
| barcode | varchar(100) | NO | `''` | UNIQUE `(tenant_id, upper(barcode))` on live rows where not empty |
| campus_id | uuid | YES | — | FK → `campuses.id`; null means every campus shares the copy |
| shelf_location | varchar(100) | NO | `''` | |
| supplier_id | uuid | YES | — | FK → `suppliers.id`. Not created yet: `suppliers` does not exist ([deferred-work.md](../../deferred-work.md)) |
| purchase_date | date | YES | — | |
| purchase_price | numeric(12,2) | YES | — | Basis for lost-book replacement fines |
| condition | varchar(10) | NO | `'good'` | Enum: `new`, `good`, `fair`, `damaged` |
| status | varchar(10) | NO | `'available'` | Enum: `available`, `issued`, `reserved`, `lost`, `damaged`, `withdrawn` |

Indexes: UNIQUE `(tenant_id, upper(accession_no))`; partial UNIQUE `(tenant_id, upper(barcode))`; `(tenant_id, book_title_id, status)`.
Relationships: N:1 `book_titles`; N:1 `campuses`; N:1 `suppliers`; 1:N `book_issues`.

### library_members

Membership and quota state for borrowers (students and staff).

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| user_id | uuid | YES | null | FK → `users.id`; UNIQUE `(tenant_id, user_id)` where not null; null for students without portal accounts (student_id set instead) |
| member_type | varchar(10) | NO | — | Enum: `student`, `staff` |
| student_id | uuid | YES | null | FK → `students.id`; required when member_type = `student`; CHECK: exactly one of user_id/student_id populated per type |
| member_no | varchar(50) | NO | — | Unique per tenant without regard to case; printed on card |
| max_books | smallint | NO | — | Defaulted from tenant library policy at creation |
| max_loan_days | smallint | NO | — | Defaulted from tenant library policy |
| status | varchar(10) | NO | `'active'` | Enum: `active`, `suspended`, `closed`; auto-suspended on student withdrawal/transfer |
| joined_on | date | NO | — | |

Indexes: UNIQUE `(tenant_id, user_id)` where user_id not null; UNIQUE `(tenant_id, student_id)` where student_id not null; UNIQUE `(tenant_id, upper(member_no))`.
Relationships: N:1 `users`, `students`; 1:N `book_issues`; 1:N `library_fines`.

### book_issues

Circulation transactions: issue → renew → return lifecycle per copy.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| book_copy_id | uuid | NO | — | FK → `book_copies.id`; partial UNIQUE on open rows (`status IN ('issued','overdue')`) |
| library_member_id | uuid | NO | — | FK → `library_members.id` |
| issued_on | date | NO | — | |
| due_on | date | NO | — | `issued_on + member.max_loan_days`; librarian override audited; a renewal sets today + `max_loan_days` |
| returned_on | date | YES | — | |
| renewals_count | smallint | NO | `0` | Capped by tenant policy |
| status | varchar(10) | NO | `'issued'` | Enum: `issued`, `overdue`, `returned`, `lost`. The API derives `overdue` from `due_on`, so an open row past its date reads `overdue` while still stored as `issued`. The nightly job stores `overdue`; a renewal stores `issued` again |
| condition_on_return | varchar(10) | NO | `''` | Enum: `good`, `fair`, `damaged`; `''` until returned |
| last_notified_on | date | YES | — | School-local day of the last due reminder or overdue notice, so a second run on the same day sends no second reminder |

Indexes: partial UNIQUE `(tenant_id, book_copy_id) WHERE status IN ('issued','overdue')`; `(tenant_id, library_member_id, status)`; `(tenant_id, due_on) WHERE returned_on IS NULL`.
Relationships: N:1 `book_copies`; N:1 `library_members`; 1:N `library_fines`.

### library_fines

Fines assessed by the library; collection happens in fees-finance after posting.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| book_issue_id | uuid | NO | — | FK → `book_issues.id` |
| library_member_id | uuid | NO | — | FK → `library_members.id` (denormalized for member statements) |
| fine_type | varchar(10) | NO | — | Enum: `overdue`, `lost`, `damage` |
| amount | numeric(12,2) | NO | — | CHECK ≥ 0. Overdue: per-day rate × days (capped). Lost: the copy's purchase price, or 0. Damage: 0 until priced |
| status | varchar(10) | NO | `'pending'` | Enum: `pending`, `posted`, `waived`. `paid` is computed from finance, never stored ([ADR-0045](../../decisions/0045-library-fines-and-clearance.md)) |
| assessed_by | uuid | YES | — | FK → `users.id`; the last person who set the amount, null when the system did |
| posted_fine_id | uuid | YES | — | FK → `fines.id` ([`finance.md`](finance.md)); set on posting, idempotent |
| waived_by | uuid | YES | — | FK → `users.id`; must differ from `assessed_by` |
| waived_reason | text | NO | `''` | Required when waived |

Indexes: `(tenant_id, library_member_id, status)`; on live rows, UNIQUE `(tenant_id, book_issue_id, fine_type)` and UNIQUE `(tenant_id, posted_fine_id)` where not null.
Relationships: N:1 `book_issues`; N:1 `library_members`; 1:1 finance `fines` once posted.

### library_stock_audits

One shelf check. A NULL `campus_id` means every campus and a NULL `book_category_id` every category.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| campus_id | uuid | YES | — | FK → `campuses.id` |
| book_category_id | uuid | YES | — | FK → `book_categories.id`; its subcategories are included |
| status | varchar(10) | NO | `'open'` | Enum: `open`, `closed` |
| started_at | timestamptz | NO | — | |
| started_by_id | uuid | NO | — | FK → `users.id` |
| closed_at | timestamptz | YES | — | CHECK: set exactly when `status` is `closed` |
| closed_by_id | uuid | YES | — | FK → `users.id` |
| summary | jsonb | NO | `{}` | Written at close: counts `expected`, `scanned`, `missing`, `unexpected`, `on_loan`, `marked_lost`, `marked_withdrawn` |
| findings | jsonb | NO | `{}` | Written at close: the copy ids under `missing`, `unexpected` and `on_loan`. The API does not return it; `/differences` reads it |

Indexes: partial UNIQUE `(tenant_id, campus_id, book_category_id)` with `NULLS NOT DISTINCT` on live rows `WHERE status = 'open'`.
Relationships: N:1 `campuses`; N:1 `book_categories`; 1:N `library_stock_audit_scans`.

`findings` is a JSON column and not a row per copy because the lists are written once and only ever read whole or by kind. Rows would also need a foreign-key lock on every missing copy at close, which could deadlock with loans and with another audit closing.

### library_stock_audit_scans

A copy found on the shelf during an audit. Rows are only added.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| stock_audit_id | uuid | NO | — | FK → `library_stock_audits.id` |
| book_copy_id | uuid | NO | — | FK → `book_copies.id` |
| scanned_at | timestamptz | NO | — | The first scan; `created_by` is who scanned it |

Indexes: UNIQUE `(tenant_id, stock_audit_id, book_copy_id)`.
Relationships: N:1 `library_stock_audits`; N:1 `book_copies`.

## Transport

### vehicles

Fleet register with capacity, compliance dates, and operational status.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| registration_no | varchar(50) | NO | — | Unique per tenant among live, non-retired rows, ignoring case and spaces |
| vehicle_type | varchar(15) | NO | — | Enum: `bus`, `van`, `coaster`, `car`, `other` |
| make_model | varchar(100) | YES | — | |
| capacity | smallint | NO | — | Seats, CHECK ≥ 1; caps active route assignments |
| campus_id | uuid | YES | — | FK → `campuses.id` |
| ownership | varchar(15) | NO | `'owned'` | Enum: `owned`, `leased`, `contracted` |
| insurance_expiry | date | YES | — | Alert-driving |
| fitness_expiry | date | YES | — | Alert-driving |
| insurance_alert_stage | smallint | YES | — | Reminder already sent for the current date (days before expiry) |
| fitness_alert_stage | smallint | YES | — | As above, for `fitness_expiry` |
| registration_file_id | uuid | YES | — | FK → `files.id` (`transport.vehicle-document`) |
| insurance_file_id | uuid | YES | — | FK → `files.id` (`transport.vehicle-document`) |
| gps_device_id | varchar(100) | YES | — | Reserved for future tracking integration (module doc §17) |
| status | varchar(15) | NO | `'active'` | Enum: `active`, `in_maintenance`, `retired` |

Indexes: UNIQUE `(tenant_id, upper(replace(registration_no, ' ', '')))` where `deleted_at` is null and `status` is not `retired`; `(tenant_id, status)`.
Relationships: N:1 `campuses`; 1:N `routes` (as current vehicle); 1:N `vehicle_maintenance`.

### drivers

Transport staff records (driver/conductor/attendant), linked 1:1 to `staff`.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| staff_id | uuid | NO | — | FK → `staff.id`; UNIQUE `(tenant_id, staff_id)` |
| transport_role | varchar(10) | NO | `'driver'` | Enum: `driver`, `conductor`, `attendant` |
| license_no | varchar(50) | NO | `''` | Non-empty when `transport_role = driver` (CHECK) |
| license_type | varchar(50) | YES | — | |
| license_expiry | date | YES | — | Alert-driving; required when `transport_role = driver` (CHECK) |
| license_alert_stage | smallint | YES | — | Reminder already sent for the current date (days before expiry) |
| verification_date | date | YES | — | Background/police verification (recommendation) |
| status | varchar(10) | NO | `'active'` | Enum: `active`, `inactive` |

Indexes: UNIQUE `(tenant_id, staff_id)` where `deleted_at` is null; `(tenant_id, license_expiry)`.
Relationships: N:1 `staff`; 1:N `routes` (as current driver/attendant).

### routes

Named routes with current vehicle/driver allocation and shift.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| name | varchar(100) | NO | — | Unique per tenant among live rows |
| code | varchar(20) | NO | `''` | Short label for manifests |
| campus_id | uuid | YES | — | FK → `campuses.id` |
| vehicle_id | uuid | YES | — | FK → `vehicles.id`; current allocation, must be `active` |
| driver_id | uuid | YES | — | FK → `drivers.id`; current allocation |
| attendant_id | uuid | YES | — | FK → `drivers.id` (conductor/attendant) |
| shift | varchar(10) | NO | `'both'` | Enum: `morning`, `afternoon`, `both` |
| default_fee_amount | numeric(12,2) | YES | — | Per month, CHECK ≥ 0. Route-level fee tier; billed via fees-finance `fee_heads` mapping |
| status | varchar(10) | NO | `'active'` | Enum: `active`, `inactive` |

Indexes: UNIQUE `(tenant_id, name)` where `deleted_at` is null; `(tenant_id, vehicle_id)`.
Relationships: N:1 `campuses`, `vehicles`, `drivers` (driver + attendant); 1:N `route_stops`; 1:N `student_transport_assignments`.

### route_stops

Ordered stops on a route with times, coordinates, and optional fee override.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| route_id | uuid | NO | — | FK → `routes.id` |
| name | varchar(150) | NO | — | |
| sequence | smallint | NO | — | Set by the server; unique per route among live rows |
| pickup_time | time | YES | — | Local to tenant timezone |
| drop_time | time | YES | — | |
| latitude | numeric(9,6) | YES | — | For future tracking/route optimization |
| longitude | numeric(9,6) | YES | — | |
| fee_amount | numeric(12,2) | YES | — | Per month, CHECK ≥ 0. Stop-level tier; overrides `routes.default_fee_amount` |

Indexes: UNIQUE `(route_id, sequence)` where `deleted_at` is null; `(tenant_id, route_id)`.
Relationships: N:1 `routes`; referenced by `student_transport_assignments` (pickup/drop).

### student_transport_assignments

Session-bound assignment of a student to a route and stop(s); drives transport billing.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| student_id | uuid | NO | — | FK → `students.id` |
| route_id | uuid | NO | — | FK → `routes.id` |
| pickup_stop_id | uuid | NO | — | FK → `route_stops.id`; must belong to `route_id` |
| drop_stop_id | uuid | YES | — | FK → `route_stops.id`; NULL = same as pickup |
| academic_session_id | uuid | NO | — | FK → `academic_sessions.id` |
| start_date | date | NO | — | |
| end_date | date | YES | — | Last day ridden, CHECK ≥ start_date; NULL = until the session ends |
| status | varchar(10) | NO | `'active'` | Enum: `pending`, `active`, `rejected`, `ended`. Who rides on a day comes from the dates |
| replaces_id | uuid | YES | — | FK → `student_transport_assignments.id`; the ride a request takes over from once approved |
| activated_at | timestamptz | YES | — | When approved, or created if no approval applied. Billing catches up an earlier month only if its invoice is older than this |
| decided_by | uuid | YES | — | `users.id` of who approved or rejected |
| decided_at | timestamptz | YES | — | |
| decision_note | varchar(300) | NO | `''` | Staff only |

Indexes: two partial UNIQUE on `(tenant_id, student_id, academic_session_id)` where `deleted_at` is null, one for `status` `active` and one for `pending`; `(tenant_id, route_id, status)`; `(tenant_id, student_id)`.
Relationships: N:1 `students`, `routes`, `route_stops` (×2), `academic_sessions`; 1:N `student_charges` through `source_module = 'transport'` and `source_reference`, one live charge per month. A ride with an invoiced charge cannot be deleted.

### vehicle_maintenance

Scheduled and reactive maintenance events per vehicle, with cost posting to finance.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| vehicle_id | uuid | NO | — | FK → `vehicles.id`; never changes |
| maintenance_type | varchar(15) | NO | — | Enum: `service`, `repair`, `inspection`, `tires`, `other` |
| description | text | NO | `''` | |
| scheduled_on | date | YES | — | |
| performed_on | date | YES | — | Set on completion; required once `completed` |
| down_from | date | YES | — | First day off the road; set by `:start` |
| down_until | date | YES | — | Last day off the road; ≥ `down_from` |
| odometer_km | integer | YES | — | Feeds cost-per-km reporting |
| cost | numeric(12,2) | YES | — | Net of tax; ≥ 0 |
| tax_amount | numeric(12,2) | YES | — | ≥ 0 |
| supplier_id | uuid | YES | — | FK → `suppliers.id` (workshop) |
| expense_category_id | uuid | YES | — | FK → `expense_categories.id` ([`finance.md`](finance.md)) |
| payment_method | varchar(20) | NO | `''` | Finance's payment methods |
| expense_id | uuid | YES | — | FK → `expenses.id` ([`finance.md`](finance.md)), UNIQUE; null when there was no cost or finance was off |
| repeat_months | smallint | YES | — | Months to the next service |
| next_due_on | date | YES | — | Set on completion from `repeat_months` |
| due_notified_for | date | YES | — | The due date the manager was already reminded of |
| status | varchar(15) | NO | `'scheduled'` | Enum: `scheduled`, `in_progress`, `completed`, `canceled` |

Indexes: `(tenant_id, vehicle_id, status)`; `(tenant_id, next_due_on)`.
Relationships: N:1 `vehicles`, `suppliers`; 1:1 finance `expenses` once posted.

## Inventory & Assets

**Built:** `suppliers` and `asset_categories`. Every other table in this section is **planned**, and
its columns may still change in the pull request that creates it
([module doc §20](../../03-modules/inventory-assets.md)).

### suppliers

Vendor register shared across inventory purchases, transport workshops, and library book vendors.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| name | varchar(150) | NO | — | Unique per tenant, ignoring case |
| contact_person | varchar(100) | NO | `''` | |
| phone | varchar(30) | NO | `''` | |
| email | varchar(255) | NO | `''` | |
| address | text | NO | `''` | |
| tax_no | varchar(50) | NO | `''` | Tenant-jurisdiction tax/registration id |
| categories | jsonb | YES | — | List of tags: `stationery`, `furniture`, `electronics`, `books`, `vehicle_workshop`, `maintenance`, `other` |
| status | varchar(10) | NO | `'active'` | Enum: `active`, `inactive` |

Indexes: partial UNIQUE `(tenant_id, lower(name)) WHERE deleted_at IS NULL` (`suppliers_name_unique`).
Relationships: 1:N `purchase_orders`, `assets`, `book_copies`, `vehicle_maintenance`, `asset_maintenance`.

### asset_categories

Hierarchical category tree for assets and stock items.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| name | varchar(100) | NO | — | Unique under one parent, ignoring case |
| parent_id | uuid | YES | — | FK → `asset_categories.id` (self-referencing) |
| depreciation_rate | numeric(5,2) | YES | — | % per year, CHECK 0–100; computation deferred to fees-finance phase 2 (recommendation) |

Indexes: partial UNIQUE `(tenant_id, parent_id, lower(name)) NULLS NOT DISTINCT WHERE deleted_at IS NULL` (`asset_categories_name_unique`), so two top-level categories cannot share a name either.
The service refuses a parent that is the category itself or one of its descendants.
Relationships: self 1:N; 1:N `assets`; 1:N `stock_items`.

### assets

**Planned.** Individually tagged fixed assets with lifecycle status and custody.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| asset_tag | varchar(50) | NO | — | UNIQUE `(tenant_id, asset_tag)`; auto-sequenced, printable QR/barcode |
| name | varchar(150) | NO | — | |
| asset_category_id | uuid | YES | — | FK → `asset_categories.id` |
| serial_no | varchar(100) | YES | — | Manufacturer serial |
| campus_id | uuid | YES | — | FK → `campuses.id` |
| supplier_id | uuid | YES | — | FK → `suppliers.id` |
| purchase_order_id | uuid | YES | — | FK → `purchase_orders.id`; set when spawned from receiving |
| purchase_date | date | YES | — | |
| purchase_cost | numeric(12,2) | YES | — | |
| warranty_expiry | date | YES | — | Alert-driving |
| photo_file_id | uuid | YES | — | FK → `files.id`; one photo |
| condition | varchar(10) | NO | `'good'` | Enum: `new`, `good`, `fair`, `poor`, `broken` |
| status | varchar(20) | NO | `'in_store'` | Enum: `in_store`, `assigned`, `under_maintenance`, `disposed`, `lost`. `:recover` returns a lost asset to `in_store` |
| disposed_on | date | YES | — | Set with `disposal_reason` by `:dispose` |
| disposed_by | uuid | YES | — | FK → `users.id` |
| disposal_reason | text | YES | — | A disposed asset needs all three disposal fields (CHECK) |

Indexes: UNIQUE `(tenant_id, asset_tag)`; `(tenant_id, status)`; `(tenant_id, asset_category_id)`.
Relationships: N:1 `asset_categories`, `campuses`, `suppliers`, `purchase_orders`; 1:N `asset_assignments`, `asset_maintenance`.

### asset_assignments

**Planned.** Dated custody records — an asset assigned to exactly one of a staff member or a room.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| asset_id | uuid | NO | — | FK → `assets.id`; partial UNIQUE — one row per asset `WHERE status = 'active'` |
| assignee_type | varchar(10) | NO | — | Enum: `staff`, `room` |
| staff_id | uuid | YES | — | FK → `staff.id`; CHECK: exactly one of staff_id/room_id set, matching assignee_type |
| room_id | uuid | YES | — | FK → `rooms.id` ([`academics.md`](academics.md)) |
| assigned_on | date | NO | — | |
| due_back_on | date | YES | — | |
| returned_on | date | YES | — | |
| condition_on_return | varchar(10) | YES | — | Enum: `good`, `fair`, `poor`, `broken` |
| status | varchar(10) | NO | `'active'` | Enum: `active`, `returned` |

Indexes: partial UNIQUE `(tenant_id, asset_id) WHERE status = 'active'`; `(tenant_id, staff_id)`; `(tenant_id, room_id)`.
Relationships: N:1 `assets`, `staff`, `rooms`.

### asset_maintenance

**Planned.** Maintenance events for assets/equipment, with cost posting to finance.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| asset_id | uuid | NO | — | FK → `assets.id` |
| maintenance_type | varchar(15) | NO | — | Enum: `repair`, `service`, `inspection`, `calibration` |
| description | text | YES | — | |
| scheduled_on | date | YES | — | |
| performed_on | date | YES | — | |
| cost | numeric(12,2) | YES | — | |
| supplier_id | uuid | YES | — | FK → `suppliers.id` |
| expense_id | uuid | YES | — | FK → `expenses.id` ([`finance.md`](finance.md)); one submitted expense per event ([ADR-0046](../../decisions/0046-module-expenses.md)) |
| reported_by | uuid | YES | — | FK → `users.id`; set by a fault report |
| fault_description | text | YES | — | |
| started_at | timestamptz | YES | — | |
| finished_at | timestamptz | YES | — | |
| completed_by | uuid | YES | — | FK → `users.id` |
| expense_category_id | uuid | YES | — | FK → `expense_categories.id` |
| tax_amount | numeric(12,2) | YES | — | |
| payment_method | varchar(20) | YES | — | Passed to finance |
| next_due_on | date | YES | — | |
| status | varchar(15) | NO | `'scheduled'` | Enum: `scheduled`, `in_progress`, `completed`, `canceled` |

Indexes: `(tenant_id, asset_id, status)`; `(tenant_id, next_due_on)`.
Relationships: N:1 `assets`, `suppliers`; 1:1 finance `expenses` once posted.

### stock_items

**Planned.** Consumable catalog; balance is derived from `stock_movements` and denormalized here.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| name | varchar(150) | NO | — | |
| sku | varchar(50) | YES | — | UNIQUE `(tenant_id, campus_id, sku)` where not null |
| asset_category_id | uuid | YES | — | FK → `asset_categories.id` (shared tree) |
| unit | varchar(20) | NO | — | e.g. `pcs`, `box`, `ream`, `liter` |
| campus_id | uuid | NO | — | FK → `campuses.id`; one row per item per campus |
| storage_location | varchar(100) | YES | — | Shelf/bin |
| reorder_level | numeric(12,2) | NO | `0` | Alert threshold |
| current_quantity | numeric(12,2) | NO | `0` | Denormalized from movement ledger; never edited directly; CHECK ≥ 0 |
| unit_cost | numeric(12,2) | YES | — | Moving-average cost |
| status | varchar(10) | NO | `'active'` | Enum: `active`, `inactive` |

Indexes: partial UNIQUE `(tenant_id, campus_id, sku)`; `(tenant_id, campus_id)`; partial `(tenant_id) WHERE current_quantity <= reorder_level` (reorder scan).
Relationships: N:1 `asset_categories`, `campuses`; 1:N `stock_movements`, `purchase_order_items`.

### stock_movements

**Planned.** Immutable quantity ledger — every stock change is one row; corrections are counter-movements.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| stock_item_id | uuid | NO | — | FK → `stock_items.id` |
| movement_type | varchar(15) | NO | — | Enum: `purchase_in`, `issue_out`, `return_in`, `adjustment`, `transfer_in`, `transfer_out`, `write_off` |
| quantity | numeric(12,2) | NO | — | Always positive |
| quantity_delta | numeric(12,2) | NO | — | Signed effect on the balance; CHECK: the sign matches the type |
| unit_cost | numeric(12,2) | YES | — | Price of this movement |
| average_cost_after | numeric(12,2) | YES | — | Moving average after it; with `balance_after`, gives the value on a past date |
| transfer_id | uuid | YES | — | Joins the two rows of a transfer |
| request_key | varchar | YES | — | Makes a repeated request post once |
| purchase_order_item_id | uuid | YES | — | FK → `purchase_order_items.id` for `purchase_in` |
| issued_to_staff_id | uuid | YES | — | FK → `staff.id` for `issue_out` |
| reference | varchar(150) | YES | — | Free-text: requisition no., audit session |
| reason | text | YES | — | Required for `adjustment`/`write_off` |
| balance_after | numeric(12,2) | NO | — | Snapshot after applying the movement |
| moved_at | timestamptz | NO | `now()` | |

Exceptions to standard columns: append-only — `updated_at/updated_by` unused; no soft delete (`deleted_at` unused).
Indexes: `(tenant_id, stock_item_id, moved_at DESC)`; `(tenant_id, movement_type)`; partial UNIQUE `(tenant_id, request_key, stock_item_id, movement_type)` where `request_key` is not null.
Relationships: N:1 `stock_items`, `purchase_order_items`, `staff`.

### purchase_orders

**Planned.** Procurement headers with threshold-based approval and receiving lifecycle.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| po_no | varchar(50) | NO | — | UNIQUE `(tenant_id, po_no)`; tenant sequence |
| supplier_id | uuid | NO | — | FK → `suppliers.id` |
| campus_id | uuid | NO | — | FK → `campuses.id`; where the goods are received |
| status | varchar(20) | NO | `'draft'` | Enum: `draft`, `pending_approval`, `approved`, `ordered`, `partially_received`, `received`, `closed_short`, `canceled` |
| closed_short_reason | text | YES | — | Required for `closed_short` |
| cancel_reason | text | YES | — | |
| decision_note | text | YES | — | Required on rejection |
| ordered_at | timestamptz | YES | — | |
| order_date | date | YES | — | Set when `ordered` |
| expected_date | date | YES | — | |
| subtotal | numeric(12,2) | NO | `0` | Sum of line totals |
| tax_amount | numeric(12,2) | NO | `0` | Per tenant tax configuration |
| total_amount | numeric(12,2) | NO | `0` | subtotal + tax_amount |
| submitted_by | uuid | YES | — | FK → `users.id` |
| submitted_at | timestamptz | YES | — | |
| approval_tier | jsonb | YES | — | The matching approval tier, copied at submission |
| auto_approved | boolean | NO | `false` | True when the total was within the auto-approve limit |
| approved_by | uuid | YES | — | FK → `users.id`; must differ from `created_by` and `submitted_by` |
| approved_at | timestamptz | YES | — | |
| expense_category_id | uuid | YES | — | FK → `expense_categories.id` ([`finance.md`](finance.md)); used for its invoices |
| notes | text | YES | — | |

Indexes: UNIQUE `(tenant_id, po_no)`; `(tenant_id, supplier_id, status)`.
Relationships: N:1 `suppliers`, `users` (approved_by), finance `expense_categories`; 1:N `purchase_order_items`, `purchase_receipts`, `purchase_invoices`; 1:N `assets` (spawned on receipt).

### purchase_order_items

**Planned.** Line items on a purchase order — stock replenishment or new-asset lines.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| purchase_order_id | uuid | NO | — | FK → `purchase_orders.id` |
| item_type | varchar(10) | NO | — | Enum: `stock_item`, `asset` |
| stock_item_id | uuid | YES | — | FK → `stock_items.id`; required when `item_type = 'stock_item'` |
| description | varchar(200) | YES | — | Required for `asset` lines (asset rows created at receipt) |
| quantity | numeric(12,2) | NO | — | > 0 |
| unit_price | numeric(12,2) | NO | — | |
| line_total | numeric(12,2) | NO | — | quantity × unit_price |
| received_quantity | numeric(12,2) | NO | `0` | ≤ quantity; drives PO `partially_received/received` status |

Indexes: `(tenant_id, purchase_order_id)`; `(tenant_id, stock_item_id)`.
Relationships: N:1 `purchase_orders`, `stock_items`; 1:N `stock_movements` (receipts).

### purchase_receipts

**Planned.** One delivery received against a purchase order. Append-only.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| purchase_order_id | uuid | NO | — | FK → `purchase_orders.id` |
| received_on | date | NO | — | |
| delivery_note_no | varchar(50) | YES | — | The supplier's delivery note |
| idempotency_key | varchar(255) | NO | — | Makes a repeated request record one receipt |
| received_by | uuid | NO | — | FK → `users.id` |

Indexes: UNIQUE `(tenant_id, idempotency_key)`; `(tenant_id, purchase_order_id)`.
Relationships: N:1 `purchase_orders`; 1:N `purchase_receipt_items`.

### purchase_receipt_items

**Planned.** Quantity received on one order line. Append-only.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| purchase_receipt_id | uuid | NO | — | FK → `purchase_receipts.id` |
| purchase_order_item_id | uuid | NO | — | FK → `purchase_order_items.id` |
| quantity | numeric(12,2) | NO | — | > 0 |

Indexes: `(tenant_id, purchase_receipt_id)`.
Relationships: N:1 `purchase_receipts`, `purchase_order_items`.

### purchase_invoices

**Planned.** A supplier bill for a purchase order. Each one becomes one submitted finance expense ([ADR-0046](../../decisions/0046-module-expenses.md)).

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| purchase_order_id | uuid | NO | — | FK → `purchase_orders.id` |
| supplier_id | uuid | NO | — | FK → `suppliers.id` |
| invoice_no | varchar(50) | NO | — | The supplier's own number |
| invoice_date | date | NO | — | |
| amount | numeric(12,2) | NO | — | Net of tax |
| tax_amount | numeric(12,2) | NO | `0` | |
| payment_method | varchar(20) | YES | — | Passed to finance; decides which account approval credits |
| expense_category_id | uuid | YES | — | FK → `expense_categories.id` ([`finance.md`](finance.md)) |
| file_id | uuid | YES | — | FK → `files.id`; the bill |
| variance_note | text | YES | — | Why the bill differs from what was received |
| expense_id | uuid | YES | — | FK → `expenses.id` ([`finance.md`](finance.md)); set once it is sent to finance |

Indexes: UNIQUE `(tenant_id, supplier_id, invoice_no)`; `(tenant_id, purchase_order_id)`.
Relationships: N:1 `purchase_orders`, `suppliers`; 1:1 finance `expenses` once sent.

### stock_adjustments

**Planned.** A requested adjustment or write-off. The movement is posted when another user approves it.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| stock_item_id | uuid | NO | — | FK → `stock_items.id` |
| kind | varchar(15) | NO | — | Enum: `adjustment`, `write_off` |
| quantity_delta | numeric(12,2) | NO | — | Signed |
| reason | text | NO | — | |
| status | varchar(10) | NO | `'pending'` | Enum: `pending`, `approved`, `rejected` |
| requested_by | uuid | NO | — | FK → `users.id` |
| decided_by | uuid | YES | — | FK → `users.id`; must differ from `requested_by` |
| decided_at | timestamptz | YES | — | |
| decision_note | text | YES | — | |
| movement_id | uuid | YES | — | FK → `stock_movements.id`; set on approval |
| stock_audit_id | uuid | YES | — | FK → `stock_audits.id`; set when a count raised it |

Indexes: `(tenant_id, status)`; `(tenant_id, stock_item_id)`.
Relationships: N:1 `stock_items`, `stock_audits`, `users`; 1:1 `stock_movements` once approved.

### stock_requests

**Planned.** A staff request for consumables.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| requested_by_staff_id | uuid | NO | — | FK → `staff.id` |
| campus_id | uuid | NO | — | FK → `campuses.id` |
| needed_by | date | YES | — | |
| purpose | text | YES | — | |
| status | varchar(20) | NO | `'submitted'` | Enum: `submitted`, `approved`, `rejected`, `partially_issued`, `issued`, `canceled`; approval applies only when the school requires it |

Indexes: `(tenant_id, campus_id, status)`; `(tenant_id, requested_by_staff_id)`.
Relationships: N:1 `staff`, `campuses`; 1:N `stock_request_items`.

### stock_request_items

**Planned.** One item on a request.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| stock_request_id | uuid | NO | — | FK → `stock_requests.id` |
| stock_item_id | uuid | NO | — | FK → `stock_items.id` |
| quantity | numeric(12,2) | NO | — | > 0 |
| issued_quantity | numeric(12,2) | NO | `0` | ≤ quantity |

Indexes: `(tenant_id, stock_request_id)`.
Relationships: N:1 `stock_requests`, `stock_items`.

### stock_audits

**Planned.** A physical count session at one campus.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| campus_id | uuid | NO | — | FK → `campuses.id` |
| asset_category_id | uuid | YES | — | FK → `asset_categories.id`; null counts every category |
| status | varchar(10) | NO | `'counting'` | Enum: `counting`, `closed`, `canceled` |
| started_at | timestamptz | NO | — | |
| closed_at | timestamptz | YES | — | |
| closed_by | uuid | YES | — | FK → `users.id` |

Indexes: `(tenant_id, campus_id, status)`.
Relationships: N:1 `campuses`, `asset_categories`; 1:N `stock_audit_items`, `stock_adjustments`.

### stock_audit_items

**Planned.** Expected and counted quantity of one item. A difference becomes a `stock_adjustments` row.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| stock_audit_id | uuid | NO | — | FK → `stock_audits.id` |
| stock_item_id | uuid | NO | — | FK → `stock_items.id` |
| expected_quantity | numeric(12,2) | NO | — | |
| counted_quantity | numeric(12,2) | YES | — | Null until counted |
| counted_at | timestamptz | YES | — | |
| note | text | YES | — | |

Indexes: UNIQUE `(tenant_id, stock_audit_id, stock_item_id)`.
Relationships: N:1 `stock_audits`, `stock_items`.
