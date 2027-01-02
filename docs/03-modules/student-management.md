# Module: Student Management

> **Agent Context** — Load this block first.
> **Summary:** Master record of every student: registration and profiles, admission handoff and enrollment, ID generation, class/section allocation, transfers, promotion execution records, withdrawal, documents, guardians, emergency contacts, and full student history. Used daily by admins and class teachers; nearly every module (attendance, exams, fees, transport, library) references the student entity defined here.
> **Co-load with:** `../02-architecture/auth-and-rbac.md` · `../05-database/entities/people.md` · `admissions.md` · `academics.md`
> **Owns entities:** students, guardians, student_guardians, emergency_contacts, student_documents, student_transfers, student_enrollments
> **Depends on modules:** admissions (enrollment source), school-organization (structure), academics (promotion decisions), fees-finance (dues on exit)

## 1. Purpose

Student Management is the system of record for the people the school exists to serve. It maintains a single, versioned student profile per child — identity, demographics, photo, health notes, documents, guardians, and emergency contacts — plus the student's academic placement over time via session-scoped enrollments (class, section, roll number). It handles the lifecycle events that change that placement: enrollment (handed off from admissions), class/section allocation, inter-campus and outbound transfers, promotion execution (decided in the academics module), and withdrawal.

By separating the durable person (`students`) from the per-session placement (`student_enrollments`), the module gives every other module an unambiguous answer to both "who is this student?" and "where were they in session X?" — the basis for accurate attendance, results, fees, and history.

## 2. Business Objective

- One authoritative student record per child: zero duplicate admissions (target: duplicate rate < 0.5% via matching checks).
- Cut administrative time for lifecycle events (enrollment, transfer, withdrawal) from paper processes to guided digital workflows with approvals (target: same-day completion).
- Complete, exportable student history — a compliance and parent-trust asset, and the substrate for AI risk analytics.

## 3. Target Users

| Role | How they use this module |
| ---- | ------------------------ |
| `school_admin` | Full lifecycle: registration, allocation, transfers, withdrawal, corrections, imports |
| `admission_staff` | Creates students via admissions handoff; verifies documents |
| `class_teacher` | Views/updates own section's students (record scope `assigned`); maintains roll order; flags data issues |
| `principal` / `vice_principal` | Approves transfers and withdrawals; reviews history. `principal` may also withdraw a student, waiving clearance when needed |
| `reception` | Looks up students for front-desk queries (read-only subset) |
| `teacher` | Read-only profile subset for assigned sections |
| `guardian` / `student` | View own profile data via parent-portal (record scope `own`); request corrections |
| `it_admin` | Bulk import/export, ID-card batch generation |

## 4. Permissions

Permissions follow the RBAC model in [`auth-and-rbac.md`](../02-architecture/auth-and-rbac.md). Permission keys use `<module>.<resource>.<action>`. Module-specific verbs declared here: `enroll`, `withdraw`, `generate` (ID cards), `verify` (documents).

| Permission key | Description | Default roles |
| -------------- | ----------- | ------------- |
| `students.student.view` | View student profiles (record scopes apply: `own`, `assigned`, `campus`, `all`) | all staff (scoped) except `transport_staff` and `store_keeper` ([ADR-0074](../decisions/0074-default-readers-of-students-and-results.md)); `guardian`/`student` (own) |
| `students.student.create` / `.update` / `.delete` | Manage student records (delete = soft, admin-only) | `school_admin`; create also `admission_staff` |
| `students.student.import` / `.export` | Bulk CSV/Excel import & export (audited) | `school_admin`, `it_admin` |
| `students.enrollment.enroll` / `.update` | Enroll into session/class/section; change allocation | `school_admin`, `admission_staff` |
| `students.transfer.create` / `.approve` | Request / approve transfers (segregation of duties) | create: `school_admin`; approve: `principal` |
| `students.student.withdraw` | Initiate withdrawal | `school_admin`, `principal` |
| `students.withdrawal.approve` | Approve withdrawal after clearance checks | `principal`, `school_owner` |
| `students.document.view` / `.create` / `.verify` / `.delete` | Manage & verify student documents | `school_admin`, `admission_staff`; view & verify also `principal` (dev/e2e-seeded tenants only — see docs/deferred-work.md) |
| `students.guardian.view` / `.create` / `.update` | Manage guardians & links | `school_admin`, `admission_staff`; `reception`, `principal` (view) |
| `students.portal-account.invite` | Invite a guardian or student to the portal by email, or resend the invitation; also review the guardians and invite the chosen ones at once | `school_admin`, `principal` |
| `students.id-card.generate` | Generate student ID cards (single/batch) | `school_admin`, `it_admin` |

## 5. Main Features

1. **Student registration** — creation of the student master record: direct entry (walk-in/legacy), bulk import (migration from existing systems), or automatic handoff from an approved admission application.
2. **Student profiles** — demographics, photo, health/medical notes, address, house assignment, configurable custom fields (JSONB), portal account linkage.
3. **Admission handoff & enrollment** — an approved application in [`admissions.md`](admissions.md) triggers `student + enrollment` creation here; enrollment binds student → session → class → section → roll number.
4. **Student ID generation** — tenant-configurable admission-number pattern (e.g. `{campus}{year}-{seq}`) and printable ID cards (PDF, template-driven) with QR/barcode.
5. **Class/section allocation** — initial allocation at enrollment plus mid-session section changes with capacity checks and history.
6. **Transfers** — inter-campus transfers and outbound transfers to other schools (with transfer-certificate issuance via the certificates & documents module).
7. **Promotion execution** — applies approved promotion batches from [`academics.md`](academics.md): closes old enrollment, creates the new one; this module records, academics decides.
8. **Withdrawal** — guided exit with clearance checks (fees dues, library returns), approval gate, and record retention.
9. **Documents, guardians & emergency contacts** — verified document vault per student; guardians as first-class persons linked N:M with per-link flags; ordered emergency contacts.
10. **Student history** — chronological timeline per student: enrollments, allocation changes, transfers, promotions, document events, and status changes.

