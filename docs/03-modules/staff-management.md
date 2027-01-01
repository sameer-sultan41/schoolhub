# Module: Teacher & Staff Management

> **Agent Context** — Load this block first.
> **Summary:** System of record for all school employees — teachers and non-teaching staff: profiles, department/designation placement, qualifications, verified documents, and performance tracking. Staff attendance lives in `attendance.md`; leave, approval workflows, and payroll inputs live in `hr-leave.md` — this module owns the *person and their employment record*.
> **Co-load with:** `../02-architecture/auth-and-rbac.md` · `../05-database/entities/people.md` · `hr-leave.md` · `school-organization.md`
> **Owns entities:** staff, designations, staff_qualifications, staff_documents
> **Depends on modules:** school-organization (departments, campuses), hr-leave (leave/payroll), attendance (staff attendance), academics (teaching allocations)

## 1. Purpose

Teacher & Staff Management maintains one authoritative employment record per staff member: identity, contact details, campus/department/designation placement, employment type and status, reporting line, qualifications, and a verified document vault (contracts, certificates, IDs). It links each staff record to a platform user account so RBAC roles (e.g. `teacher`, `accountant`) attach to a real employee, and it provides performance tracking — periodic reviews combining configurable criteria with observed indicators from other modules.

The module deliberately excludes day-to-day time and absence handling: staff attendance (including late arrival and early departure) is specified in [`attendance.md`](attendance.md), and leave policies/requests/approvals plus payroll integration are specified in [`hr-leave.md`](hr-leave.md). This module is those modules' source of truth for *who the employee is*.

## 2. Business Objective

- Single employee master shared by HR, payroll, timetable, and academics — no duplicate staff registries (target: 100% of payroll and allocation records resolvable to one `staff` row).
- Faster onboarding: invite-to-productive time for a new teacher under one day (account, role, department, documents).
- Auditable compliance: qualification and document verification status visible at a glance; expiring documents never silently lapse.
- Retention and quality: structured performance history supporting fair reviews and AI-assisted insights.

## 3. Target Users

| Role | How they use this module |
| ---- | ------------------------ |
| `hr_staff` | Primary operator: creates/maintains staff records, qualifications, documents; runs onboarding/exit |
| `school_admin` | Manages designations, department placement, account/role assignment |
| `principal` / `vice_principal` | Reviews teacher rosters, conducts/approves performance reviews |
| `school_owner` | Approves senior appointments and exits; views org-wide reports |
| `teacher` and all staff | View/update own profile subset (record scope `own`); upload own documents |
| `it_admin` | Bulk import/export; portal account troubleshooting |

## 4. Permissions

Permissions follow the RBAC model in [`auth-and-rbac.md`](../02-architecture/auth-and-rbac.md). Permission keys use `<module>.<resource>.<action>`. Module-specific verb declared here: `verify` (documents/qualifications).

| Permission key | Description | Default roles |
| -------------- | ----------- | ------------- |
| `staff.staff.view` | View staff profiles (scopes: `own`, `campus`, `all`; everyone reads their own record at any scope). `national_id`, `date_of_birth`, `address` and `exit_reason` are `null`, with `sensitive_fields_visible: false`, unless the caller holds `.create`, `.update` or `.delete` for that row or is that person. `login_email`, the address the linked account signs in with, follows the same rule | all staff (own); `hr_staff`, `school_admin`, `principal` (all) |
| `staff.staff.create` / `.update` / `.delete` | Manage staff records (delete = soft; exit workflow preferred). `.update` also guards `:invite`, `:reset-mfa` and a staff member's roles | `hr_staff`, `school_admin` |
| `staff.staff.import` / `.export` | Bulk import/export (audited) | `hr_staff`, `it_admin` |
| `staff.designation.view` / `.create` / `.update` / `.delete` | Manage designation catalog | view: all staff; manage: `school_admin`, `hr_staff` |
| `staff.qualification.view` / `.create` / `.update` / `.verify` | Manage & verify qualifications | `.view`, `.create`: all staff, own record only; the rest `hr_staff`; verify also `principal`. A colleague's also need `.update` or `.verify` |
| `staff.document.view` / `.create` / `.verify` / `.delete` | Manage & verify staff documents | `.view`, `.create`: all staff, own record only; the rest `hr_staff`. A colleague's also need `.manage`, `.verify` or `.delete` |
| `staff.document.manage` | Reach every staff member's documents ([ADR-0060](../decisions/0060-file-purposes-closed-by-default.md)) | `hr_staff`, `principal` |
| `staff.performance-review.view` / `.create` / `.update` | Create and edit performance reviews | `principal`, `vice_principal`, `hr_staff` |
| `staff.performance-review.approve` | Finalize a review (reviewer ≠ subject) | `principal`, `school_owner` |

