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
| `transport.route.view/create/update/delete` | Routes, stops and allocation (`update`) | `transport_manager`; view: `transport_staff` (own routes only, §20) |
| `transport.assignment.assign` | Assign students to routes, end their rides, delete mistakes. Also needs `students.student.view` | `transport_manager` |
| `transport.assignment.approve` | Approve or reject a requested ride, never one's own request | `school_admin`, `school_owner` |
| `transport.assignment.view` | View rides, narrowed by who is asking (§20) | `transport_manager`, `transport_staff` (own routes), `school_admin`, `school_owner`, `guardian` (own children), `student` (own) |
| `transport.maintenance.view/create/update` | Maintenance scheduling and logging | `transport_manager` |
| `transport.report.view/export` | Transport reports | `transport_manager`, `school_admin`, `school_owner` |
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
- **Assignments:** bulk assign by class/area; waitlist when a vehicle is full (recommendation); start/end dating for mid-session changes; sibling-grouping helper.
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
- Assignments are session-bound (`academic_sessions`); ending an assignment requires an end date ≥ start date; billing proration delegated to fees-finance rules.
- Maintenance cost posting is idempotent (one finance expense per maintenance row).

## 12. Notifications

| Event | Recipients | Channels | Template ref |
| ----- | ---------- | -------- | ------------ |
| Ride confirmed (assigned, or approved when the school approves rides) | Guardian, student | in-app, email | `transport.assignment-confirmed` |
| Ride ended | Guardian, student | in-app, email | `transport.assignment-ended` |
| A stop time, the stop list or the shift changed | That route's riders, today's and those starting later: guardian, student | in-app, email | `transport.route-changed` |
| Insurance/fitness/license expiring (T-30/T-7) | `transport_manager`, `school_admin` | in-app, email | `transport.compliance-expiry` |
| Maintenance due / vehicle down | `transport_manager` | in-app, email | `transport.vehicle-maintenance-due` |
| Trip delay/incident report | Affected guardians | push, SMS | `transport.trip-alert` |

Channels and delivery behavior follow [`notifications.md`](../02-architecture/notifications.md).

## 13. Reports

- **Fleet & compliance register:** vehicles with document expiries, status; filters: campus, status; export XLSX/PDF.
- **Route utilization:** capacity vs. assigned per route/shift; under/over-utilized routes.
- **Maintenance cost report:** cost per vehicle, per km (odometer-based), downtime days; period filters.
- **Transport billing reconciliation:** assignments vs. billed fee lines (joint view with fees-finance).
- **Manifest:** per vehicle/route/day, printable. Visibility per RBAC (`transport.report.view`); drivers see own-route manifests only.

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
- `GET/POST/PATCH/DELETE /api/v1/routes` · `GET/POST /api/v1/routes/{id}/route-stops` · `GET/PATCH/DELETE /api/v1/routes/{id}/route-stops/{stop_id}` · `POST /api/v1/routes/{id}:reorder-stops` · `POST /api/v1/routes/{id}:allocate` (vehicle, driver and attendant; audited) — route filters: `status`, `shift`, `campus_id`, `vehicle_id`
- `POST /api/v1/students/{id}:assign-transport` · `POST /api/v1/student-transport-assignments:bulk-assign` · `GET /api/v1/student-transport-assignments` · `GET/DELETE /api/v1/student-transport-assignments/{id}` · `POST /api/v1/student-transport-assignments/{id}:end` · `:approve` · `:reject` — filters: `riding_on` (a date), `route_id`, `stop_id`, `student_id`, `academic_session_id`, `status`
- `GET/POST/PATCH /api/v1/vehicle-maintenance` · `POST /api/v1/vehicle-maintenance/{id}:complete` (posts expense; `Idempotency-Key`)
- `GET/PATCH /api/v1/transport-settings` · `GET /api/v1/transport-settings/fee-heads` (the active transport heads the settings form offers)
- `GET /api/v1/routes/{id}/manifest` — PDF/JSON manifest (drivers: own route only)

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
- **Alert stages.** `insurance_alert_stage`, `fitness_alert_stage` and `license_alert_stage` record the reminder already sent for the current date and clear when the date changes. The reminders arrive with the daily sweep (PR E).

### Built (PR B: routes)

- **Who sees which route** (`transport/scope.py`). A holder of `transport.route.update` sees every route within that key's scope. Anyone else holding `transport.route.view` sees only the routes they drive or attend, while their driver record is active. This is narrowed in the queryset, because the `own` role scope is never assigned in production. Guardians and students have no route access; their assignment will carry the route and stop.
- **`school_admin` and `school_owner`** get route access in PR E, together with `transport.report.view`. Until that key exists they would see an empty list.
- **Writes lock the route first** and check its campus again on the locked row, so a route moved to another campus meanwhile is a 404. `:allocate` then locks the vehicle and the crew.
- **Shared routes.** A route with no campus is visible to campus-scoped roles, which cannot change it, its stops or its crew (403).
- **Stops** are added at the end and moved with `:reorder-stops`, which takes every stop of the route exactly once.
  - Times out of order come back as `warnings` on the stop (`pickup_out_of_order`, `drop_out_of_order`) and never block a save. Drop times may run in the same order as the pickups or in reverse; the direction with fewer breaks is assumed.