## 6. Sub-features

- **Registration:** duplicate detection on create/import (name + DOB + guardian phone fuzzy match) with override + reason; photo upload with size/type validation; sensitive-field visibility rules (medical notes limited to admins + class teacher) *(recommendation)*.
- **Enrollment & ID:** one active enrollment per student per session; roll-number auto-assignment (alphabetical or manual) unique within section; admission-number sequence gaps never reused; batch ID-card generation as a background job producing a merged PDF.

**ID cards (as shipped).** One card per A4 page: the school's logo (left out when there is none) and name, the student's photo, name, admission number, current class and section (left out with no active enrolment), campus and QR code. The photo and logo are read from storage by the server, only when the file is this school's own `student.photo` or `school.logo` upload, and scaled down before they go into the PDF. A missing or unreadable photo prints a neutral placeholder and never fails the batch; an unreadable logo leaves the name alone, and either is logged. The job result carries `count` and `unreadable_photos` (students with a photo on record whose card has the placeholder), and the dashboard names the second when it is not zero. One request takes up to 200 students (`ID_CARDS_MAX`) and is audited (`generate`, with the job and the number of students). Names wrap rather than being cut, and Urdu names print in Noto Naskh Arabic. The code is `student_management/id_cards/rendering.py`, with the image reading in `core/documents/images.py`.

**Implementation note (as shipped):** the ID-card template carries a QR code only (encoding `{tenant_id}:{admission_number}`), no barcode — there is no verification endpoint yet to resolve either against, and api-architecture.md §17 does not mandate both appear on one card. `POST /student-imports` requires the template's exact column headers (§9 and `student_imports/columns.py`) — mapping arbitrary legacy headers is not built; `gender` is matched case-insensitively against `male|female|other|unspecified`; each date and over-length column is reported against its own field. `POST /student-exports` is not record-scope-narrowed (it exports every tenant student); `students.student.export` is admin-only in practice, so this has not needed a per-caller filter yet.
- **Transfers:** inter-campus keeps the student record, moves campus + section; outbound sets status `transferred` and feeds certificate issuance.
- **Withdrawal:** clearance checklist aggregated cross-module (un-returned library books, unsettled library fines and unpaid fee invoices today; asset assignments are not checked yet, and transport ends the ride instead of blocking); refund handling delegated to fees-finance.
- **Guardians:** one guardian may link to multiple children (and vice versa); per-link `relationship`, `is_primary`, `can_pick_up`, `is_fee_responsible`, `receives_communications`; guardian portal account optional; change-request flow via parent-portal.
- **Documents:** typed uploads (birth certificate, prior transfer certificate, immunization, etc. — tenant-extensible types), verification status, expiry tracking with reminders.

## 7. Workflows

### 7.1 Admission handoff → enrollment

```mermaid
flowchart TD
    A[Application approved in admissions module] --> B[Handoff event received]
    B --> C{Duplicate check against existing students}
    C -- match found --> D[Admin resolves: link or override with reason]
    C -- clear --> E[Create student + guardians + documents from application data]
    D --> E
    E --> F[Assign admission number per tenant pattern]
    F --> G[Enroll: session + class + section chosen, capacity checked]
    G --> H[Roll number assigned]
    H --> I[Welcome notifications + portal invites + fee schedule trigger]
```

Actors: `admission_staff` / `school_admin`. States on enrollment: `active` thereafter. The handoff is idempotent (application ID as idempotency key).

### 7.2 Withdrawal

```mermaid
flowchart TD
    A[school_admin initiates withdrawal with reason + date] --> B[System runs clearance checks]
    B --> C{Dues cleared? Library books and assets returned?}
    C -- no --> D[Blockers listed; resolved in owning modules]
    D --> B
    C -- yes --> E{principal approves? - students.withdrawal.approve}
    E -- rejected --> F[Withdrawal cancelled, student stays active]
    E -- approved --> G[Enrollment ended, student status = withdrawn]
    G --> H[Certificates issuable; record retained read-only; notifications sent]
```

Transfers follow the same shape (`requested → approved/rejected → completed`), with inter-campus transfers additionally re-allocating section and outbound transfers ending in status `transferred` plus certificate issuance. When two people decide on one transfer at the same moment, the first decision stands and the second gets a 409 naming it. Deciding on or completing a transfer whose student record was deleted is a 404.

