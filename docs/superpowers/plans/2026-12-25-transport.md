# Transport Module: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use `- [ ]`.
> - **Never run tests, lint, typecheck or `manage.py` checks locally** (ADR-0007). "RED" means: push a test-only commit and read the failing CI job. "GREEN" means: push the implementation and read CI (`gh pr checks <n> --watch`, `gh run view <id> --log-failed`).
> - Generators are not checks and must run with every contract change, in the same commit: `apps/api/scripts/generate-openapi.sh`, then `pnpm --filter @schoolhub/api-client generate` (L2, ADR-0005).
> - Every subagent brief carries `docs/07-quality/agent-lessons.md` §2 and the L11 overrides: stage only your own files by path, never touch `.env*`, no AI attribution, never `--no-verify`, `fix` commits carry `Root cause:`.
> - Skills: `schoolhub-backend-module` + `schoolhub-testing` + `django-celery` (API); `schoolhub-api-services` + `schoolhub-dashboard-screen` (dashboard).

**Work tier:** 2

**Goal:** A school runs its buses in SchoolHub: fleet, drivers, routes and stops, who rides where, maintenance, and transport fees that appear on each rider's normal invoice.

**Architecture:** A new Django app `apps/api/apps/transport/` (ADR-0010 per-resource packages) owns six tables. Fees-finance gains one small table, `student_charges`, and a hook that asks other modules for charges when it generates invoices. The dashboard gets a Transport section and the parent portal gets a transport panel.

**Tech stack:** Existing only: Django 6.1, DRF, Celery, PostgreSQL RLS; Next.js 16, TanStack Query, react-hook-form + zod, next-intl; Jest, Playwright. No new dependencies (`@dnd-kit` is already installed).

**Spec:** `docs/03-modules/transport.md`; transport tables in `docs/05-database/entities/library-transport-inventory.md`; ADRs 0010, 0013, 0014, 0031.

**This file's home:** Task A1 copies it to `docs/superpowers/plans/2026-12-25-transport.md`.

## Context

Transport has not started: no app, plan or branch. Everything it reads (students, staff, sessions, leave, finance) is on `main`. Three facts found in the code shape this plan:

