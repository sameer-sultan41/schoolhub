# Module: Transport Management

> **Agent Context** — Load this block first.
> **Summary:** Manages the school's transport operation: vehicles and their compliance documents, drivers (linked to staff records), routes with ordered stops, student route/stop assignments, driver/vehicle route allocation, and vehicle maintenance. Transport fees are billed through fees-finance fee heads; live GPS tracking is a marked future integration. Business value: safe, auditable student transport with costs and fees flowing through the standard finance rails.
> **Co-load with:** `../02-architecture/auth-and-rbac.md` · `../05-database/entities/library-transport-inventory.md` · `fees-finance.md` · `staff-management.md`
> **Owns entities:** vehicles, drivers, routes, route_stops, student_transport_assignments, vehicle_maintenance
> **Depends on modules:** staff-management, student-management, fees-finance, communication, school-organization, inventory-assets

## 1. Purpose

This module runs everything on wheels: the vehicle fleet (registration, capacity, insurance/fitness expiry), drivers and transport staff (each linked to a `staff` record for HR/payroll continuity), routes composed of ordered stops with pickup/drop times, per-student transport assignments (route + pickup/drop stop, session-bound), and scheduled/reactive vehicle maintenance. It answers, at any moment: which students ride which vehicle, driven by whom, boarding where.

## 2. Business Objective

- Student safety and accountability: a complete manifest per vehicle per day.
- Compliance: never miss an insurance/fitness/license expiry (automated alerts).
- Revenue accuracy: every assigned student is billed the correct stop/route fee via fees-finance.
- Cost control: maintenance history per vehicle feeds cost-per-kilometer reporting.

## 3. Target Users

| Role | How they use this module |
| ---- | ------------------------ |
| `transport_manager` | Fleet, drivers, routes/stops, assignments, maintenance, reports |
| `transport_staff` | Views own route, stop list, student manifest; reports trip issues |
| `school_admin` | Policy/fee-head mapping oversight, approvals where configured |
| `accountant` | Sees transport fee heads and billing outcomes in fees-finance |
| `guardian` / `student` | Views assigned route, stop, timings in the portal |
| `hr_staff` | Driver license/verification documents alongside staff records |

## 4. Permissions

Permissions follow the RBAC model in [`auth-and-rbac.md`](../02-architecture/auth-and-rbac.md). Module-specific action verb declared here: `assign`. `transport_staff` sees only the routes they run; the queryset narrows this, not a record scope (§20).

| Permission key | Description | Default roles |
| -------------- | ----------- | ------------- |
| `transport.vehicle.view/create/update/delete` | Fleet management; `:retire` needs `delete` | `transport_manager` (view also `school_admin`) |
| `transport.driver.view/create/update` | Driver records (license, verification) | `transport_manager`, `hr_staff` (view) |
| `transport.route.view/create/update/delete` | Routes, stops and allocation (`update`) | `transport_manager`; view: `school_admin`, `school_owner` (through `transport.report.view`), `transport_staff` (own routes only, §20) |
| `transport.trip-alert.create` | Report a delay on a route one can see | `transport_manager`, `transport_staff` (own routes) |
| `transport.assignment.assign` | Assign students to routes, end their rides, delete mistakes. Also needs `students.student.view` | `transport_manager` |
| `transport.assignment.approve` | Approve or reject a requested ride, never one's own request | `school_admin`, `school_owner` |
| `transport.assignment.view` | View rides, narrowed by who is asking (§20) | `transport_manager`, `transport_staff` (own routes), `school_admin`, `school_owner`, `guardian` (own children), `student` (own) |
| `transport.maintenance.view/create/update` | Maintenance scheduling and logging; `:start`, `:complete`, `:cancel` and `:correct-odometer` need `update` | `transport_manager` |
| `transport.report.view/export` | Transport reports; `view` also opens every route in its scope to a holder of `transport.route.view` | `transport_manager`, `school_admin`, `school_owner`; view also `accountant` |
| `transport.settings.view/update` | Transport settings (part-month rule, assignment approval, fee head). Changing the approval switch also needs `school.settings.update` | `transport_manager`, `school_admin` |

## 5. Main Features

1. **Vehicle management** — fleet register: registration number, type, capacity, ownership (owned/leased/contracted), insurance & fitness expiries, status (`active/in_maintenance/retired`).
2. **Driver management** — driver/conductor/attendant records linked 1:1 to `staff`; license number/type/expiry, background-verification date (recommendation); availability status.
3. **Routes & stops** — named routes per campus/shift with ordered stops (sequence, pickup/drop times, optional geo-coordinates and stop-level fee tier).
4. **Student assignments** — session-bound assignment of a student to route + pickup stop (+ optional different drop stop); capacity-checked; drives billing.
5. **Driver/vehicle allocation** — current vehicle, driver, and attendant per route; substitution handling for absence.
6. **Vehicle maintenance** — scheduled services and reactive repairs with odometer, cost (posted to finance `expenses`), workshop (`suppliers`), and next-due tracking.
7. **Transport fees** — stop/route fee mapped to a fees-finance `fee_heads` entry; assignment changes trigger billing adjustments there (fees-finance owns invoicing).
8. **Tracking integration (future)** — GPS/live tracking is explicitly deferred; `vehicles.gps_device_id` and SSE/WebSocket groundwork reserve the slot (recommendation, scope §21).

## 6. Sub-features

- **Fleet:** document uploads (registration, insurance) via `files`; expiry alert thresholds; seat-capacity utilization view.
- **Drivers:** license-expiry alerts; duty roster view; link to staff attendance/leave (absence surfaces as route uncovered).
- **Routes:** morning/afternoon/both shift variants; printable route sheet + student manifest (PDF); stop reorder tool.
- **Assignments:** bulk assign by class/area; copy a route's riders to the next session; waitlist when a vehicle is full (recommendation); start/end dating for mid-session changes; sibling-grouping helper.
- **Maintenance:** recurring schedules (by months or km), cost history, downtime log feeding availability.

## 7. Workflows

**Student transport assignment → billing:**

```mermaid
flowchart TD
    A[Guardian requests transport / admin initiates] --> B[transport_manager picks route and pickup stop]
    B --> C{Seat available on route vehicle?}
    C -- no --> D[Waitlist or alternative route offered]
    C -- yes --> E[student_transport_assignments row: active, start_date]
    E --> F[Fee mapping: stop/route tier to fee_heads]
    F --> G[fees-finance adds transport line to student's fee schedule]
    G --> H[Guardian notified: route, stop, timings, fee]
    H --> I{Change or withdrawal later?}
    I -- yes --> J[Assignment end_date set; fees-finance prorates per tenant policy]
```

Actors: `transport_manager` (assign), fees-finance (billing, proration policy). No approval gate by default; tenants may add one (configurable workflow, recommendation).