- **Fees** (`default_fee_amount`, a stop's `fee_amount`) are per month. The stop's amount wins.
- **`:allocate`** sets the vehicle, driver and attendant. A null clears a slot, and one left out stays as it is.
  - Only a slot that changes is checked: the vehicle must be active, the driver must have the `driver` role, and both people must be available today.
  - One vehicle or driver may serve several routes, for consecutive runs.
  - Vehicle and crew ids resolve within what the caller may read.
- **`uncovered_reasons`** on every route says why it cannot run today, such as `no_vehicle` or `driver_on_leave`. An inactive route has none.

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
- **Approval** applies while `require_approval` is on: a new ride is `pending` until someone else holding `transport.assignment.approve` decides it. The person who asked gets 403. Switching the setting off leaves pending requests to be decided.
  - **A late approval starts the ride that day**, so a family is never billed for days before it.
  - **A replacement waits.** The running ride stays `active` until its replacement (`replaces_id`) is approved, so a late or rejected request never leaves a child without transport. Approving ends the old ride the day before the new one starts. Rejecting leaves the old ride untouched, and approving still works if it was ended or deleted meanwhile.
  - **Approving checks again** that the route is active and serves the student's campus, and that the student is still enrolled (422). Rejecting is always possible.
  - An approver who may not change the old ride's route cannot approve the replacement (409).
- **`:end`** sets the last day. An ended ride can only be cut shorter. **`DELETE`** removes a ride entered by mistake and tells nobody.
- **In use.** A stop or route with a ride or request that is not over cannot be deleted (409).
- **Who sees which ride** (`narrow_assignments`). Families see their own, by the portal-access rules of student-management, without `decision_note` or `created_by`. A driver or attendant sees their own routes' riders. Holders of `transport.route.update`, `transport.assignment.assign` or `transport.assignment.approve` see every ride within that key's scope.
- **Leaving the school** (withdrawal, outgoing transfer, graduation or deletion) makes today the last day, even of a ride already ended for a later date. A ride that has not started is removed and a pending request is rejected. Transport never blocks a withdrawal, and an inter-campus transfer keeps the ride.
- **Notices** go out after the change commits, so a failed one never undoes it. Guardians need portal access and `receives_communications`. Renaming a route or stop, or changing a fee, sends nothing.
  - Ride confirmations are sent by a worker (`transport/tasks.py`); a retry skips the rides already announced.
  - A route change is told to today's riders and to those whose active ride starts later.
- **Lock order** for every write: student, routes by id, vehicle, assignment.

### Built (PR F: dashboard fleet)

`apps/dashboard/src/features/transport/`, under a Transport menu group and tab bar. Each section shows only to a holder of its `.view` key.

- **`/transport/vehicles`** lists the fleet with search, sort and filters (status, type, campus, insurance or fitness due) in the URL.
  - An insurance or fitness date is marked "Expired" after it passes and "Due soon" in the 30 days before. A retired vehicle's dates are not marked.
  - The form uploads the registration and insurance documents. Each downloads from the row through its own route, for a viewer too.
  - The campus select in the vehicle and route forms offers the active campuses, plus the record's own when that one is inactive.
  - Retire asks for a confirm. A retired vehicle has no Edit or Retire button.
- **`/transport/drivers`** registers a staff member as a driver, conductor or attendant, and edits the record. The staff member cannot be changed afterwards; a record is made inactive, never deleted.
  - "Licence due or expired" lists active records unless a status is also chosen, as an inactive record's date is not marked.
- **`/transport/routes`** shows each route's vehicle, seats taken (`rider_count` of its vehicle's capacity, or the count alone with no vehicle), driver and cover: "Covered", or one badge for each of its `uncovered_reasons`. An inactive route shows no cover.
- **`/transport/routes/{id}`** shows one route with its stops.
  - Stops are reordered by dragging (pointer or keyboard) or with the up and down buttons. Each move sends the whole order; a refused move puts the previous order back and says why. A move button that cannot be used is `aria-disabled`, so it keeps the keyboard focus after a move.
  - A stop's `warnings` show on its row after a save and never block one.
  - "Allocate vehicle and crew" sends only the slots that changed, null for a cleared one. A refusal shows under the slot it names.
  - Without `transport.route.update` there is no write control, and the list holds only the viewer's own routes.
- **`/transport/settings`** sends only what changed. The approval rule is locked without `school.settings.update`.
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
- **Requests to approve** sits above the list for a holder of `transport.assignment.approve`, oldest first. It shows while approval is on, and after it is switched off until no request is left.
  - The viewer's own request has no Approve or Reject button.
  - When the first day asked for has passed, the confirm says that the ride starts today.
  - A school admin holds no route key, so the page never asks the API for routes on their behalf. A school owner holds every key, and gets the queue and the ride controls together.
- **Added to the plan while building:** the "Seats taken" column on the routes list; `moreActions` on the shared `SectionToolbar`, for a second button beside "Assign student"; label, description and error props on the shared `StudentPicker`, for screen readers; and the queue staying until its last request is decided, after approval is switched off.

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
