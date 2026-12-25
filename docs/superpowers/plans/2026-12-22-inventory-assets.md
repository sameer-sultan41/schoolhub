# Inventory & Assets Implementation Plan

**Work tier:** 2

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use `- [ ]`. One implementer pass per task; per PR one `change-reviewer` pass (with this plan) and one fix pass. Never run tests, linters, typechecks or `manage.py` checks locally: push and read CI. Generators (OpenAPI, api-client) are run locally when the contract changes.

## Context

SchoolHub has no record of what a school owns, who holds it, what is in the store, or what was bought. `docs/03-modules/inventory-assets.md` specifies that module and nothing of it is built. Library and transport need its supplier list; staff exit already has an "assets" clearance step that always passes because this module is missing.

Outcome: a store keeper can run the asset register, stock ledger and purchasing from the dashboard; approvers approve; staff see what they hold, report faults and request consumables; finance receives one expense per supplier invoice; transport has a stable surface to build on.

**Goal:** Ship `module.inventory` end to end as nine stacked PRs: six backend, then three dashboard.

**Architecture:** One new Django app, `apps/api/apps/inventory_assets/`, in the ADR-0010 per-resource layout. Every stock change goes through one service function that locks the stock item, writes an append-only movement and updates the balance. Money leaves the module only through one new finance service that creates a submitted `Expense`; finance approval still posts the ledger.

**Tech stack:** Django 6.1, DRF 3.18, drf-spectacular, Celery 5.6, PostgreSQL 18, WeasyPrint, `qrcode`; Next.js 16, React 19, TanStack Query/Table, react-hook-form + zod, next-intl; Playwright.

**Spec:** `docs/03-modules/inventory-assets.md`, `docs/05-database/entities/library-transport-inventory.md`, `docs/03-modules/transport.md`. Structural model: `docs/superpowers/plans/2026-12-09-hr-leave.md` on `origin/feat/hr-leave-foundation`.

## Decisions for you to rule on

These change or narrow the spec. Approving the plan accepts them; name any you want changed.

| # | Topic | Spec says | Plan does | Why |
| - | ----- | --------- | --------- | --- |
| R1 | When a purchase becomes an expense | One per PO, posted automatically on receipt | One **submitted** expense per supplier invoice, when the keeper records it. A PO may have several invoices, from the first receipt on | Finance then approves the billed amount with the bill attached. Posting on receipt would book our own price estimate. Cost: goods received but not yet invoiced do not show in finance; the PO shows "received, not billed" instead |
| R2 | Invoice OCR (AI-INV-02, phase 1) | In this module | Deferred to a shared document-intake PR | The AI gateway accepts text only (`core/ai/providers/base.py`). Six modules list an OCR feature; one shared input path is needed first |
| R3 | SKU and multi-campus stock | One row per item with an optional campus; SKU unique per tenant | One row per item **per campus** (campus required); SKU unique per tenant and campus; a transfer needs the same SKU and unit on both rows | Two campuses holding the same coded item is impossible under the spec's rule. See the item-master alternative below |
| R4 | PO approval | "Threshold-tiered", shape unspecified | Auto-approve limit (default 0) plus amount tiers naming roles; one approval step | Matches the spec's journeys. HR's multi-step chain is not needed for an amount rule |
| R5 | Extra tables | Nine tables | Eight more: `stock_adjustments`, `stock_requests`, `stock_request_items`, `stock_audits`, `stock_audit_items`, `purchase_receipts`, `purchase_receipt_items`, `purchase_invoices` | §5 and §7 describe these flows, but no table holds a pending adjustment, a request, a count sheet, a delivery or a bill |
| R6 | PO budget link | Optional `budget_id` | `expense_category_id` instead | Budget variance is computed from posted ledger entries, so the category is enough |
| R7 | PO campus | No column | `campus_id`, required | Campus-scoped users could not be limited otherwise, and received assets need a campus |
| R8 | Suppliers when inventory is off | Not stated | `/suppliers` needs `module.inventory`. Library and transport treat the supplier as optional and hide the field when it is off | Transport's spec calls inventory "optional reads". The alternative is opening suppliers whenever any consuming module is on |
| R9 | Received assets | "Draft assets" | Created `in_store`, serial number blank, listed under a "needs details" filter | The entity's status list has no draft |
| R10 | Short deliveries | No status | New PO status `closed_short`, with a reason | Otherwise an order that is never completed stays open forever |
| R11 | Opening balances | Adjustments need approval | Opening quantity and unit cost are entered with a new item, without approval, and audited | The item has no history yet |
| R12 | PO lines endpoint | `/purchase-orders/{id}/purchase-order-items` | Lines nested in the PO body | Totals and lines are saved together |
| R13 | Smaller items | In the spec | Deferred: handover and receipt slips, documents on assets beyond one photo, webhook delivery of the three events (sent as notifications; no outgoing webhook system exists), academic calendar in AI-INV-01 | Listed in `deferred-work.md` |

## Workspace

- Worktree `../schoolhub-inventory` from the latest `origin/main`; run `pnpm install` and `uv sync` inside it (lesson L21). Do not touch the main checkout or any other worktree.
- Base at planning time: `387ab730`. The admissions and HR stacks are expected to merge first.
- Branches, linear, each PR based on the previous one:

| PR | Branch | Contents |
| -- | ------ | -------- |
| A | `feat/inventory-foundation` | App, flag, keys, settings, suppliers, categories, finance expense service |
| B | `feat/inventory-assets` | Asset register, custody, disposal, staff-exit check (B3 may move, see below) |
| C | `feat/inventory-asset-care` | Maintenance, my items, fault reports, import, labels, daily notices |
| D | `feat/inventory-stock` | Stock items, movements, adjustments, requests, audits |
| E | `feat/inventory-purchasing` | Purchase orders, approval, receipts, invoices, PDF |
| F | `feat/inventory-reports` | Five reports, exports, insights |
| G | `feat/inventory-dashboard-assets` | Setup, asset register, maintenance, my items |
| H | `feat/inventory-dashboard-stock` | Stock, requests, adjustments, audits |
| I | `feat/inventory-dashboard-purchasing` | Purchase orders, approvals, reports, insights |

