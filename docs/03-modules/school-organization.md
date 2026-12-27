# Module: School & Organization Management

> **Agent Context** — Load this block first.
> **Summary:** Foundational module where a school defines its organizational and academic structure: school profile, campuses/branches, departments, academic sessions and terms, classes, sections, subjects, houses/groups, and academic configuration (calendar, weekdays/holidays, timezone, locale, currency). Every other module resolves classes, sections, subjects, and sessions from here. Business value: one correct structural source of truth per tenant.
> **Co-load with:** `../02-architecture/auth-and-rbac.md` · `../02-architecture/multi-tenancy.md` · `../05-database/entities/academics.md`
> **Owns entities:** campuses, departments, academic_sessions, terms, classes, sections, subjects, houses
> **Depends on modules:** platform-admin (tenant provisioning), staff-management (heads/class teachers), academics, timetable

## 1. Purpose

School & Organization Management captures the structural skeleton of a school as configurable data rather than code: where the school operates (campuses), how it is organized (departments), when it teaches (academic sessions, terms, calendar, timezone), and what it teaches to whom (classes, sections, subjects, houses). Because the platform is multi-tenant and "wildcard", two schools with very different structures (single campus vs. multi-branch, semester vs. trimester, houses vs. no houses) must both be representable without code changes.

It solves the classic SMS failure mode of hard-coded structure: here, the onboarding wizard and this module together let each tenant model its real organization, and all downstream modules (attendance, examinations, fees, timetable) reference these entities by ID.

## 2. Business Objective

- Enable a new school to be structurally operational within the onboarding session (target: < 1 day from signup to a usable class/section/subject tree) — a direct sales differentiator.
- Eliminate re-implementation cost per customer: 100% of organizational variation handled by configuration, 0 code forks per school.
- Guarantee referential correctness for every downstream module (no orphan sections, no attendance against a closed session).

## 3. Target Users

| Role | How they use this module |
| ---- | ------------------------ |
| `school_owner` | Approves top-level structure, currency/timezone, session close |
| `school_admin` | Primary operator: creates campuses, departments, sessions, classes, sections, subjects, houses; runs session rollover |
| `it_admin` | Academic configuration, locale/timezone, imports/exports of structure |
| `principal` / `vice_principal` | Reviews structure, assigns department heads and class teachers (via staff-management) |
| `teacher`, `exam_staff`, `accountant` | Read-only consumers (pickers/lookups) in their own modules |

## 4. Permissions

Permissions follow the RBAC model in [`auth-and-rbac.md`](../02-architecture/auth-and-rbac.md). Permission keys use `<module>.<resource>.<action>`. Module-specific verbs declared here: `activate`, `close` (academic sessions).

| Permission key | Description | Default roles |
| -------------- | ----------- | ------------- |
| `school.settings.view` / `school.settings.update` | View/edit school profile & academic configuration (calendar, timezone, locale, currency) | view: all staff; update: `school_owner`, `school_admin`, `it_admin` |
| `school.campus.view` / `.create` / `.update` / `.delete` | Manage campuses/branches | view: all staff; manage: `school_owner`, `school_admin` |
| `school.department.view` / `.create` / `.update` / `.delete` | Manage departments | view: all staff; manage: `school_admin`, `principal` |
| `school.academic-session.view` / `.create` / `.update` | Manage sessions & terms | view: all staff; manage: `school_admin` |
| `school.academic-session.activate` / `.close` | Session lifecycle transitions (audited) | `school_owner`, `school_admin` |
| `school.class.view` / `.create` / `.update` / `.delete` | Manage classes (grade levels) | view: all staff; manage: `school_admin`, `principal` |
| `school.section.view` / `.create` / `.update` / `.delete` | Manage sections | view: all staff; manage: `school_admin`, `principal` |
| `school.subject.view` / `.create` / `.update` / `.delete` | Manage subjects | view: all staff; manage: `school_admin`, `principal` |
| `school.house.view` / `.create` / `.update` / `.delete` | Manage houses/groups | view: all staff; manage: `school_admin` |
| `school.structure.import` / `.export` | Bulk import/export of structure (CSV/Excel) | `school_admin`, `it_admin` |

