# Module: Timetable Management

> **Agent Context** — Load this block first.
> **Summary:** Builds and publishes class and teacher timetables: period structure, room allocation, subject scheduling against teacher allocations, hard/soft conflict detection, substitute-teacher management for absent teachers, and controlled publishing to staff, students, and guardians. Turns a multi-day manual scheduling exercise into a validated, conflict-free draft-and-publish workflow.
> **Co-load with:** `../02-architecture/auth-and-rbac.md` · `../05-database/entities/academics.md` · `./academics.md` · `./attendance.md`
> **Owns entities:** rooms, periods, timetable_slots, teacher_substitutions (structurally specified in `entities/academics.md` — see §15)
> **Depends on modules:** academics, school-organization, staff-management, attendance, communication

## 1. Purpose

Defines the school's period grid (working days, period times, breaks), assigns subjects/teachers/rooms into that grid per section, detects conflicts before they reach a classroom (teacher double-booked, room double-booked, section gap/overlap, workload breaches), and manages day-to-day substitutions when teachers are absent. Timetables are drafted privately, validated, then **published** — the published version is what students, guardians, and teachers see.

## 2. Business Objective

- Eliminate double-bookings and last-minute scrambles: zero hard conflicts in any published timetable.
- Cut timetable preparation from days to hours per academic session using validation and AI-assisted generation (§14).
- Give every teacher, student, and guardian an always-current personal timetable, including same-day substitutions.

## 3. Target Users

| Role | How they use this module |
| ---- | ------------------------ |
| `school_admin` | Configures periods/rooms, builds and edits timetables, arranges substitutions |
| `vice_principal` | Timetable oversight: reviews drafts, resolves conflicts, approves substitutions, publishes |
| `principal` | Final publish authority (tenant-configurable), workload oversight dashboards |
| `teacher` | Views own timetable and substitution assignments; flags availability constraints |
| `student` | Views own section's published timetable |
| `guardian` | Views children's published timetables |

## 4. Permissions

Permissions follow the RBAC model in [`auth-and-rbac.md`](../02-architecture/auth-and-rbac.md). Permission keys use `<module>.<resource>.<action>`.

| Permission key | Description | Default roles |
| -------------- | ----------- | ------------- |
| `timetable.timetable.view` | View published timetables (record-scoped: `own`/`assigned` for teacher, student, guardian; `all` for admin roles) | all tenant roles |
| `timetable.slot.view` | View draft slots (unpublished) | `school_admin`, `vice_principal`, `principal` |
| `timetable.slot.create` / `update` / `delete` | Edit draft timetable slots | `school_admin`, `vice_principal` |
| `timetable.timetable.publish` | Publish/republish a section's timetable | `principal`, `vice_principal`, `school_admin` |
| `timetable.period.create` / `update` / `delete` | Manage the period grid | `school_admin` |
| `timetable.room.create` / `update` / `delete` | Manage rooms and capacities | `school_admin` |
| `timetable.substitution.create` | Propose a substitution, list free teachers for it, and withdraw (cancel) one's own still-proposed substitution | `school_admin`, `vice_principal` |
| `timetable.substitution.approve` | Approve/reject substitutions, and cancel any proposed or confirmed one | `vice_principal`, `principal` |
| `timetable.timetable.export` | Export/print timetables | `school_admin`, `vice_principal`, `principal`, `teacher` (own) |

## 5. Main Features

1. **Period management** — tenant-defined day templates: number of periods, start/end times, breaks/assembly, per-weekday variations (e.g. short day); all times in the tenant timezone.
2. **Class timetable building** — assign `class_subjects` + teacher (from `teacher_subject_allocations`) + room into period cells per section, per academic session/term; drag-and-drop grid UI.
3. **Teacher timetables** — auto-derived view of every teacher's week, with free periods and total load.
4. **Room allocation** — rooms with type (classroom, lab, hall) and capacity; assignment per slot; shared-room support.
5. **Conflict detection** — hard conflicts block save/publish (teacher, section, or room double-booked); soft conflicts warn (workload over threshold, >N consecutive periods, subject twice in one day) — thresholds tenant-configurable.
6. **Substitute teacher management** — for a teacher absence (fed by the attendance module), find qualified, free teachers per affected slot, assign, notify, and record.
7. **Timetable publishing** — versioned draft → validate → publish; republish supersedes with change notification; unpublished edits never leak to students/guardians.