## 5. Main Features

1. **Staff profiles** — full employment record: identity, photo, contact, national ID, employment type (`full_time | part_time | contract | visiting`), status, joining/exit dates, reporting line, custom fields.
2. **Teacher profiles** — teaching staff carry additional teaching context surfaced from other modules: subjects qualified/allocated (academics), timetable load (timetable), homeroom section; a public-bio subset can be published to the school website.
3. **Department & campus placement** — staff assigned to a department and campus (structure owned by [`school-organization.md`](school-organization.md)); heads and reporting lines drive approval routing in other modules.
4. **Designations** — tenant-defined designation catalog (e.g. Senior Teacher, Coordinator) with optional seniority level; drives salary-structure mapping in fees-finance payroll.
5. **Qualifications** — degrees, diplomas, certifications, trainings, licenses with issuing institution, year, and verification status; document evidence attached.
6. **Staff documents** — typed vault (contract, ID, certificates, police clearance where applicable) with verification workflow and expiry tracking.
7. **Onboarding & exit** — guided onboarding (record → account invite → roles → documents) and exit workflow (clearance checks, access revocation, final settlement handoff to payroll).
8. **Performance tracking** — review cycles (configurable frequency and criteria per tenant) combining self-assessment, supervisor rating, and observed indicators (attendance regularity, result outcomes, parent feedback) with an approval gate. Attendance/leave day-to-day handling: see [`attendance.md`](attendance.md) and [`hr-leave.md`](hr-leave.md) — cross-referenced, not duplicated here.

## 6. Sub-features

- **Profiles:** employee-number auto-generation (tenant pattern); photo upload; status transitions (`active → on_leave → active`, `active → resigned/retired/terminated`) with effective dates; self-service edit of a whitelisted field subset with HR approval for the rest *(recommendation)*.
- **Account linkage:** creating a staff record can trigger a user-account invite; role assignment per RBAC (a staff row may exist before its user account, e.g. during onboarding).
- **Designations:** managed at `/school/designations`, beside the departments. A designation can be deactivated while people hold it: they keep it, and it cannot be given to anyone else. Deletion is blocked while any staff record holds it, one who has left included; mapping to payroll salary structures maintained in fees-finance.
- **Documents and qualifications on screen:** two tabs of the staff member's sheet at `/staff`. A tab shows on one's own record, and on a colleague's for someone who holds a manager's key (§4).
- **Qualifications:** multiple per staff; verification with evidence; highest-qualification rollup for reports.
- **Documents:** expiry reminders (contracts, licenses); private-by-default visibility (subject + HR + principal).
- **Performance:** review templates (criteria + weightings) per tenant; review states `draft → submitted → acknowledged → approved`; staff member sees and acknowledges the finalized review; historic reviews immutable after approval.

## 7. Workflows

### 7.1 Staff onboarding

```mermaid
flowchart TD
    A[hr_staff creates staff record] --> B[Assign campus, department, designation, reporting line]
    B --> C[Upload contract + required documents]
    C --> D{Documents verified?}
    D -- no --> C
    D -- yes --> E[school_admin sends account invite + assigns RBAC roles]
    E --> F[Staff activates account, completes self-profile]
    F --> G[Teacher? Academics module allocates subjects/sections]
    G --> H[Status = active; payroll setup handoff to hr-leave/fees-finance]
```

### 7.2 Performance review cycle

```mermaid
flowchart TD
    A[Review cycle opened per tenant schedule] --> B[Staff self-assessment - optional]
    B --> C[Supervisor drafts review against template criteria]
    C --> D[Indicators auto-attached: attendance %, allocation load, result outcomes]
    D --> E[Review submitted]
    E --> F{Approver signs off? - staff.performance-review.approve, approver != subject}
    F -- changes requested --> C
    F -- approved --> G[Staff acknowledges; review locked to history]
```