## 5. Main Features

1. **School profile & setup** — legal/display name, logo, contact details, registration numbers, address; feeds branding (see [`multi-tenancy.md`](../02-architecture/multi-tenancy.md) §5) and the public website.
2. **Campus/branch management** — one tenant, N campuses; each campus has its own address, rooms (timetable module), optional timezone override, and campus head. RBAC record scope `campus:<id>` restricts staff to a campus.
3. **Department management** — academic and administrative departments with heads; used by staff-management and the website.
4. **Academic sessions & terms** — session lifecycle (`planned → active → closed → archived`), term/semester breakdown, exactly one current session per tenant.
5. **Class & section management** — ordered grade levels (`classes.level` drives the promotion ladder) and per-campus sections with capacity and class teacher.
6. **Subject management** — subject catalog (core/elective/co-curricular) mapped to departments; curriculum mapping to classes lives in [`academics.md`](academics.md). The `class_subjects` *model* and `services.map_subject_to_class` still live in this app (the session-clone wizard writes them), but `/api/v1/class-subjects` is served by `apps/academics` under `academics.curriculum.*` — it used to sit here borrowing `school.subject.*` keys.
7. **Houses/groups** — configurable student groupings (houses, clubs modeled as houses with a type label) for sports, discipline, and points.
8. **Academic configuration** — working weekdays, holiday calendar, timezone, locale(s), currency, date formats, session naming pattern; all tenant-configurable with no country assumed. Grading scales are configured in [`examinations.md`](examinations.md).

## 6. Sub-features

- **School profile:** multiple contact points; social links; accreditation fields (custom fields JSONB); logo/favicon upload via the file service.
- **Campuses:** activate/deactivate; primary-campus flag; per-campus contact info; blocking delete when dependent records exist (soft delete only when empty).
- **Departments:** type (academic/administrative); optional campus scoping; head assignment from staff.
- **Sessions & terms:** clone next session from current (copies classes→sections mapping and curriculum via academics); term date validation inside the session window; archival lock (closed sessions become read-only for transactional modules).
- **Classes & sections:** ordering (`level`) for promotion; section capacity used by enrollment validation; section↔class-teacher assignment; merge/rename with history preserved via audit log.
- **Subjects:** unique code per tenant; elective pools flagged at curriculum level (academics module).
- **Houses:** color/motto/house master; student house assignment happens on the student profile (student-management).
- **Academic configuration:** holiday calendar (single dates + ranges, per-campus overrides); weekend definition; timezone per tenant with optional per-campus override; currency code used by fees-finance display. **Built.** The calendar is stored in `tenant_settings.academic` under three keys — `working_days` (weekday numbers, 0=Monday), `holidays` (a list of `{start_date, end_date, name, campus_id}`, where a null `campus_id` means every campus and a campus entry *adds to* the tenant-wide list; `start_date`/`end_date` rather than §16's filter names `from`/`to`, because `from` is a Python keyword) and `day_window` (`{start, end, grace_minutes}`) — rather than in its own table, because [`entities/tenancy.md`](../05-database/entities/tenancy.md) lists no `holiday_calendar` entity and a column per school that wants one more field is a migration per school. `apps/api/apps/school_organization/calendar.py` is the single reader; `attendance` marks against it (§11 there), and `examinations` and `hr-leave` will. Unconfigured tenants get Monday-Friday and an 08:00-14:00 day, so a school can mark attendance before anyone opens the settings screen.

## 7. Workflows

### 7.1 Initial structure setup (onboarding)

```mermaid
flowchart TD
    A[Tenant provisioned - platform-admin] --> B[school_admin completes school profile]
    B --> C[Create campuses]
    C --> D[Set academic configuration: timezone, weekdays, holidays, currency]
    D --> E[Create academic session + terms]
    E --> F[Create classes with level order]
    F --> G[Create sections per class per campus]
    G --> H[Create subjects and departments]
    H --> I{Structure valid?}
    I -- yes --> J[Session activated - school.academic-session.activate]
    I -- no --> F
    J --> K[Downstream modules unlocked: enrollment, timetable, fees]
```

Steps: the onboarding wizard (platform-admin module) drives this module's APIs in order; activation runs a completeness check (≥1 campus, ≥1 class with ≥1 section, term dates covering the session) before flipping `is_current`.

*Built (platform-admin PR H):* the wizard at `/setup` embeds this module's own Profile, Campuses, Sessions & terms, Classes & sections and Subjects sections, then links to the other modules' screens (platform-admin §16 lists the steps), and ends by activating a session through this module's activation dialog. Its checklist (`GET /onboarding`, platform-admin §16) is computed from this module's rows: the session step is done once a planned or active session's terms cover it, read through `services.term_coverage_errors` (the activation check's term rule on its own), so it can be done before any campus or class exists. The school runs its own setup; the platform console has no setup screens. The calendar (step D above) and departments are not wizard steps: neither is needed to go live, and both stay on `/school`.