**As built:** a full route is refused, with no waitlist. A family asks the office for a ride; there is no request form in the portal. Billing adds a line to the student's normal monthly invoice, priced from the pickup stop, else the route, and split by day in a part month unless the school chooses whole months. A change after invoicing gives no automatic credit. The details are in §20.

**Maintenance cycle:** system flags due service (date/km) → `transport_manager` schedules with workshop supplier → vehicle set `in_maintenance` (routes show uncovered → substitute vehicle allocated) → work done, cost + odometer logged → expense posted to finance `expenses` → vehicle `active`, next-due computed.

**Driver absence:** staff leave approval (hr-leave) emits event → route flagged uncovered → manager allocates substitute driver → manifest and guardians notified of any timing change.

## 8. User Journeys

- **Transport manager (daily):** dashboard shows two license expiries in 30 days and one route uncovered (driver on leave) → allocates the spare driver → mid-morning, logs a completed brake job on Bus 4 with the invoice → afternoon, assigns three new admissions to Route B and watches billing lines appear.
- **Transport staff (driver):** opens own-route view: today's manifest of 38 students, stop order and times; reports a delay which notifies affected guardians (via communication).
- **Guardian:** sees the child's route, stop, and pickup time in the portal; gets a notification when the stop time shifts by 10 minutes.

## 9. Inputs

- Vehicle registration/compliance data + document uploads; odometer readings.
- Driver license/verification details (alongside staff records).
- Route/stop definitions incl. times, sequence, coordinates, fee tier.
- Assignment requests (student, route, stop, start date); withdrawal dates.
- Maintenance schedules, work logs, invoices/costs.

## 10. Outputs

- Records: `vehicles`, `drivers`, `routes`, `route_stops`, `student_transport_assignments`, `vehicle_maintenance` (+ posted `expenses` in finance).
- Documents: route sheets, per-vehicle student manifests (PDF), fleet compliance register export.
- Events emitted: `transport.assignment.created/ended`, `transport.route.changed`, `transport.vehicle.maintenance-due` (webhook-eligible).
- Billing signals to fees-finance (fee-head mapping per assignment).

## 11. Validations

- `registration_no` unique per tenant; `drivers.staff_id` unique per tenant (one driver record per staff member); license expiry must be future-dated on activation.
- Route stop `sequence` unique within a route; pickup/drop times must be ordered along the sequence (warning, not hard block — recommendation).
- One active assignment, and one pending request, per student and session; an assignment's stops must belong to the assigned route; riders on any one day ≤ vehicle capacity (hard block; no waitlist).
- A vehicle `in_maintenance`/`retired` cannot be a route's current vehicle; a driver on approved leave cannot be the route's driver for those dates.
- Assignments are session-bound (`academic_sessions`); ending an assignment requires an end date ≥ start date; part months are priced by `transport/billing.py` (§20). An invoiced ride cannot be deleted (422).
- Maintenance cost posting is idempotent (one finance expense per maintenance row).

## 12. Notifications

| Event | Recipients | Channels | Template ref |
| ----- | ---------- | -------- | ------------ |
| Ride confirmed (assigned, or approved when the school approves rides) | Guardian, student | in-app, email | `transport.assignment-confirmed` |
| Ride ended | Guardian, student | in-app, email | `transport.assignment-ended` |
| A stop time, the stop list or the shift changed: one notice, 15 minutes after the last change | That route's riders, today's and those starting later: guardian, student | in-app, email | `transport.route-changed` |
| Insurance or fitness expiring (T-30/T-7/T-0), then weekly while expired | Holders of `transport.vehicle.view`: `transport_manager`, `school_admin` | in-app, email | `transport.compliance-expiry` |
| Driving licence expiring (T-30/T-7) | Holders of `transport.driver.view`: `transport_manager`, `hr_staff` | in-app, email | `transport.compliance-expiry` |
| Maintenance due / vehicle down | Holders of `transport.maintenance.view`: `transport_manager` | in-app, email | `transport.vehicle-maintenance-due` |
| A route with riders cannot run today | Holders of `transport.route.view` and `transport.route.update`: `transport_manager` | in-app, email | `transport.route-uncovered` |
| Delay reported | Today's riders: guardian, student | in-app, email | `transport.trip-alert` |

Staff are told only about records their role scope reaches. A record shared by all campuses is told to roles that cover the whole school.

Channels and delivery behavior follow [`notifications.md`](../02-architecture/notifications.md).

## 13. Reports

- **Fleet & compliance register:** vehicles with document expiries, status; filters: campus, status; export XLSX/PDF.
- **Route utilization:** capacity vs. assigned per route/shift; under/over-utilized routes.
- **Maintenance cost report:** cost per vehicle, per km (odometer-based), downtime days; period filters.
- **Transport billing reconciliation:** what each student's riding comes to per month vs. the transport charges raised for it.
- **Manifest:** per route, shift and day, printable. Needs `transport.route.view`; drivers and attendants see own-route manifests only, for today only.

**In the reporting catalog** ([reporting-analytics](reporting-analytics.md) §20) the first four reports hold the same rows, by the same keys and record scope, so an accountant can run them and not export them. The manifest is left out, because it is one route's list for one day. The home page's maintenance figure counts the jobs the maintenance reminders use: due today or earlier, and not on a retired vehicle.

## 14. AI Capabilities

Cross-referenced to [`ai-features.md`](../04-ai/ai-features.md).

- **`AI-TRN-01` Route optimization suggestions** — proposes stop ordering/route splits from stop coordinates, student counts, and time windows; suggestions only, `transport_manager` applies changes manually (human approval required).
- **`AI-TRN-02` Predictive maintenance** — flags vehicles with anomalous maintenance frequency/cost patterns and predicts next-failure windows from service history and odometer trends; advisory, never auto-schedules.
- **`AI-TRN-03` Transport Q&A for staff** — natural-language queries over own-scope transport data ("which routes are over 90% full?"), read-only under the caller's permissions.

## 15. Database Entities

Owned tables (tenant-scoped, RLS; column specs in [`entities/library-transport-inventory.md`](../05-database/entities/library-transport-inventory.md)):

- `vehicles` — fleet register with compliance dates and status.
- `drivers` — transport staff records linked to `staff`, license/verification data.
- `routes` — named route + current vehicle/driver allocation, shift.
- `route_stops` — ordered stops with times, coordinates, fee tier.
- `student_transport_assignments` — session-bound student ↔ route/stop links.
- `vehicle_maintenance` — service/repair events with cost posting reference to finance `expenses`.

Transport fee amounts and invoicing live entirely in fees-finance (`fee_heads`, `fee_structures`, `fee_invoices` — [`entities/finance.md`](../05-database/entities/finance.md)).

## 16. API Requirements

Conventions per [`api-architecture.md`](../02-architecture/api-architecture.md).