## 6. Sub-features

- **Periods:** multiple day templates per session; effective-date changes without rewriting history.
- **Building:** copy timetable from a previous session/term or a sibling section as a starting draft; bulk-clear; per-cell notes (e.g. "double period lab").
- **Conflict engine:** runs on every slot mutation (fast, single-slot scope) and fully on `:validate`/`:publish`; returns machine-readable conflict list `{type, severity, slot_ids, message}`.
- **Substitutions:** candidate ranking by subject qualification, same-class familiarity, current-day free periods, and weekly substitution load; ad-hoc room change supported on the substitution.
- **Views/exports:** section grid, teacher grid, room-utilization grid; PDF/Excel export; personal iCal feed per user (recommendation).

## 7. Workflows

### 7.1 Build, validate, publish

```mermaid
flowchart TD
    A[Configure periods and rooms] --> B[Create draft timetable for section]
    B --> C[Assign subject/teacher/room per cell]
    C --> D{Per-edit conflict check}
    D -- hard conflict --> C
    D -- ok/soft warning --> E[Full validation run]
    E -- conflicts --> C
    E -- clean --> F{Publish approval - principal or vice_principal}
    F -- rejected --> C
    F -- approved --> G[Status: published, version n+1]
    G --> H[Notify teachers, students, guardians]
```

Actors: `school_admin` builds (states: draft → validated → published); the publish gate requires `timetable.timetable.publish`. Republishing repeats validation and bumps the version.

### 7.2 Substitution for an absent teacher

```mermaid
flowchart TD
    A[Teacher marked absent / leave approved] --> B[Affected slots for the date listed]
    B --> C[System ranks candidate substitutes]
    C --> D[Admin assigns substitute per slot]
    D --> E{Approval required by tenant workflow?}
    E -- yes --> F{vice_principal decision}
    F -- reject --> C
    F -- approve --> G[Substitution active]
    E -- no --> G
    G --> H[Substitute + section notified; timetable views updated for that date]
```

The absence signal arrives from [`attendance.md`](attendance.md); a substitution overrides the published slot for specific dates only — the base timetable is untouched.

Cover that is no longer wanted is cancelled (`:cancel`), which is distinct from an approver
declining it (`:reject`): an approver cancels any proposed or confirmed cover their approve key's
record scope reaches (an approver for another campus is treated as a proposer here), the proposer may
withdraw their own while it is still proposed, and past cover cannot be cancelled. The
substitute is told. A slot holds at most one *open* (proposed or confirmed) substitution per
date, so once one is declined or cancelled the same period can be proposed again.

## 8. User Journeys

- **School admin:** at session start, copies last year's Grade 7-A timetable, adjusts for the new teacher allocations, clears the 12 conflicts the validator lists, and sends for publish.
- **Vice principal:** each morning reviews the absent-teacher list, accepts the top-ranked substitute suggestions, and approves; by 08:00 every affected class has cover.
- **Teacher:** checks "My Timetable" — sees today's periods, one substitution badge for period 5, and taps it for the section and room.
- **Student/guardian:** opens the timetable tab; sees the published week including today's substitution note; receives a push when the timetable is republished.

## 9. Inputs

- Period grid definitions (times, breaks, day templates); room records (name, type, capacity).
- Slot assignments (section, period, weekday, subject, teacher, room) via grid UI or bulk import (Excel) during onboarding.
- Teacher availability constraints (unavailable periods, max load) — recommendation.
- Absence events from attendance; substitution assignments and approvals.

## 10. Outputs