**Implementation note (as shipped):** no `student_withdrawals` entity exists — withdrawal is a single audited `POST /api/v1/students/{id}:withdraw` (`students.student.withdraw`), not a separate initiate/approve pair. It is blocked while clearance blockers are non-empty; a caller who both passes `waive_clearance` and holds `students.withdrawal.approve` with a record scope reaching that student may override. That one refusal carries `meta.reason` = `clearance_blocked`, so a client can tell it from a refusal a waiver would not change. The default `principal` role holds both keys the waiver needs; `school_admin` cannot waive. Two modules check clearance today. The library blocks on an unreturned book or an unsettled fine, and the message names the books and gives the fines' total. Finance blocks on any issued invoice with a balance, due yet or not, and the message gives the number of invoices and what is still owed; a fine or charge not invoiced yet does not block. A library fine already on an invoice appears in both messages and is one debt. Each check is skipped while its module is switched off. Transport never blocks a withdrawal: its exit step ends every ride and rejects a waiting request. A rider holds nothing that has to come back, so a blocker would only force a waiver for every leaving rider; unpaid transport fees are ordinary fees, for finance's check to cover. Other modules add a check through `apps/student_management/exit_hooks.py` (`register_clearance_check`), and a step that runs when a student leaves through `register_exit_handler`; this module never imports them ([ADR-0045](../decisions/0045-library-fines-and-clearance.md)). An outgoing transfer and a graduation run the exit steps but no clearance check, so an open loan, an unsettled library fine or an unpaid invoice does not stop them. An inter-campus transfer runs neither. `DELETE /api/v1/students/{id}` is for a record added by mistake. It is refused with 409 while a clearance check finds something, has no waiver, and otherwise runs the exit steps, ends portal accounts and removes the active enrollment, which frees the seat and the roll number. Ended enrollments and guardian links stay, and the audit entry lists the removed enrollment. A transport month not invoiced yet does not block the deletion and cannot be billed afterwards, so bill the student first. `:cancel` is not implemented for transfers (only `:approve`/`:reject`/`:complete`), and `incoming` transfers have no defined execution workflow — completing one is a status-only change.

**Graduation (as shipped).** Executing a promotion batch sets a graduate's status to `graduated`, unless they are still enrolled in another session. A graduate is not a current student: they are outside the default directory list, the plan's student count, class rosters, fee runs, transport and library membership, and announcements narrowed by campus or house. Their record, results, certificates, invoices and one-off bills stay reachable. There are two ways back to `active`: reverting the batch ([`academics.md`](academics.md) §16), or enrolling the student again with `:enroll`. Revert is all or nothing, and `:enroll` works only for another session, because a student has one enrolment per session. Both count towards the plan's limit (409 `quota_exceeded`), and neither restores the portal account, library membership or transport that leaving ended. A withdrawn or transferred student still cannot be enrolled again. Migration `0009_graduated_students` set the status for students who had already graduated, judged by their latest enrolment. It leaves out students whose graduation had already been reverted.

## 8. User Journeys

- **`admission_staff`:** approves an application → handoff screen pre-fills the student form → confirms section (sees live capacity) → student enrolled, guardian portal invite sent — under five minutes.
- **`school_admin` (migration):** downloads the import template → maps legacy columns → uploads 1,800 students + guardians → reviews the row-level error report, fixes, re-imports failed rows only → batch-generates ID cards.
- **`class_teacher`:** opens "My Section" → reviews profiles, updates an outdated guardian phone (scoped permission) → checks a new student's document verification status.
- **`guardian`:** views child's profile, enrollment history, and documents in the portal → submits an address-correction request → receives confirmation when applied.
- **`principal`:** reviews a pending withdrawal → sees clearance all-green and fee refund note → approves; transfer certificate becomes issuable.

## 9. Inputs

- Forms: registration, profile edit, guardian/emergency-contact editors, allocation change, transfer request, withdrawal wizard.
- Admissions handoff payload (application snapshot) — API-internal.
- Bulk imports: students, guardians, enrollments (CSV/Excel templates; background jobs with row-level error reports).

**Implementation note (as shipped):** one row per student brings the student, one or two guardians, an emergency contact, and the class and section they join ([ADR-0066](../decisions/0066-student-import-one-row-per-student.md)). The columns are declared once in `student_imports/columns.py`, and the template is built from them with the school's own campuses, classes and sections to pick from.

- **Check, then save:** `mode=check` reports what an import would do and creates nothing. `mode=save` plans the file again and saves each good row in its own transaction, through the same services as the forms. A refused row leaves nothing behind, and the other rows are kept.
- **Report:** each refused cell is listed by row and column, without the cell's text. `succeeded` is the number of rows imported (in a check, ready to import), `failed` counts rows, and `errors` has one entry per cell. Each list holds at most 500 entries beside its true total.
- **Guardians:** the same national ID and name is one person. Without an ID on both sides, the same name and phone is one person, with a note. A shared phone alone never matches. An ID one row gives counts for the rows after it, and a filler such as `N/A` is refused as an ID. One ID with two names, or one name and phone with two IDs, is refused. A guardian already at the school is linked, never edited.
- **Students:** a row whose student is already at the school is skipped (same admission number, name and birth date; or, without a number, same name and birth date), so importing a file again adds nobody. A student at a campus the importer cannot reach gets one message whatever number the row has.
- **Admission numbers:** a typed number is kept, and automatic numbers continue after it. A number typed anywhere in the file is never given to another row. A filler such as `N/A` or `0` is refused.
- **Class and section:** the student joins the chosen academic year (default: the current one, or the only open one) on the admission date, or on the year's first day if that is later. A full or unknown section refuses the row; the import never creates sections or overrides capacity.
- **Invitations:** none are sent. The finished import links to the screen where parents are checked and invited (§20, bulk portal invitations).
- **Limits:** 5 MB and 5,000 rows a file. The plan limit leaves out rows with a bad cell, students already at the school and repeats within the file.
- **Headings:** an unknown heading is a note on row 1, and its column is ignored.

- File uploads: photos, documents (two-step presigned flow per [`api-architecture.md`](../02-architecture/api-architecture.md) §2.8); promotion batch execution payloads from the academics module.