### 7.2 Session rollover

```mermaid
flowchart TD
    A[Active session nearing end] --> B[school_admin creates next session as planned]
    B --> C[Clone structure: classes, sections, curriculum]
    C --> D[Academics module runs promotion workflow]
    D --> E{Owner/admin approves close?}
    E -- yes --> F[Close old session - read-only lock]
    E -- no --> A
    F --> G[Activate new session]
```

Approval gate: `school.academic-session.close` is restricted and audited; closing a session that still has unexecuted promotion batches, exams with unpublished results or actively enrolled students needs an explicit acknowledgement (`acknowledge_unfinished`), and the audit entry records what was acknowledged. It warns instead of blocking because an exam that was never held can be neither published nor removed ([ADR-0064](../decisions/0064-year-end-steps-need-an-acknowledgement.md)). Each module registers its own check (`session_readiness.register_close_check`); one whose feature flag is off reports nothing.

## 8. User Journeys

- **`school_admin` (setup):** signs in after provisioning → follows the wizard → creates 2 campuses, session "2026–27" with 3 terms, classes Grade 1–10 with sections A/B per campus, 14 subjects, 4 houses → activates the session → invites staff.
- **`school_admin` (yearly):** in the final term, clones next session → coordinates promotions with the principal (academics module) → closes the old session after results publish.
- **`it_admin`:** adjusts the holiday calendar mid-year for an unplanned closure; the attendance module immediately treats the date as a holiday.
- **`principal`:** reviews department structure, assigns heads, checks section capacities before admissions season.

## 9. Inputs

- Forms: school profile, campus, department, session/term, class, section, subject, house, academic-configuration editor (calendar grid).
- Bulk import: classes/sections/subjects via CSV/Excel templates (`school.structure.import`, background job per [`api-architecture.md`](../02-architecture/api-architecture.md) §2.7).
- API payloads from the onboarding wizard; logo/media uploads via the two-step file flow.

## 10. Outputs

- Structural records consumed tenant-wide (pickers, validation, RLS-scoped lookups).
- Exports: full structure CSV/Excel bundle; holiday calendar iCal export *(recommendation)*.
- Events emitted: `session.activated`, `session.closed`, `campus.created`, `section.created` (webhooks per §2.6 of the API doc); calendar changes notify attendance & timetable modules internally.
- Public-website data: departments, classes, campuses surfaced read-only to the website renderer via scoped machine tokens.

## 11. Validations

- Unique per tenant: campus code, department code, subject code, class name, session name; section name unique within (class, campus).
- Session dates must not overlap another session; term dates must nest inside their session; exactly one `is_current` session.
- `classes.level` unique per tenant (promotion ladder integrity).
- Deletion rules: entities with dependents (enrollments, timetable slots, marks, invoices) cannot be deleted — deactivate instead; soft delete allowed only when no references exist.
- Closed/archived sessions reject writes from transactional modules (enforced at service layer).
- Closing over unfinished work (open promotion batches, unpublished results, students still enrolled) is a `422` until the request sends `acknowledge_unfinished: true` ([ADR-0064](../decisions/0064-year-end-steps-need-an-acknowledgement.md)).
- Timezone must be a valid IANA identifier; currency a valid ISO 4217 code — both tenant-chosen, no default country assumed. The operator states both when creating the school. The currency can change only until the school has recorded an amount, then a change is a 422 on `currency` ([ADR-0062](../decisions/0062-explicit-timezone-and-currency.md)).