- Published, versioned class/teacher/room timetables; per-date effective views including substitutions.
- Notifications (§12); webhook event `timetable.published` (recommendation).
- Exports: PDF/Excel grids, room-utilization report, workload report; iCal feeds (recommendation).

## 11. Validations

- Slot uniqueness: one assignment per (section, weekday, period) per active timetable version; teacher and room not double-booked at the same (weekday, period) — hard conflicts.
- Teacher must hold a `teacher_subject_allocations` row for the slot's class/subject; room capacity ≥ section size (soft warning).
- A slot's teacher must not have left the school or been deleted: hard conflict (`teacher_has_left`).
- Periods must not overlap within a day template: two overlapping periods clash only when they share a weekday, and a period with no weekdays runs every day; substitution slot must belong to the absent teacher on that date; substitute must be free at that (date, period).
- Publishing blocked while any hard conflict exists; publishing requires an active academic session/term.
- All checks are server-side; the grid UI's live checks are UX only (RBAC doc §3).

## 12. Notifications

| Event | Recipients | Channels | Template ref |
| ----- | ---------- | -------- | ------------ |
| Timetable published / republished | Teachers, students, guardians of affected sections | Push, in-app | `timetable.published` |
| Substitution assigned | Substitute teacher | Push, in-app, email | `timetable.substitution-assigned` |
| Substitution affecting a class | Students/guardians of the section | In-app (push optional per tenant) | `timetable.class-substitution` |
| Substitution approved / rejected | Proposing admin | In-app | `timetable.substitution-decision` |
| Substitution cancelled | Substitute teacher | In-app, email | `timetable.substitution-cancelled` |
| Draft validation failed at publish | Publisher | In-app | `timetable.validation-failed` |

Channels and delivery behavior follow [`notifications.md`](../02-architecture/notifications.md).

## 13. Reports

- **Teacher workload report** — periods/week per teacher vs threshold; filters: department, subject; export Excel/PDF.
- **Room utilization report** — occupancy percentage per room per week; identifies bottleneck labs.
- **Free-period matrix** — which teachers are free at each period (also powers substitution ranking).
- **Substitution report** — substitutions per teacher/reason/date range; feeds staff performance review (staff-management).
- **Conflict audit** — soft conflicts accepted at publish time, per timetable version.

Visibility: admin/leadership roles per RBAC; teachers see their own workload only.

## 14. AI Capabilities

Cross-referenced to [`ai-features.md`](../04-ai/ai-features.md); every AI output is a draft requiring human review — nothing is auto-published.