## 10. Outputs

- Student master + enrollment records consumed tenant-wide; student history timeline (API-served, assembled from enrollments, transfers, promotions, audit log).
- Generated documents: ID cards (PDF), student profile summary (PDF), export bundles (CSV/Excel).
- Events emitted: `student.enrolled`, `student.updated`, `student.transferred`, `student.withdrawn`, `enrollment.section-changed` (webhooks per API doc §2.6).
- Handoffs: withdrawal/transfer events feed certificates & documents module (transfer/character certificates) and fees-finance (final settlement).

## 11. Validations

- `admission_number` unique per tenant; auto-generated per pattern; immutable after creation. Automatic numbering never issues a number any student holds or held: it moves past the highest one in its series. A number brought in with an existing student that fits the pattern moves the counter past it (`create_student(admission_number=...)`; `POST /students` does not accept one).
- One active enrollment per (student, academic_session); roll number unique within section; section capacity enforced (override requires `school_admin` + reason, audited; the override key `students.student.update` must be held with a record scope reaching both the student and the target section, not merely held for some other campus); age-vs-class policy check (tenant-configurable) as a warning, hard block optional *(recommendation)*.
- At least one guardian link and one emergency contact required to complete enrollment; exactly one `is_primary` guardian per student.
- Transfers/withdrawals: only `active` students; effective date within the active session; approver ≠ initiator (RBAC §2.4); withdrawal blocked until cross-module clearance passes unless owner explicitly waives (audited).
- Document uploads: type/size whitelist, AV scan; verification only by users holding `students.document.verify`.
- Cross-tenant references (section, house, campus IDs) re-validated per [`multi-tenancy.md`](../02-architecture/multi-tenancy.md) §3.
- **Plan quota** ([`platform-admin.md`](platform-admin.md) §7.8): a create that would take the school past its plan's `students` limit is refused 409 `quota_exceeded` (`error.meta` `{metric, limit, usage, adding}`); a create from 80 % of the limit (`PLATFORM_QUOTA_WARN_RATIO`) succeeds with a `quota_warning` in `meta.warnings`. `POST /student-imports` counts the students the file would add (§9) and is refused before any job is created when they exceed the places left (`adding` is that count; an accepted upload carries no warning, which comes from the job's creates); a row the job cannot create because the limit was reached meanwhile is reported as that row's error. A school with no plan, or no limit on `students`, is unlimited.

## 12. Notifications

| Event | Recipients | Channels | Template ref |
| ----- | ---------- | -------- | ------------ |
| Enrollment completed | Primary guardian; student (if account) | email, SMS, in-app | `students.enrolled` |
| Portal invite | Guardian / student | email, SMS | `students.portal-invite` |
| Section/allocation changed | Guardians of student; class teachers (old/new) | in-app, email | `students.allocation-changed` |
| Transfer approved/completed | Guardians; `school_admin` | email, in-app | `students.transfer-status` |
| Withdrawal approved | Guardians; `accountant` | email, in-app | `students.withdrawn` |
| Document expiring (T-30 days) | `school_admin`; guardian | in-app, email | `students.document-expiry` |
| Import completed/failed | Importing user | in-app | `students.import-result` |

Channels and delivery behavior follow [`notifications.md`](../02-architecture/notifications.md).

## 13. Reports

- **Student register:** full roster (filters: session, campus, class, section, status, house; export CSV/Excel/PDF).
- **Enrollment summary:** counts by class/section/campus vs. capacity; new enrollments per period.
- **Movement report:** transfers, withdrawals, promotions per period with reasons (filters: type, date range).
- **Guardian directory:** per section, communication-consent flags (visibility: admins + class teachers).
- **Document compliance:** missing/unverified/expiring documents by class.
- **Demographics dashboard:** gender/age distributions (aggregate only for non-admin roles).
Role visibility per RBAC; scoped roles see only their sections/campus.

## 14. AI Capabilities

Cross-referenced to [`ai-features.md`](../04-ai/ai-features.md); all run under the caller's permission context with human approval before any action.

- `AI-STU-01` **At-risk student detection** — combines attendance, results, and fee signals to flag students needing intervention; surfaced on admin/principal dashboards with reason codes. Advisory only.
- `AI-STU-02` **Dropout-risk indicators** — longitudinal risk scoring across sessions (attendance decay, performance decline, fee stress); visible to `principal`/`school_admin`; never shown to students/guardians.
- `AI-STU-03` **Document OCR & extraction** — extracts fields from uploaded birth certificates/prior records to pre-fill registration; human confirms every extracted value before save.
- `AI-STU-04` **Student 360 summary** — natural-language summary of a student's history (enrollment, attendance, results, notes) for teacher–parent meetings; generated on demand, permission-scoped, marked as AI-generated.

## 15. Database Entities

Full column-level specs live in [`../05-database/entities/people.md`](../05-database/entities/people.md) (and `student_enrollments` in [`../05-database/entities/academics.md`](../05-database/entities/academics.md)). All tenant-scoped under RLS.

| Table | Purpose |
| ----- | ------- |
| `students` | Student master record |
| `guardians` | Guardian persons (N:M with students) |
| `student_guardians` | Student↔guardian links with per-link flags |
| `emergency_contacts` | Ordered emergency contacts per student |
| `student_documents` | Typed, verifiable document vault |
| `student_transfers` | Transfer requests & lifecycle |
| `student_enrollments` | Session-scoped placement (class/section/roll) |

## 16. API Requirements

Conventions per [`api-architecture.md`](../02-architecture/api-architecture.md).