- Shared files (`openapi.yaml`, api-client schema, `messages/*.json`, `menu-config.ts`, registries, `project-status.md`, `deferred-work.md`): additive edits only. Before opening each PR: rebase on the latest `origin/main`, regenerate the contract, never hand-merge generated files.
- ADR numbers agreed with the library session: library 0045, **inventory 0046 and 0048**, certificates 0047 (not yet confirmed by that session). New lessons start above L148. The second PR to open renumbers migrations in `core/tenancy` and `core/notifications`.
- **Agreed with the library session (2026-12-22):** library owns `apps/staff_management/exit_hooks.py` with `register_clearance_check(fn: Staff -> list[str])`, landing in `feat/library-circulation`; `exit_staff` there locks the staff row first; each check returns `[]` when its module is off. Inventory owns suppliers. Task B3 ships in our first PR opened after that registry is on `main`; do not create the file here without asking library first.
- First action after approval, before code: tell library and certificates about any design change from this approval.

## Design

| Topic | Decision |
| ----- | -------- |
| Flag | `module.inventory`, `default_enabled=False` |
| Settings | New JSON column `TenantSettings.inventory`, same shape as `onboarding` (`default=dict, db_default={}, blank=True`). Read through a frozen dataclass, written under `lock_settings_row`, as HR does in `hr_leave/settings/services.py` |
| Numbers | `core.tenancy.sequences`; new additive `allocate_numbers(count=…)`. Patterns validated with the approach in `fees_finance/numbering.py` |
| Stock writes | Only `post_movement()` changes `current_quantity`. It locks item rows with `select_for_update` in id order. DB CHECK `current_quantity >= 0` |
| Movement row | Adds signed `quantity_delta`, `unit_cost` (this movement's price) and `average_cost_after`. CHECK: the sign matches the type. The sum of deltas equals the balance |
| Average cost | Changed by `purchase_in`, `transfer_in` (at the source's average) and the opening balance: `(old_qty*old_cost + qty*price) / (old_qty+qty)`, 2 decimals, half up. Old quantity 0 or null cost gives the new price. Every other type moves at the current average |
| Past valuation | Last movement at or before the date: `balance_after * average_cost_after` |
| Transfers | One call writes `transfer_out` and `transfer_in` on two stock items with the same non-null SKU and unit, joined by `transfer_id` |
| Adjustments, write-offs | A `stock_adjustments` row is requested, then approved by a different user; the movement is posted on approval |
| Asset status | Changed only in services. `lost` can go back to `in_store` through `:recover` (dispose key, reason). Finishing maintenance returns the asset to `assigned` if it has an active assignment, else `in_store` |
| Lock order | staff → stock request → stock audit → stock adjustment → purchase order → invoice → asset → maintenance → stock items (by id) → number counters. Asset categories are locked alone (all of the school's, by id), never with another row. Parent rows are locked with `select_for_update(no_key=True)`, because a plain `FOR UPDATE` blocks the foreign-key checks of inserts. No advisory locks. Status is re-read after the lock |
| Approval | Tier copied onto the PO at submission; creator and submitter cannot decide |
| Who is asked and told | Holders of the key **whose scope reaches the record's campus**. `scope_reaches_campus` is extracted from `hr_leave/leave_requests/eligibility.py` into `core/rbac`; HR's callers move in a follow-up |
| Retries | `replay_or_execute` checks then stores, so it does not stop two simultaneous requests. As `payments` does, the key is also a column with a partial unique index: on `stock_movements` (tenant, `request_key`, item, type) and on `purchase_receipts` (tenant, `idempotency_key`). Required on movement create, `:transfer`, request `:issue`, `:receive`. Invoices are unique per (tenant, supplier, `invoice_no`); maintenance `:complete` is guarded by its status under the row lock |
| Notices | New `NotificationCategory.INVENTORY`. Texts carry counts and links, not staff names. Reorder notice fires only when a balance crosses to ≤ reorder level |
| Uploads | `inventory.asset-photo` and `inventory.invoice`, declared in `inventory_assets/uploads.py`, both `module_gated=True`. The invoice is served from the invoice route and from a new finance expense-receipt route |
| Insights | AI-INV-01 and AI-INV-03 are calculated from history with no model call, behind `ai.*` flags and HR's `detector_enabled` pattern. They never create an order |

### What transport and library get

Import from `apps.inventory_assets.services`; ADR-0013 allows foreign keys to the models and requires writes through services.

- **Suppliers:** foreign key to `inventory_assets.Supplier`, plus `resolve_supplier`, used by workshops and book vendors.
- **Spare parts:** `issue_stock(...)` with a `reference` such as a vehicle maintenance id.
- **Maintenance cost:** `fees_finance.services.record_module_expense(...)`, called the same way inventory calls it.
- **Vehicles as assets:** `vehicles` stays transport's table and no vehicle column goes on `assets`. Transport may add a nullable unique `vehicles.asset_id` and read it with `asset_summaries(ids)`.
- **Staff exit:** library's `register_clearance_check(fn)`, open to transport too.

### Permission keys

Spec §4 keys are registered as written. Additions:

| Key | Default roles | Reason |
| --- | ------------- | ------ |
| `inventory.asset-category.view/create/update` | store_keeper, school_admin; view also it_admin | No key in §4 |
| `inventory.setting.view/update` | school_admin; view also store_keeper | No key in §4 |
| `inventory.custody.view`, `inventory.custody.report-fault` | all staff roles | My items. A separate resource, because an action key must come with its resource's read key and teachers must not read the whole register |
| `inventory.stock-movement.view` | store_keeper, school_admin | §16 has the GET, §4 has no key |
| `inventory.stock-adjustment.view/approve` | view: store_keeper, school_admin, school_owner; approve: school_admin, school_owner | Approval in §4 has no key |
| `inventory.stock-request.view/create` | all staff roles | Own requests only |
| `inventory.stock-request.fulfil` | store_keeper | Widens the list to all requests in scope |
| `inventory.stock-request.approve` | school_admin | Used only when the tenant turns request approval on |
| `inventory.stock-audit.view/create/update` | store_keeper; view also school_admin | No key in §4 |
| `inventory.insight.view` | store_keeper, school_admin | §14 features |

Each key is registered in the PR that adds its first view (lesson L55).

**Which key opens which action** (keys without a prefix start with `inventory.`; roles come from the key):

| Action | Key |
| ------ | --- |
| Asset create, `:import` | `asset.create`, `asset.import` |
| Asset `:assign`, `:bulk-assign`, assignment `:return` | `asset.assign` |
| Asset `:dispose`, `:recover` | `asset.dispose` |
| `:print-labels` | `asset.update` |
| Assignment list | `asset.view` |
| Maintenance `:start`, `:complete`, `:cancel`, `:post-expense` | `maintenance.update` |
| Movement create, `:transfer` | `stock-movement.create` |
| Adjustment create | `stock-movement.adjust` |
| Adjustment `:approve`, `:reject` | `stock-adjustment.approve` |
| Item purchase history | `stock-item.view` |
| `GET /stock-catalog` | `stock-request.view` |
| Request `:cancel` (own) / `:issue` / `:approve`, `:reject` | `stock-request.create` / `.fulfil` / `.approve` |
| Audit create / counts, `:close`, `:cancel` | `stock-audit.create` / `.update` |
| PO `:submit`, `:order`, `:cancel`, `:close` | `purchase-order.update` |
| PO `:approve`, `:reject` | `purchase-order.approve` |
| PO `:receive` | `purchase-order.receive` |
| Invoice create, update, `:post-expense` | `purchase-order.update` |
| Invoice list and file, `/match`, `/pdf`, receipts | `purchase-order.view` |
| Finance expense receipt file | `fees.expense.view` |

Extra default roles on spec keys: `inventory.supplier.view` also to `librarian` and `transport_manager` (their forms pick a supplier); `inventory.asset.view`, `inventory.stock-item.view` and `inventory.purchase-order.view` also to every role that approves or disposes, as `DefaultRoleReadKeyTests` requires.

## Alternatives considered (why not)

- **One polymorphic `items` table for assets and stock.** Assets are tracked one by one with custody; stock is a quantity. Merging them makes half the columns null and weakens the constraints.
- **One item master with a balance row per campus.** This is the common design for multi-warehouse stock, and it makes the SKU unique without R3. Rejected for now: the spec's entity holds the balance, location and reorder level on the item, and most schools have one campus. Moving later means splitting one table, with movements still pointing at the balance row. If multi-campus schools are the main market, choose this instead.
- **A submitted expense per receipt.** Finance would see the cost sooner, but at our price rather than the bill, and every difference would be rejected and re-entered.
- **One invoice per PO, as columns on the PO.** Simpler, but suppliers bill partial deliveries, and nothing would reach finance until the last item arrived.
- **Put vehicles in `assets`.** Transport's columns (route, capacity, licence expiry) belong to transport, and its spec already owns `vehicles`.
- **Compute the balance from movements on each read.** Always correct, but list filters such as "below reorder level" would aggregate the whole ledger. A stored balance with one writer and a CHECK gives the same guarantee.
- **Reuse HR's approval chain for POs.** It is ordered by reporting line and has several steps. A PO needs one decision chosen by amount; sharing the engine would couple two modules for little shared logic.
- **Create the ledger entry directly from inventory.** It would skip finance's approval rule and duplicate its account mapping.
- **Apply audit counts by setting the balance.** Issues made during the count would be lost. The variance is applied as a difference instead.
- **Fewer, larger PRs.** Assets, stock and purchasing would exceed what a reviewer can check in one sitting.

## Global Constraints

- Every tenant table: `TenantOwnedModel` (movements: `AppendOnlyTenantModel`), RLS via `rls_operations`, and a cross-tenant test expecting **404**.
- Every endpoint declares a registered key and `required_feature = "module.inventory"`; lists declare ordering and page with `PageNumberPagination`.
- Money and quantities are `Decimal(12,2)`; amounts in the tenant currency; no floats.
- Cross-module ids are revalidated against the tenant in the service, not only in the serializer.
- Actions refused by a rule raise `DomainRuleViolation` (422). Editing audit: `record_audit` on every state change.
- Files go through `core/files` with a registered purpose and `assert_file_usable`. Exports, imports and labels are 202 jobs.
- UI: theme tokens only; every string in `en.json` and `ur.json` under a new top-level `inventory` namespace; money formatted by the existing helper.
- Commits: Conventional Commits, `Root cause:` on fixes, **no `Co-Authored-By` or AI attribution** (the repo's hook and CI reject it), never `--no-verify`. Commit or push only with the user's go-ahead. Never touch `.env*`. Push with Node 24 on PATH.
- Skills: `schoolhub-backend-module`, `schoolhub-testing`, `django-celery` (A–F); `schoolhub-api-services`, `schoolhub-dashboard-screen`, `react-best-practices` (G–I); `qa-readiness` before writing tests. Library docs from Context7.
- Subagent briefs carry the lesson L11 overrides and the `agent-lessons.md` §2 checklist.

## Review Focus

1. **Stock is issued while an audit is being counted.** The variance must not cancel the issue. → `test_closing_an_audit_keeps_issues_made_during_the_count` (D4)
2. **Finance rejects a purchase's expense.** The keeper must be able to correct and post again, with no duplicate. → `test_a_rejected_expense_can_be_replaced_and_a_live_one_cannot` (A3), `test_invoice_can_be_corrected_after_finance_rejects_or_reverses_it` (E4)
3. **An imported asset already uses a tag the sequence will reach.** Creating the next asset must skip it, not fail. → `test_allocated_tag_skips_one_taken_by_import` (B1)
4. **An asset is returned while it is in repair.** It must not become assignable until the repair ends, and must then be in store. → `test_return_during_repair_stays_under_maintenance_then_goes_to_store` (C1)
5. **The only approver is the person who created the PO.** Submission must say so instead of leaving it pending forever. → `test_submit_is_refused_when_no_other_user_can_approve` (E2)

---

## PR A: `feat/inventory-foundation`

### Task A1: App, flag, keys, settings

**Files:** create `apps/api/apps/inventory_assets/{apps,models,permissions,features,urls,views,services,numbering}.py`, `settings/{serializers,viewset,urls,services}.py`, `tests/{base,factories,test_cross_tenant}.py`; modify `config/settings/base.py` (`MODULE_APPS`), `config/api_v1.py`, `core/tenancy/models.py` + migration, `core/tenancy/sequences.py`, `core/notifications/models.py` + migration.

**Produces:**
- `inventory_settings() -> InventorySettings`, frozen: `asset_tag_pattern="AST-{seq:05d}"`, `po_no_pattern="PO-{year}-{seq:05d}"`, `po_auto_approve_limit=Decimal("0")`, `po_approval_tiers: tuple[ApprovalTier, ...]=()`, `stock_requests_need_approval=False`, `default_expense_category_id: UUID | None`
- `ApprovalTier(up_to: Decimal | None, role_ids: tuple[UUID, ...])`
- `allocate_numbers(*, scope, series, tenant_id, count) -> range` in `core/tenancy/sequences.py`; `allocate_number` calls it
- `GET/PATCH /inventory/settings`
- `core/rbac` `scope_reaches_campus(scopes, campus_id) -> bool`, `holders_reaching_campus(key, *, tenant_id, campus_id) -> list[UUID]`

- [ ] Failing tests: `test_settings_default_when_the_column_is_empty`; `test_patch_keeps_keys_it_did_not_send`; `test_tiers_must_ascend_and_end_open` (422 for `[50000, 20000]` and for a last tier with `up_to` set); `test_bad_number_pattern_is_refused`; `test_allocate_numbers_returns_consecutive_values_and_the_next_call_continues`; `test_settings_need_their_view_and_update_keys`; `test_campus_a_holder_is_not_returned_for_campus_b`
- [ ] Implement; keys, each with its first view
- [ ] Regenerate the contract, commit, push, read CI

### Task A2: Suppliers and categories

**Files:** create `suppliers/`, `asset_categories/` resource packages; migrations `0001_initial`, `0002_rls_policies`.

**Produces:** in `inventory_assets/services.py`:
- `SupplierSummary(id, name, phone, email, is_active)` frozen
- `resolve_supplier(*, tenant_id, supplier_id, field="supplier_id") -> Supplier` (422 when missing, other tenant, deleted or inactive)
- `supplier_summaries(*, supplier_ids) -> dict[UUID, SupplierSummary]` (one query)
- `/suppliers`, `/asset-categories` CRUD without delete; filters `status`, `tag`, `search`

- [ ] Failing tests: `test_supplier_name_is_unique_per_tenant_ignoring_case`; `test_same_name_allowed_in_another_tenant`; `test_inactive_supplier_cannot_be_resolved`; `test_supplier_summaries_runs_one_query_for_many_ids`; `test_category_cannot_be_its_own_ancestor`; `test_root_category_names_are_unique` (null parent); `test_librarian_and_transport_manager_can_read_suppliers_not_write`; cross-tenant 404 for both
- [ ] Implement. `suppliers.categories` is a list of tags from a fixed `TextChoices` (`stationery, furniture, electronics, books, vehicle_workshop, maintenance, other`)
- [ ] Regenerate, commit, push, read CI

### Task A3: Finance expense service

**Files:** modify `apps/api/apps/fees_finance/models.py` (`Expense`), `services.py`, `expenses` serializer (read-only fields), migration; create `docs/decisions/0046-module-expenses.md`.

**Produces:**
```python
def record_module_expense(*, tenant_id: UUID, source_module: str, source_reference: UUID,
    expense_category_id: UUID, campus_id: UUID | None, vendor_name: str | None,
    description: str, amount: Decimal, tax_amount: Decimal, expense_date: date,
    payment_method: str | None, receipt_file: File | None, actor_id: UUID) -> Expense
```
It creates and submits the expense. A repeat call for the same source returns the existing live expense if category, amounts and payment method match, else 422. Without a payment method, approval credits the bank account, so callers pass it. Returns 422 `finance_disabled` when `module.fees_finance` is off.

- [ ] Failing tests: `test_module_expense_is_submitted_not_approved` (no ledger entry yet); `test_repeat_call_returns_the_same_expense`; `test_repeat_call_with_a_different_amount_is_refused`; `test_cash_expense_credits_cash_on_approval`; `test_receipt_file_opens_with_the_expense_view_key_only`; `test_a_rejected_expense_can_be_replaced_and_a_live_one_cannot`; `test_a_reversed_expense_can_be_replaced`; `test_the_recording_user_cannot_approve_it`; `test_category_from_another_tenant_is_refused`; `test_refused_when_finance_is_off`; `test_two_manual_expenses_without_a_source_do_not_collide`
- [ ] Implement: `source_module` (30) and `source_reference` (UUID), both null or both set (CHECK); partial unique on (tenant, source_module, source_reference) where set, not deleted, and status not `rejected`/`reversed`. Add `GET /expenses/{id}/receipt` returning a download URL. Follow `Fine`'s naming. Pre-check under the unique constraint; on `IntegrityError` re-read inside a savepoint
- [ ] Docs: `fees-finance.md` and `finance.md` columns and flow; ADR-0046; `inventory-assets.md` R1–R13 amendments; entity doc additions for the whole module; `project-status.md`; `deferred-work.md` (list at the end of this plan)
- [ ] `change-reviewer`, fix pass, rebase, regenerate, open PR A, read CI

## PR B: `feat/inventory-assets`

### Task B1: Asset register

**Files:** create `assets/` package, model `Asset`, migrations; `uploads.py`.

**Produces:** `/assets` list/create/retrieve/update, filters `status, asset_category_id, campus_id, supplier_id, needs_details, search`; `allocate_asset_tags(*, tenant_id, count) -> list[str]`; `AssetSummary(id, asset_tag, name, status, campus_id)` and `asset_summaries(*, asset_ids) -> dict[UUID, AssetSummary]`.

- [ ] Failing tests: `test_tag_is_allocated_when_blank_and_kept_when_given`; `test_allocated_tag_skips_one_taken_by_import`; `test_status_and_holder_cannot_be_patched`; `test_campus_changes_only_while_in_store`; `test_campus_scoped_keeper_sees_only_their_campus`; `test_list_query_count_is_constant`; cross-tenant 404
- [ ] Implement the spec's columns except `purchase_order_id` (added in E1), plus `disposed_on, disposed_by, disposal_reason, photo_file_id`; CHECK disposed ⇒ all three disposal fields set
- [ ] Regenerate, commit, push, read CI

### Task B2: Custody and disposal

**Files:** create `asset_assignments/` package; model `AssetAssignment`.

**Produces:** `assign_asset(*, asset, staff_id=None, room_id=None, assigned_on, due_back_on=None, actor_id)`, `return_asset(*, assignment, returned_on, condition, actor_id)`, `dispose_asset(*, asset, reason, outcome, actor_id)` where outcome is `disposed` or `lost`; `POST /assets/{id}:assign`, `POST /assets:bulk-assign` (max 100, all or none), `POST /asset-assignments/{id}:return`, `POST /assets/{id}:dispose`, `:recover`, `GET /asset-assignments` (filter `overdue`). Adds the `holder_staff_id` and `room_id` filters to `/assets` and `holder_staff_id` to `AssetSummary`.

- [ ] Failing tests: `test_assign_needs_exactly_one_of_staff_or_room`; `test_second_assignment_is_refused` and a DB-level test of the partial unique index; `test_disposed_lost_and_under_maintenance_assets_cannot_be_assigned`; `test_exited_staff_cannot_receive_an_asset`; `test_room_must_be_on_the_assets_campus`; `test_return_updates_asset_condition_and_status`; `test_return_before_assignment_date_is_refused`; `test_dispose_refused_while_assigned_or_with_an_open_repair`; `test_only_a_lost_asset_can_be_recovered`; `test_store_keeper_cannot_dispose`; `test_bulk_assign_rolls_back_when_one_asset_fails`; `test_assignment_notifies_the_staff_member`
- [ ] Implement; `assign_asset` locks the staff row, then the asset row
- [ ] Regenerate, commit, push, read CI

### Task B3: Staff-exit check

Needs library's `apps/staff_management/exit_hooks.py` on `main`. If it is not there when PR B is ready, open PR B without this task and ship B3 in the next PR; until then exit clearance stays as it is today.

**Amended 2026-12-25:** the user asked for it before library merges. It ships as PR J (`feat/inventory-staff-exit`), on top of PR I, with library's four exit files copied unchanged, so the same change merges cleanly from either side. The check is `staff_clearance` in `inventory_assets/clearance.py`; `open_custody_for_staff` is not needed.

**Files:** create `inventory_assets/clearance.py`; modify `inventory_assets/apps.py`. In `staff_management`, only library's copied files.

**Produces:** `open_custody_for_staff(*, staff_id) -> list[AssetSummary]`, registered through `register_clearance_check` in `AppConfig.ready()`.

- [ ] Failing tests: `test_staff_holding_an_asset_cannot_exit` (message has the count and tags); `test_exit_succeeds_after_return`; `test_exit_is_unaffected_when_module_is_off`; `test_exit_and_assign_cannot_both_succeed` (`TransactionTestCase`, two connections)
- [ ] Implement
- [ ] Docs: `staff-management.md` exit section, module §20, `project-status.md`; `change-reviewer`, fix pass, rebase, regenerate, open PR B, read CI

## PR C: `feat/inventory-asset-care`

### Task C1: Maintenance

**Files:** create `asset_maintenance/` package; model `AssetMaintenance` (spec columns plus `reported_by, fault_description, completed_by, started_at, finished_at, expense_category_id, tax_amount, payment_method`).

**Produces:** `/asset-maintenance` CRUD without delete; `:start`, `:complete`, `:cancel`, `:post-expense`. Responses carry `expense_status`. Cost, tax, category and payment method stay editable while no live expense exists.

- [ ] Failing tests: `test_start_moves_the_asset_to_under_maintenance`; `test_complete_returns_an_assigned_asset_to_its_holder`; `test_return_during_repair_stays_under_maintenance_then_goes_to_store`; `test_complete_with_cost_creates_one_expense_on_retry_and_in_parallel`; `test_cost_can_be_corrected_after_finance_rejects_it`; `test_repair_shows_the_expense_status`; `test_complete_without_cost_creates_no_expense`; `test_complete_with_finance_off_succeeds_and_expense_can_be_posted_later`; `test_missing_expense_category_is_refused_before_anything_is_saved`; `test_next_due_must_follow_performed_date`; `test_two_open_repairs_keep_the_asset_out_of_service_until_both_end`
- [ ] Calling `record_module_expense`: define the source constant `inventory_assets` once, here. Finance checks only a receipt's tenant and upload state, so the caller checks purpose and uploader. A repeat call ignores a changed campus, vendor, date, description or receipt. Call it inside the request, not from a Celery task, or the audit row cannot name an impersonating operator
- [ ] Implement; commit, push, read CI

### Task C2: My items and fault reports

**Files:** create `my_assets/` package.

**Produces:** `GET /my-assets`; `POST /my-assets/{asset_id}:report-fault` `{description}`.

- [ ] Failing tests: `test_my_assets_lists_only_my_active_assignments`; `test_fault_on_someone_elses_asset_is_404`; `test_fault_creates_a_repair_and_flags_the_asset`; `test_second_report_while_one_is_open_is_refused`; `test_user_without_a_staff_record_gets_an_empty_list`; `test_students_and_guardians_are_refused`; `test_keepers_are_notified`
- [ ] Implement; commit, push, read CI

### Task C3: Import, labels, daily notices

**Files:** create `assets/import_assets.py`, `assets/labels.py`, `tasks.py`, `notifications.py`; modify `config/settings/base.py` (one beat entry, 5:50).

**Produces:** `POST /assets:import` and `POST /assets:print-labels` (202 + job; QR code, tag, name; max 500 per job); `inventory_daily_notices` task.

- [ ] Failing tests: `test_import_reports_bad_rows_and_keeps_good_ones`; `test_import_refuses_duplicate_tags_within_the_file`; `test_import_rejects_an_unknown_category_or_campus`; `test_labels_pdf_has_one_label_per_asset`; `test_label_job_ignores_other_tenants_ids`; `test_warranty_notice_is_sent_once_at_30_days`; `test_daily_task_skips_tenants_with_the_module_off`; `test_overdue_return_notice_goes_to_holder_and_keepers`
- [ ] Implement on the existing patterns: `staff/services/import_staff.py`, `student_management/tasks.py:generate_id_cards_task`, HR's `notifications.py`. Amended during execution: each daily notice is one digest per campus, and the date it was sent for is stamped on the row, so many assets sharing a warranty date send one email and a changed date notifies again
- [ ] Docs, `change-reviewer`, fix pass, rebase, regenerate, open PR C, read CI

## PR D: `feat/inventory-stock`

### Task D1: Stock items and the movement service

**Files:** create `stock_items/`, `stock_movements/` packages; models `StockItem`, `StockMovement`; `docs/decisions/0048-stock-ledger.md`.

**Produces:**
```python
def post_movement(*, item_id: UUID, movement_type: str, quantity: Decimal, actor_id: UUID,
    increase: bool | None = None, unit_price: Decimal | None = None, reason: str = "",
    reference: str = "", issued_to_staff_id: UUID | None = None,
    transfer_id: UUID | None = None, request_key: str | None = None) -> StockMovement
def issue_stock(*, tenant_id, item_id, quantity, actor_id, issued_to_staff_id=None, reference="") -> StockMovement
def transfer_stock(*, from_item_id, to_item_id, quantity, actor_id, reason="") -> tuple[StockMovement, StockMovement]
```
`/stock-items` CRUD without delete (filters `below_reorder, asset_category_id, campus_id, status, search`); `GET/POST /stock-movements` (POST accepts `issue_out` and `return_in` only); `POST /stock-movements:transfer`.

- [ ] Failing tests: `test_issue_beyond_balance_is_refused_and_writes_nothing`; `test_two_concurrent_issues_cannot_overdraw` (`TransactionTestCase`); `test_balance_equals_the_sum_of_deltas_after_mixed_movements`; `test_average_cost_10_at_5_plus_10_at_7_is_6`; `test_average_cost_restarts_from_the_new_price_when_stock_was_zero`; `test_movement_cannot_be_updated_or_deleted` (service and database); `test_quantity_cannot_be_patched_on_the_item`; `test_opening_quantity_is_recorded_as_a_movement`; `test_post_refuses_adjustment_write_off_and_purchase_types`; `test_retry_with_the_same_key_writes_one_movement`; `test_same_key_on_two_connections_writes_one_movement` (`TransactionTestCase`); `test_transfer_in_carries_the_source_average_cost`; `test_opening_balance_sets_the_unit_cost`; `test_transfer_needs_the_same_sku_and_unit`; `test_item_without_a_campus_is_refused`; `test_transfer_to_a_campus_out_of_scope_is_404`; `test_reorder_notice_fires_on_crossing_only`; `test_same_sku_allowed_on_two_campuses_not_one`
- [ ] Implement. The movements migration uses `append_only_operations` (`core/tenancy/grants.py`) with the RLS policy. `purchase_order_item_id` is added in E1. The opening quantity is an `adjustment` with reason "Opening balance"
- [ ] Regenerate, commit, push, read CI

### Task D2: Adjustments and write-offs

**Files:** create `stock_adjustments/` package; model `StockAdjustment` (`stock_item_id, kind adjustment/write_off, quantity_delta, reason, status pending/approved/rejected, requested_by, decided_by, decided_at, decision_note, movement_id`; D4 adds `stock_audit_id`).

**Produces:** `GET/POST /stock-adjustments`, `:approve`, `:reject`; `request_adjustment(...)`.

- [ ] Failing tests: `test_reason_is_required`; `test_requester_cannot_approve` (422, plus the CHECK); `test_approval_posts_one_movement_and_second_approval_is_refused`; `test_write_off_must_reduce_stock`; `test_approval_fails_cleanly_when_stock_fell_below_the_write_off`; `test_reject_needs_a_note_and_moves_nothing`
- [ ] Implement; commit, push, read CI

### Task D3: Staff requests

**Files:** create `stock_requests/` package; models `StockRequest` (`requested_by_staff_id, campus_id, needed_by, purpose, status submitted/approved/rejected/partially_issued/issued/canceled`), `StockRequestItem` (`quantity, issued_quantity`).

**Produces:** `GET /stock-catalog` (id, name, unit; no quantities or costs); `GET/POST /stock-requests`, `:approve`, `:reject`, `:issue` (`[{item_id, quantity}]`, Idempotency-Key), `:cancel`.

- [ ] Failing tests: `test_teacher_sees_only_own_requests_and_keeper_sees_all_in_scope`; `test_issue_goes_straight_through_when_approval_is_off`; `test_issue_refused_before_approval_when_approval_is_on`; `test_changing_the_setting_does_not_strand_open_requests`; `test_partial_issue_then_remainder`; `test_same_issue_key_on_two_connections_issues_once`; `test_an_item_appears_once_per_request`; `test_cannot_issue_more_than_requested`; `test_requester_cannot_approve_own_request`; `test_requester_can_cancel_only_before_first_issue`; `test_catalog_hides_quantity_and_cost`; `test_requester_is_notified_on_issue_and_rejection`
- [ ] Implement. For "own, or all when holding a wider key", use HR's shared helper if one exists on `main` by then; otherwise extract it from `hr_leave/leave_balances/viewset.py` into `core/rbac` and use it here. Moving HR's own callers is a follow-up after HR merges
- [ ] Commit, push, read CI

### Task D4: Stock audits

**Files:** create `stock_audits/` package; models `StockAudit` (`campus_id` required, `asset_category_id` null = all, `status counting/closed/canceled, started_at, closed_at, closed_by`), `StockAuditItem` (`expected_quantity, counted_quantity, counted_at, note`).

**Produces:** `GET/POST /stock-audits`, `PATCH /stock-audits/{id}/items` (bulk counts), `:close`, `:cancel`.

- [ ] Failing tests: `test_closing_an_audit_keeps_issues_made_during_the_count` (expected 10, counted 8, issue 3 after the count, approve → 5); `test_expected_quantity_is_taken_when_the_count_is_entered`; `test_close_creates_one_pending_adjustment_per_variance`; `test_uncounted_items_are_listed_not_treated_as_zero`; `test_one_open_audit_per_campus_and_category_including_null_category` (`nulls_distinct=False`); `test_second_close_is_refused`; `test_counts_are_refused_after_close`
- [ ] Implement; docs, ADR-0048, `change-reviewer`, fix pass, rebase, regenerate, open PR D, read CI

## PR E: `feat/inventory-purchasing`

### Task E1: Purchase orders

**Files:** create `purchase_orders/` package (`serializers, viewset, urls, filters, services/{drafts,approval,receiving,invoicing}.py`); models `PurchaseOrder`, `PurchaseOrderItem`. This migration also adds `assets.purchase_order_id` and `stock_movements.purchase_order_item_id`, with the matching `post_movement` parameter.

Columns beyond the spec: PO `campus_id, expense_category_id, submitted_by, submitted_at, approval_tier (json snapshot), auto_approved, decision_note, ordered_at, closed_short_reason, cancel_reason`; item `asset_category_id`. Statuses: `draft, pending_approval, approved, ordered, partially_received, received, closed_short, canceled`.

**Produces:** `/purchase-orders` with nested lines, written as one document; totals computed on the server. `tax_amount` is one figure for the order, entered by the keeper. `expense_category_id` is optional until an invoice is recorded.

- [ ] Failing tests: `test_totals_come_from_lines_not_the_client`; `test_line_needs_a_stock_item_or_an_asset_category_with_description`; `test_stock_line_must_be_on_the_orders_campus`; `test_asset_line_quantity_must_be_whole_and_at_most_200`; `test_lines_are_locked_after_submission`; `test_po_number_follows_the_pattern_and_never_repeats`; `test_order_needs_at_least_one_line_to_submit`; cross-tenant 404
- [ ] Implement; commit, push, read CI

### Task E2: Approval

**Produces:** `:submit`, `:approve`, `:reject` (note required, returns to `draft`), `:order`, `:cancel`; `matching_tier(total, settings) -> ApprovalTier | None`; `eligible_approvers(po) -> list[UUID]`.

- [ ] Failing tests: `test_total_at_the_limit_is_auto_approved_and_one_paisa_over_is_not`; `test_default_limit_zero_always_needs_approval`; `test_tier_is_chosen_by_total_and_kept_after_settings_change`; `test_only_a_tier_role_may_approve`; `test_a_tier_role_must_hold_the_approve_key` (settings PATCH, 422; moved from A1 because the key is registered here); `test_submit_and_approve_are_refused_when_stored_tiers_are_malformed`; `test_submit_and_approve_are_refused_when_the_tier_has_no_live_role`; `test_creator_and_submitter_cannot_approve`; `test_submit_is_refused_when_no_other_user_can_approve`; `test_an_approver_on_another_campus_does_not_count_and_is_not_told`; `test_rejection_returns_to_draft_with_the_note`; `test_two_approvers_at_once_record_one_decision`; `test_cancel_refused_after_first_receipt`; `test_inactive_supplier_blocks_ordering`; `test_approvers_and_creator_are_notified`
- [ ] Fail closed: `_tiers` in `settings/services.py` returns `()` for both unset and malformed tiers, and `()` means any approve-key holder may decide. Make the reader tell "stored but unusable" apart from unset, and refuse submission and approval for the former
- [ ] Implement; commit, push, read CI

### Task E3: Receiving

**Files:** models `PurchaseReceipt` (`purchase_order_id, received_on, delivery_note_no, idempotency_key, received_by`), `PurchaseReceiptItem` (`purchase_order_item_id, quantity`), both append-only.

**Produces:** `:receive` `{received_on, delivery_note_no, lines: [{id, quantity}]}` with Idempotency-Key; `GET /purchase-orders/{id}/receipts`; `:close` with reason (short close); `GET /stock-items/{id}/purchase-history` (supplier, date, unit price).

- [ ] Failing tests: `test_partial_receipt_8_of_10_then_2_completes_the_order`; `test_receiving_more_than_ordered_is_refused_and_writes_nothing`; `test_stock_line_posts_purchase_in_at_the_line_price`; `test_asset_line_creates_that_many_in_store_assets_with_tags`; `test_retry_with_the_same_key_receives_once`; `test_same_key_on_two_connections_receives_3_of_10_once` (`TransactionTestCase`); `test_different_keys_in_parallel_cannot_exceed_ordered`; `test_receive_refused_before_ordered`; `test_close_needs_a_reason_and_at_least_one_receipt`; `test_purchase_history_lists_received_lines_newest_first`
- [ ] Implement: lock the PO, insert the receipt first, then movements and assets. On the key's `IntegrityError`, return the stored receipt. Assets inherit supplier, PO, cost, category and campus; commit, push, read CI

### Task E4: Invoices, expense, PDF

**Files:** create `purchase_invoices/` package; model `PurchaseInvoice` (`purchase_order_id, supplier_id, invoice_no, invoice_date, amount, tax_amount, payment_method, expense_category_id, file_id, variance_note, expense_id`).

**Produces:** `GET/POST/PATCH /purchase-invoices`, `:post-expense`, `GET /purchase-invoices/{id}/file`, `GET /purchase-orders/{id}/match` (ordered, received, billed), `GET /purchase-orders/{id}/pdf`. Responses carry `expense_status`.

- [ ] Failing tests: `test_invoice_creates_one_submitted_expense_with_the_billed_amount`; `test_two_invoices_on_one_order_create_two_expenses`; `test_same_supplier_invoice_number_is_refused`; `test_invoice_refused_before_the_first_receipt`; `test_billing_more_than_received_value_needs_a_note`; `test_invoice_can_be_corrected_after_finance_rejects_or_reverses_it`; `test_invoice_cannot_change_while_the_expense_is_live`; `test_invoice_saved_without_expense_when_finance_is_off_then_posted_later`; `test_category_is_required_only_when_finance_is_on`; `test_invoice_file_must_belong_to_the_tenant_and_purpose`; `test_keeper_and_finance_can_open_the_file_and_a_teacher_cannot`; `test_pdf_escapes_supplier_and_line_text`
- [ ] Follow C1's rules for calling `record_module_expense`; register `inventory.invoice` with `module_gated=True`
- [ ] Implement; expense source is (`inventory_assets`, invoice id), from the constant C1 defines. PDF through `core/documents/pdf.py`. Docs, `change-reviewer`, fix pass, rebase, regenerate, open PR E, read CI

## PR F: `feat/inventory-reports`

### Task F1: Reports and exports

**Files:** create `reports/{register,stock_valuation,procurement,audit_variance,maintenance_cost}.py`, `reports/views.py`.

**Produces:** `GET /inventory/reports/{name}` and `POST /inventory/reports/{name}:export` (202; csv, xlsx or pdf). The stock report includes consumption by department; procurement includes supplier lead time (ordered to first receipt) and received-not-billed; maintenance includes days out of service.

- [ ] Failing tests, one fixture with hand-computed totals per report: `test_register_value_excludes_disposed_and_lost`; `test_stock_valuation_as_of_a_past_date_uses_movements`; `test_procurement_groups_by_supplier_and_status`; `test_audit_variance_values_at_unit_cost`; `test_maintenance_cost_and_days_out_of_service_by_asset`; `test_consumption_by_department_and_period`; `test_lead_time_runs_from_ordered_to_first_receipt`; `test_reports_respect_campus_scope`; `test_export_needs_the_export_key`; `test_export_neutralises_formula_cells`; `test_report_query_count_is_constant`
- [ ] Implement on `core/exports`; commit, push, read CI

### Task F2: Insights

**Files:** create `insights/{reorder,maintenance}.py`, `insights/views.py`; add `ai.inventory-reorder`, `ai.inventory-maintenance` flags to `features.py`.

**Produces:** `GET /inventory/insights/reorder` (average daily issue over 90 days, days until empty, suggested quantity) and `/inventory/insights/maintenance` (assets with 3+ repairs in 12 months, or repair cost above 50% of purchase cost). Each row states the figures behind it.

- [ ] Failing tests: `test_90_issued_in_90_days_with_10_left_is_10_days`; `test_item_with_under_30_days_history_is_marked_insufficient`; `test_returns_reduce_consumption`; `test_asset_with_no_purchase_cost_uses_the_repair_count_only`; `test_insights_are_refused_when_the_flag_is_off`; `test_insight_creates_no_purchase_order`
- [ ] Implement; docs (§14 and `docs/04-ai/ai-features.md` state the calculated method), `change-reviewer`, fix pass, rebase, regenerate, open PR F, read CI

---

## Dashboard PRs

Pattern for every screen (skills `schoolhub-dashboard-screen`, `schoolhub-api-services`): services in `apps/dashboard/src/services/modules/<resource>/` (five-file shape) with `endpoints-inventory.ts`; feature folder `src/features/inventory/<resource>/`; route `src/app/(app)/inventory/<section>/page.tsx`; `inventory-sections.ts` is the single list for tabs, landing page and sidebar, as `hr-sections.ts` is; e2e mocks in `e2e/src/mocks/domains/inventory-*.ts`, page objects in `e2e/src/pages/dashboard/inventory/`. Each screen covers loading, empty, error, no-permission and phone-width states, in English and Urdu (RTL).

The existing disabled "Store - Admin" demo menu is left alone, because shared files take additive edits only; its removal goes in `deferred-work.md`.

## PR G: `feat/inventory-dashboard-assets`

### Task G1: Section shell, settings, suppliers, categories

- [ ] Jest: `sections hide what the user cannot open`; `tier editor refuses descending limits`; `category tree does not offer a category as its own parent`; `supplier form maps a server duplicate-name error to the field`
- [ ] E2E `inventory-setup.spec.ts`: create a supplier; edit tiers; a teacher sees only My items and My requests
- [ ] Implement; commit, push, read CI

### Task G2: Asset register

- [ ] Jest: `assign dialog sends exactly one of staff or room`; `dispose is offered only to its key and not for an assigned asset`; `filters are kept in the URL`; `import shows rejected rows with their line numbers`
- [ ] E2E `inventory-assets.spec.ts`: create → assign → return with a worse condition → dispose; bulk assign failure names the asset; print labels polls the job and downloads
- [ ] Implement list, form, detail (custody history, repairs, purchase), import, labels; commit, push, read CI

### Task G3: Maintenance and My items

- [ ] Jest: `complete form requires a cost category only when a cost is entered`; `report fault disables while submitting`; `a user with no items sees the empty state`
- [ ] E2E `inventory-my-items.spec.ts`: teacher reports a fault and sees "In repair"; keeper completes it with a cost; finance-off message is shown
- [ ] Implement; docs, `change-reviewer`, fix pass, rebase, open PR G, read CI

## PR H: `feat/inventory-dashboard-stock`

### Task H1: Stock and movements

- [ ] Jest: `issue form blocks a quantity above the balance`; `a retry after a network error reuses the idempotency key`; `a changed form uses a new key`; `below-reorder rows are marked with text, not colour alone`
- [ ] E2E `inventory-stock.spec.ts`: create with opening quantity; issue; transfer; ledger balances shown
- [ ] Implement; commit, push, read CI

### Task H2: Requests, adjustments, audits

- [ ] Jest: `keeper cannot approve own adjustment in the UI`; `request form catalog shows no quantity`; `count sheet keeps unsaved counts after a failed save`; `close warns about uncounted items`
- [ ] E2E `inventory-requests.spec.ts` (teacher requests, keeper issues part, teacher sees status) and `inventory-audits.spec.ts` (count on a phone width, close, admin approves variance)
- [ ] Implement; docs, `change-reviewer`, fix pass, rebase, open PR H, read CI

## PR I: `feat/inventory-dashboard-purchasing`

### Task I1: Purchase orders and approvals

- [ ] Jest: `line editor recomputes the displayed total and submits no total`; `asset lines accept whole numbers only`; `approve is hidden from the creator`; `receive form defaults to the remaining quantity`
- [ ] E2E `inventory-purchasing.spec.ts`: draft → submit → approve → order → receive 8 of 10 → receive 2 → record two invoices; finance rejection is visible and the invoice can be corrected; rejection returns to draft with the note visible; "no one can approve" error shown
- [ ] Implement, reusing `services/approval-queue.ts` (`fetchApprovalPage`, `postApprovalDecision`) from the HR stack; commit, push, read CI

### Task I2: Reports and insights

- [ ] Jest: `export button needs the export key`; `insight rows show the figures behind them`; `insights section is hidden when its flag is off`
- [ ] E2E `inventory-reports.spec.ts`: open each report, filter by campus, export
- [ ] One live-lane journey, `e2e/tests/live/inventory-purchase-to-stock.spec.ts`: PO → approve → receive → balance and expense match, and another tenant gets 404
- [ ] Implement; `inventory-assets.md` §20, `project-status.md` marks the module complete; `qa-readiness` report; `change-reviewer`, fix pass, rebase, open PR I, read CI

---

## Deferred (recorded in `docs/deferred-work.md` by PR A)

Invoice OCR (needs the shared document-intake path); emailing POs to suppliers (PDF is downloadable); depreciation (spec phase 2); stock expiry dates; turning a request into a PO; barcodes (QR only); printed receipt and handover slips; more than one document per asset; outgoing webhooks for inventory events; academic calendar in reorder insight; blocking room removal while assets are assigned to it; moving HR's callers to the shared scope helper; removing the "Store - Admin" demo menu.

## Verification

1. **Per PR:** `gh pr checks <n> --watch` green for `api` or `frontend` and `repo-hygiene`, including `test_rls_coverage`, `test_endpoint_contracts` and `test_import_boundaries`. PR body: ELI5 section, and for each new test `test_x fails when <file:line> <change> — verified / not run`. Assignee `@me`; labels `needs review` and the change type, only where the label exists.
2. **Whole flow, after PR I, on the local stack if you ask for it:** create supplier and category → PO above the limit → approve as admin → order → receive part, then the rest → record the invoice → finance approves the expense and it posts to the ledger once → assign a received asset → teacher reports a fault → complete the repair → staff exit is refused until the asset is returned → audit with a variance → approve → the stock report equals the ledger.
3. **Merge:** you merge, A to I in order. I stop at "PR open, CI green".

## Execution

Recommended: **subagent-driven**, because the PRs touch money, stock balances and permissions, where a mistake is costly, and each task's interfaces are fixed above. The alternative is native execution in this session, which costs less but has no independent review until each PR's end.

Commits and pushes need your explicit go-ahead. Say so with your approval if you want it to cover all `feat/inventory-*` branches.

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-22

Verdict: REVISE

- **Reviewer's summary:** right approach and good coverage; fix task ordering, concurrent idempotency, R1's reasoning and stock costing before approval.
- **Findings addressed (all 23):** columns now arrive with the table they point to (1); retry keys are unique columns with two-connection tests, and receipts are a table (2); R1 rewritten, invoices are a table with several per PO (3); transfers and opening stock carry cost, and both costs are stored (4, 5); upload purposes renamed, gated and served to both readers (6, 7); payment method passed to finance (8); approvers and notices limited by campus (9); supplier gating stated as R8 (10); transfers need the same SKU, campus is required, null-safe uniqueness (11, 12); action-to-key table (13); rejected expenses visible and correctable (14); full lock order (15); spec changes listed as R8–R13 or deferred (16); the seven Low findings fixed in their tasks (17–23).
- **Changed after the review, not re-reviewed:** the `purchase_receipts` and `purchase_invoices` tables, and the staff-exit check now built on library's registry.
- **Unresolved, for the user:** R1 (expense per invoice), R3 (per-campus rows or one item master), R8 (suppliers need inventory on), R13 (deferrals).