- **AI-TTB-01 — Smart timetable generation:** proposes a full conflict-free draft from class subjects, teacher allocations, availability constraints, and room inventory; admin edits and publishes.
- **AI-TTB-02 — Conflict resolution suggestions:** when the validator reports conflicts, suggests minimal swap sequences to resolve them instead of leaving the admin to hunt.
- **AI-TTB-03 — Substitute recommendation:** ranks substitute candidates using qualification, familiarity, load balance, and historical acceptance (deterministic ranking augmented by the model's constraint reasoning).
- **AI-TTB-04 — Schedule quality insights:** flags pedagogically poor patterns (heavy subjects stacked late, uneven weekly distribution) as advisory notes on drafts.

## 15. Database Entities

This module operates on four tables that are **structurally owned and fully specified in [`../05-database/entities/academics.md`](../05-database/entities/academics.md)** (they sit inside the academic-structure entity group); no column definitions are repeated here. All are tenant-scoped per [`multi-tenancy.md`](../02-architecture/multi-tenancy.md).

- `rooms` — physical rooms/labs/halls with type and capacity.
- `periods` — the tenant's period grid (day templates, times, breaks).
- `timetable_slots` — one cell of a timetable version: (section, weekday, period) → subject, teacher, room; carries draft/published versioning.
- `teacher_substitutions` — date-scoped overrides of a slot's teacher (and optionally room) with approval state.

Referenced (owned elsewhere): `classes`, `sections`, `subjects`, `class_subjects`, `teacher_subject_allocations`, `academic_sessions`, `terms` (entities/academics.md); `staff` (entities/people.md); `student_attendance`, `leave_requests` (entities/attendance.md).

## 16. API Requirements

Conventions per [`api-architecture.md`](../02-architecture/api-architecture.md).

- `GET/POST/PATCH/DELETE /api/v1/periods` · `/api/v1/rooms`. Both carry a read-only
  `campus_name` (null for a tenant-wide period). `/periods` filters: `campus_id` (that
  campus's own periods only), `for_campus` (the periods that run at that campus: its own plus
  the tenant-wide ones, the set a section's week grid is drawn on), `is_break`, `search`.
  `/rooms` filters: `campus_id`, `room_type`, `is_active`, `search`. Both page by number.
  `DELETE` on either is a 422 while a current grid cell (draft or live published) or upcoming
  proposed/confirmed cover still uses the row; a room still in use is taken out of service
  (`is_active: false`) instead.
- `GET /api/v1/timetable-slots` — filters: `section_id`, `teacher_id`, `room_id`, `weekday`, `status`, `academic_session_id`, and `current` (`effective_to IS NULL`: drafts and live published cells, never superseded history); `?ordering=period_sequence`; cursor pagination. Every row carries `section_name`, `campus_id` (the section's), `subject_name`, `staff_name`, `room_name`, `period_name`, `period_sequence`, `start_time` and `end_time`.
- `POST/PATCH/DELETE /api/v1/timetable-slots` — per-edit conflict check in the response (`meta.conflicts`, a list of `TimetableConflict`). A closed or archived session refuses all three (422 on `academic_session_id`); a PATCH that moves a draft into another session needs that one open too.
- `POST /api/v1/timetables/{section_id}:validate` — full conflict run, returns `TimetableValidation` (`conflicts`, `has_hard_conflicts`).
- `POST /api/v1/timetables/{section_id}:publish` — permission-guarded, audited; returns `TimetablePublishResult`; 422 on hard conflicts, the findings in `error.meta.conflicts`.
- `GET /api/v1/timetables/my` — caller's effective timetable (teacher/student/guardian scope), date-aware (substitutions applied). Its `meta` (`audience`, `academic_session_id`, `date`) is described, not typed.
- `GET/POST /api/v1/teacher-substitutions` · `POST /api/v1/teacher-substitutions/{id}:approve` · `:reject` · `:cancel`. Every row carries `created_by` and the names a queue shows: `absent_staff_name`, `substitute_staff_name`, `section_name`, `subject_name`, `period_name`, `day_of_week`, `slot_room_name` (the timetabled room) and `room_name` (the cover's own room change, if any); `search` matches either teacher's name. `:cancel` (§7.2) is 403 for a caller who neither approves nor proposed the row, 409 once the row is no longer cancellable, and 422 on `date` for past cover.
- `GET /api/v1/teacher-substitutions/candidates?timetable_slot_id=&date=` — needs `timetable.substitution.create`. The teachers free to cover that published slot on that date, by name: active teaching staff at the slot's campus, not the absent teacher, without a current published class or open cover in that period, and neither on approved leave nor marked absent that day. 404 for a slot outside the caller's scope; 422 for a slot that isn't live and published or has no teacher, or a date that isn't the slot's weekday or falls outside its session. The same rule is what a proposal's substitute is checked against (each part with its own message on `substitute_staff_id`, a teacher from another campus included) and what the automatic proposal picks from. Returns `[{staff_id, staff_name, employee_number}]`, unranked (§6's ranking is not built). The list is scoped as `GET /staff` scopes it, by `staff.staff.view`'s roles ([ADR-0031](../decisions/0031-record-scope-per-role-assignment.md)): the caller is offered only staff they may read, and a caller without that key gets `[]` (`deferred-work.md`).
- `POST /api/v1/timetables/{section_id}:generate-draft` — AI generation (AI-TTB-01); returns `202` + job resource per API doc §2.7.

## 17. Integration Requirements

- **Internal:** academics (allocations, sections, sessions), attendance (absence feed), communication (notifications), AI gateway (generation/ranking), reporting-analytics (utilization/workload datasets), files (export storage).
- **External:** none mandatory; optional calendar-feed (iCal) publication via signed per-user URLs (recommendation).

## 18. Dependencies on Other Modules

| Module | Direction | What is shared |
| ------ | --------- | -------------- |
| academics | inbound | Classes, sections, subjects, teacher-subject allocations, sessions/terms |
| school-organization | inbound | Campuses, academic calendar/holidays, timezone |
| staff-management | inbound | Teacher records, qualifications (substitute ranking) |
| attendance | inbound | Absent-teacher signal triggering substitutions |
| examinations | outbound | Exam scheduling reuses rooms and checks timetable clashes |
| communication | outbound | All notifications in §12 |
| parent-portal | outbound | Published timetable views for students/guardians |

## 19. Open Questions / Recommendations

- Whether publish requires a `principal` approval step or `school_admin` may publish directly should be a tenant workflow setting; default: `vice_principal` approval (recommendation).
- Fixed weekly cycle assumed; rotating multi-week cycles (Week A/B) deferred to a future enhancement (recommendation).
- Teacher availability constraints and max-load thresholds are recommendations pending client confirmation of policy.
- iCal feeds and room-booking for non-teaching events (meetings) are future-phase recommendations.

## 20. Implementation notes

**A leaving teacher's lessons (`clearance.py`).** Reassigning a subject does not change published lessons,
so the timetable has its own check: a current published slot in the person's name, in a session that is
not closed or archived, refuses the exit with 422 and `DELETE /staff/{id}` with 409. The message gives
the number of weekly lessons and up to five sections. Publishing a draft with another teacher, or with
none, in those cells clears it; a new teacher needs their allocation first. The check is skipped while
`module.timetable` is off. Drafts do not count, because the conflict engine reports a teacher who has left
or was deleted as the hard conflict `teacher_has_left`, with or without a subject, so they cannot be
published.

**File-per-action layout refactor.** `apps/timetable` restructured from
shared `views.py`/`services.py`/`serializers.py`/`filters.py` files into one
package per resource (`rooms/`, `periods/`, `slots/`, `substitutions/`) —
the same layout already applied to `apps/communication`, `apps/
school_organization`, and `apps/staff_management` (see those modules' own
§20). `viewset.py` stays one file per resource, every action a plain method;
`services.py` splits per package only where a resource has real business
logic — `rooms/` has only the delete guard (`assert_room_not_in_use`, added with the dashboard).

The conflict-detection engine (`conflicts.py`) moved into `slots/` as a
whole file, unchanged — it has no consumer outside the slot/timetable-grid
domain (no other package, no other app imports it).

Two functions stay at the app root as a deliberate shared surface:
`assert_staff_is_active_teacher` (used by both `slots/` and
`substitutions/` — a slot's own teacher and a substitution's absent/
substitute staff are the same check) and a thin `propose_substitutions_for_
absence` wrapper. The real substitution logic — manual create/approve/
reject and the automatic proposal engine attendance drives — lives entirely
in `substitutions/services.py` as one cohesive file (splitting the automatic
half from the manual half would fragment logic that calls back and forth
into itself); the root wrapper exists only so `apps.attendance.tasks`'
existing cross-app import, `from apps.timetable.services import
propose_substitutions_for_absence`, keeps resolving. A second wrapper,
`cancel_cover_proposals_for_leave`, lets attendance withdraw the `proposed`
cover (today on) a staff leave raised when that leave is cancelled or
revoked; confirmed cover stays an approver's to cancel. The wrapper's import is
lazy (inside the function body), not module-level — `substitutions/
services.py` itself imports `assert_staff_is_active_teacher` from this same
root module, and a module-level re-export in both directions would race
Python's import machinery depending on which module loads first.
`views.py`/`serializers.py` keep their own equivalent shared pieces
(`FEATURE`/`STAFF_PERMISSIONS`/`SCAFFOLDING_VIEW_KEY`, `_fk`/
`READ_ONLY_FIELDS`).

`permissions.py`, `features.py`, and `notifications.py` are unchanged at the
root — autodiscovery (`module_has_submodule`) requires them there.

Pure reorganization: `openapi.yaml`/`schema.d.ts` differ from `main` by two
disclosed docstring-only lines (a serializer's new ownership note, and an
updated cross-reference to a function that moved). No endpoint, permission,
or response shape changed anywhere in the module.

**Dashboard (as shipped).** Built in three PRs (setup, the week grid, cover); plan:
`docs/superpowers/plans/2026-10-19-timetable-dashboard.md`.

- **PR A, setup.** A Timetable sidebar group and a `/timetable` layout with a tab bar, both
  drawn from one section list (`features/timetable/timetable-sections.ts`) through the shared
  `components/module-sections/` kit Academics now also uses: `/timetable` sends the viewer to
  the first section they may open. `/timetable/periods` is the bell schedule (sequence, name,
  time, kind, weekdays, campus; search, a campus filter that uses `for_campus`, and a kind
  filter, all in the URL), with add, edit and remove. The form picks weekdays with a toggle
  group (none picked is `null`, every day) and shows the server's overlap
  error under the start time. `/timetable/rooms` lists rooms (code, name, type, capacity,
  location, campus, in or out of service; campus, type and status filters in the URL), with
  add, edit (including taking a room out of service) and remove. Removing either is refused
  while the timetable still uses it (§16), and the dialog shows the server's reason. Periods and rooms have no
  view key of their own (§4), so each tab is gated on its `.update` key: the
  `timetable.timetable.view` every role holds would open the setup screens to everyone.
- **PR B, the week grid.** `/timetable/grid` (the first tab, gated on `timetable.slot.view`):
  pick the session, class and section (all three in the URL), and the section's campus
  periods become the rows and the school's working days the columns (from `/holiday-calendar`,
  Monday to Friday for a viewer without `school.settings.view`), plus any other day a period is
  set to run on or a cell sits on. A cell shows the draft when a draft and a published row share it, marked
  "Replaces the published period". Breaks, and periods that don't run that day, are inert.
  Clicking a cell opens its editor: a subject from the class's curriculum, a teacher (every
  teaching staff member, those allocated to the section and subject first and marked), a room
  in service at the campus, and a note. An empty or published cell gets a new draft; a draft
  is updated; a draft can be discarded. A pure draft (no published cell under it) has a drag
  handle that moves it to an empty teaching cell, by pointer or by keyboard (one cell per
  arrow key, measured from the cell, not the handle), with translated screen-reader
  announcements; a drop lands on the cell under the pointer, and one on a break, a period
  that doesn't run that day, an occupied cell or outside the grid moves nothing and says why.
  A cell whose period has since become a break still shows, so it can be discarded. Findings
  belong to one section: picking another clears them. The conflict panel lists the last
  write's, check's or refused publish's findings in the server's order, translated by type
  with the server's message as the fallback, and each cell repeats its own. Publish asks
  for confirmation; a refusal keeps the dialog open and fills the panel. Cell editing needs
  the `timetable.slot.*` keys and publishing only `timetable.timetable.publish`, so a
  principal publishes a grid they cannot edit. A closed session is read-only.
- **PR C, cover.** `/timetable/substitutions` (open to either substitution key) is the cover
  queue: date, period, class, absent and covering teacher, room and status, with search, a
  status filter and a date range in the URL. Proposing walks a chain where each step resets
  the later ones: a date, the absent teacher, one of their published classes that weekday,
  then a colleague from `candidates` (an empty state when nobody is free), with an optional
  room move and reason. Approve and decline act on proposed cover; Cancel follows §7.2's
  rights and hides for past dates. Each goes through a confirm, and a 409 (someone acted
  first) refreshes the list. `/timetable/my` (`timetable.timetable.view`, so every role) is
  the viewer's own week, with a date picker that overlays that day's confirmed cover; a user
  whose only timetable key is that one lands there. The home dashboard's meeting card reads
  the same `/timetables/my`.