## 12. Notifications

| Event | Recipients | Channels | Template ref |
| ----- | ---------- | -------- | ------------ |
| Session activated | All staff | in-app, email | `school.session-activated` |
| Session closing soon (T-14 days) *(recommendation)* | `school_admin`, `principal` | in-app, email | `school.session-closing-reminder` |
| Holiday calendar changed | All staff; guardians (optional per tenant) | in-app, push | `school.calendar-updated` |
| Structure import completed/failed | Importing user | in-app, email | `school.import-result` |

Channels and delivery behavior follow [`notifications.md`](../02-architecture/notifications.md).

## 13. Reports

- **Structure summary:** campuses → classes → sections with capacity vs. enrolled count (filters: campus, session; export CSV/PDF).
- **Section utilization:** fill rate per section, over/under-capacity flags (filters: campus, class).
- **Subject catalog report:** subjects by department/type with class coverage (from academics curriculum data).
- **Academic calendar report:** working days, holidays, term boundaries per campus (export PDF/iCal).
Role visibility per RBAC; owners/admins see all campuses, campus-scoped staff see their campus only.

## 14. AI Capabilities

Cross-referenced to [`ai-features.md`](../04-ai/ai-features.md); all follow the AI security/approval rules there.

- `AI-SCH-01` **Setup copilot** — natural-language school setup ("We have two branches, Grades 1–8, three terms, Friday–Saturday weekend"): drafts campuses/sessions/classes/sections/subjects as a reviewable proposal. Human approval required before any record is created.
- `AI-SCH-02` **Natural-language structure search** — admins query configuration conversationally ("which sections in North Campus are over 90% capacity?"), executed under the caller's permission context.
- `AI-SCH-03` **Structure recommendations** — flags anomalies and suggests changes (unbalanced section sizes, missing curriculum coverage, calendar conflicts with exam schedules). Advisory only; no auto-apply.

## 15. Database Entities

Full column-level specs live in [`../05-database/entities/academics.md`](../05-database/entities/academics.md). All tables are tenant-scoped (implicit `tenant_id`, RLS).

| Table | Purpose |
| ----- | ------- |
| `campuses` | Physical branches of the school |
| `departments` | Academic/administrative departments |
| `academic_sessions` | School years with lifecycle status |
| `terms` | Term/semester breakdown of a session |
| `classes` | Grade levels with promotion ordering |
| `sections` | Class divisions per campus with capacity |
| `subjects` | Subject catalog |
| `houses` | Houses/groups for students |

## 16. API Requirements

Conventions per [`api-architecture.md`](../02-architecture/api-architecture.md) (pagination, filtering, envelope, errors).

- `GET/PATCH /api/v1/school-settings` — profile + academic configuration (singleton resource). `name` writes the tenant's name; `slug` and `status` are not fields, so a body that sends them is ignored. `logo_file_id` takes a ready `school.logo` upload of the caller's own school, and any other id (unknown, another school's, another purpose, still pending) gets the same 422; `GET` returns a signed `logo_url`. `branding` is merged key by key, never replaced, and its `primary_color` is a hex string. `academic` is returned but not writable here: a body that sends it is ignored, because `/holiday-calendar` and `/attendance-settings` are its writers and each validates its own keys (a whole document through this PATCH would skip `attendance_mode`'s switch guard, for one).
- `GET/POST /api/v1/campuses` · `GET/PATCH/DELETE /api/v1/campuses/{id}` — filters: `is_active`.
- `GET/POST /api/v1/departments`, `/api/v1/classes`, `/api/v1/sections`, `/api/v1/subjects`, `/api/v1/houses` + `{id}` detail routes — filters: `is_active` and `search` on each; `campus_id` and `department_type` on departments; `class_id` and `campus_id` on sections; `department_id` and `subject_type` on subjects. Classes are ordered by `level`; a `level` another live class already holds is a 400 on the `level` field naming that class.
- `GET/POST /api/v1/academic-sessions` (cursor paged; filters `status`, `search`) · `PATCH /api/v1/academic-sessions/{id}` · `POST /api/v1/academic-sessions/{id}:activate` · `GET /api/v1/academic-sessions/{id}/close-readiness` (key `school.academic-session.close`; `{unfinished: [{code, count, names, ends_on}]}`) · `POST /api/v1/academic-sessions/{id}:close` (body `{acknowledge_unfinished}`; a `422` with the same list in `error.meta.unfinished` when it is needed and missing) · `POST /api/v1/academic-sessions/{id}:clone` (colon-actions, audited). A refused `:activate` is a 422 whose `structure` details list every gap at once.
- `GET/POST /api/v1/terms` — filter: `academic_session_id` · `PATCH /api/v1/terms/{id}`.
- `GET/PUT /api/v1/holiday-calendar` — calendar entries. **Built.** PUT replaces each list it names wholesale (merging entry by entry would leave no way to remove a holiday, which is what a cancelled closure needs); it takes the `school.settings.view`/`.update` keys, which §4 already describes as covering academic configuration. The `campus_id`/`from`/`to` *filters* are not built: the resource is a small singleton document, not a paginated list, so a client filters it client-side.
- `POST /api/v1/structure-imports` → `202` + job resource (bulk import).