- `GET/POST /api/v1/students` · `GET/PATCH/DELETE /api/v1/students/{id}` — filters: `academic_session_id`, `class_id`, `section_id`, `campus_id`, `status`, `house_id`, `search`; cursor pagination. Combining `academic_session_id`/`class_id`/`section_id` matches a single enrollment row that satisfies all three together, not independently (fixed a pre-existing bug when the dashboard's own filter UI shipped — Phase 3).
- `GET/POST /api/v1/students/{id}/guardians` · `GET/POST /api/v1/guardians` · `PATCH /api/v1/guardians/{id}` — guardian linking uses the sub-resource; link flags updatable via `PATCH /api/v1/student-guardians/{id}`.
- `GET/POST /api/v1/students/{id}/emergency-contacts` · `GET/POST /api/v1/students/{id}/documents` · `POST /api/v1/student-documents/{id}:verify` · `POST /api/v1/student-documents/{id}:download`.
- `POST /api/v1/students/{id}:enroll` · `POST /api/v1/students/{id}:change-section` · `POST /api/v1/students/{id}:withdraw` (colon-actions; `Idempotency-Key` supported).
- `GET/POST /api/v1/student-transfers` — filters: `student_id`. `POST /api/v1/student-transfers/{id}:approve` · `:reject` · `:complete`.
- `GET /api/v1/students/{id}/history` — assembled timeline; documented response shape (`StudentHistoryEvent`, a discriminated union — see [ADR-0022](../decisions/0022-polymorphic-history-response-via-dict-dispatch.md)).
- `POST /api/v1/student-imports` → `202` + job (multipart `file`, `mode` `check` or `save`, `academic_session_id`, `date_format` `iso` or `dmy`); `GET /api/v1/student-imports/template` → the .xlsx template; `POST /api/v1/id-cards:generate` → `202` + job (batch PDF).
- `POST /api/v1/student-exports/{job_id}:download` (`students.student.export`) · `POST /api/v1/id-card-batches/{job_id}:download` (`students.id-card.generate`) — a signed link to the finished file, for the person who started the job ([ADR-0060](../decisions/0060-file-purposes-closed-by-default.md)). No student file is served by `/files`, and a document can be attached only by the person who uploaded its file.
- `POST /api/v1/guardians/{id}:invite` (no body; the guardian's email on file, a 400 on `email` when there is none) · `POST /api/v1/students/{id}:invite` (`{email}` required: a student has no email column) — under `students.portal-account.invite`, `Idempotency-Key` supported, `{data: {portal_status}}` back. 409 `portal_disabled` (`module.parent_portal` off), `email_in_use`, `already_active` or `not_eligible`. Students and guardians carry a read-only `portal_status` (`none`, `invited`, `expired`, `send_failed`, `active`, `inactive`) and a read-only `user_id` ([ADR-0033](../decisions/0033-account-invitations-and-auth-email.md)).

- `GET /api/v1/guardian-invitations` — the review list before a bulk invitation: each guardian's email, the children you can see (each with `has_portal_access`), `state` (`ready`, `resend`, `problem`, `invited`, `active`, `inactive`), `problem` (`no_email`, `not_eligible`, `email_in_use`, `email_shared`) and an opaque `version` of what was reviewed. Filters: `state`, `problem`, `campus_id`, `class_id`, `section_id`, `search`. `GET …/summary` takes the same filters except `state` and `problem`, and counts each of those; `GET …/selection` returns `{items: [{id, version, has_other_children}], total}` for every match that can be invited, at most 5,000 (422 above). All need `students.portal-account.invite`, and show only guardians and children within the scope of that key and of `students.guardian.view`.
- `POST /api/v1/guardian-invitations:bulk-send` — `{guardians: [{id, version}]}` from the review list, 1 to 5,000, with an `Idempotency-Key`. 202 and a job; 409 `portal_disabled` before one exists. Each guardian is checked again and committed alone ([ADR-0073](../decisions/0073-bulk-portal-invitations.md)). The result has `total`, `invited`, `skipped`, `failed`, `not_attempted`, `reasons` (a count per code) and at most 500 `rows` (`guardian_id`, `code`). Codes: the four problems, `changed`, `already_invited`, `already_active`, `inactive`, `not_found`, `not_delivered`, `failed`. The job stops if the sender loses access, a module is turned off or the email queue is down.

## 17. Integration Requirements

- **Internal:** file/object storage (photos, documents), PDF generation service (ID cards, profile PDFs — WeasyPrint per [`tech-stack.md`](../02-architecture/tech-stack.md)), notification service, background jobs, audit log, AI gateway (`AI-STU-*`).
- **External:** SMS/email providers via the notification adapter; QR/barcode generation is in-process (no external dependency).

## 18. Dependencies on Other Modules

| Module | Direction | What is shared |
| ------ | --------- | -------------- |
| admissions | inbound | Approved applications hand off applicant + guardian + document data for enrollment |
| school-organization | inbound | Sessions, classes, sections, campuses, houses referenced by profiles/enrollments |
| academics | inbound | Approved promotion batches executed as enrollment transitions |
| attendance / examinations | outbound | Student + enrollment identity for marking and results |
| fees-finance | both | Enrollment triggers fee schedules; unpaid invoices block withdrawal and deletion, through `exit_hooks.py` |
| library / transport / inventory-assets | both | Membership/assignments; clearance checks at withdrawal and deletion, through `exit_hooks.py` (the library blocks, and also suspends the membership; transport ends the ride on the recorded leaving date and never blocks) |
| parent-portal / communication | outbound | Profile data, guardian links, consent flags |
| certificates & documents module | outbound | Transfer/character/bonafide certificate issuance from student data |

## 19. Open Questions / Recommendations

- *(recommendation)* Make duplicate-detection thresholds tenant-tunable with conservative defaults, and retain withdrawn/transferred student records read-only for the tenant's configured retention period rather than deleting.
- **Open:** whether siblings should be auto-linked into a family entity for fee discounts — currently modeled implicitly via shared guardians; fees-finance consumes that.
- **Open:** legal custody edge cases (blocked guardian access) — proposed per-link `access_revoked` handling via `student_guardians` flags, pending client confirmation.

## 20. Implementation notes

**Dashboard, Phase 1 (as shipped).** `/students` ships a directory (`DataGrid`, search +
status/campus/house filters), create/edit (then `StudentFormDialog`, including the address
fields — superseded by the creation stepper below, which also absorbed edit mode), a flat
read-only profile detail view (`StudentDetailSheet`: Personal, Academic and
Medical sections, the read-only admission number, and no address section yet), and
withdrawal (`WithdrawStudentDialog`, single or bulk, offered only for `active` students and
honoring `Idempotency-Key`). `photo_url` was added to `StudentSerializer`, mirroring
`staff_management/staff/serializers.py`. A withdrawal blocked by an
unreturned library book or an unsettled fine shows the server's message. A holder of
`students.withdrawal.approve` then also gets a "Waive the clearance check" box, never ticked
beforehand, which applies only to the students refused for clearance. Wire types
are the generated `ApiSchemas["Student"]`, not a hand-maintained duplicate (ADR-0017). Guardians,
emergency contacts, documents, enrollment/transfers, and bulk import/export/ID-cards are
sequenced as later phases — see `docs/project-status.md`.

**Dashboard, Phase 2 (as shipped).** `StudentDetailSheet` is now tabbed — Profile (Phase 1's
original flat content, unchanged), Guardians, Emergency Contacts, Documents — each tab's data
fetched only once it is actually opened. Guardians: link an existing guardian (tenant-wide
search) or create one inline, set relationship + per-link flags, promote to primary with one
click, edit a link's flags or a guardian's own fields later — no unlink (the API has none).
Emergency contacts: add-only, ordered by priority — no edit, no delete (the API has neither).
Documents: upload (type from the 6 seeded defaults), verify/reject, delete (with confirmation),
download (a fresh signed URL requested per click, with `Content-Disposition: attachment` forcing
a real download regardless of file type, via a `students.document.view`-gated `:download`
action of its own rather than the broader, every-staff-role `core/files` endpoint). Nearly every
endpoint this phase's dashboard work calls was already live; independent plan review added six
small, deliberate backend changes alongside them: `GuardianSerializer.photo_url` (so a
guardian's photo can actually be displayed, same purpose-gated pattern as the student one),
`.select_related("photo_file")` added to `GuardianViewSet.get_queryset` (avoiding an N+1 now
that every row in a guardian search resolves its photo), a relaxation of
`validate_photo_file_id` so re-saving a guardian's own unchanged current photo never fails its
purpose check (matching `StudentSerializer`'s existing behavior), `principal` gaining
`students.document.view` in the registry (closing a pre-existing gap where `principal` could
verify a document but not see the tab to do it from — reaches dev/e2e-seeded tenants only;
`docs/deferred-work.md` records the platform-wide absence of any production
default-role-provisioning mechanism, which this phase surfaced but does not fix), a
`Content-Disposition` header on `core/files`' signed download URLs (a generic fix, applied to
every presigner, that also benefits `/staff`'s existing export download), and the new
document-scoped `:download` action itself. The remaining backend work was closing four
pre-existing test coverage gaps (guardian search/list, a single link's retrieve, a guardian's own
PATCH, and emergency contacts' cross-tenant isolation) plus two more the review rounds surfaced
(a foreign-tenant guardian link read, and the guardian-link duplicate-conflict response).

The backend serves all of these from the app root's `views.py`, `serializers.py`, `filters.py` and
`services.py`. The unrouted per-resource copies were deleted; `guardians/` keeps only the shared
`create_guardian` service.

**Dashboard, Phase 3 (as shipped).** `StudentDetailSheet` gains a fifth tab (labeled "History" —
`tabs.history`), orchestrating enrollment and transfers together: a current-enrollment card (or
"Not enrolled" with an Enroll action), Change Section, the transfers list with Request/Approve/
Reject/Complete actions, and the full chronological timeline — all driven from one
`GET /students/{id}/history` query for the enrollment card and timeline, plus a separate,
independently-failing `GET /student-transfers?student_id=` query for the transfers list. The
capacity-override-reason field on Enroll/Change-Section is shown unconditionally to a caller
holding `students.student.update` (not reactively after a capacity error — the server's 422s
for capacity vs. every other prerequisite failure are not distinguishable client-side today).
`incoming` transfers are not offered by the request dialog at all (see `deferred-work.md`).
Three small, deliberate backend changes: the `student_id` filter on `/student-transfers`, the
`StudentFilterSet` same-row correctness fix (§16), and the history endpoint's documented
response shape (ADR-0022). The student directory's `academic_session_id`/`class_id`/`section_id`
filters, dead controls since Phase 1, are now wired to live `Select`s showing every option
regardless of status (a historical register-style filter, unlike the enroll/change-section/
complete pickers, which show only the active/open set). A new shared `ResponsiveAlertDialog`
(`apps/dashboard/src/components/responsive-alert-dialog.tsx`) and `ClassSectionFields`
(`apps/dashboard/src/features/students/class-section-fields.tsx`) support this phase's five new
dialogs; the two pre-existing dialogs on the wrong breakpoint hook (`exit-staff-dialog.tsx`,
`student-documents-tab.tsx`) were not migrated onto the new shared component in this phase — see
`deferred-work.md`.

**Dashboard, creation stepper (as shipped).** `/students`' "Add Student" entry point
(`student-toolbar.tsx`) now opens `StudentCreateStepper`, a guided Profile → Guardians →
Emergency Contacts → Documents → Enrollment wizard, replacing the single-page
`StudentFormDialog` create flow entirely (deleted, along with its test file — its
directory-table `"create"` call site was already dead code before this change) —
implementing §7.1's admission sequence as one guided journey instead of a create dialog
followed by separately opening the detail sheet's tabs. There is no atomic batch-create
endpoint, so the Profile step creates the real student the moment it's submitted — every
later step operates on an already-real record, and closing the wizard at any point is a
supported exit, not an abandoned operation (a banner names the created student once
Profile succeeds, create mode only). A step is omitted entirely, not shown disabled, when
the viewer lacks its permission. Both Back and each step's own tab reach any
already-visited step, Profile included — a `maxStepReached` high-water mark (not just the
current step) tracks what's reachable so stepping back never shrinks it. Steps 2-5 reuse
`StudentGuardiansTab`/`StudentEmergencyContactsTab`/`StudentDocumentsTab`/
`StudentEnrollmentTab` unmodified — the same components the detail sheet's own tabs
render. The `Stepper` presentational primitive (`packages/ui/src/components/stepper.tsx`)
is a new Metronic port; each step's own trigger is clickable once reached, alongside
Back/Next.

**Dashboard, creation stepper also absorbs edit (as shipped).** `StudentCreateStepper`
takes an optional `mode`/`studentId`/`initialStepKey`: in `"edit"` mode it opens on an
already-real student instead of creating one — both the detail sheet's Edit button
(landed on whichever tab the sheet was showing) and the directory row's own Edit action
(always Profile) now open it this way, and `StudentFormDialog` is gone. Every step is
reachable immediately in edit mode (no progress gating), Profile is never locked (resaving
is the point, not a hazard the way a second `createStudent` call would be), and its save
button reads "Save" rather than "Next"/"Finish". `StudentDetailTabs`' own tab state moved
up into `student-detail-sheet.tsx` so its Edit button can read which tab is showing.

**Dashboard, Phase 4 (as shipped).** `/students` gains bulk operations, and with them the
original Roadmap is finished. The toolbar adds Export CSV (`POST /student-exports`, gated by
`students.student.export`) and Import CSV (`students.student.import`); each is disabled, with a
`title` saying why, while the viewer lacks the key or their permissions are still loading.
Export is a `202 + job` watched by the shared `useJobFileDownload` hook
(`apps/dashboard/src/hooks/use-job-file-download.ts`), which downloads the finished file, and a
timed-out or failed poll resumes the same job instead of starting a second. Import opens the
shared `BulkImportDialog` (`apps/dashboard/src/components/bulk-import-dialog.tsx`), through
`features/students/import/`. The user picks the academic year (open ones only) and how typed dates
are written, can download the template, and chooses a file. **Check file** shows what an import
would do: rows ready, problems, rows worth a look and students already here, 100 rows of each list
on screen and up to 500 of each in a CSV download. **Import N students** then sends the same file. Choosing
another file needs a new check, and so does a page reload, since a copy of the checked file is kept
only on the screen; the import sends that copy with the answers it was checked with. A job unfinished after an hour counts as stopped, and the screen offers **Start again**
(students already added are skipped).
The live journey `e2e/tests/live/student-import-journey.spec.ts` imports a file, then finds those
students on today's register and in an invoice run. The dialog is a drawer on mobile, and "Run in background" keeps the job in a
per-user `sessionStorage` entry so reopening reconnects to it. The directory's card toolbar adds
a batch "Generate ID cards" action (`StudentIdCardsButton`, gated by `students.id-card.generate`)
over the rows selected on the current page — every selected row, not only `active` ones, since
the backend renders a card for any live student — sent as `POST /id-cards:generate` with
`student_ids` and downloaded as one merged PDF. The button stays mounted while a job runs, so its
progress survives the selection being cleared. `/staff` moved onto the same two components (its
own import dialog is deleted), and `ToolbarActions` now wraps so the extra buttons fit a narrow
screen. Backend changes behind this: the parser every importer reads its file with now lives in
`core/imports/` ([ADR-0023](../decisions/0023-shared-bulk-import-parser.md)), shared by the
student, staff, attendance and exam-marks importers — real row numbers that a blank line no
longer shifts, Excel date cells read as ISO dates (a datetime cell keeps only its date), short xlsx
rows padded like CSV, and a missing or misspelled required header failing the job with one readable
sentence in all four importers; the student and staff importers validate gender, each
date, over-length values and the campus code per row, reporting each against its own field (the
task resolves the file's campuses in one query, and writes job progress in 5-point steps rather
than per row); and both roster exports pass every cell through
`core.exports.tabular.spreadsheet_safe_row`, so a name starting with `=`, `+`, `-` or `@` (or
with one of them behind leading spaces) no longer opens as a formula. Mocked Playwright coverage is
`e2e/tests/dashboard/students-bulk.spec.ts`; what this phase deliberately left out is in
`deferred-work.md`.

**Dashboard, list state in the URL (as shipped).** The `/students` directory keeps its search,
filters, sort, page, page size and hidden columns in the query string (`search`, `status`,
`campus`, `house`, `session`, `class`, `section`, `sort`, `page`, `page_size`, `hidden`) through
`useDataGridUrlState` ([ADR-0024](../decisions/0024-list-state-in-the-url.md)), so a reload keeps
the view and a link shares it. A default is left out of the address (`status=active`, no sort,
page 1, 10 rows); `status=all` means no status filter. Each change replaces the address in place,
so Back leaves the screen rather than stepping through every filter. A value outside the known set
(an id that is not a UUID, an unknown status, sort column or column id, a page size other than
10/25/50/100) falls back to the default and is never sent. Changing the class clears the section in
the same write; a section without a class is not sent, and one that is not among the class's
sections is dropped once they load. Any change to search, a filter, the sort or the page size goes
back to page 1, and a link to a page past the end gets the API's 404 and lands on page 1. Row
selection, the dialogs and the detail sheet stay local, and the requests the directory sends are
unchanged. Mocked Playwright coverage is `e2e/tests/dashboard/list-url-state.spec.ts`.

**Dashboard, deleting a student (as shipped).** A holder of `students.student.delete` gets
**Delete** in the row and in the detail sheet, for a student of any status. The confirm
(`DeleteStudentDialog`) says it is for a record added by mistake and names **Withdraw** for a
student who has left. A refusal, such as unpaid invoices, shows the server's own sentence in the
open dialog. A deletion closes it and refreshes the directory and the dashboard home counts.

**Portal accounts (as shipped, account-invitations PR A).** A guardian or student gets a portal
login only through `:invite` ([ADR-0033](../decisions/0033-account-invitations-and-auth-email.md)):
the `portal_accounts/` package creates an inactive account with the tenant's `guardian` or
`student` role and emails a single-use link; accepting it at `/accept-invite` sets the password.
The role is always assigned at record scope `own`, so the account reaches only the student or the
guardian's own children, through the portal and through the API alike.
A guardian is eligible while they hold a `has_portal_access` link to an enrolled student; a student
while active and enrolled. Withdrawal, transfer-out, graduation and turning a link's portal access
off re-check it, and an account that is no longer eligible is deactivated, its refresh tokens and
pending invitations revoked. An email already on another account in the school is a 409
`email_in_use`, so a student invite on the guardian's address links nothing. A resend to an account
nobody has activated goes to the current address (`Guardian.email`, or the student's request
body), after the same free-address check, so correcting a mistyped address and resending
recovers the invite; an account that was once active keeps its own address. On the dashboard, the
student sheet's Profile tab has a **Portal account** row and each guardian card on the Guardians
tab shows its own: a `portal_status` badge (labelled through `students.portal.status`, never the
raw value) and, for a holder of `students.portal-account.invite`, **Invite to portal** (`none`,
`inactive`) or **Resend invitation** (`invited`, `expired`, `send_failed`); none once `active`. A
guardian's invite is one click; a student's asks for the email. The guardian's button lives on the
Guardians tab, which needs `students.guardian.view`; `principal` holds that key and the invite key,
so principals see the Guardians tab and the guardian invite button. The 409 codes are mapped by string
(they are not in `API_ERROR_CODES`, the `audience_changed` precedent). Mocked Playwright coverage
is `e2e/tests/dashboard/account-invitations.spec.ts`; what was left out is in `deferred-work.md`.

**Bulk portal invitations (as shipped).** `/students/invitations`
([ADR-0073](../decisions/0073-bulk-portal-invitations.md)) lists every guardian in one of six tabs:
ready to invite, to send again, needs a fix, invited, active, access ended. Holders of
`students.portal-account.invite` and `students.guardian.view` reach it from the **Parent invitations** button on `/students`, or
from a finished student import.

- **Nothing is sent without a person choosing it.** Only guardians who can be invited have a
  checkbox. The ticks last across pages, and **Select all** takes everyone the filters match, up to
  5,000. Changing a filter clears them.
- **What is sent is what was checked.** Each tick keeps the row's `version`. A guardian who was
  edited, or whose row is seen to have changed, loses the tick, and **Select all** leaves them out
  and says so. The job checks each version again, and reports the ones it skips.
- **The confirmation** says that each parent will see their children's records, and how many of them
  also have a child the sender cannot open (`has_other_children` in `/selection`).
- **Fixing a row:** **Edit** opens the guardian's own form, for holders of
  `students.guardian.update`. A principal does not hold it, so the row says to ask a school admin.
  A guardian whose child has no portal access opens the child's record instead.
- **The result** counts the invited and gives a reason for each group left out. It survives a
  reload in the same tab. After an hour without an end, the card says it can't tell whether the job
  is still going, and can be dismissed.

Mocked Playwright coverage is `e2e/tests/dashboard/guardian-invitations.spec.ts`. The live journey
is `e2e/tests/live/portal-invitations-journey.spec.ts`.

**Guardian create has one write path.** `guardians/services.py`'s `create_guardian` writes
every new guardian: the routed `GuardianViewSet.perform_create` (`views.py`) calls it after the
serializer validates, and so does the admissions enrollment handoff (admissions.md §20, D11).
The guardian record-scope settings live there too, as `GUARDIAN_SCOPE`, which the viewset reads
and admissions passes to `scope_queryset` when it resolves a guardian id. Phones are still stored
as typed; admissions compares them through `core.contacts.phones.normalize_phone`.