1. **Finance cannot charge one student.** `FeeSchedule` rows bill everyone a structure covers, and `Fine` accepts only `fine`-category heads. "Transport only maps to a fee head" would therefore bill nobody.
2. **The `own` scope is never assigned in production.** `UserRole.scope` defaults to `ALL` and invites do not set it. A driver would see every route unless the viewset narrows explicitly.
3. **Two shared hooks exist only in open PRs:** student exit hooks (#234) and `record_module_expense` plus `suppliers` (#231).

## Decisions

| # | Topic | Decision |
| - | ----- | -------- |
| 1 | Billing | Transport is a line on the normal invoice, through a finance-owned `student_charges` table. This is the "pending invoice item" pattern Stripe uses. Recorded in ADR-0052. |
| 2 | Part months | Per-school setting `part_month`: `daily` (default, same day-count rule as tuition's `proration_factor`) or `full_month`. Published school policies differ, so it cannot be fixed in code. |
| 3 | When charges are made | Inside `generate_invoices`, in its transaction, for the students that run will bill. A term run raises one charge per calendar month in its window. There is no transport billing cron. |
| 4 | Assigned after the month was invoiced | The next run also bills that earlier month, only if the student's live invoice for it was created **before the ride became active** (`activated_at`: the approval time, else the creation time). Setting a missing fee later never back-bills. **Amended (PR review):** the invoice of any later month counts too, because its run looked at the earlier month again. **Amended (money review):** no month before the setting `billing_starts_on` is charged, by any route. It is set to the current month when the fee head is first set, and a settings editor can move it. While it is null (a head chosen before the setting existed) a run bills only its own months. A charge released by a cancelled invoice is still due, whatever was invoiced since. |
| 5 | Route change mid-month | A student-month is never billed above what its rides add up to. New charge = `min(this ride's amount, max(total owed − live charges for that month, 0))`. Already charged rides use the rate stored on the charge. **Amended (money review):** one pure function, `settle_month`, decides the month. The last uncharged ride takes all that is left, `max(total owed − charged, 0)`. A ride another charge already pays for is stored as `covered`, at zero. A ride with no charge that a newer invoice saw had no price then, and is left out. |
| 6 | Stopped after invoicing | No automatic credit (invoice lines cannot be negative). The reconciliation report shows the over-billed amount. Automatic credit is deferred. |
| 6a | Waive, and bill now | Finance gets `:waive` for a pending charge (reason required; a waived charge is never raised again). It also gets `:invoice-charges`, which bills one student's charges at once on an invoice with no fee structure. That is how a leaver, or a rider added after the session's last run, is billed. |
| 7 | Price | Pickup stop `fee_amount`, else route `default_fee_amount`, read when the charge is raised and stored on it. Both amounts are **per month**. No price means no charge, and the report says so. |
| 8 | Discounts | Charge lines are added before `apply_grants`, so "all heads" and transport-head grants reduce them, as `Discount.fee_head` NULL already promises. Grant dates are checked against the run's period, as today. On an invoice holding only charges, FIXED all-heads grants are skipped, so a fixed discount is not given twice in one month. |
| 9 | Capacity | Per route: riders ≤ allocated vehicle's capacity, a hard block. Checked under `select_for_update` on the route. A route with no vehicle has no cap, but allocating a vehicle too small for its riders is refused. The same vehicle may serve several routes (consecutive runs). |
| 10 | Assignment dates | "Who rides on day D" comes from dates, never status: `start_date ≤ D ≤ min(end_date, session end)`, excluding `pending` and `rejected`. `:end` sets `ended` at once even for a future `end_date`, so no sweep is needed. |
| 11 | One ride at a time | Partial unique on `(tenant, student, academic_session)` where status is `pending` or `active`. A new start must be after the previous `end_date`, checked under a lock on the student row. `suspended` is dropped: nothing in the spec sets it. |
| 12 | Approval | Setting `require_approval`, default off. When on, a new assignment is `pending`, holds a seat, and needs `:approve` or `:reject` by someone other than its creator (`transport.assignment.approve`: `school_admin`, `school_owner`). Changing `require_approval` also needs `school.settings.update`, so a transport manager cannot switch off their own check. |
| 13 | Withdrawal | The exit handler cuts every ride that is open or ends after today, and rejects pending ones. **No clearance blocker**, which departs from the kickoff prompt: a rider owes nothing back, so a blocker would only force a waiver on every leaving rider. Unpaid fees are finance's blocker. |
| 14 | Driver cover | `:allocate` changes the standing allocation and refuses a driver on leave today. The route list computes `uncovered_reasons`. Dated substitutions are deferred. |
| 15 | Read scope | Portal users: own children's assignments only, and no routes or manifests at all. Staff holding `transport.route.update` or `transport.report.view`: everything within that key's scope. Any other staff: only routes where they are driver or attendant. This lives in `get_queryset`. |
| 15a | Campus scope | `scope_campus_field`: vehicles and routes `campus_id`; drivers `staff__campus_id`; stops and assignments `route__campus_id`; maintenance `vehicle__campus_id`. All but drivers set `scope_campus_allows_null = True`, so a shared bus or route stays visible. Writes call `assert_campus_in_reach`, and every id in a body is looked up within the caller's scope. |
| 16 | §4 amendments | `student` gains `transport.assignment.view`. `guardian`/`student` lose `transport.route.view`, because the assignment payload carries route and stop. `school_admin` and `school_owner` gain route and assignment view. `accountant` gains `transport.report.view`. New keys: `transport.assignment.approve`, `transport.settings.view`, `transport.settings.update`, `transport.trip-alert.create`, `fees.charge.view` and `fees.charge.waive` (`accountant`, `school_owner`). Each key is registered in the PR that ships its endpoint. |
| 17 | Licences | `license_no` may be empty and `license_expiry` null, with a CHECK requiring both when `transport_role = driver`. Attendants have no licence. |
| 18 | Suppliers | Real nullable FK to `inventory_assets.Supplier`, added in PR E after #231 merges. The field is hidden when `module.inventory` is off. |
| 19 | Channels | In-app and email. Push and SMS have no adapter yet (`core/notifications/adapters.py`). |
| 20 | Delay alerts | `POST /routes/{id}:report-delay` takes shift, minutes (5–180) and a reason from a fixed list. No free text from drivers to families. |

**Deferred** (each gets a `deferred-work.md` entry): AI-TRN-01/02/03, GPS/RFID, waitlist, dated substitutions, automatic credit, assignment `suspended`, km-based service schedules, area-based bulk assign, ending a ride automatically on inter-campus transfer, printable route sheet, duty roster, sibling grouping, webhooks for the §10 events (no event bus exists; notices carry them).

## Alternatives considered (why not)

- **Separate transport invoice:** families would pay two bills a month, and the spec asks for a line.
- **Manual billing plus a report:** misses the spec's "every assigned student is billed the correct fee".
- **`Fine` with `fine_type=transport`:** wrong ledger category and lands in `fine_total`.
- **Transport cron that creates charges monthly:** guesses which months a school bills. It would charge for holidays the school never invoices, and miss runs made early.
- **Provider returns lines without a table:** nothing records what was billed, so a student covered by two structures is charged twice.
- **Leaving a leaver's charge to a hand-made invoice:** ad-hoc invoices accept no lines today, so it could never be collected.
- **Relying on `own` role scope for drivers:** never assigned in production (Context 2).
- **Storing the fee on the assignment:** a yearly fee rise would mean re-assigning every rider.

## Global Constraints

- Every table: `TenantOwnedModel`, `rls_operations(...)`, cross-tenant access is 404.
- Every endpoint declares its key; no `AnyOf` lists a `.view` key (L136). Flag `module.transport`, `default_enabled=False`, is checked before any data read (L146).
- Apps never import another app's `views`, `urls`, `reports` or `tasks` (ADR-0013). Core imports no app.
- Money: `Decimal`, `quantize_money`, `numeric(12,2)`. An invoiced charge is never edited.
- "Today" is `Tenant.local_date()` (L158). Notice recipients pass the reader's scope check, and sweep notices dedupe (L143, L144).
- Colours are theme tokens only. All strings go in both `messages/en.json` and `ur.json`.
- PRs: `--assignee @me`, labels `needs review` + `feature`, an ELI5 section, a "`test_x` fails when …" line per test, no AI trailer (the repo hook rejects one). Commit, push and PR need the user's go-ahead. The user merges.
- Push with Node 24 on PATH. New worktree: `pnpm install --frozen-lockfile --prefer-offline` and `uv sync`.
- Each PR updates `transport.md` (§4, §16, new §20), the entity doc, `project-status.md` and `deferred-work.md` for what it ships.

## Review Focus

1. **Two invoice runs at once for the same student** (two structures): one transport charge, not two. → D2
2. **Two managers take the last seat together:** one succeeds, one gets 422. → C1
3. **A driver opens another driver's route or manifest by id:** 404, even with role scope `ALL`. → B2, E3
4. **Route change after the month is invoiced:** the family is not billed twice for the same days. → D1, D2
5. **A bus is allocated, then its capacity is edited below its rider count:** refused with a message naming the route. → C1

## PR map

| PR | Branch | Contents | Waits for |
| -- | ------ | -------- | --------- |
| A | `feat/transport-fleet` | App, keys, settings, vehicles, drivers | — |
| B | `feat/transport-routes` | Routes, stops, allocation | A |
| C | `feat/transport-assignments` | Riders, approval, exit, notices | B, **#234** (stacked on #232) |
| D | `feat/transport-billing` | `student_charges`, invoice hook | C, **#231** (it takes `fees_finance/0014`). #241 also edits `_collect_generation_inputs`: rebase if it merges first |
| E | `feat/transport-maintenance` | Maintenance, expenses, manifest, reports, sweeps, delay alerts | D, **#231** |
| F | `feat/transport-dashboard-fleet` | Services, vehicles, drivers, routes, settings screens | B |
| G | `feat/transport-dashboard-riders` | Assignments, maintenance, reports, My route | E, F |
| H | `feat/transport-portal` | Parent and student panel, live E2E | C, G |

If #231 or #234 is still open when its PR starts, stop and tell the user. Do not copy the hook or build on their branches. PR F can fill the wait.

---

## PR A: fleet

### Task A1: App skeleton, keys, flag, settings

**Files:**
- Create `apps/api/apps/transport/{__init__,apps,features,permissions,uploads,notifications,urls,views,constants}.py`, `transport/settings/{services,serializers,viewset}.py`, `transport/tests/{base,factories,test_registry,test_settings}.py`
- Modify `config/settings/base.py` (`MODULE_APPS`, `ENUM_NAME_OVERRIDES`), `config/api_v1.py`, `core/tenancy/models.py` + next free `core/tenancy` migration (`TenantSettings.transport` JSON, default `{}`)
- Docs: this plan; `docs/project-status.md` (transport row; also remove admissions' stale "once its stacked PRs merge")

**Interfaces — produces:**
- `transport_settings() -> TransportSettings` (frozen dataclass: `part_month: PartMonth`, `require_approval: bool`, `fee_head_id: UUID | None`, `billing_starts_on: date | None`)
- `update_transport_settings(*, tenant_id, changes: dict, actor_id) -> TransportSettings`, using `lock_settings_row`; copy the shape of `hr_leave/settings/services.py:150`
- `GET/PATCH /transport-settings`: read `transport.settings.view`, write `transport.settings.update` (both `transport_manager`, `school_admin`)
- `GET /transport-settings/fee-heads`, key `transport.settings.view`: active transport heads from a new `fees_finance.services.fee_heads_in_category(category) -> list[FeeHeadOption]`, because the manager cannot read `/fee-heads`

- [ ] RED:
  - `test_registry`: the default roles for this PR's keys match §4 as amended by decision 16. Each later PR extends it.
  - `test_settings_defaults`: `daily`, `False`, `None`.
  - `test_fee_head_must_be_active_transport_category`: 422 on `fee_head_id`.
  - `test_other_tenants_fee_head_is_refused`.
  - `test_manager_cannot_change_require_approval` (403), and the row is unchanged.
  - `test_module_off_is_403_module_disabled`.
- [ ] Implement, regenerate the contract, GREEN, commit `feat(transport): add module foundation and settings`.

### Task A2: Vehicles

**Files:** create `transport/vehicles/{models,serializers,filters,services,viewset}.py`, `transport/models.py` (re-exports), migrations `0001_initial`, `0002_rls`, `vehicles/tests/`.

**Interfaces — produces:**
- `Vehicle`: entity-doc columns, plus nullable `registration_file` and `insurance_file` FKs to `files`, plus `insurance_alert_stage` and `fitness_alert_stage` (smallint, null; reset when the matching date changes).
- `retire_vehicle(*, vehicle, actor_id) -> Vehicle`
- Endpoints per §16. Upload purpose `transport.vehicle-document`, private to this record kind (L142).

- [ ] RED:
  - `test_registration_no_unique_per_tenant_ignoring_case_and_spaces` (409).
  - `test_capacity_must_be_positive`.
  - `test_retired_vehicle_cannot_be_edited` (422).
  - `test_status_is_not_writable_by_patch`.
  - `test_filter_insurance_expiry_lte`.
  - `test_cannot_attach_another_users_or_purpose_file`.
  - `test_campus_manager_sees_shared_vehicle_not_other_campus`.
  - `test_campus_manager_cannot_create_for_other_campus`.
  - `test_cross_tenant_vehicle_is_404` for read, patch and retire.
- [ ] Implement, audit `:retire` with `record_audit`, GREEN, commit.

### Task A3: Drivers

**Files:** create `transport/drivers/{models,serializers,filters,services,viewset}.py`, migration, tests.

**Interfaces — produces:** `Driver` (decision 17, plus `license_alert_stage`); `driver_is_available(driver, *, on: date) -> list[str]` returning reasons from `inactive`, `staff_exited`, `license_expired`, `on_leave`.

Add to `attendance/services.py`: `staff_on_leave_between(*, staff_ids: Collection[UUID], start: date, end: date) -> set[UUID]`, using the approved-leave query in `hr_leave/analytics/coverage.py:59`. `driver_is_available` calls it with `start = end = on`.

- [ ] RED:
  - `test_driver_role_requires_licence_attendant_does_not`.
  - `test_activation_refuses_expired_licence`.
  - `test_one_driver_record_per_staff` (409).
  - `test_exited_staff_cannot_become_driver`.
  - `test_on_leave_boundaries`: the first and last leave day count, the day after does not.
  - `test_hr_staff_can_view_not_create`.
  - `test_cross_tenant_driver_is_404`, `test_other_tenants_staff_id_is_refused`.
- [ ] Implement, GREEN, commit. Run `change-reviewer`, then open the PR.

---

## PR B: routes

**Amended while building:**
- The stop sequence is a partial unique index and a two-pass renumber. PostgreSQL cannot defer a unique index that has a condition, and soft-deleted stops need one.
- `route_rider_counts` and `narrow_assignments` move to C1, where assignments exist.
- `school_admin` and `school_owner` get route view in PR E, with `transport.report.view`.
- Models stay in `transport/models.py` (ADR-0010).
- `allocate_route` takes only the slots to change, and checks only those that differ.
- A new cover reason, `driver_wrong_role`, for a standing driver whose role was changed.
- Reversed drop times raise no warning.

### Task B1: Routes and stops

**Files:** create `transport/routes/{models,serializers,filters,services,viewset}.py`, `transport/route_stops/{models,serializers,services,viewset}.py`, migration + RLS, tests.

**Interfaces — produces:**
- `Route`, `RouteStop` per the entity doc. The stop `sequence` unique constraint is `DEFERRABLE INITIALLY DEFERRED`, so a reorder is one transaction.
- `reorder_stops(*, route, stop_ids: list[UUID], actor_id) -> list[RouteStop]`, served at `POST /routes/{id}:reorder-stops`; the list must equal the route's live stops.
- `stop_time_warnings(stops) -> list[StopWarning]`: times out of order are returned as `warnings`, never refused (§11).

- [ ] RED:
  - `test_reorder_swaps_first_and_last`.
  - `test_reorder_with_missing_or_foreign_stop_is_422`.
  - `test_unordered_times_save_with_warning`.
  - `test_delete_stop_or_route_in_use_is_409` (completed in C1, once assignments exist).
  - `test_negative_fee_refused`.
  - `test_cross_tenant_route_and_stop_are_404`.
- [ ] Implement, GREEN, commit.

### Task B2: Allocation, cover status and read scope

**Files:** create `transport/routes/allocation.py`, `transport/scope.py`; modify the routes viewset and `vehicles/services.py`.

**Interfaces — produces:**
- `allocate_route(*, route, vehicle_id, driver_id, attendant_id, actor_id) -> Route`; `POST /routes/{id}:allocate`, key `transport.route.update`, audited before and after. A null clears that slot.
- `uncovered_reasons(routes, *, on: date) -> dict[UUID, list[str]]`: a fixed number of queries for any number of routes.
- `narrow_routes(queryset, user)` and `narrow_assignments(queryset, user)` implementing decision 15.
- `route_rider_counts(route_ids, *, from_date) -> dict[UUID, int]`: returns zeros until C1 fills it.

- [ ] RED:
  - `test_vehicle_must_be_active`, `test_driver_on_leave_today_refused`.
  - `test_attendant_slot_refuses_same_person_as_driver`.
  - `test_driver_slot_requires_driver_role`.
  - `test_driver_with_scope_all_sees_only_own_route`, and by id 404.
  - `test_attendant_sees_own_route`.
  - `test_campus_scoped_manager_sees_campus_and_shared_routes`.
  - `test_out_of_scope_vehicle_id_in_allocate_is_refused`.
  - `test_guardian_gets_no_routes`.
  - `test_uncovered_reasons_query_count_is_constant`.
- [ ] Implement, GREEN, commit. The capacity-edit check (Review Focus 5) lands in C1, where riders exist. Run `change-reviewer`, then open the PR.

---

## PR C: assignments (needs #234)

**Amended while building:**

- **Decision 11 changes for replacements under approval.** A running ride stays `active` until its replacement is approved, because ending it at once left the child with no ride when the request was late or rejected.
  - Two partial unique indexes, one for `active` and one for `pending`. A plain new ride is still refused (409) while either exists.
  - `replaces` (nullable self FK) records the ride a request takes over from.
  - Both hold a seat; on one route the student counts once.
  - `:approve` ends the old ride the day before the new one starts. Any approval after the requested start moves that start to today. `:reject` leaves the old ride alone. Approval works if the old ride was ended or deleted meanwhile.
- `:approve` checks the route, the campus and the enrollment again. `:reject` does not.
- `route_rider_counts` is the route's busiest day, not its number of rides: this session's riders and the next one's never share the bus. Pending requests count.
- A start date in the past is checked for seats only from today.
- The services also take `assert_reach`, the campus check `lock_route` needs. A campus-scoped manager cannot fill a shared route (403).
- Replacing a ride on a route the caller cannot change is refused (409), for a manager and for an approver.
- Nobody decides their own request: the creator can neither approve nor reject it.
- An ended ride can only be cut shorter. A replaced request is rejected.
- `narrow_assignments` also covers holders of the assign and approve keys, so approvers see their queue before PR E.
- Families do not see `decision_note` or `created_by`. They get no notice of a request, a rejection, a delete or an exit.
- `:bulk-assign` refuses the whole request for a fault every student shares, and reads the batch once.
- Ride confirmations are sent from a Celery task. A route change also reaches riders who start later.
- `lock_student` and `lock_loaded_student` take `FOR NO KEY UPDATE`, so rows that reference a student can be inserted meanwhile.

### Task C1: Assign, end, delete, capacity

**Files:** create `transport/assignments/{models,serializers,filters,services,viewset}.py`, migration + RLS, tests; modify `scope.py`, `routes/allocation.py`, `vehicles/services.py`.

**Interfaces — produces:**
- `StudentTransportAssignment`: entity-doc columns; statuses `pending`, `active`, `rejected`, `ended`; `decided_by`, `decided_at`, `activated_at`.
- `riding_on(queryset, *, on: date) -> QuerySet` (decision 10).
- `assign_transport(*, student_id, route_id, pickup_stop_id, drop_stop_id, academic_session_id, start_date, replace: bool, actor_id) -> StudentTransportAssignment`. `replace=True` ends the current ride the day before `start_date`, in the same transaction.
- `end_assignment(*, assignment, end_date, actor_id)`; `delete_assignment(*, assignment, actor_id)` for a mistake.
- Endpoints: `POST /students/{id}:assign-transport`, `GET /student-transport-assignments`, `POST …/{id}:end`, `DELETE …/{id}`. The list takes `riding_on=<date>`, which the dashboard uses by default; `status=active` alone would hide riders with a future end date.
- Assigning requires an ACTIVE `StudentEnrollment` in that session, read under the student lock.

Lock order everywhere: student row, route rows by id, vehicle, assignment row. Every write that touches a route takes `lock_route(route_id, assert_reach)` first, with a query-capture test for each new write.

- [ ] RED:
  - `test_last_seat_race_admits_one` (two connections, `TransactionTestCase`).
  - `test_ended_ride_with_future_end_still_holds_seat`.
  - `test_stop_must_belong_to_route`, for pickup and drop.
  - `test_start_must_fall_in_session`, `test_end_before_start_refused`.
  - `test_second_open_ride_is_409`, `test_replace_ends_previous_day_before`.
  - `test_replace_on_same_start_date_is_422`.
  - `test_route_campus_must_match_student_campus`; a route with no campus accepts anyone.
  - `test_withdrawn_and_graduated_students_are_refused`.
  - `test_riding_on_filter_includes_future_ended_ride`.
  - `test_student_outside_callers_scope_is_404`.
  - `test_vehicle_capacity_cannot_drop_below_riders`: 422 naming the route.
  - `test_allocating_too_small_vehicle_refused`.
  - `test_cross_tenant_assignment_is_404`.
- [ ] Implement, GREEN, commit.

### Task C2: Approval and bulk assign

**Interfaces — produces:**
- `decide_assignment(*, assignment, approve: bool, note, actor_id)` at `:approve` and `:reject`.
- `bulk_assign(*, student_ids: list[UUID], …) -> list[BulkOutcome]` at `POST /student-transport-assignments:bulk-assign`: at most 100 students, one savepoint each, students processed in id order; outcomes `assigned`, `refused` (with code), `not_found`.

- [ ] RED:
  - `test_approval_off_is_active_at_once`; `test_approval_on_is_pending_and_holds_seat`.
  - `test_creator_cannot_approve_own` (403).
  - `test_rejected_frees_the_seat`.
  - `test_turning_approval_off_leaves_pending_rows_decidable`.
  - `test_bulk_stops_at_capacity_and_reports_each`.
- [ ] Implement, GREEN, commit.

### Task C3: Student exit and notices

**Files:** modify `transport/apps.py` (`register_exit_handler`), `transport/notifications.py`; create `assignments/exit.py`, `transport/recipients.py`.

**Interfaces — consumes:** `student_management.exit_hooks.register_exit_handler(fn)`, where `fn(student_id=, actor_id=)`.

**Interfaces — produces:**
- `end_on_exit(*, student_id, actor_id)`: sets `end_date` to today on every ride whose end is null or later, whatever its status; rejects pending ones; soft-deletes one that has not started.
- `rider_recipients(*, student_ids) -> dict[UUID, list[Recipient]]`: the student's own account plus guardians with portal access, an active user and `receives_communications`. Same rule as `communication/threads/services/create.py:127`, in one query.
- Templates `transport.assignment-confirmed`, `transport.assignment-ended` and `transport.route-changed`. The last is sent when a stop time, the stop list or the route's shift changes, to that route's riders only: today's and those starting later.

- [ ] RED:
  - `test_withdrawal_ends_ride_without_waiver`, `test_outgoing_transfer_ends_ride`, `test_graduation_ends_ride`.
  - `test_future_ride_removed_on_exit`.
  - `test_exit_cuts_ride_already_ended_for_a_future_date`: seat freed, off the manifest.
  - `test_exit_rejects_pending_request`.
  - `test_guardian_without_portal_access_not_notified`.
  - `test_stop_time_change_notifies_only_that_routes_riders`.
  - `test_rename_only_edit_sends_nothing`.
  - `test_notice_failure_does_not_undo_assignment`.
- [ ] Implement, GREEN, commit. Run `change-reviewer`, then open the PR.

---

## PR D: billing (needs #231)

### Task D1: Pure month calculator

**Files:** create `transport/billing.py`, `transport/tests/test_billing.py` (`SimpleTestCase`).

**Interfaces — produces:**

```python
@dataclass(frozen=True)
class Ride:
    assignment_id: UUID
    start: date
    end: date | None
    rate: Decimal          # full-month price

def month_amounts(rides: Sequence[Ride], *, window: tuple[date, date],
                  part_month: PartMonth) -> dict[UUID, Decimal]: ...
def settle_month(rides: Sequence[MonthRide], *, window: tuple[date, date], part_month: PartMonth,
                 charged_to_removed: Decimal = ZERO) -> dict[UUID, NewCharge]: ...
```

`window` is the calendar month clamped to the session. `daily` is `rate × days ridden ÷ days in window`, both ends inclusive. `full_month` charges the earliest-starting ride in the window its full rate and every other ride zero.

- [ ] RED, exact values:
  - 3000.00 at 30 days, ride from the 16th → 1500.00.
  - One day in a 31-day month at 3100.00 → 100.00.
  - Two rides, 1–10 at 3000.00 and 11–30 at 6000.00 → 1000.00 and 4000.00.
  - The same two rides under `full_month` → 3000.00 and 0.00.
  - A session starting on the 15th, ridden throughout → the full rate.
  - `settle_month`: owed 1000 + 4000 with 3000 charged → 2000.00; every short sequence keeps the rules in ADR-0052.
- [ ] Implement, GREEN, commit.

### Task D2: `student_charges` and the invoice hook

**Files:**
- Modify `fees_finance/models.py`, `services.py` (`generate_invoices`, `_collect_generation_inputs`, `cancel_invoice`, `assert_fee_head_is_unused`), `invoicing.py` (`build_draft`); new migration + RLS. It also adds nullable `FeeInvoice.period_start` and `period_end`, set by generation and backfilled from the monthly label or the session's matching term name
- Create `fees_finance/charge_sources.py`, `transport/charges.py`
- Modify `transport/apps.py` (`register_charge_source`), `core/tenancy/locks.py` (`STUDENT_CHARGES`, next free value after checking open branches)
- Docs: `docs/decisions/0052-student-charges.md` + README, `entities/finance.md`, `fees-finance.md`

**Interfaces — produces:**

```python
class StudentCharge(TenantOwnedModel):
    # student, academic_session, fee_head (FKs, PROTECT); description
    # unit_amount (full-month price), amount > 0 (0 when covered); period_start (first of month), period_end
    # source_module, source_reference; status: pending | invoiced | canceled | waived | covered; waived_by, waived_reason, fixed_discount_given
    # unique (tenant, source_module, source_reference, period_start) where live and not canceled

# charge_sources.py
ChargeSource = Callable[[ChargeRun], Collection[UUID]]   # the pending charges this run may bill
@dataclass(frozen=True)
class ChargeRun:
    tenant_id: UUID
    session_id: UUID
    student_ids: tuple[UUID, ...]
    window: tuple[date, date]
    actor_id: UUID | None
def register_charge_source(fn: ChargeSource, *, applies: Callable[[UUID], bool] = ...) -> None: ...

# services.py
def raise_student_charge(*, tenant_id, student_id, academic_session_id, fee_head_id, description,
    unit_amount, amount, period_start, period_end, source_module, source_reference, actor_id) -> StudentCharge
def cancel_pending_charge(*, charge, actor_id) -> None
def invoiced_months(*, student_ids, session_id, before: date) -> dict[UUID, dict[date, datetime]]
    # month start -> created_at of the student's live invoice covering it, from period_start/period_end
def charges_for_source(*, source_module, source_references) -> QuerySet[StudentCharge]
```

`generate_invoices` order: lock the structure → take `advisory_xact_lock(STUDENT_CHARGES, tenant_id)` → read `already` → call each source with the enrolled students not in `already` → collect inputs, now including the pending charges the sources returned → build drafts → mark charges `invoiced` in the same transaction.

`transport/charges.py: raise_transport_charges(run)`:
1. Return no ids if `module.transport` is off or no fee head is set. Leftover pending charges then stay unbilled.
   Otherwise lock the assignment rows being charged, so `:end` and delete wait for the run.
2. Months are those in the window, plus earlier ones allowed by decision 4.
3. Recompute existing pending charges, and cancel one that now owes zero.
4. Raise the rest through `settle_month`. Return every confirmed id.

- `build_draft(..., charges: list)` appends charge lines before `apply_grants`, with `source_type = InvoiceLineSource.CHARGE`.
- `cancel_invoice` returns its charges to `pending`.
- `delete_assignment` (C1) now refuses with 422 when an invoiced charge exists.

- [ ] RED:
  - `test_rider_gets_one_transport_line_non_rider_none`.
  - `test_line_posts_to_transport_heads_income_account`.
  - `test_two_structures_run_together_charge_once` (two connections).
  - `test_rerun_adds_nothing`.
  - `test_term_run_bills_each_month_once`; `test_monthly_run_after_term_run_adds_nothing`.
  - `test_assigned_after_invoice_is_caught_up_next_run`.
  - `test_fee_set_later_does_not_back_bill`.
  - `test_holiday_month_never_invoiced_is_not_caught_up`.
  - `test_route_change_after_invoice_bills_only_the_difference`.
  - `test_price_rise_leaves_invoiced_charge_unchanged`.
  - `test_transport_head_discount_and_all_heads_scholarship_apply`.
  - `test_cancel_then_regenerate_bills_again_once`.
  - `test_transport_off_or_no_head_leaves_invoices_unchanged`, including after a cancelled invoice left a pending charge.
  - `test_approved_after_invoice_is_caught_up`.
  - `test_renamed_term_is_still_caught_up`.
  - `test_delete_waits_for_run_then_refuses` (two connections).
  - `test_charge_only_invoice_skips_fixed_all_heads_grant`.
  - `test_expired_grant_does_not_reduce_catch_up_line`.
  - `test_transport_source_is_registered`.
  - `test_transport_head_in_use_cannot_be_deleted`.
  - `test_student_charges_are_tenant_isolated`.
  - Extend `test_generating_a_whole_session_is_a_bounded_number_of_queries` to cover riders.
- [ ] Implement, GREEN, commit.

### Task D3: Waive a charge, bill a student now

**Files:** modify `fees_finance/{services,serializers,views,urls,permissions,filters}.py`, tests.

**Interfaces — produces:**
- `GET /student-charges` (`fees.charge.view`), filters `student_id`, `status`, `source_module`.
- `waive_student_charge(*, charge, reason, actor_id)` at `POST /student-charges/{id}:waive` (`fees.charge.waive`): pending only, audited.
- `invoice_student_charges(*, student_id, session_id, through: date, actor_id) -> FeeInvoice | None` at `POST /students/{id}:invoice-charges` (`fees.invoice.create`, `Idempotency-Key` required). It takes the same advisory lock, runs the sources for the month of `through` plus catch-up months, and issues one invoice with `fee_structure` NULL and label `Charges <invoice_no>`. It accepts students with no active enrolment.

- [ ] RED:
  - `test_waived_charge_is_not_raised_again`; `test_waive_needs_reason_and_pending`.
  - `test_transport_manager_cannot_waive` (403).
  - `test_leaver_is_billed_for_days_ridden`.
  - `test_rider_added_after_last_run_is_billed`.
  - `test_bill_now_then_monthly_run_does_not_repeat_charge`.
  - `test_nothing_owed_creates_no_invoice`.
  - `test_same_key_creates_one_invoice`; `test_cross_tenant_charge_and_student_are_404`.
- [ ] Implement, GREEN, commit. `change-reviewer` is told this is a money change. Open the PR.

---

## PR E: maintenance, manifest, reports, sweeps (needs #231)

### Task E1: Maintenance and expense

**Files:** create `transport/maintenance/{models,serializers,filters,services,expenses,viewset}.py`, migration + RLS, tests.

**Interfaces — consumes:** `fees_finance.services.record_module_expense(...)`, `inventory_assets` `resolve_supplier(...)`. Write `expenses.py` from that function's contract; the similar inventory file is in #246, which this PR does not wait for.

**Interfaces — produces:** `VehicleMaintenance` per the entity doc plus:
- `due_notified_for` (date, null);
- `expense_category_id`, `payment_method`, `tax_amount`, required on `:complete` when there is a cost and finance is on; the category defaults from a new `default_expense_category_id` transport setting;
- `down_from` and `down_until` (dates, for downtime days);
- `repeat_months` (smallint, null): on completion, `next_due_on = performed_on + repeat_months`.

`GET /vehicle-maintenance/expense-categories` (`transport.maintenance.view`) serves the options from a finance service. Finance's field errors map to this form's fields. Services: `start_maintenance`, `complete_maintenance`, `cancel_maintenance`. Vehicle status follows its jobs: `in_maintenance` while any job is `in_progress`, else `active`.

- [ ] RED:
  - `test_complete_requires_idempotency_key`; `test_same_key_replays_one_expense`.
  - `test_second_complete_with_new_key_is_refused`.
  - `test_expense_is_submitted_not_approved`.
  - `test_completes_without_expense_when_finance_off`; `test_zero_cost_posts_no_expense`.
  - `test_missing_category_is_a_field_error`; `test_other_tenants_category_is_refused`.
  - `test_repeat_months_sets_next_due`, including 31 January + 1 month.
  - `test_vehicle_stays_down_while_second_job_open`.
  - `test_start_makes_its_routes_uncovered`.
  - `test_odometer_cannot_go_below_last_reading`.
  - `test_retired_vehicle_refuses_new_job`.
  - `test_supplier_refused_when_inventory_off`; `test_cross_tenant_maintenance_is_404`.
- [ ] Implement, GREEN, commit.

### Task E2: Daily sweep and delay alerts

**Files:** create `transport/tasks.py`, `transport/reminders.py`, `routes/delays.py`; modify Celery routes and beat in `config/settings/base.py`.

**Interfaces — produces:** task `transport_daily_notices`, using `for_each_tenant(step, job=..., atomic=True)`:
- `transport.compliance-expiry` at 30 and 7 days, using a stored stage so a missed night catches up (copy `admissions/admission_decisions/services/offers.py:116`).
- `transport.vehicle-maintenance-due`, once per due date; also sent when a job starts and takes the vehicle down.
- `transport.route-uncovered`, once per route per day.

`report_delay(*, route, shift, minutes, reason: DelayReason, actor_id) -> int` sends `transport.trip-alert` to today's riders.

- [ ] RED:
  - `test_sweep_twice_sends_once`; `test_missed_t30_still_sends_before_t7`.
  - `test_renewed_insurance_resets_stage`.
  - `test_disabled_tenant_is_skipped`; `test_one_failing_tenant_does_not_stop_others`.
  - `test_recipient_must_reach_the_vehicles_campus`.
  - `test_driver_can_report_only_own_route` (404).
  - `test_delay_reaches_todays_riders_only`; `test_repeat_delay_with_same_key_sends_once`.
- [ ] Implement, GREEN, commit.

### Task E3: Manifest and reports

**Interfaces — produces:**
- `GET /routes/{id}/manifest?date=&shift=&format=json|pdf`: key `transport.route.view`, `DenyRestrictedPrincipals`, narrowed by `narrow_routes`, rendered with `render_pdf`. Rows in stop order: student name, class and section, stop, time, emergency contact phone. No fees and no medical notes.
- `GET /transport-reports/{kind}` and `POST …:export` for `fleet-register`, `route-utilization`, `maintenance-cost`, `billing-reconciliation`. Copy `hr_leave/reports/viewset.py`, including `scope_permission_payload`.
- Reconciliation states: `billed`, `not_yet_invoiced`, `needs_bill_now` (left, or session runs finished), `no_fee_set`, `waived`, `over_billed` (with the amount).
- `maintenance-cost` includes downtime days.

- [ ] RED:
  - `test_driver_cannot_open_other_manifest` (404).
  - `test_guardian_refused_on_their_child_route_manifest`.
  - `test_manifest_for_past_date_shows_riders_of_that_day`.
  - `test_afternoon_manifest_uses_drop_stop`.
  - `test_manifest_escapes_student_name_html`.
  - `test_reconciliation_states`, one case per state.
  - `test_cost_per_km_blank_when_odometer_missing`.
  - `test_export_uses_requesters_scope`.
- [ ] Implement, GREEN, commit. Run `change-reviewer`, then open the PR.

---

## PR F: dashboard, fleet and routes

### Task F1: Services and shell

**Files:** `apps/dashboard/src/services/modules/transport/<resource>/` (ADR-0019 five-file shape), `endpoints-transport.ts`, `types-transport.ts`, `services/index.ts`; `config/paths.ts`, `config/menu-config.ts`; `features/transport/transport-sections.ts`; `app/(app)/transport/{layout,page}.tsx`; both message files.

`services/types.ts` has 399 of its 400 allowed lines, so split a block out before adding the re-export.

- [ ] Tests: menu entry shown per permission; service calls hit the generated paths; every filter is in its query key (L149).

### Task F2: Vehicles, drivers, settings

- Lists with `paged-grid-card`, URL state and filters. Forms use `useFormDialogSubmit`. Expiry badges for expired and due within 30 days. Retire uses `useConfirmAction`.
- Move `ReportStaffPicker` from `features/hr/reports/` to `components/staff-picker.tsx` and update HR's import.
- [ ] Jest for each branch (loading, empty, error, no permission, module off; L156). Playwright mocked `transport-fleet.spec.ts`.

### Task F3: Routes and stops

- Route list with cover status and riders/capacity. Detail page with stop editor and allocate dialog.
- Stop reordering copies `features/website/gallery/gallery-items.tsx`: drag plus move buttons, saving the whole order.
- [ ] Tests: reorder by keyboard; failed save restores the order; time warning shown without blocking; allocate refusal shows on the right field.
- [ ] Run `change-reviewer`, then open the PR.

---

## PR G: dashboard, riders and operations

### Task G1: Assignments

- List, assign dialog (`StudentPicker`, route, stops, start date, monthly fee preview), change route, end, delete, bulk assign (students filtered by class) with per-student results, and an approval queue shown only when the setting is on.
- [ ] Tests: full route shows the seat message; change route sends `replace: true`; ending in an invoiced month warns that no credit is automatic; own request has no approve button.

### Task G2: Maintenance, reports, My route, charges

- Fees screens: a pending-charges list with Waive (`ReasonDialog`) and Bill now, for accountants.
- Maintenance list with start, complete and cancel; complete uses `useIdempotencyKey`. Completed work has "Correct odometer" (`POST /vehicle-maintenance/{id}:correct-odometer`).
- Reports use `components/reports/*`. An export's file comes from `POST /transport-reports/exports/{job_id}:download`; `/files/{id}:download` returns 404 for transport exports.
- "My route" for `transport_staff`: today's manifest and Report delay, usable at 360 px width.
- [ ] Tests: double-click on complete sends one key; failed export shows the fixed message (L153); driver with no route sees an empty state.
- [ ] Playwright mocked specs, including phone width. Run `change-reviewer`, then open the PR.

---

## PR H: portal and live lane

### Task H1: Portal panel

**Files:** `parent_portal/services.py` (`MODULE_CARDS["transport"]`, `_transport_cards(user, ids)`), `serializers.py`; dashboard `portal-nav-items.ts`, `Paths.PORTAL_TRANSPORT`, `app/(portal)/portal/[studentId]/transport/page.tsx`, `features/portal/transport/`.

The payload shows route, stop, times, vehicle registration, driver's name and monthly fee. No driver phone number and no other children.

- [ ] Tests:
  - `test_guardian_reads_own_child_only` (404 for another child).
  - `test_revoked_portal_access_is_404`.
  - `test_student_sees_own_ride`.
  - `test_home_card_query_count_is_constant`.
  - The panel is absent when the module is off; the no-ride state is shown.

### Task H2: Live E2E and closing docs

**Files:** `transport/management/commands/seed_e2e_transport.py`, called by name from `seed_e2e_data.py`; `e2e/tests/live/api/transport.spec.ts`; one live browser spec.

- [x] (written, never run) Live: another tenant's vehicle, route, assignment and manifest are 404; a driver sees one route; assign → generate invoice → guardian sees the transport line.
- [x] Close the transport items in `deferred-work.md` (:1586, :1886, :2032). Record why there is no clearance blocker in `student-management.md` §7.2. Update `project-status.md`; "full-stack done" waits for the merge and the first live run.
- [ ] Run `change-reviewer`, then open the PR.

---

## Verification

1. CI green on each PR: API tests with 85% coverage, `makemigrations --check`, OpenAPI drift, RLS coverage, frontend, mocked E2E.
2. After H merges, dispatch `e2e-live` and read the transport specs.
3. Manual pass on the local stack: add a bus and driver, build a route, assign a student, run monthly invoicing, open the invoice as the guardian, print the manifest as the driver, withdraw the student and see the ride end.

## Risks

| Risk | Handling |
| ---- | -------- |
| PR D changes invoice generation for every school | Hook does nothing when transport is off or no head is set, with a test. The money change is alone in its own PR. |
| #231 or #234 stays open | A, B and F can proceed; C, D and E wait and the user is told. |
| Migration and ADR numbers clash with other sessions | Take the next free number at rebase; ADR-0052 is the first number clear of every open branch. |
| One lock per school serialises invoice runs | Runs are background jobs; the second one waits. |

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-25
- **Verdict:** REVISE — right architecture; fix late-approval billing, manifest access, exit handling, the expense inputs and the missing way to waive or collect a charge before approval.
- **Findings addressed:** all 19. 1 → decision 4, D2. 2 → decision 15, E3. 3 → decision 13, C3. 4 → E1. 5 → decision 6a, D3. 6, 7, 17 → D2. 8, 18 → C1. 9 → decision 12, A1. 10 → decision 16, A1. 11 → A1. 12 → decision 15a, A2, B2. 13 → decision 8, D2. 14 → D2 (`period_start`/`period_end` columns). 15 → PR map, E1 (does not wait for #246). 16 → C3, E1, E2, G1 and the deferred list. 19 → ADR-0052 links its sources.
- **Unresolved:** three points for the user to confirm on approval: no transport clearance blocker (decision 13), discounts also reduce transport (decision 8), part months charged by day by default (decision 2).