Exit workflow (summary): initiate with reason + last working day → clearance checks (handover of sections/subjects via academics & timetable, assets via inventory, advances via payroll) → approval (`school_owner`/`principal` for senior roles) → access revoked on effective date → record retained read-only.

**Implementation note (as shipped):** `:exit` is one audited action with no separate approval step. It is refused with 422 while the staff member is a class teacher, has direct reports, heads a campus or department, or is a house master, and while they have an unreturned library book, which must be returned or marked lost first. There is no waiver. A school asset they hold blocks the exit too ([inventory-assets](inventory-assets.md) §20). Teaching blocks it as well: an open teaching allocation ([academics](academics.md) §20) and a published lesson in their name ([timetable](timetable.md) §20), each in a session that is not closed. The message names them; the school gives each to another teacher first, or publishes the lesson with none. An allocation that already has an end date counts as handed over. Advances have no check yet. Other modules add a check through `apps/staff_management/exit_hooks.py` (`register_clearance_check`), and a step that runs when a staff member leaves through `register_exit_handler`; this module never imports them ([ADR-0045](../decisions/0045-library-fines-and-clearance.md)). The library's step suspends the membership. `DELETE` is for a record added by mistake. It applies the same checks as `:exit`, answers 409 instead of 422, and otherwise runs the same steps. Both are refused with 409 `last_school_owner` for the school's last active, school-wide owner.

## 8. User Journeys

- **`hr_staff`:** hires a science teacher → creates the record, uploads contract and degree certificates, marks them verified → triggers the account invite → tracks onboarding checklist to green.
- **`school_admin`:** restructures designations before the new session → adds "Coordinator" designation → reassigns three staff → reporting lines update approval routing automatically.
- **`teacher`:** updates own phone number and uploads a new certification → sees it pending HR verification → later reviews and acknowledges the annual performance review.
- **`principal`:** opens the review dashboard at term end → completes reviews for department heads with auto-attached indicators → approves department heads' reviews of their teams.

## 9. Inputs

- Forms: staff record, designation editor, qualification entry, document upload, performance review forms (template-driven), exit wizard.
- Bulk import: staff CSV/Excel (migration), with row-level error reporting via background job.
- File uploads: photos, contracts, certificates (two-step presigned flow per [`api-architecture.md`](../02-architecture/api-architecture.md) §2.8).
- Cross-module indicator feeds (read-only): attendance summary, allocation load, exam-result aggregates.

## 10. Outputs

- Staff master records consumed by hr-leave, payroll (fees-finance), timetable, academics, communication.
- Generated documents: staff ID cards (PDF), employment-verification letters (via certificates & documents module), roster exports (CSV/Excel).
- Events emitted: `staff.created`, `staff.activated`, `staff.exited`, `staff.designation-changed` (webhooks per API doc §2.6).
- Public website feed: opt-in teacher bios/photos per tenant configuration (website-builder).
- Finalized performance reviews (immutable records + PDF export).

## 11. Validations