## 17. Integration Requirements

- **Internal:** file service (logo/media), background jobs (imports, clone), audit logging, feature-flag service (module enablement per plan), website renderer (read-only structure via machine token).
- **External:** none required at launch; iCal feed export is outbound-only *(recommendation)*.

## 18. Dependencies on Other Modules

| Module | Direction | What is shared |
| ------ | --------- | -------------- |
| platform-admin | inbound | Tenant provisioning seeds default structure; onboarding wizard drives this module |
| staff-management | inbound/outbound | Department/campus heads and class teachers are `staff`; staff records reference departments/designations/campuses |
| academics | outbound | Classes/sections/subjects/sessions consumed for curriculum, allocation, promotion |
| student-management | outbound | Sections/houses/campuses consumed for enrollment and profiles |
| timetable | outbound | Sessions, sections, subjects; campus rooms/periods managed there |
| attendance / examinations / fees-finance | outbound | Calendar, sessions, class/section structure |
| website-builder | outbound | Departments, classes, campuses displayed publicly |

## 19. Open Questions / Recommendations

- *(recommendation)* Support mid-session structural changes (adding a section) with guided re-allocation rather than blocking them.
- *(recommendation)* Per-campus timezone override is modeled but should ship disabled unless a tenant genuinely spans timezones.
- **Open:** does any target school need class groupings above "class" (e.g. wings/streams as a first-class entity), or is the `houses` + custom-fields mechanism sufficient? Default: not a first-class entity.
- **Open:** whether closed sessions should permit late corrections (marks amendments) via a controlled exception workflow — proposed: yes, with `principal` approval and audit.

## 20. Implementation notes

**File-per-action layout refactor.** `apps/school_organization` restructured
from shared `views.py`/`services.py`/`serializers.py`/`filters.py` files into
one package per resource (`campuses/`, `departments/`, `academic_sessions/`,
`terms/`, `classes/`, `sections/`, `subjects/`, `houses/`, `school_settings/`,
`holiday_calendar/`) — the same layout `apps/communication` is adopting in
PR #73 (see `communication.md` §20), independently, following the HackSoft
Django Styleguide convention: `viewset.py`/`view.py` stays one file per
resource, every action a plain method; `services/` splits granularly, one
file per action, only where a resource actually has distinct actions worth
separating (`academic_sessions/services/{activate,close,clone,validation}.py`
— the one resource here with real state transitions). Singleton resources
(`school_settings/`, `holiday_calendar/`) get a single `view.py`, the same
shape `apps/communication`'s `preferences/view.py` uses for its own
singleton resource.