- `GET/POST /api/v1/vehicles` · `PATCH /api/v1/vehicles/{id}` · `POST /api/v1/vehicles/{id}:retire` · `GET /api/v1/vehicles/{id}/registration-file:download` · `GET /api/v1/vehicles/{id}/insurance-file:download` — filters: `status`, `vehicle_type`, `campus_id`, `insurance_expiry__lte`, `fitness_expiry__lte`
- `GET/POST/PATCH /api/v1/drivers` — filters: `status`, `transport_role`, `campus_id`, `license_expiry__lte`
- `GET/POST/PATCH/DELETE /api/v1/routes` · `GET/POST /api/v1/routes/{id}/route-stops` · `GET/PATCH/DELETE /api/v1/routes/{id}/route-stops/{stop_id}` · `POST /api/v1/routes/{id}:reorder-stops` · `POST /api/v1/routes/{id}:allocate` (vehicle, driver and attendant; audited) · `POST /api/v1/routes/{id}:report-delay` (`Idempotency-Key` required) — route filters: `status`, `shift`, `campus_id`, `vehicle_id`
- `POST /api/v1/students/{id}:assign-transport` · `POST /api/v1/student-transport-assignments:bulk-assign` · `GET/POST /api/v1/student-transport-assignments:copy-riders` (check, then copy a route's riders to the next session) · `GET /api/v1/student-transport-assignments` · `GET/DELETE /api/v1/student-transport-assignments/{id}` · `POST /api/v1/student-transport-assignments/{id}:end` · `:approve` · `:reject` — filters: `riding_on` (a date), `route_id`, `stop_id`, `student_id`, `academic_session_id`, `status`
- `GET/POST/PATCH /api/v1/vehicle-maintenance` · `POST /api/v1/vehicle-maintenance/{id}:start` · `POST /api/v1/vehicle-maintenance/{id}:complete` (submits the expense; `Idempotency-Key` required) · `POST /api/v1/vehicle-maintenance/{id}:cancel` · `POST /api/v1/vehicle-maintenance/{id}:correct-odometer` · `GET /api/v1/vehicle-maintenance/expense-categories` — filters: `status`, `maintenance_type`, `vehicle_id`, `campus_id`, `due_by`, `performed_on__gte`, `performed_on__lte`
- `GET/PATCH /api/v1/transport-settings` · `GET /api/v1/transport-settings/fee-heads` and `/expense-categories` (the active transport heads and expense categories the settings form offers)
- `GET /api/v1/routes/{id}/manifest?shift=&date=&format=json|pdf` (drivers and attendants: own route, today only)
- `GET /api/v1/transport-reports/{kind}` · `POST /api/v1/transport-reports/{kind}:export` (CSV, XLSX or PDF; 202 + job) · `POST /api/v1/transport-reports/exports/{job_id}:download` (the requester only) · `GET/POST /api/v1/transport-reports/billing-reconciliation:bill-now` (`month`, `campus`; see §13's Bill now) — kinds: `fleet-register`, `route-utilization`, `maintenance-cost`, `billing-reconciliation`; filters: `campus`, `status`, `on`, `start_date`, `end_date`

## 17. Integration Requirements

- **fees-finance** (internal): fee-head mapping, billing adjustments, maintenance expense posting.
- **hr-leave / staff-management** (internal): driver identity, leave events for coverage.
- **Notification service** for guardian/manager alerts.
- **GPS/telematics providers:** future integration (scope §21) — reserved via `gps_device_id` and the SSE channel in [`api-architecture.md`](../02-architecture/api-architecture.md) §3; explicitly **not** in v1 (recommendation).

## 18. Dependencies on Other Modules

| Module | Direction | What is shared |
| ------ | --------- | -------------- |
| staff-management | reads | `staff` identity behind drivers, documents |
| hr-leave | consumes | driver leave/absence events |
| student-management | reads | students for assignments, withdrawal events (auto-end assignment) |
| fees-finance | writes/reads | transport fee heads & billing; maintenance expenses |
| school-organization | reads | campuses, academic sessions |
| inventory-assets | optional reads | shared `suppliers` for workshops; vehicle spares as stock items |
| communication | uses | all notifications; parent-portal serves route/stop view |

## 19. Open Questions / Recommendations

- Live GPS tracking, guardian bus-approach alerts, and boarding scans (RFID) are **future enhancements** (scope §21); v1 keeps schema hooks only (recommendation).
- Whether transport assignment requires an approval step (fee commitment): default no; configurable per tenant (recommendation).
- Contracted-fleet operators (third-party buses): modeled as `ownership=contracted` + `suppliers`; a full operator-contract module is deferred.
- Stop-level vs. route-level fee tiers: both supported (stop tier overrides route default) — confirm with client at Phase 0.

## 20. Implementation status

Plan: [`2026-12-25-transport.md`](../superpowers/plans/2026-12-25-transport.md).

### Built (PR A: fleet)

`apps/api/apps/transport/`, one package per resource ([ADR-0010](../decisions/0010-backend-module-layout.md)). Every route needs `module.transport` (403 `module_disabled`), which is off by default.

- **`/transport-settings`** reads and writes `tenant_settings.transport`:
  - `part_month`: `daily` (default) charges a part month by days ridden; `full_month` charges all of it.
  - `require_approval`: off by default. Changing it also needs `school.settings.update`, because it is a check on the transport manager.
  - `fee_head_id`: the active transport-category fee head riders are billed under. While it is null, nobody is billed.
  - `billing_starts_on`: the first of the first month riders are billed for. It becomes the current month (school's timezone) when a fee head is first set, and changing or clearing the head later leaves it. Any date sent is stored as the first of its month. It can be moved, not removed (422).
- **`/transport-settings/fee-heads`** lists the heads to choose from, because a transport manager cannot read `/fee-heads`. It is empty while fees-finance is off.
- **`/vehicles`** is the fleet register.
  - Registration numbers are unique per school among vehicles that are not retired, ignoring case and spaces (409).
  - A vehicle with no campus is shared: campus-scoped roles see it but cannot edit, claim or retire it (403).
  - `:retire` is final, and frees the registration number so the vehicle can be registered again. A retired vehicle refuses edits, and `status` is never writable through `PATCH`.
  - The registration and insurance documents (`transport.vehicle-document`) must be the caller's own upload when attached, and are signed only by the vehicle's own download routes.
- **`/drivers`** holds one record per staff member: driver, conductor or attendant.
  - Only the `driver` role needs a licence number and expiry; a database check enforces it.
  - Activation needs a licence that expires after today and a staff member who has not left. A lapsed active record can still be corrected or deactivated.
  - Campus scope follows the staff record's campus, and `staff_id` accepts only staff the caller may read (`staff.staff.view`).
  - A deleted staff record counts as having left. The licence number is redacted in the audit log.
  - `drivers.services.unavailable_reasons` answers `inactive`, `staff_exited`, `license_expired` or `on_leave` for a date. Route allocation (PR B) uses it.
- **Alert stages.** `insurance_alert_stage`, `fitness_alert_stage` and `license_alert_stage` record the reminder already sent for the current date and clear when the date changes. "Built (PR E: notices)" below sends them.

### Built (PR B: routes)

- **Who sees which route** (`transport/scope.py`). A holder of `transport.route.update` or `transport.report.view` sees every route within that key's scope. Anyone else holding `transport.route.view` sees only the routes they drive or attend, while their driver record is active. This is narrowed in the queryset, because a driver's role may be given at `all`. At the `assigned` scope ("Assigned classes and people"), transport reaches the routes the holder drives or attends, with the riders and the vehicle on them (`filter_assigned_to_user` in `transport/models.py`). Guardians and students have no route access; their assignment will carry the route and stop.
- **`school_admin` and `school_owner`** hold `transport.route.view` and see every route through `transport.report.view`.
- **Writes lock the route first** and check its campus again on the locked row, so a route moved to another campus meanwhile is a 404. `:allocate` then locks the vehicle and the crew.
- **Shared routes.** A route with no campus is visible to campus-scoped roles, which cannot change it, its stops or its crew (403).
- **Stops** are added at the end and moved with `:reorder-stops`, which takes every stop of the route exactly once.
  - Times out of order come back as `warnings` on the stop (`pickup_out_of_order`, `drop_out_of_order`) and never block a save. Drop times may run in the same order as the pickups or in reverse; the direction with fewer breaks is assumed.
- **Fees** (`default_fee_amount`, a stop's `fee_amount`) are per month. The stop's amount wins.
- **`:allocate`** sets the vehicle, driver and attendant. A null clears a slot, and one left out stays as it is.
  - Only a slot that changes is checked: the vehicle must be active, the driver must have the `driver` role, and both people must be available today.
  - One vehicle or driver may serve several routes, for consecutive runs.
  - Vehicle and crew ids resolve within what the caller may read, checked again under the lock. The row a slot already holds may always be sent back.
- **`uncovered_reasons`** on every route says why it cannot run today, such as `no_vehicle` or `driver_on_leave`. An inactive route has none. A reader who may not open the driver's record, such as the route's own crew, gets `driver_unavailable` for every reason about the driver.
- **`warnings`** on every route names its vehicle's expired papers: `vehicle_insurance_expired`, `vehicle_fitness_expired`. A paper is good on its expiry day. They do not make the route uncovered, and `:allocate` still accepts the vehicle ([ADR-0077](../decisions/0077-grouped-route-notices-and-expired-papers.md)). Every reader of the route sees them, its crew included.

### Built (PR C: assignments)

- **Who rides is decided by dates, not `status`** (`assignments/riders.py`). A ride runs from `start_date` to the earlier of `end_date` and the session's last day. `:end` sets `ended` at once, but the student rides, and holds the seat, until `end_date`. Use `?riding_on=<date>` for a day's riders.
- **Assigning** needs an active student, enrolled in that session, and an active route. A route with a campus takes only that campus's students; one without takes anyone.
  - A new ride is refused (409) while the student has an active ride or a pending request in that session. `replace: true` ends the current ride the day before the new one starts, so the new start must be later than the old one. A replaced request is rejected.
  - A replacement is refused (409) when the current ride is on a route the caller may not change.
- **Seats** are a hard block. Pending requests hold one. The count is the route's busiest day over the new ride's dates, shown as `rider_count` on the route from today on. A route with no vehicle has no cap.
  - A start date in the past is checked for seats only from today: nobody can take back the seats of days already ridden.
  - A ride and its pending replacement each hold a seat. On the same route the student counts once.
  - A vehicle's `capacity` cannot drop below the riders of any route it runs, and `:allocate` refuses a vehicle too small for the route.
- **`:bulk-assign`** takes up to 100 students for one route and stop, in id order, each on its own. Every student gets `assigned`, `refused` with a `code`, or `not_found`. A fault they all share, such as an inactive route, refuses the request.
- **`:copy-riders`** gives a route's riders the same route and stops in the next session ([ADR-0087](../decisions/0087-copy-riders-to-the-next-session.md), `assignments/session_copy.py`). The request names the route, the session to copy from and the one to copy to.
  - The riders are those still riding on the old session's last day. That session may be over or closed. The new one must start later and be open.
  - `GET` checks each rider: `ready`, `already_assigned`, or `refused` with a `code`. It also gives the first day, the session's own first day, the seats left, and how many riders the caller may not assign.
  - `POST` copies the chosen students, up to 100, and answers as `:bulk-assign` does. It checks everything again, so it can refuse a rider the check called ready, for example when the last seat has gone.
  - A student not yet enrolled in the new session is refused (`not_enrolled`), and so is one whose stop was deleted (`stop_removed`). Run it again after promoting the rest. A graduate is refused too, and stays off the bus.
  - A student with any ride in the new session, even an ended one, is `already_assigned`. A rejected or deleted ride does not count.
- **Approval** applies while `require_approval` is on: a new ride is `pending` until someone else holding `transport.assignment.approve` decides it. The person who asked gets 403. Switching the setting off leaves pending requests to be decided.
  - **A late approval starts the ride that day**, so a family is never billed for days before it.
  - **A replacement waits.** The running ride stays `active` until its replacement (`replaces_id`) is approved, so a late or rejected request never leaves a child without transport. Approving ends the old ride the day before the new one starts. Rejecting leaves the old ride untouched, and approving still works if it was ended or deleted meanwhile.
  - **Approving checks again** that the route is active and serves the student's campus, and that the student is still enrolled (422). Rejecting is always possible.
  - An approver who may not change the old ride's route cannot approve the replacement (409).
- **`:end`** sets the last day. An ended ride can only be cut shorter. **`DELETE`** removes a ride entered by mistake and tells nobody.
- **In use.** A stop or route with a ride or request that is not over cannot be deleted (409), and the route cannot be switched off either. The rides of a deleted route can still be ended earlier or removed.
- **Who sees which ride** (`narrow_assignments`). Families see their own, by the portal-access rules of student-management, without `decision_note` or `created_by`. A driver or attendant sees who rides their own routes today, by the ride's dates, without those two fields either. Past, future, pending and rejected rides are 404 for them. Holders of `transport.route.update`, `transport.assignment.assign` or `transport.assignment.approve` see every ride within that key's scope.
- **Leaving the school** (withdrawal, outgoing transfer, graduation or deletion) sets the ride's last day, even of a ride already ended for a later date. It is the date recorded for a withdrawal or a transfer, or today if that is sooner; a graduation or deletion uses today. A date is taken as a typing mistake, and today is used, when it is both before the student's latest enrollment that has started and more than 183 days ago, so a wrong year does not remove earlier rides. A student who left just before a promotion, and is recorded after it, keeps the date typed. A ride that starts after that day is removed, ridden or not, and a pending request is rejected. The `student_exit` audit row records the ride's first day, its previous last day, the day used and whether it was removed. What was already invoiced stays invoiced, and the reconciliation report shows it as over-billed. Transport never blocks a withdrawal, and an inter-campus transfer keeps the ride.
- **Notices** go out after the change commits, so a failed one never undoes it. Guardians need portal access and `receives_communications`. Renaming a route or stop, or changing a fee, sends nothing.
  - Ride confirmations are sent by a worker (`transport/tasks.py`); a retry skips the rides already announced.
  - A route change is told to today's riders and to those whose active ride starts later. The change sets `families_notice_due_at` 15 minutes ahead, and each further change moves it, so an evening of edits is one notice ([ADR-0077](../decisions/0077-grouped-route-notices-and-expired-papers.md)).
  - Each person gets one notice per route, with the pickup and drop stop and time of each of their own riding children. A run the route does not make is said to be missing, and a ride that starts later carries its first day.
- **Lock order** for every write: student, routes by id, vehicle, assignment. "Built (PR D: billing)" below adds the invoice run.

### Built (PR D: billing)

- **`transport/billing.py`** works out what a month of riding costs. It makes no queries.
  - `month_amounts` prices each of a student's rides in one month. `daily` charges the days ridden out of the days in the month, both ends included, with the month cut to the session's dates. The total is rounded once, so rides at one price add up to that price. `full_month` charges the earliest ride in full and the others nothing.
  - `settle_month` makes the whole decision for one student and month: what each ride is charged now. Its rules are in [ADR-0052](../decisions/0052-student-charges.md), and `test_settle_month.py` checks them over short sequences of runs, route changes, cancellations and waivers. `charges.py` only gathers its inputs.
- **Finance's side**: `student_charges`, the hook in the invoice run, waiving and billing one student now ([`fees-finance.md`](fees-finance.md) §20 "Built (student charges)", [ADR-0052](../decisions/0052-student-charges.md)).
- **`transport/charges.py`** is transport's charge source, called by every invoice run and by `:invoice-charges`. It raises one charge per ride and month, billed as the line `Transport: <route>, <month>`.
  - Nothing is billed while `module.transport` is off, or while the fee head is unset, inactive or deleted. A charge left pending by a cancelled invoice then stays pending.
  - The run says so. `billing_notes` adds a warning to the job's result, on a repeated run too: `no_fee_head` counts the riders who owe for the period while there is no usable fee head, `no_price` those with a ride whose stop and route have no fee, and `passed_over` those with a priced ride that was left off an invoice and that no later run bills, as after choosing the head or the price and running the month again. The last two look at months from `billing_starts_on` only. A ride the next run catches up is not counted, and each student counts once, under the first that applies. A free ride (a fee of zero) counts for neither, nor does a month already charged. Nothing is reported while the module is off.
  - No month before `billing_starts_on` is charged: not in a run, not caught up, not by `:invoice-charges`. Moving it back lets the next run catch up the months between for rides newer than every invoice of those months and later ones, and `:invoice-charges` with `through` in the month bills the others; moving it forward cancels pending charges from before it. While it is null (a head chosen before the setting existed), only the run's own months are billed.
  - The price is the pickup stop's fee, else the route's, read during the run and stored on the charge. No price means no charge.
  - A run bills its own months. It also bills an earlier invoiced month, if no invoice of that month or a later one is newer than the ride (`activated_at`). So a ride assigned or approved after the invoice is caught up, once. A fee set late is not back-billed, a new `part_month` does not reopen a settled month, and a month the school never invoiced is not billed. A charge released by a cancelled invoice is still due, even if another invoice for its month came later.
  - A month is never billed above what its rides add up to. A ride already charged counts at its stored price, and a waived charge counts as charged. A route change after the invoice bills only the difference. If the first invoice is then cancelled and run again, it bills the rest of the month.
  - A ride whose days are already paid for by another ride's charge is stored as a `covered` charge of zero, at that day's price. It is billed later only if that charge is released or removed.
  - Only rides that are not `pending` or `rejected` are billed, by their dates. An active ride is billed while a request to replace it waits. A pending charge of a removed ride is canceled by the next run or `:invoice-charges` for that student.
  - A fixed discount on the transport head is given at most once a month and once an invoice. Cancelling the invoice that gave it makes it available again.
- **A ride ended after its invoice** gets no credit. The charge keeps its amount and the reconciliation report shows the difference.
- **Sessions.** A ride belongs to one session and is billed only for that session's days. When one session ends and the next starts in the same calendar month, each bills its own part at the full month's price, as tuition does.
- **Deleting a ride** is refused (422) once a charge for it is invoiced: end it, or cancel the invoice first. A pending or covered charge is canceled with the ride. A waived one stays as the record of what was forgiven, and still counts as charged for that month. An exit removes a ride that has not started even if a term run has billed it; that charge also still counts.
- **Lock order.** Every path takes a subset of this, in this order:

  | # | Lock | Invoice run | Assign, replace, `:bulk-assign` | `:approve` | `:end`, `:reject`, delete, exit |
  | - | ---- | ----------- | ------------------------------- | ---------- | ------------------------------- |
  | 1 | The school's `STUDENT_CHARGES` advisory lock | yes | yes | yes | no |
  | 2 | Student rows, by id | every student billed | yes | yes | yes |
  | 3 | Route rows, by id, then the vehicle | no | yes | the new ride's route and the replaced one's, no vehicle | route only |
  | 4 | Ride rows | by id | yes | the request and the ride it replaces, by id | yes |
  | 5 | Pending and covered charges | yes | no | no | when a ride is removed |

  - The advisory lock makes a new ride wait for a run in progress. `activated_at` is set after the lock is held, so the ride is newer than that run's invoices and the next run catches it up.
  - An exit already holds the student's row when transport is called, so it must not take the advisory lock. The student row is what makes it and a run take turns.
  - A run never locks a route or a vehicle. While transport is off or has no usable fee head it locks no student either.
  - A run reads the enrollments again once it holds the students. A student withdrawn while it waited gets no invoice; `:invoice-charges` bills their last days.

### Built (PR E: maintenance)

- **`/vehicle-maintenance`** holds one row per service or repair: `scheduled`, `in_progress`, `completed` or `canceled`. Completed and canceled work is final, apart from a wrong odometer reading. A job never moves to another vehicle.
- **The vehicle's status follows its jobs.** It is `in_maintenance` while any job is `in_progress`, else `active`, so its routes report `vehicle_in_maintenance` and `:allocate` refuses it. Every write locks the vehicle first.
- **Retiring a vehicle** is refused while work on it is in progress, because that work has a cost still to record. Work only scheduled is canceled and audited. A retired vehicle takes no new jobs.
- **`:start`** takes the vehicle off the road from `down_from` (today when left out).
- **`:complete`** needs an `Idempotency-Key`. Work never started can be completed, because a repair is often written up afterwards.
  - `performed_on` defaults to today. For started work `down_until` defaults to the day of the work.
  - An odometer reading must fit the vehicle's other readings by date, so a late entry fits between its neighbours.
  - **`:correct-odometer`** changes the reading of completed work and nothing else, because a mistyped one would refuse every true reading after it. The new reading must fit those of the days before and after; readings of the same day are not compared. It is audited with the old and new values, and the expense stays as it was.
    - When several readings are wrong, correct the earliest first if they are too high, and the latest first if they are too low. In the other order each correction clashes with a reading that is still wrong.
  - With `repeat_months`, `next_due_on` is that many months after `performed_on`, or the last day of a shorter month. No new job is created.
- **The expense** ([ADR-0046](../decisions/0046-module-expenses.md)). A cost above zero is submitted to finance, never approved, with the job as its source. The category, payment method and tax are then required; the category defaults to `default_expense_category_id` in `/transport-settings`. `cost` is net of tax. A finance refusal is reported on this form's fields and leaves the job open.
  - While fees-finance is off the job keeps its cost, `expense_id` stays null and the response says the cost was not sent.
- **`/vehicle-maintenance/expense-categories`** and **`/transport-settings/expense-categories`** list the same active categories under `transport.maintenance.view` and `transport.settings.view`, because `school_admin` edits the settings without the maintenance keys. `meta.finance_enabled` says whether finance is on, because the list is empty both when it is off and when it has no active category.
- **The workshop** is a supplier from the inventory register. A new one needs `module.inventory` and must be active; the one already named survives an edit. While the module is off, `supplier_id` and `supplier_name` read as null, and an edit leaves the stored workshop as it was.

### Built (PR E: notices)

- **`transport_daily_notices`** (`transport/reminders.py`) runs at half past every hour and sends a school's staff notices from 05:30 to 17:30 in its own time zone (`NOTICE_HOURS`). The first pass comes before the morning run. The later ones send what a stopped worker missed and what came up since, such as leave approved at 06:00; what was already told is not repeated. It covers every school in use (`operational_tenant_ids`) with `module.transport` on. One failed notice is logged and stays due; the rest still go out.
  - **Papers.** Insurance and fitness of vehicles not retired, and licences of active drivers who have not left, are told at 30 and 7 days. A missed night catches up: the 30-day reminder is sent until 7 days are left. A new date starts again.
    - Insurance and fitness are told again on the day they expire, then every 7 days until renewed. An expired licence is not, because it makes the route uncovered, which is told every day.
  - **Route changes left untold.** Every pass, day or night, sends the changes whose own task was lost.
  - **Maintenance** is due from `next_due_on` of the latest completed job of each vehicle and type, and told once (`due_notified_for`). A later job without a next date therefore ends the reminders. Retired vehicles are skipped. The list's `due_by` filter uses the same rule (`maintenance/due.py`).
  - **Uncovered routes** are told once a day, with the same reasons as `uncovered_reasons`, and only when somebody rides the route that day.
    - The notice also names the vehicle's expired papers. Expired papers alone do not send it, because the route can still run.
    - A route is skipped on a day its campus is closed: a weekly day off, a school holiday or a holiday of that campus (`school_organization/calendar.py`). A route with no campus is skipped only when the whole school is closed, because it may still serve the campuses that are open.
  - A notice nobody can receive is not marked as sent, so it goes out once someone holds the key.
- **Starting work** that takes a vehicle off the road tells the other holders of `transport.maintenance.view`.
- **`:report-delay`** takes `shift` (`morning` or `afternoon`), `minutes` (5 to 180) and a `reason` from a fixed list, because families read it. A worker tells the families of that day's riders, each person once. It answers with the number of students riding, and is audited.
  - Requests that share an `Idempotency-Key` on one day are one report, so a retry sent before the first answer does not tell families twice.
  - It is not refused on a day off. A person is saying the bus is running, for example for a Saturday exam the calendar does not show, and refusing would leave families waiting without notice. The uncovered-route notice does follow the calendar, because nobody asked for it.

### Built (PR E: manifest and reports)

- **`/routes/{id}/manifest`** lists who rides one run on a day: student, class, section, stop, time and the first emergency contact's phone. It has no fees and no medical notes. Guardians and students are refused (403), and a route the caller does not see is a 404.
  - `shift` is required, because the morning uses the pickup stop and the afternoon the drop stop. A shift the route does not run is refused (422).
  - A past `date` shows the riders of that day, at the stops and times stored now. Only a reader who reaches the route through `transport.route.update` or `transport.report.view` may ask for a day other than today. Its driver or attendant is refused (400, on `date`), as they cannot read past or future rides either.
  - Riders follow the stop order. An afternoon follows the drop times once every stop used has one, because a bus often drops in reverse.
- **`/transport-reports/{kind}`** answers inline up to 2,000 rows, and with a CSV job above that. `:export` is always a job, built again under the requester's scope for the key the request was admitted on. A failed job shows a fixed message.
  - The file is module-gated, so `/files` never lists or signs it. Its requester gets a link from `/transport-reports/exports/{job_id}:download` under `transport.report.view`; anyone else gets a 404. Each download is audited.
- **`route-utilization`** is for one day (`on`, today when left out). A pending request takes a seat. A route with no vehicle has no percentage.
- **`maintenance-cost`** has a row for each vehicle with work completed, or days off the road, in the period (at most 366 days).
  - Distance is the difference between the period's lowest and highest odometer readings on completed work. With fewer than two readings, distance and cost per km are blank. Cost includes tax.
  - Downtime counts a day once, however many jobs overlap on it, and stops at today for work still open.
- **`billing-reconciliation`** has a row for each student, session and month the period touches, scoped by the student's campus. It covers all the student's rides in the month, because a route change splits one month's charges across rides.
  - Each month is decided by the code an invoice run uses (`settle_month`), so the unbilled amount is what a later month's run charges for it, before discounts, or what `:invoice-charges` does when the state is `needs_bill_now` or `no_fee_structure`. Another run of an invoiced month skips the students it already invoiced, so a ride that was passed over and has a price now needs `:invoice-charges`. A month already charged is judged at the price it was charged.
  - A `covered` charge adds nothing to the billed, unbilled or over-billed amounts. Its days count in the expected amount, at the price stored on it, so a month whose rides are all invoiced or covered shows `billed`. If the charge that paid for it is released, the amount shows as unbilled again.
  - It also reads the charges of rides that were removed since, so a ride billed ahead and then removed by an exit shows as over-billed.
  - A month before `billing_starts_on` is never owed. If the date is moved later, months already invoiced before it show as over-billed.
- ⚿ **`/transport-reports/billing-reconciliation:bill-now`** bills one month's riders in bulk (`transport/reports/bill_riders.py`). `GET` counts them; `POST` needs an `Idempotency-Key` and answers 202 with a job.
  - It needs `fees.invoice.create`, as the per-student `:invoice-charges` does, and `transport.report.view`. A student must be in the scope of both keys. `campus` narrows them; another school's campus is a 404.
  - It takes each rider who has something to bill in the month that no later run picks up: `needs_bill_now`, or a ride that was passed over. It bills at today's price, also a ride that had no price or was free when its month was invoiced. A rider with an unpriced ride is left out and counted apart (`no_price`). A deleted student is left out, because `:invoice-charges` does not find them either.
  - An enrolled rider whom no active fee structure covers is left out and counted apart (`no_fee_structure`) only while a run can still bill them, once a structure is activated. `:invoice-charges` bills them one at a time. Where no run goes back for them (`needs_bill_now`, or a ride passed over), as in a finished session whose structure was archived, they are billed here.
  - A student who rode in two sessions of the month gets an invoice for each, and every count is of students, each under one heading. In `GET`: anything to bill, then `no_price`, then `no_fee_structure`. In the result: `refused` for any session, then `billed`, then `nothing_owed`.
  - Started under impersonation, the job keeps the operator's id from the token, and each invoice's audit row has it in `impersonated_by`.
  - With no usable fee head, or for a month before `billing_starts_on`, it is refused (422) and names the setting.
  - The job chooses the riders again and bills each through `:invoice-charges`' own service, in a transaction of its own, with the same audit row and family notice. Its result has `billed`, `nothing_owed` and `refused` (the student, the session and the reason). One refusal leaves the rest billed, and running it again bills nobody twice.
  - The bank vouchers of these invoices are printed in one run, as "Made with Bill now" ([ADR-0086](../decisions/0086-voucher-run.md)).

The first state that applies is shown:

| State | Meaning |
| ----- | ------- |
| `no_fee_set` (a price is missing) | Shown before any other state. Neither the stop nor the route of a ride has a price today. `expected_amount` and `unbilled_amount` leave that ride out, and `over_billed_amount` is null (blank in a file), because the missing price could account for the difference. Set the price before billing or refunding |
| `over_billed` | More was invoiced than the riding comes to; `over_billed_amount` has the difference |
| `no_fee_set` (no fee head) | An amount is unbilled and the school has no usable transport fee head |
| `needs_bill_now` | An amount is unbilled and no later month's run will pick it up: the student left the session, the session is over, its last month is already invoiced for them, the month is invoiced and `billing_starts_on` is empty, or the month is not invoiced and a later one is (a run goes back only to months already invoiced) |
| `no_fee_structure` | An amount is unbilled and the student is enrolled, but no active fee structure of the session covers their class and campus, so no invoice run reaches them. If the month is already invoiced, bill it with `:invoice-charges`, or activate a structure and let a later month's run catch it up. Never generate an invoiced month again under a new structure: a run finds already invoiced students per structure, so each would be charged their other fees twice |
| `not_yet_invoiced` | An amount is unbilled, and the month's own run or a later one will pick it up |
| `no_fee_set` (a ride was passed over) | Shown when nothing above applies. The ride has a price now but was left out when the month was invoiced: it had no price then, or the school was not billing that month yet. No run goes back for it: Bill now for the month does bill it, in bulk or with `:invoice-charges` and `through` in that month |
| `waived` | The month was forgiven, in whole or in part, and nothing is left to bill |
| `billed` | Invoiced in full |

### Built (PR F: dashboard fleet)

`apps/dashboard/src/features/transport/`, under a Transport menu group and tab bar. Each section shows only to a holder of its `.view` key.

- **`/transport/vehicles`** lists the fleet with search, sort and filters (status, type, campus, insurance or fitness due) in the URL.
  - An insurance or fitness date is marked "Expired" after it passes and "Due soon" in the 30 days before. A retired vehicle's dates are not marked.
  - The form uploads the registration and insurance documents. Each downloads from the row through its own route, for a viewer too.
  - The campus select in the vehicle and route forms offers the active campuses, plus the record's own when that one is inactive.
  - Editing a vehicle, driver, route or stop sends only the fields that changed, so it cannot undo someone else's change to another field. Save stays off until something changes.
  - Retire asks for a confirm. A retired vehicle has no Edit or Retire button.
- **`/transport/drivers`** registers a staff member as a driver, conductor or attendant, and edits the record. The staff member cannot be changed afterwards; a record is made inactive, never deleted.
  - "Licence due or expired" lists active records unless a status is also chosen, as an inactive record's date is not marked.
- **`/transport/routes`** shows each route's vehicle, seats taken (`rider_count` of its vehicle's capacity, or the count alone with no vehicle), driver and cover: "Covered", or one badge for each of its `uncovered_reasons`, then one for each of its `warnings`. An inactive route shows no cover.
- **`/transport/routes/{id}`** shows one route with its stops.
  - Stops are reordered by dragging (pointer or keyboard) or with the up and down buttons. Each move sends the whole order; a refused move puts the previous order back and says why. A move button that cannot be used is `aria-disabled`, so it keeps the keyboard focus after a move.
  - When reading the stops again fails, the ones already on screen stay.
  - A stop's `warnings` show on its row after a save and never block one.
  - "Allocate vehicle and crew" sends only the slots that changed, null for a cleared one. A refusal shows under the slot it names. A vehicle with expired papers is saved, and a warning says which paper.
  - Without `transport.route.update` there is no write control, and the list holds only the viewer's own routes.
- **`/transport/settings`** sends only what changed. When the settings are read again, fields not being edited take the new values. The approval rule is locked without `school.settings.update`.
- **Refusals.** A 403 on a record shared by every campus, and a 409 for a duplicate, show the server's own sentence. The client cannot tell in advance: `/auth/me` does not say which campuses a role covers.

### Built (PR G: dashboard riders)

**`/transport/assignments`** ("Riders", `apps/dashboard/src/features/transport/assignments/`) opens to a holder of `transport.assignment.view`.

- **The list shows who rides today** (`riding_on`), not `status=active`, so a student whose last day is still to come stays on it, marked "Ending". The Show filter gives the requests, one status, or everything. It also filters by session and, for a holder of `transport.route.view`, by route.
- **Assign student** picks the student, session, route, stops and first day.
  - Each route shows its seats left. A full one can still be picked, because the count is its busiest day; the server's refusal shows under the route.
  - The monthly fee is the pickup stop's, else the route's, else "no fee set".
- **Change route** sends `replace: true`. The form says whether the current ride ends the day before, or continues until the request is approved, and that a request still waiting is rejected. Changing a request that replaces a ride says what happens to both.
  - Without `transport.settings.view` this form, Assign and Bulk assign say that it depends on whether the school approves rides.
- **End** warns that days already invoiced are not credited automatically. **Delete** says it is only for a ride entered by mistake.
  - Both stay on a ride of a closed or archived session, which the server still ends and deletes. Only "Change route" is hidden there.
  - The last day offered is today, or the session's last day once that has passed. From then on an open ride is marked "Ended".
- **Bulk assign** lists the active students of a class or section, at most 100 at a time. With no current session it asks for one first. It then shows a result for each student, with the reason in the viewer's language.
- **Copy riders to next session** is on the route's own page, for a holder of `transport.assignment.assign` while the route is active. It starts from the current session to the next or, before a next one exists, from the last session to the current.
  - Every rider who can be copied is ticked. The others show the reason; for one not enrolled, to promote them first if they are staying.
  - The first day follows the server until the viewer edits it, and starts afresh when another target session is chosen. When it is after the session's first day, a hint says that days already ridden are not charged.
  - It warns when more riders are ticked than there are free seats, then shows a result for each student, as Bulk assign does.
- **Requests to approve** sits above the list for a holder of `transport.assignment.approve`, oldest first. It shows while approval is on, and after it is switched off until no request is left.
  - The viewer's own request has no Approve or Reject button.
  - When the first day asked for has passed, the confirm says that the ride starts today.
  - A school admin holds no route key, so the page never asks the API for routes on their behalf. A school owner holds every key, and gets the queue and the ride controls together.
- **Added to the plan while building:** the "Seats taken" column on the routes list; a second button beside "Assign student" (`extraActions` on the shared `SectionToolbar`, as the library's catalogue); label, description and error props on the shared `StudentPicker`, for screen readers; and the queue staying until its last request is decided, after approval is switched off.

### Built (PR G: dashboard operations)

- **`/transport/my-route`** ("My route") is where a driver or attendant lands. It shows to a holder of `transport.route.view` who holds neither `transport.route.update` nor `transport.report.view`, because those see every route.
  - Each route they run has its cover, its vehicle and today's riders in stop order, with a link that dials the emergency contact. A route with two runs has a Morning/Afternoon choice; it opens on the next one.
  - The date is left out of the request, so the server uses the school's own today. The run and the phone numbers are never put in the URL.
  - Coming back to a page left open reads the routes and riders again. The run follows the clock, unless one was picked that day.
  - When a refresh loses the connection, the riders already on screen stay.
- **Report delay** (`transport.trip-alert.create`) asks the run, the minutes and the reason. One `Idempotency-Key` covers double taps and retries. When nobody rides, it says that no message was sent.
- **The route page** has a riders PDF for each run, for anyone who may open the route, and Report delay for a holder of its key. A transport manager reports a delay from here.
- **`/transport/maintenance`** (`transport.maintenance.view`) lists the work on every vehicle, by vehicle, campus, type, status, due date and the dates it was done. "Due within 30 days or late" (`due_by`) leaves out work that was done again since, and retired vehicles.
  - An open job can be edited, started, completed or cancelled. Completed work allows one change: its odometer reading.
  - Complete asks for the tax, payment method and expense category only when there is a cost and finance is on. It then says whether the cost went to finance.
  - With finance off, the cost is kept on the job and the form says so. With finance on but no active expense category, finance would refuse any cost, so the form asks for a category to be added there first and takes no cost until then. Completing without a cost still works.
  - The workshop field shows to a holder of `inventory.supplier.view` while inventory is on.
- **`/transport/reports/{kind}`** (`transport.report.view`) has the four reports of §13. The fleet register and route use run at once; the two with dates wait for Run report. Exports need `transport.report.export` and download through their own route. On the billing reconciliation, a holder of `fees.invoice.create` also has **Bill a month now**: it opens on the report's first month and its campus, says how many students it will bill and how many it leaves out, then shows the job's progress and whom it could not bill.
  - Billing reconciliation explains each state on the page, including the three causes of "No fee set".
- **`/transport/settings`** also takes the first month transport is billed and the default expense category for maintenance.
- **Student charges** are under Fees: [`fees-finance.md`](fees-finance.md) §20 "Built (staff dashboard: student charges)".
- **Tests.** Jest beside each feature; mocked `e2e/tests/dashboard/transport-operations.spec.ts`, with My route at 360 px.

### Built (PR H: family portal)

A guardian or student reads the child's transport at `/portal/{studentId}/transport`, from the parent portal's summary (`transport/services.py`, `family_rides`). The access rule is `narrow_assignments`, as for `/student-transport-assignments`.

Each ride shows the route, stops and times, vehicle registration, usual driver's name, monthly fee, and first and last day. It carries no phone number, `decision_note` or `created_by`.

| Case | What the family sees |
| ---- | -------------------- |
| Under way | "Riding" |
| A last day before the session ends | "Ending", with the date, through that day |
| Approved, first day still to come | "Starts later", with the date |
| Pending request | "Waiting for approval", the first day asked for, and that the ride cannot start before the school approves. No vehicle or driver is named yet |
| Pending replacement | The current ride stays first. The request follows it and says that until it is approved, the current ride stays as it is. When that ride has an early last day, has not started or is on a switched-off route, the request reads as any other |
| Route switched off (`route_running` false) | "This route is not running. Ask the school office.", on the page and the home tile. No vehicle, driver or "Riding" |
| Rejected, or over | Nothing. With no other ride, "No school transport" |
| No vehicle or driver on the route | "Not confirmed. Ask the school office." The same when the vehicle is in maintenance or retired, or the driver's record is inactive or no longer a driver's, their licence has expired, or they have left. The home tile says "Vehicle or driver not confirmed" |
| Driver on leave | Still named, as "Usual driver": that is true every day, and leave is private |
| No fee on the stop or the route | "Not set. Ask the school office." A fee of zero is "No charge" |
| A stop with no time | "time not set" |
| A morning or afternoon route | Only the pickup or only the drop, on the home tile too |
| Module off, or no key | No tab and no tile. A kept link says that transport is not available |

### Built (PR H: live lane seed and specs)

The live specs run in the nightly `e2e-live` workflow, not on a pull request. Their first run, dispatched on the branch, passed.

| Part | What it holds |
| ---- | ------------- |
| Seed | `transport/management/commands/seed_e2e_transport.py`, called by `seed_e2e_data`: a vehicle, two routes, a driver who can sign in, a transport manager login, and a fee head with billing on. The second school has its own vehicle and route. No ride is seeded, so the seeded students' invoices stay as they were |
| `e2e/tests/live/api/transport.spec.ts` | Another school's vehicle, route, ride, maintenance job and manifest are 404. A driver lists one route, reads its manifest and gets 404 for another's. A guardian is refused the manifest and reads only their own child's ride. A finished export downloads through its own route, and is 404 through `/files` and for another school |
| `e2e/tests/live/transport-billing-journey.spec.ts` | The transport manager assigns a student in the dashboard, next month's invoices are generated, and the guardian finds the transport line on the invoice and the ride on the Transport page |