- `employee_number` unique per tenant, immutable; national ID unique per tenant when provided.
- A designation or department given to someone must be active and belong to the tenant; one they already hold may have been deactivated since, and their record stays editable. Campus required.
- Reporting line must be acyclic (no self/circular `reports_to`).
- Exit date ≥ joining date; status transitions restricted to the defined state machine; exit blocked while the staff member is the sole class teacher, holds a school asset ([inventory-assets](inventory-assets.md) §20; `DELETE` is refused too), or has unhandled allocations (cross-module check with guided reassignment).
- Qualification year plausible (not in the future); verifying requires an attached certificate that opens, rejecting does not. An edit that changes a verified or rejected qualification returns it to `pending` ([ADR-0069](../decisions/0069-qualification-edit-resets-verification.md)).
- Performance review approver ≠ review subject (segregation of duties per RBAC §2.4); reviews immutable after approval.
- Document type/size whitelist + AV scan; sensitive documents visible only to subject, `hr_staff`, `principal`, `school_owner`.
- **Roles** ([ADR-0061](../decisions/0061-staff-role-assignment.md)): the scope is required, and a campus goes with scope `campus` only; a caller gives, changes or removes a role only if they hold all its keys at that scope or wider, except that `school_admin` and `hr_staff` may do so with the shared `teacher` and `class_teacher` roles, for other people, as far as their own role reaches; student, guardian and platform roles are never given to staff; nobody removes their own last role; the school's last active, school-wide `school_owner` cannot be removed, narrowed, exited or deleted.
- **Plan quota** ([`platform-admin.md`](platform-admin.md) §7.8): a create that would take the school past its plan's `staff` limit is refused 409 `quota_exceeded` (`error.meta` `{metric, limit, usage, adding}`); a create from 80 % of the limit (`PLATFORM_QUOTA_WARN_RATIO`) succeeds with a `quota_warning` in `meta.warnings`. `POST /staff-imports` counts the file's rows and is refused before any job is created when they exceed the places left (`adding` is the row count; an accepted upload carries no warning, which comes from the job's creates); a row the job cannot create because the limit was reached meanwhile is reported as that row's error. A school with no plan, or no limit on `staff`, is unlimited.

## 12. Notifications

| Event | Recipients | Channels | Template ref |
| ----- | ---------- | -------- | ------------ |
| Account invite | New staff member | email (security email, not through `notify()`: [ADR-0033](../decisions/0033-account-invitations-and-auth-email.md)); in-app `staff.invited` | `core/rbac/auth_emails.py` invitation |
| Onboarding checklist incomplete (T+7 days) | `hr_staff` | in-app | `staff.onboarding-reminder` |
| Document/qualification verified or rejected | Staff member | in-app, email | `staff.document-status` |
| Document expiring (T-30 days) | Staff member; `hr_staff` | in-app, email | `staff.document-expiry` |
| Performance review submitted / approved | Staff member; approver | in-app, email | `staff.review-status` |
| Exit approved | Staff member; `hr_staff`; `it_admin` (access revocation) | in-app, email | `staff.exit-approved` |

Channels and delivery behavior follow [`notifications.md`](../02-architecture/notifications.md).

## 13. Reports

- **Staff register:** roster with filters (campus, department, designation, staff type, employment type, status); export CSV/Excel/PDF.
- **Headcount & structure:** counts by department/designation/campus; joiners/leavers per period; vacancy view against sanctioned positions *(recommendation)*.
- **Qualification matrix:** teachers × qualifications/subjects, verification status (visibility: `hr_staff`, `principal`).
- **Document compliance:** missing/unverified/expiring documents by department.
- **Performance summary:** review completion rate, rating distributions by department (aggregate; individual reviews restricted to reviewer chain + HR).
- Staff attendance/leave reports live in [`attendance.md`](attendance.md) and [`hr-leave.md`](hr-leave.md).

## 14. AI Capabilities

Cross-referenced to [`ai-features.md`](../04-ai/ai-features.md); advisory outputs only, always with human decision-makers.

- `AI-STF-01` **Teacher performance insights** — synthesizes allocation load, attendance regularity, class results, and parent-communication signals into narrative insights for review preparation; shown only to users holding `staff.performance-review.create`; explicitly excluded from automated decisions.
- `AI-STF-02` **Document & credential extraction (OCR)** — extracts fields from uploaded degrees/IDs to pre-fill qualification records; human confirms every value before save.
- `AI-STF-03` **Natural-language staff search** — "science teachers at North Campus with M.Sc. and under 20 weekly periods" — executed strictly under the caller's permission scope.
- `AI-STF-04` **Workload balance recommendations** — flags over/under-allocated teachers ahead of allocation season (consumes academics/timetable data). Advisory only.

## 15. Database Entities

Full column-level specs live in [`../05-database/entities/people.md`](../05-database/entities/people.md). All tenant-scoped under RLS.

| Table | Purpose |
| ----- | ------- |
| `staff` | Employee master record (teaching & non-teaching) |
| `designations` | Tenant-defined designation catalog |
| `staff_qualifications` | Degrees/certifications with verification |
| `staff_documents` | Typed, verifiable staff document vault |

Performance reviews are stored as structured records; see §19 for the proposed `staff_performance_reviews` table *(recommendation — pending consistency pass, not in the locked entity map)*.

## 16. API Requirements

Conventions per [`api-architecture.md`](../02-architecture/api-architecture.md).

- `GET/POST /api/v1/staff` · `GET/PATCH/DELETE /api/v1/staff/{id}` — filters: `campus_id`, `department_id`, `designation_id`, `staff_type`, `employment_status`, `search`.
- `POST /api/v1/staff/{id}:invite` (account invite, [ADR-0033](../decisions/0033-account-invitations-and-auth-email.md): creates an inactive account with `roles`, each `{role_id, scope, campus_id}`, and emails a single-use link, or resends while the account is pending, ignoring `roles` and sending to the current `Staff.email` (403 when that address is new and the account holds a role the caller could not give); 400 for a role with no scope, listed twice, or sent in the former `role_ids`; 403 when a role is a student's or guardian's, or one the inviter may not give at that scope (ADR-0061); 422 for a role the school does not have; 409 `already_active` for an active account, `email_in_use` for an address on another account or a linked guardian/student login; `Idempotency-Key` supported) · `POST /api/v1/staff/{id}:exit` (exit workflow, colon-actions, audited; also revokes the account's refresh tokens and pending invitations). `DELETE` ends the account the same way; both are refused while a library book is unreturned (`:exit` 422, `DELETE` 409), and for the school's last owner (409 `last_school_owner`). `user_id` is read-only: only `:invite` links an account.
- `POST /api/v1/staff/{id}:reset-mfa` (`staff.staff.update`, no body, 204, audited; [ADR-0085](../decisions/0085-two-step-sign-in-for-school-staff.md)): turns off the two-step sign-in of a colleague who lost their phone and recovery codes, ends every session of theirs and emails them. 403 when the account holds a role beyond the caller, or under impersonation; 409 `own_mfa_reset` for one's own, `mfa_not_enabled`, `email_in_use` (a guardian's or student's login) or an exited staff member; 422 with no account. `GET /staff/{id}` carries `can_reset_mfa`, whether this caller's reset would go through; the list does not.
- `GET /api/v1/staff-assignable-roles`: the roles a school may give its staff, each with `grantable_scopes`, the scopes this caller may give it at (empty when they may not give it, ADR-0061).
- `GET/POST /api/v1/staff/{id}/roles` · `PATCH/DELETE /api/v1/staff/{id}/roles/{assignment_id}`, all under `staff.staff.update`: the roles a staff member's account holds, each with `can_manage` (whether this caller may change or remove it). `POST` takes `{role_id, scope, campus_id}`, `PATCH` `{scope, campus_id}`. 403 for a role beyond the caller; 409 `role_already_assigned`, `own_last_role`, `last_school_owner`, `email_in_use` (a guardian's or student's login) or an exited staff member; 422 for an unknown role or a staff member with no account. A pending account can be given roles. Every change is audited.
- `GET/POST /api/v1/designations` · `GET/PATCH/DELETE /api/v1/designations/{id}` — filters: `is_active`, `search`.
- `GET/POST /api/v1/staff/{id}/qualifications` · `GET/PATCH /api/v1/staff-qualifications/{id}` · `:verify` · `:download`. `:verify` takes `{decision, updated_at}`, the `updated_at` the user saw: 409 when the record changed since, or is already decided ([ADR-0051](../decisions/0051-stale-action-version-conflict.md)); 422 on `document_file_id` with no certificate to check.
- `GET/POST /api/v1/staff/{id}/documents` · `POST /api/v1/staff-documents/{id}:verify` · `:download`.
- Documents and qualifications: a staff member lists, adds and downloads their own. A colleague's need `staff.staff.view` over that person and a manager's key as well (§4), and are otherwise a 404. Verifying, editing and deleting always need the key, on one's own record too. An attached file must be the caller's own upload. The records of a deleted staff member are a 404 for everyone.
- `GET/POST /api/v1/performance-reviews` · `POST /api/v1/performance-reviews/{id}:submit` · `:approve` — filters: `staff_id`, `cycle`, `status`.
- `POST /api/v1/staff-imports` → `202` + job resource. `POST /api/v1/staff-exports` → `202` + job; its requester downloads the file with `POST /api/v1/staff-exports/{job_id}:download` (`staff.staff.export`).

## 17. Integration Requirements

- **Internal:** user/account service (invites, role assignment per RBAC), file storage (photos, documents), PDF generation (ID cards, letters), notification service, background jobs, audit log, AI gateway (`AI-STF-*`), website renderer (public teacher bios via machine token).
- **External:** email/SMS via the notification adapter layer; background-check providers out of scope at launch *(recommendation: manual document upload instead)*.

## 18. Dependencies on Other Modules

| Module | Direction | What is shared |
| ------ | --------- | -------------- |
| school-organization | inbound | Campuses, departments referenced by staff placement; heads assigned from staff |
| hr-leave | outbound | Employee master feeds leave policies/balances and payroll inputs |
| attendance | outbound | Staff identity for staff attendance, late arrival, early departure |
| academics / timetable | outbound | Teacher records for subject/teacher allocation, substitutions, load indicators |
| fees-finance | outbound | Designation & employment data feed salary structures and payroll runs |
| communication | outbound | Staff directory for internal messaging and announcements |
| website-builder | outbound | Published teacher/department profiles |

## 19. Open Questions / Recommendations

- *(recommendation)* Add `staff_performance_reviews` (review cycle, template snapshot, ratings JSONB, state, approved_by) as an owned table — flagged for the entity-map consistency pass since the locked map does not yet include it.
- *(recommendation)* Keep salary data entirely in fees-finance payroll tables; this module stores no compensation figures, simplifying its visibility model.
- **Open:** should visiting/contract staff bypass parts of onboarding (fewer mandatory documents)? Proposed: per-employment-type document requirement sets, tenant-configurable.
- **Open:** whether performance indicators should include AI-derived scores by default — proposed: off by default, tenant opt-in with staff disclosure.

## 20. Implementation notes

**File-per-action layout refactor.** `apps/staff_management` restructured
from shared `views.py`/`services.py`/`serializers.py`/`filters.py` files into
one package per resource (`staff/`, `designations/`, `staff_qualifications/`,
`staff_documents/`) — the same layout already applied to `apps/communication`
(PR #73) and `apps/school_organization` (PR #75; see those modules' own
§20). `viewset.py` stays one file per resource, every action a plain method;
`services/` splits granularly, one file per action, only where a resource
actually has distinct actions worth separating (`staff/services/
{create,numbering,invite,exit,import_staff,export_staff}.py` — the one
resource here with real per-action logic: creation, employee-number
allocation, the invite/exit lifecycle actions, and the two bulk jobs).
`designations/`, `staff_qualifications/` and `staff_documents/` each get a
single flat `services.py` — none of the three has enough distinct action
logic to warrant its own `services/` subpackage.


Like `school_organization`, this module does not split cleanly: three
functions stay at the app root as a deliberate shared surface, each used by
more than one of the four packages (or, in one case, by another app
entirely). `resolve_tenant_staff_id` is imported directly by
`apps.school_organization.services` to validate staff-reference columns
across several of that app's own resource packages — the one genuine
cross-app dependency. `_tenant_settings` and `_verify_record` are each read
by two of the four sibling packages (the employee-number pattern lookup and
the generic verify-with-lock helper respectively). The shared
file-purpose/status check, `assert_file_usable`, moved to
`core/files/services.py` once communication's thread attachments needed it
too. See `apps/staff_management/services.py`'s own docstring for the exact
accounting.
`views.py` similarly keeps only `_StaffModuleViewSetMixin` (every package's
permission stack), `_StaffRecordMixin` (whose documents and qualifications
a caller reaches, §4) and `_NestedUnderStaffMixin` (whose roles a caller manages). `staff_exports/` holds the export's `:download` route. `admin.py`, `apps.py`, `models.py`/`migrations/`, `features.py`,
`permissions.py`, `uploads.py`, `notifications.py` and `tasks.py` are
unchanged in place — the last five are magic-module-name files Django/Celery
autodiscovery requires at the app root (`module_has_submodule` for the
first four, `app.autodiscover_tasks()` for `tasks.py`), not a design choice
specific to this refactor.

Pure reorganization, verified by regenerating `openapi.yaml`/`schema.d.ts`
and diffing against `main` — empty except one disclosed docstring-only
`description` field (`InviteRequestSerializer`'s cross-reference to
`services.invite_staff`, updated to name its new location,
`services/invite.py`). No endpoint, permission, or response shape changed
anywhere in the module.

**Dashboard, list state in the URL (as shipped).** The `/staff` directory keeps its search,
status filter, sort, page, page size and hidden columns in the query string (`search`, `status`,
`sort`, `page`, `page_size`, `hidden`) through the same `useDataGridUrlState` hook as `/students`
([ADR-0024](../decisions/0024-list-state-in-the-url.md)), so a reload keeps the view and a link
shares it. The defaults (`status=active`, the name sort ascending, page 1, 10 rows) are left out
of the address. Because neither default is empty, two states carry a marker: `status=all` is the
Active Users switch off (or the Status popover cleared) and sends no `employment_status`, and
`sort=none` is a column header cycled to unsorted and sends no `ordering`. The Sort Order preset
writes `sort=-joiningDate` (newest joiners) or `sort=joiningDate` (oldest). Search is trimmed
before it is written and sent, as before. Each change replaces the address in place, so Back
leaves the screen; a value outside the known set falls back to the default; a link to a page past
the end gets the API's 404 and lands on page 1. Row selection, the dialogs, column order and
pinning stay local. Mocked Playwright coverage is `e2e/tests/dashboard/list-url-state.spec.ts`.

**Dashboard, deleting a staff member (as shipped).** A holder of `staff.staff.delete` gets
**Delete** in the row and in the detail sheet, except on their own record. The row's other red
button, which opens the exit dialog, is now named **Exit**. The confirm (`DeleteStaffDialog`) says
it is for a record added by mistake and names **Exit** for someone who has left. A refusal shows
the server's own sentence in the open dialog. A deletion closes it and refreshes the directory and
the dashboard home counts.

**Account invitations (as shipped, account-invitations PR A).** `:invite` adopts the shared
invitation flow ([ADR-0033](../decisions/0033-account-invitations-and-auth-email.md)): the
account is created inactive with an unusable password, and only accepting the emailed link at
`/accept-invite` sets the password and activates it. The staff row is locked for the call, so two
concurrent invites resend rather than create two users. A staff member invited before this shipped
(inactive, unusable password, no invitation) is simply re-sent one. A resend to an account nobody
has activated goes to the current `Staff.email`, so correcting a mistyped address and resending
recovers the invite. `:invite` assigns a role only if the inviter could hold it: a student or
guardian role, or one the inviter may not give (ADR-0061), is a 403, so
`staff.staff.update` cannot mint a login stronger than its holder's. Exit and `DELETE` share `staff/services/access.py`: the
login is deactivated, its roles removed, its pending invitations and refresh tokens revoked, and
`auth.account.deactivated` recorded; a login shared with a guardian or student loses only its staff
roles. The eligibility hook refuses an accept once the staff member has exited or been deleted. On the dashboard, the staff detail sheet shows **Send invitation** while the
record has no account and **Resend invitation** once one is linked, under `staff.staff.update`,
and hides it for an exited staff member. The record does not say whether a linked account is
still pending, so an active one is told by the API's 409 `already_active` (`deferred-work.md`).

**Roles and record scope (as shipped, [ADR-0061](../decisions/0061-staff-role-assignment.md)).**
`staff_roles/` holds the routes and `core/rbac/role_assignments.py` the rules, which `:invite` shares.
The staff row is locked for each change, so a role change, an invite and an exit take turns.
`school_admin` and `hr_staff` may handle `teacher` and `class_teacher` without holding their keys,
for other people only and no further than their own role reaches; every other role needs all its keys.
At scope `assigned` a teacher still reads their own record, qualifications and documents, but many
reference lists are empty (`deferred-work.md`), so no scope is suggested for them.

On the dashboard (`features/staff/roles/`), **Send invitation** asks for a first role, which can
wait, and the staff detail sheet lists the roles held, with add, change and remove under
`staff.staff.update`. Roles the viewer may not give are disabled with the reason, `assigned` carries
a hint about the empty lists, and a withheld national ID or birth date reads "Hidden". The section
warns when the account signs in with another address than the one on the record.

**Two-step sign-in (as shipped, [ADR-0085](../decisions/0085-two-step-sign-in-for-school-staff.md)).**
Each staff member turns it on and off on their own `/account` page
(`features/account/two-step-card.tsx`). The staff detail sheet shows **Reset two-step sign-in**
(`features/staff/staff-mfa-reset.tsx`) when `can_reset_mfa` is true, never in a support session.

**`public.py` (website read surface).** `public.py` is the only module website_cms imports from this app (ADR-0013); it is read-only, called inside a bound tenant, returns frozen dataclasses and runs a constant number of queries. `public_teachers(limit)` lists opted-in (`show_on_website`), employed staff. `visibility.py` registers a public-reference provider so a listed person's photo is public; the staff services call `sync_staff_photos` on a flag toggle, photo change, exit and delete.