Unlike communication, this module does not split cleanly. `apps.
school_organization.services`, `.views` (down to just `BlockingDestroyMixin`)
and `.calendar` stay at the app root as a deliberate shared surface, because
`attendance`, `academics`, `student_management` and `timetable` import
specific functions from `apps.school_organization.services` directly, and
`academics` imports `BlockingDestroyMixin` from `apps.school_organization.
views` directly — moving them would mean editing import lines in four other
apps for a purely internal reorganization, a bigger and riskier blast radius
than this module's own size justified. See `apps/school_organization/
services.py`'s own docstring for the exact function-by-function accounting
of what stays flat and why.

Pure reorganization, verified by regenerating `openapi.yaml`/`schema.d.ts`
and diffing against the pre-refactor commit on every change — empty except
one disclosed docstring-only `description` field (a stale cross-reference
from `HolidayCalendarView`'s docstring to a class that had moved out of its
file), fixed in the same commit that caused it. No endpoint, permission, or
response shape changed anywhere in the module.

**`public.py` (website read surface).** `public.py` is the only module website_cms imports from this app (ADR-0013); it is read-only, called inside a bound tenant, returns frozen dataclasses and runs a constant number of queries. `public_departments()` and `public_classes()` list active rows with `show_on_website`; `primary_campus_contact()` reads the primary campus's address (one display line), phone and email.

### Settings fixes and the School module (PR F, `feat/school-setup`; PR G, `feat/school-setup-structure`)

**Backend.**

- `TenantSettings.logo_file_id` is a real nullable foreign key to `files`, as
  [`tenancy.md`](../05-database/entities/tenancy.md) defines it, not a `branding` JSON key: the
  foreign key clears itself when the file goes, where a JSON id would dangle. The upload purpose
  is `school.logo` (PNG, JPEG or WebP, at most 2 MB), declared in
  `apps/school_organization/uploads.py`. It is not module-gated: a logo is public to everyone who
  sees the school.
- `PATCH /school-settings` lives in `school_settings/services.py`. The audited `before`/`after`
  (`services.represent`) carry `name` and `logo_file_id` and never the signed `logo_url`, which
  would change on every read. It reads the settings row under `SELECT ... FOR UPDATE`
  (`tenant_settings.lock_settings_row`, which the `/holiday-calendar` PUT and the attendance
  settings take too) and saves only the columns it changed, so an overlapping write to
  `academic` or `ai` is neither lost nor reverted.
- `Tenant.name` has two writers: this `PATCH`, and the platform console's tenant `PATCH`. The last
  write wins, and both are audited. A billing legal name, if one is ever needed, is a separate
  field.
- `/auth/me` keeps `tenant` (the UUID clients already read) and adds a read-only
  `tenant_summary: {name, slug}`, null for a platform user.
- **PR G (`feat/school-setup-structure`).** `term_coverage_errors(session)` is split out of
  `session_completeness_errors` (same sentences, same order) and re-exported from the module's
  `services.py`, so the onboarding wizard can tell whether a session's terms are done before any
  class exists. `ClassSerializer.validate_level` refuses a level another live class holds, as
  that field's own 400 ("Level 1 is already used by class 'Grade 1'."), where it had been the
  constraint's generic 409; a soft-deleted class frees its level, and the partial unique
  constraint still stops two writers racing for one.

**Built (dashboard).** A **School** module at `/school`: a sidebar group, a tab bar and a landing
that sends the viewer to their first permitted section, all from `features/school/school-sections.ts`
(permission prefix `school`). Its sections are setup screens, so each is gated on its resource's
**write** keys (`school.settings.update` for Profile & settings and Calendar; any of a resource's
create/update/delete keys for Campuses, Subjects, Departments and Houses; any session key
(create, update, activate, close) for Sessions & terms; any class or section write key for
Classes & sections). Every staff role holds the
`.view` keys, which would otherwise put a read-only School module in front of every teacher. The
API enforces either way. **Designations** sits among them but belongs to
[`staff-management.md`](staff-management.md): any `staff.designation.*` write key opens it, and its
writes refresh the `staff`, `dashboard` and `hr-reports` reads instead of `school-organization`.

- **Profile & settings** (`features/school/profile/`): name, logo (the shared `PhotoUploadField`,
  now taking the field name, label, accepted types and fallback text), brand colour (hex, with a
  swatch), timezone, language and currency. The logo, timezone, language and
  currency are sent only when they changed, and a cleared logo is sent as `null`. The colour's server error, which the API nests under
  `branding.primary_color`, lands under the colour input. A rename stales `/auth/me`, which names
  the school. Without `school.settings.update` every control is disabled (the logo picker
  included, so a viewer can't upload) and Save and Remove logo are hidden.
- **Campuses, Departments, Houses** (`features/school/{campuses,departments,houses}/`): each a
  server-paged list with search, status (and for departments campus and type) filters in the URL,
  an add/edit dialog on `FormDialogLayout` + `useFormDialogSubmit`, and `RowEditRemoveActions`. The
  shared `features/school/shared/` holds the list read (`use-structure-list.ts`, over
  `useDataGridUrlState` and `usePageClamp`), its grid card, the status badge and filter, the
  toolbar, and the remove dialog, which shows `assert_deletable`'s 422 ("Cannot delete while
  dependent records exist (…). Deactivate it instead.") inline and stays open. A department's
  campus is shown by name from the campus list; a department or holiday with no campus spans every
  campus.
- **Sessions & terms** (`features/school/sessions/`, PR G): sessions newest first, cursor paged,
  searched and filtered by status in the URL. Each row opens onto its terms (Add, Edit; terms have
  no delete), read only for a closed or archived session. Edit, Activate (a planned session),
  Close (the active one) and Clone each follow their own key. A refused activation lists the
  server's `structure` gaps as a checklist; the Close dialog lists what the year still has
  unfinished and asks for a tick before it can be confirmed; the clone dialog posts the new session's name and
  dates and says terms are not copied; a term's overlap sentence is the form's message.
- **Classes & sections** (`features/school/classes/`, PR G): classes by `level`, server paged,
  searched and filtered by status. Each class row opens onto its sections, read in full from
  `/sections?class_id=` (`fetchClassSections`, its own cache entry beside the pickers' options):
  campus by name, capacity ("Unlimited" when blank), status, with Add, Edit and Remove on the
  section keys. The section form's class and campus pickers ask the API for the active ones only,
  since the server refuses an inactive class or campus; an inactive class's sections are listed
  and removable but not added to or edited. Editing a section whose campus was since deactivated
  still shows that campus, marked inactive, rather than a blank picker; Save then gets the
  server's "Campus 'X' is inactive." under the field until an active one is picked. A viewer with
  `staff.staff.view` also picks the section's class teacher from the active teaching staff; it is
  sent only when changed, so a teacher who has left does not block other edits. The picker is disabled until the staff list is read, and a stored teacher outside that list is named as such. A taken level
  shows under the level input.
- **Subjects** (`features/school/subjects/`, PR G): a server-paged list with search and the
  department, type and status filters in the URL; a subject's department is shown by name
  (`useDepartments`, the cache entry the staff form reads), "No department" when it has none.
- **Calendar** (`features/school/calendar/`): the working week as day toggles (Save holds until
  one day is picked) and the holidays in date order. Each holiday add, edit or remove `PUT`s the
  whole list with the one change, since the calendar is one document. DRF keys a list entry's
  error by index (`holidays.2.end_date`), so the dialog maps its own entry's errors onto its
  inputs. Removing a holiday says its days become school days again, not the structure
  records' "deactivate it instead".
- Each section is one exported unit (`CampusesSection`, `SessionsSection`, `ClassesSection`,
  `SubjectsSection`, `DepartmentsSection`, `HousesSection`, `ProfileSection`, `CalendarSection`):
  toolbar, list and dialogs, each dialog mounted only while open. The `/school/*` pages wrap
  them in the shell's `Container`, and the onboarding wizard (PR H) embeds the same units rather
  than forms of its own.
- Every structure write invalidates the `school-organization` query module, which the reference
  pickers other screens use (`useCampuses` and the rest) live under too.
- Tests: Jest per section (`features/school/**/__tests__/`), including each dialog's server field
  errors, and the mocked e2e specs `e2e/tests/dashboard/school-setup.spec.ts` and
  `school-structure.spec.ts` (a new school adds a session and its terms, a class with a section
  and a subject, and activates the session, after an early activation lists what is missing) over
  `schoolOrganizationModule`. Its campus, department and house writes, `/school-settings` and
  `/holiday-calendar` live in `e2e/src/mocks/domains/school-setup.ts`; the session, term, class,
  section and subject writes and `:activate`, with the server's refusal sentences, in
  `school-structure.ts`.

