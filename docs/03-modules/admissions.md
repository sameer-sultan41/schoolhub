# Module: Admissions & Lead Management

> **Agent Context** — Load this block first.
> **Summary:** Full admissions funnel for a tenant school: campaigns, enquiries, lead management with AI scoring, application forms (submitted publicly via the school website or entered at the front desk), review, interview scheduling, document verification, an approval workflow for admission decisions, and enrollment handoff to student-management. Used by `admission_staff` and `reception` daily, with `principal`/`school_admin` as decision approvers. Business value: higher enquiry-to-enrollment conversion and zero lost applicants.
> **Co-load with:** `../02-architecture/auth-and-rbac.md` · `../05-database/entities/admissions.md` · `website-cms.md` · `student-management.md`
> **Owns entities:** `admission_campaigns`, `enquiries`, `leads`, `applications`, `application_documents`, `interviews`, `admission_decisions`
> **Depends on modules:** website-cms, student-management, academics, fees-finance, communication

## 1. Purpose

The Admissions module manages the pipeline from first contact to enrolled student. Schools run admission campaigns per academic session; enquiries arrive from the public website, walk-ins, phone calls, and referrals; promising enquiries become tracked leads; leads submit applications (online through the tenant's public website or captured by staff); staff review applications, verify uploaded documents, schedule interviews, and record decisions through an approval workflow. Accepted applicants are handed off to student-management for enrollment, closing the loop with full funnel analytics.

## 2. Business Objective

- Convert more enquiries: every contact has an owner, a stage, and a next follow-up date — no lead is lost to a notebook or inbox.
- Shorten decision time: applications, documents, interview results, and approvals live in one queue instead of paper files.
- Measure marketing: per-campaign funnel metrics show which campaigns and sources pay off; AI lead scoring focuses staff effort where conversion likelihood is highest.

## 3. Target Users

| Role | How they use this module |
| ---- | ------------------------ |
| `admission_staff` | Owns the funnel: leads, applications, document verification, interviews, decision drafting, enrollment handoff |
| `reception` | Captures walk-in/phone enquiries; first-touch follow-ups |
| `school_admin` | Configures campaigns and form fields; monitors funnel dashboards; approver where configured |
| `principal` | Interviews applicants; approves admission decisions |
| `school_owner` | Campaign performance and seat-fill reports |
| Applicant guardians (no account) | Submit and track applications via the public website (token link — not a tenant user account) |

## 4. Permissions

Permissions follow the RBAC model in [`auth-and-rbac.md`](../02-architecture/auth-and-rbac.md). Permission keys use `<module>.<resource>.<action>` in the `admissions.*` namespace; this module declares the module-specific verbs `convert` (lead → application), `verify` (documents) and `enroll` (accepted applicant → student).

| Permission key | Description | Default roles |
| -------------- | ----------- | ------------- |
| `admissions.campaign.view` | Read campaigns and their seat-fill progress | `school_admin`, `admission_staff`, `school_owner`, `principal` |
| `admissions.campaign.create` / `.update` / `.publish` | Manage campaigns (`:clone` takes `.create`, `:close` takes `.update`); publish to the public website | `school_admin`, `admission_staff` |
| `admissions.enquiry.create` / `.view` / `.update` | Capture and work enquiries | `reception`, `admission_staff` |
| `admissions.lead.create` / `.view` / `.update` | Manage leads, stages, follow-ups | `admission_staff`, `reception` (view/create) |
| `admissions.lead.convert` | Convert a lead to an application | `admission_staff` |
| `admissions.application.create` / `.view` / `.update` | Enter/manage applications (public submissions arrive unauthenticated via the website channel); `.update` covers `:submit`, `:withdraw`, `:review` and `:reissue-token` | `admission_staff` |
| `admissions.application.enroll` | Enroll an accepted applicant as a student (the student-management handoff; the caller also needs `students.student.create`, §17) | `school_admin`, `admission_staff` |
| `admissions.application-document.verify` | Attach, verify or reject applicant documents (reading them takes `admissions.application.view`) | `admission_staff` |
| `admissions.interview.view` | Read interviews and their results | `admission_staff`, `school_admin`, `school_owner`, `principal` |
| `admissions.interview.create` / `.update` | Schedule interviews (`.create`); reschedule, record a result or cancel (`.update`) | `admission_staff` |
| `admissions.decision.view` | Read decisions and the approval queue | `admission_staff`, `principal`, `school_admin`, `school_owner` |
| `admissions.decision.create` | Draft an admission decision | `admission_staff` |
| `admissions.decision.approve` | Approve (`:approve`) or return (`:return`) accept/reject/waitlist decisions | `principal`, `school_admin` (per tenant chain) |
| `admissions.report.view` / `.export` | Funnel and campaign reports | `admission_staff`, `school_admin`, `school_owner`, `principal` |

## 5. Main Features

1. **Admission campaigns** — per session/campus with dates, target classes, seat targets, optional application fee, and website publishing.
2. **Enquiry management** — multi-source capture (website form, walk-in, phone, referral, event) with owner assignment and status tracking.
3. **Lead management** — enquiries promoted to leads with stage pipeline, follow-up scheduling, activity notes, and AI lead scoring (`AI-ADM-01`).
4. **Applicant management & application forms** — configurable application form per campaign; public submission through the school website (see [`website-cms.md`](website-cms.md)) or staff entry; application-fee invoicing via fees-finance where configured.
5. **Application review** — review queue with statuses, completeness checks, and reviewer notes.
6. **Interview scheduling** — slots, interviewer assignment, reschedule/no-show handling, scoring and recommendations.
7. **Document verification** — required-document checklist per campaign; upload, verify/reject with reasons; OCR-assisted extraction (`AI-ADM-03`).
8. **Admission approval workflow** — drafted decisions (accept/reject/waitlist) approved by the configured authority; offer validity windows; waitlist ordering.
9. **Enrollment handoff** — accepted + offer-confirmed applicants pushed to student-management, which creates the `students` record and enrollment; the admission record links back to the created student.

## 6. Sub-features

- **Campaigns:** clone from a previous session; seat-fill progress vs. target; UTM/source tagging on website enquiries (recommendation).
- **Leads:** duplicate detection by phone/email; lost-reason taxonomy; ownership reassignment; bulk CSV import from prior systems.
- **Applications:** save-as-draft with resumable token link; per-tenant application numbering; withdrawal on request; public status-tracking page via token.
- **Interviews:** calendar view; automated reminders; single accountable interviewer recorded, panel noted in remarks.
- **Decisions:** offer-expiry lapse with waitlist promotion; decision letters generated via the documents module (recommendation).

## 7. Workflows

### 7.1 Funnel: enquiry to enrollment

```mermaid
flowchart TD
    A[Enquiry: website / walk-in / phone / referral] --> B{Qualified?}
    B -- no --> C[Closed with reason]
    B -- yes --> D[Lead created - owner assigned<br>AI-ADM-01 score attached]
    D --> F[Follow-ups until converted - application started]
    F --> G[Application submitted<br>public website or staff entry]
    G --> H{Application fee configured?}
    H -- yes --> I[Invoice via fees-finance<br>payment confirms submission]
    H -- no --> J[Status: under_review]
    I --> J
    J --> K[Document verification]
    K --> L[Interview scheduled and held]
    L --> M[Decision drafted: accept / reject / waitlist]
    M --> N{Approver decision<br>admissions.decision.approve}
    N -- reject/waitlist --> O[Applicant notified - waitlist ordered]
    N -- accept --> P[Offer sent - validity window]
    P --> Q{Offer confirmed in time?}
    Q -- no --> R[Offer lapsed - waitlist promotion]
    Q -- yes --> S[Enrollment handoff to student-management<br>student + enrollment created, decision linked]
```

Public submissions are unauthenticated but tenant-resolved by domain, rate-limited, CAPTCHA-protected, and idempotent via `Idempotency-Key` (api-architecture §2.5). The decision approver cannot be the drafter (segregation of duties).

### 7.2 Document verification

```mermaid
flowchart TD
    A[Campaign checklist: required document types] --> B[Applicant uploads via website token link<br>or staff uploads at desk]
    B --> C[AI-ADM-03 OCR extracts fields - suggestion only]
    C --> D{admission_staff verifies against application data}
    D -- mismatch/illegible --> E[Rejected with reason - re-upload requested]
    E --> B
    D -- ok --> G{All required documents verified?}
    G -- yes --> H[Application eligible for decision]
    G -- no --> B
```

## 8. User Journeys

- **Admission staff:** works the lead queue sorted by AI score and follow-up date → logs call outcomes → converts a warm lead to an application → verifies an uploaded birth certificate against OCR-extracted fields → schedules interviews → drafts an accept decision for the principal.
- **Reception:** captures a walk-in enquiry with the child's target class in under a minute → hands the parent a link/QR to the online application.
- **Principal:** reviews the decision queue with interview scores and document status → approves four accepts, waitlists one with a comment.
- **Applicant guardian (public):** opens the school website's admissions page → completes the form, uploads documents, pays the fee online → tracks status via the tokenized link → confirms the offer → receives enrollment instructions.

## 9. Inputs

- Campaign configuration (dates, classes, seats, fee, form fields, document checklist).
- Enquiry forms (staff-entered and public website); lead notes and follow-up schedules; CSV lead imports.
- Application submissions (public or staff), document uploads (presigned per api-architecture §2.8), interview scores/remarks, decision drafts and approvals.

## 10. Outputs

- Funnel records with full status history; verified document sets; interview results.
- Offers and decision notifications; enrollment handoff to student-management (`students` + `student_enrollments` creation is owned there), linked back from `admission_decisions`.
- Events `admission.application.submitted`, `admission.decision.made`, `admission.enrolled`; funnel report exports.

## 11. Validations

- Campaign dates within the target `academic_sessions` window; applications accepted only while the campaign is open (late exceptions by permission, audited).
- Duplicate protection: same applicant (name + DOB + guardian phone) flagged per campaign; duplicate enquiry merge by phone/email.
- Application completeness (required fields + verified required documents) and application-fee payment (where configured) before a decision can be drafted.
- Decision drafter ≠ approver; one active decision per application; offer confirmation only within the validity window; accepts beyond the seat target require a warned, permissioned override (recommendation).
- Public endpoints: tenant resolved from domain, rate-limited, CAPTCHA, `Idempotency-Key` required on submission.

## 12. Notifications

| Event | Recipients | Channels | Template ref |
| ----- | ---------- | -------- | ------------ |
| Enquiry received (website, or handed to a colleague) | the enquiry's handler, else every `admission_staff`/`reception` user | in-app, email | `admissions.enquiry-received` |
| Follow-up due | lead owner, else every `admission_staff`/`reception` user | in-app (push once it has an adapter) | `admissions.followup-due` |
| Application submitted (fee paid: deferred, D1) | applicant contact (`guardian_email`; skipped when blank) | email (SMS once it has an adapter) | `admissions.application-submitted` |
| Application received | every `admission_staff` user whose role reaches the application's campus (school-wide, or on that campus) | in-app, email | `admissions.application-received` |
| Document rejected — re-upload needed | applicant contact (`guardian_email`; skipped when blank) | email (SMS once it has an adapter) | `admissions.document-rejected` |
| Interview scheduled (and rescheduled) / reminder the day before | applicant contact (`guardian_email`; skipped when blank); interviewer | email, SMS once it has an adapter, in-app for the interviewer | `admissions.interview-scheduled` |
| Decision pending approval | every user holding a role that approves by default (`principal`, `school_admin`) and reaches the application's campus, except the drafter | in-app, email | `admissions.decision-pending` |
| Decision outcome (offer/reject/waitlist) and offer-expiry reminders (T-3, T-1) | applicant contact (`guardian_email`; skipped when blank) | email (SMS once it has an adapter) | `admissions.decision-outcome` |
| Offer lapsed unconfirmed (D9), naming who is first on the waitlist for that (campaign, class) | every user holding a role that approves by default (`principal`, `school_admin`) and reaches the application's campus | in-app, email | `admissions.offer-lapsed` |

Channels and delivery behavior follow [`notifications.md`](../02-architecture/notifications.md). Applicant contacts are external recipients (email/phone on the application), not tenant user accounts ([ADR-0042](../decisions/0042-external-notification-recipients.md)). Applicant and staff messages are separate triggers, so a staff render never shares the applicant's context, and no applicant message carries a tracking token (D3, D5). Every applicant message is stamped with its source, so soft-deleting the application soft-deletes them too (ADR-0042 §8): `source_type = "application"` with the application's id, `"application_document"` with a rejected document's, `"interview"` with the booking's, since each booking (a reschedule included) is announced once, or `"admission_decision"` with the decision's, since a waitlisted applicant can be decided again.

## 13. Reports

Filters: campaign, session, campus, class, source, stage, date range; exports CSV/XLSX/PDF; visibility per RBAC.

1. **Funnel report** — enquiry → lead → application → interviewed → accepted → enrolled, with stage conversion rates.
2. **Campaign performance** — per campaign/source: volumes, conversion, seat fill vs. target, application-fee income (via fees-finance).
3. **Lead pipeline** — by owner, stage, score band, overdue follow-ups.
4. **Application status register** — document/interview/decision state per application; **interview schedule & outcomes** per interviewer and date.
5. **Waitlist report** — ordered waitlist per class with offer-lapse history.

## 14. AI Capabilities

Cross-referenced to [`ai-features.md`](../04-ai/ai-features.md). All AI outputs are advisory; admission decisions always require human approval.

- **`AI-ADM-01` Admission lead scoring** — conversion-likelihood score per lead from source, engagement (response times, follow-up outcomes), campaign, and historical cohort patterns; refreshed on each interaction; score factors shown for transparency. Never auto-rejects a lead.
- **`AI-ADM-02` AI admission assistant** — assistant for applicants on the public website (campaign FAQs, requirements, status guidance from the tokenized application) and for staff (drafting follow-up messages, summarizing an application file before interview). Public assistant is scoped to published campaign content only.
- **`AI-ADM-03` OCR / document extraction** — extracts fields (name, DOB, prior school, grades) from uploaded documents into `application_documents.extracted_data` and diffs them against form data; verification remains a human action.
- **`AI-ADM-04` Enrollment demand forecasting** — per-class applicant demand and seat-fill projection from funnel velocity (recommendation).

## 15. Database Entities

All tables tenant-scoped with the implicit audit/soft-delete columns; full column specs in [`../05-database/entities/admissions.md`](../05-database/entities/admissions.md).

| Table | Purpose |
| ----- | ------- |
| `admission_campaigns` | Campaign definitions per session/campus with seats and fee |
| `enquiries` | Raw multi-source enquiries |
| `leads` | Qualified prospects with stage, owner, and AI score |
| `applications` | Application records with configurable form data and status |
| `application_documents` | Uploaded documents with verification state and OCR extraction |
| `interviews` | Interview slots, scores, and recommendations |
| `admission_decisions` | Approved decisions, offers, waitlist, and enrollment linkage |

Referenced (owned elsewhere, never redefined here): `academic_sessions`, `classes`, `campuses`, `student_enrollments` ([`academics.md`](../05-database/entities/academics.md)); `students` ([`people.md`](../05-database/entities/people.md)); `fee_invoices` ([`finance.md`](../05-database/entities/finance.md)); `files`, `users` ([`tenancy.md`](../05-database/entities/tenancy.md)).

## 16. API Requirements

Conventions per [`api-architecture.md`](../02-architecture/api-architecture.md).

- `GET/POST/PATCH /api/v1/admission-campaigns?academic_session_id=&campus_id=&status=` · `POST /api/v1/admission-campaigns/{id}:publish` · `POST /api/v1/admission-campaigns/{id}:close` · `POST /api/v1/admission-campaigns/{id}:clone` (a `draft` copy into another session, §6)
- `GET/POST/PATCH /api/v1/enquiries?source=&status=` · `POST /api/v1/enquiries/{id}:convert-to-lead` · `POST /api/v1/enquiries/{id}:merge` (§11 duplicate merge)
- `GET/POST/PATCH /api/v1/leads?stage=&owner=&score__gte=` (`score__gte` matches nothing until AI-ADM-01 scores leads, D4) · `POST /api/v1/leads/{id}:convert` (body `admission_campaign_id`, optional `applicant_dob`, `class_id`, `campus_id`) · `POST /api/v1/leads:import` (202 + job)
- `GET/POST/PATCH /api/v1/applications?campaign=&status=&class_id=&submitted_via=` · `POST /api/v1/applications/{id}:submit` (duplicates in `meta.duplicates`) · `POST /api/v1/applications/{id}:withdraw` (body `reason`) · `POST /api/v1/applications/{id}:review` (body `review_notes`) · `POST /api/v1/applications/{id}:reissue-token` (returns `{token}` once, D5)
- `GET/POST /api/v1/application-documents?application=&document_type=&verification_status=` · `POST /api/v1/application-documents/{id}:verify` / `:reject` (body `reason`) · `POST /api/v1/application-documents/{id}:download` (returns `{download_url}`)
- `GET/POST /api/v1/interviews?date=&interviewer=&application=&status=` (`date` is a day in the school's timezone) · `POST /api/v1/interviews/{id}:reschedule` · `POST /api/v1/interviews/{id}:record-result` · `POST /api/v1/interviews/{id}:cancel` (no PATCH: a new time, interviewer or place is a `:reschedule`, which keeps the old booking)
- `GET/POST /api/v1/admission-decisions?status=&campaign=&decision=&application=` (`?status=pending_approval` is the approver queue) · `POST /api/v1/admission-decisions/{id}:approve` (body `seat_override_reason`, needed past `seats_target`) · `POST /api/v1/admission-decisions/{id}:return` (body `comment`) · `POST /api/v1/admission-decisions/{id}:confirm-offer` — staff record the parent's acceptance at the desk · `POST /api/v1/admission-decisions/{id}:enroll` — triggers student-management handoff · `GET /api/v1/admission-decisions/{id}/guardian-candidates` — guardians with the application's guardian phone, for the enroll form to choose from (no PATCH or DELETE: a wrong draft is returned and drafted again)
- **Public (unauthenticated, tenant from `X-Tenant-Slug` checked against `Origin`, rate-limited, CAPTCHA), all under `/api/v1/public/admissions/`:** `GET campaigns` · `POST enquiries` (CAPTCHA, `Idempotency-Key` required) · `POST applications` (`Idempotency-Key` required) · `GET application` (status tracking; the token travels in `X-Application-Token`, D5). Built so far: `campaigns` and `enquiries` (§20 "Public API").

## 17. Integration Requirements

- **website-cms** — renders the admissions page, campaign listings, and application form on the tenant's public site; sees only published campaign content through the website's read-only machine token (api-architecture §2.2).
- **fees-finance** — application-fee invoicing and payment confirmation (gateway via integrations layer); **student-management** — enrollment handoff under the acting user's permission context.
- **communication** — all applicant/staff notifications per [`notifications.md`](../02-architecture/notifications.md), including SMS/email to external applicant contacts; **object storage** — presigned, tenant-prefixed, AV-scanned document uploads.

## 18. Dependencies on Other Modules

| Module | Direction | What is shared |
| ------ | --------- | -------------- |
| website-cms | inbound | public form submissions, enquiry capture, campaign display |
| academics | inbound | `academic_sessions`, `classes`, `campuses` for targeting |
| fees-finance | bidirectional | application-fee invoices out; payment confirmation in |
| student-management | outbound | accepted applicants → `students` + enrollment creation |
| communication | outbound | applicant/staff notifications |
| documents / reporting-analytics | outbound | offer-letter generation (recommendation); funnel KPIs for dashboards |

## 19. Open Questions / Recommendations

- **Applicant portal accounts** vs. tokenized status links: tokenized links recommended for launch (no account burden); confirm with client.
- **Seat overbooking policy** (hard block vs. warned override) needs client confirmation; warned override recommended.
- **Entrance tests** beyond interviews are not in the scope list; if needed, model as an interview mode in a later phase.
- Lead-source attribution depth (UTM capture, marketing ROI) and sibling-priority/staff-ward rules are recommendations pending client confirmation; the latter as decision-support flags, not automated rules.

## 20. Implementation notes

- **Campaigns** live in `apps/api/apps/admissions/campaigns/` (ADR-0010 resource package). A new campaign is always a `draft` off the website; `:publish` sets `is_published_on_website` and opens a draft; `:close` closes it and takes it off the website. A closed or archived campaign refuses edits, publishing and closing (422), and a campaign whose `end_date` is before the school's today cannot be published (400 on `end_date`, code `campaign_ended`). `:publish` and `:close` lock the row (`SELECT … FOR UPDATE`) before checking its status. A PATCH rechecks the session window only when it changes `start_date`, `end_date` or the session, and the target classes only when it changes `target_class_ids`, so a class deactivated later does not block an unrelated edit.
- **Campaign campus and record scope.** A null `campus_id` means every campus, so a campus-scoped reader sees it. Writes are narrower (`core.rbac.permissions.assert_campus_in_reach`): a create, PATCH or `:clone` must land on a campus the caller's `campaign.create`/`.update` role covers. A PATCH, `:publish` or `:close` must also start from one, so a campus role cannot claim a school-wide campaign for its own campus. Only a role holding the key at `all` may leave the campus empty or act on a school-wide campaign. Anything else is a 400 on `campus_id`.
- **Target classes and sessions.** Classes are tenant-structural, not session-scoped (`classes` has no session), so §11's "target classes of the session" means live, active classes of the school. `:clone` keeps a target class that is still live, remaps one that was replaced to the live class now carrying its `classes.code`, and drops the rest. Its dates move by the gap between the two sessions' start dates, clamped into the target session.
- **Seat fill** (`seats_filled`, §6) counts the campaign's applications that are `enrolled`, or `accepted` on an approved accept decision, as one correlated subquery per list. An enrolled applicant keeps its approved accept, so applications, not decisions, are counted; a lapsed or withdrawn offer frees its seat (D9).
- **`form_schema`** is validated by `apps/admissions/form_schema.py` (D12): `validate_form_schema` on campaign writes, `validate_form_data` for application answers. Errors are keyed by path (`form_schema.fields.3.key`) with stable codes (`too_many_fields`, `invalid_key`, `duplicate_key`, `invalid_type`, `label_too_long`, `options_required`, `too_many_options`, `option_too_long`, `too_large`, `required`, `too_long`, `invalid_choice`, `invalid_date`, `invalid_number`, `invalid_boolean`, `unknown_field`).
- **Built (PR B): enquiries and leads.** `apps/api/apps/admissions/enquiries/` and `leads/` (ADR-0010 resource packages). Shared at the app root: `contacts.py` (the required-phone and staff-owner checks), `numbering.py` (application numbers), `notifications.py` and `tasks.py`.
  - **Enquiries.** A create always starts `new`; `status: converted` comes only from `:convert-to-lead` (a PATCH setting it is a 400), and `closed` needs `closed_reason` (400 without). A converted or closed enquiry refuses edits (422). Phones are stored in E.164 by `core.contacts.phones.normalize_phone` (the `phonenumbers` library, default region `settings.PHONE_DEFAULT_REGION = "PK"` until tenants carry a country), so `0300 1234567`, `923001234567` and `+92 300-1234567` are one number. A number the library cannot read is stored with only its punctuation removed, and one with nothing left (`( - )`) is a 400 on `phone` (a row error in the import), so blanks never match each other. D11's guardian-candidates phone match must reuse this helper, or a guardian stored as `+92…` will not match an application typed as `03…`.
  - **Duplicates (§11).** A create whose phone, or email (case-insensitive), matches an open (`new`/`contacted`) enquiry still succeeds and names the oldest match in `meta.duplicate_of`, searched only among the rows the caller may read (an `own`-scope user is never shown a colleague's enquiry id, and a creator without the resource's `.view` key is never flagged); it is never merged automatically. `:merge` (`admissions.enquiry.update`, body `drop_id`) fills the kept enquiry's empty fields from the duplicate and closes the duplicate with reason `merged`; both must be open, and merging an enquiry into itself is a 400. `drop_id` is resolved through the same record scope as the kept enquiry (ADR-0031), so a duplicate the caller cannot see, in another school or outside an own-scope role's enquiries, is a 404. Lead creates flag duplicates the same way against open leads.
  - **`:convert-to-lead`** takes `admissions.lead.create` (reception holds it, so the front desk can promote its own enquiries). The lead carries the enquiry's contact, class, campaign and child; `assigned_to` defaults to the enquiry's handler and `student_name` to its child (400 when neither names one). A second conversion is a 409.
  - **Leads.** A PATCH may set `new`, `contacted`, `engaged` or `lost` (`lost` needs `lost_reason`, 400 without). `application_started` is set by `:convert` and `converted` by the application's submission (PR C). Moving `next_follow_up_at` clears `follow_up_reminded_at` (D10). On an enquiry or lead create or PATCH, `admission_campaign_id` must be a campaign the caller reaches under `admissions.campaign.view` or the route's own key, in the campaign viewset's scope (null campus = every campus); anything else is a 400 "does not exist" on the field, the same as another school's id. A role holding the route's key only at `own` reaches no campaign without `admissions.campaign.view` (`campaigns/reach.py`). The list sorts by `next_follow_up_at` (D4).
  - **`:convert`** (`admissions.lead.convert`, body `admission_campaign_id`, plus `applicant_dob`/`class_id` when the lead lacks them) creates a `draft` application with `submitted_via=dashboard` and moves the lead to `application_started`. The campaign must be open today in the school's timezone and admit the class (400 on `admission_campaign_id`/`class_id`); a lost lead is a 422 and a second conversion a 409. `admission_campaign_id` resolves through the caller's record scope: a campaign outside it (another campus, another school, or no such id) is a 404, so a campaign id cannot be probed. The application lands on the body's optional `campus_id`, else the campaign's campus, and that campus must be in the reach of `admissions.application.create` (`assert_campus_in_reach`): a campus outside it is a 400 on `campus_id`, and an empty campus (a school-wide campaign with no `campus_id`) below `all` is a 400 on `admission_campaign_id`, since it would make the application readable on every campus. A campus campaign admits only into its own campus (400 on `campus_id`). Every role holding `lead.convert` by default also holds `application.create` (pinned in `tests/test_registry.py`). The number comes from `TenantSettings.academic["application_number_pattern"]` (default `APP-{year}-{seq:05d}`, sequence scope `application_number`) through the shared `core.tenancy.numbering` helpers. No settings endpoint validates the key yet, so the generator does: an unknown token, a pattern with no `{seq}`, and a rendered number longer than `application_no` (30) are each a 422 on `application_number_pattern`. `{campus}` takes the campaign's campus code, so each campus counts on its own series; on an all-campus campaign it is a 422 too.
  - **`POST /leads:import`** follows the student import: multipart `file` (CSV or .xlsx, at most `core.imports.tabular.MAX_IMPORT_FILE_BYTES`, 5 MB, the cap the student and staff imports share), `admissions.lead.create`, 202 + job. Columns `guardian_name`, `phone`, `student_name` (required), `email`, `student_dob` (YYYY-MM-DD), `notes`. Each row is created on its own; a row whose E.164 phone matches an open lead or an earlier row is refused and reported per row (`{row, field, issue}`) on the job result. The phone is normalized before its length is checked. Two imports running at once can still both create a lead for one phone: the dedupe is a read, and `leads.phone` has no unique index.
  - **Notifications.** `admissions.enquiry-received` (in-app + email) goes after commit to the handler, or to every `admission_staff`/`reception` user when there is none. It is sent for a website enquiry (no actor) and for a staff enquiry handed to a colleague; a staff member capturing an enquiry for themselves or for nobody is not notified about their own entry. `admissions.followup-due` (in-app) comes from the hourly sweep `apps.admissions.tasks.remind_follow_ups` (beat entry `admissions-follow-ups`, minute 5), run school by school through `for_each_tenant`: one reminder per `next_follow_up_at` value, stamped in `follow_up_reminded_at` in the same transaction. The front-desk recipients are read once per school, and each lead runs in its own savepoint: a lead whose reminder fails is logged with its id and left unstamped for the next sweep, and the others are still reminded. `role_recipients` moved from `website_cms.notifications` to `core.notifications.services` so both modules share it.
- **Built (PR C): applications and application documents.** `apps/api/apps/admissions/applications/` and `application_documents/` (ADR-0010 resource packages).
  - **State machine (D8).** `applications/state.py` holds the only allowed edges (`ALLOWED_TRANSITIONS`); every status change calls `assert_transition`, and any other move is a 409 `invalid_transition`. `rejected`, `withdrawn`, `enrolled` and `offer_lapsed` are terminal.
  - **Create.** A staff create is always a `draft` with `submitted_via=dashboard`, numbered at creation through `apps/admissions/numbering.py`. Its `admission_campaign_id` resolves as `:convert`'s does (`campaigns/reach.py`): among campaigns the caller reaches under `admissions.campaign.view` or `admissions.application.create`, in the campaign list's record scope; any other id is a 404 (ADR-0031). Every role holding `application.create` or `lead.convert` by default also holds `campaign.view` (pinned in `tests/test_registry.py`). The class must be live, active and targeted by the campaign (400 on `class_id`, the rule `:convert` shares through `campaigns.services.class_admission_error`); a campaign with a campus fixes the application's campus (400 on `campus_id` for another). The campus an application lands on (the body's `campus_id`, else the campaign's) must be live and inside the reach of the route's key (`assert_campus_in_reach`, as campaign writes do), else a 400 on `campus_id`. An empty campus counts: it makes the application readable on every campus, so only a role holding the key at `all` may create one without a campus on a school-wide campaign, or PATCH `campus_id` to null. The number's `{campus}` is the application's campus, or the campaign's when it has none, so each campus counts on its own series. The guardian phone is stored in E.164 through `contacts.required_phone`, as for leads; one with no digits is a 400 on `guardian_phone`.
  - **The campaign window (§11).** A create or `:submit` outside the open window is a 400 on `admission_campaign_id` (code `campaign_closed`), unless the actor holds `admissions.campaign.update` on that campaign (checked with `holds_key_for` under the campaign list's scope). A late override is audited as `late_override` with the step (`create`/`submit`). No override opens a `draft` or `archived` campaign.
  - **`form_data`.** Answers are checked against the campaign's `form_schema` (D12); errors are keyed `form_data.<key>`. A draft may leave required answers blank; `:submit` needs them, and so does a PATCH once submitted.
  - **Edits.** PATCH works until a decision is pending (`draft` … `interview_scheduled`), else 422; the status is re-read on the locked row. The campaign cannot change. Status, number, tokens and review fields move only through the actions.
  - **`:submit`** (`draft → submitted`) re-checks the placement (the class may have been deactivated since the draft), stamps `submitted_at`, moves a lead at `application_started` to `converted`, and after commit sends `admissions.application-submitted` to the applicant and `admissions.application-received` to every `admission_staff` user. `meta.duplicates` lists other live applications to the same campaign with the same name (case-insensitive), date of birth and guardian phone; nothing is blocked. `submit_application` finds them itself among the rows the caller passes (staff: those it can read under `admissions.application.view`), so the public submit gets the same flag without naming a row its caller cannot see.
  - **`:withdraw`** needs a `reason`, recorded on the audit entry (the table has no column for it), and cancels a booked interview. **`:review`** moves `submitted` or `documents_pending` to `under_review` and records `reviewed_by` and `review_notes`; from any other status it is a 409 `invalid_transition` (the interview and decision services own the other edges into `under_review`).
  - **Tokens (D5).** `issue_public_token` stores `sha256` hex in `public_token` and returns the raw token once; `application_for_token` compares with `hmac.compare_digest`. `:reissue-token` rotates it, so the previous token stops working; its response is `Cache-Control: no-store` (RFC 6749 §5.1). `issue_tracking_link` / `exchange_tracking_link` implement the single-use 15-minute link: the exchange clears `tracking_link_hash` with `''` and rotates the session token; a used, expired or unknown link is a 404. The exchange locks the row, so two concurrent exchanges of one link yield one session (`tests/test_concurrency.py`). The public endpoints that call them land in PR D.
  - **Completeness (§11).** `is_complete(application)` returns `(ok, missing)`, listing missing fields by API name, unanswered required questions as `form_data.<key>` and required document types with no verified live document as `documents.<type>`. Drafting a decision (C3) is refused until it is complete.
  - **Documents.** Reads take `admissions.application.view`, and so does `POST :download`, which returns a short-lived signed `download_url` (`core.files.services.get_download_url`, after `servable_file`; `no-store`) for a document in the caller's scope; the purpose is module-gated, so `/files/{id}:download` refuses it. Attach, `:verify` and `:reject` take `admissions.application-document.verify`. Attaching names an application resolved under the caller's own record scope for both keys and a live, `ready` file of purpose `admissions.application-document` not attached elsewhere (also a partial unique on `file_id WHERE deleted_at IS NULL`, migration 0004); an application, or a file already on a document, outside the caller's scope is a 404 (ADR-0031 decision 3); an `other` document needs a `title`. At most 3 documents of a type and 20 per application. Only a `pending` document can be verified or rejected (422 otherwise), and a closed application's documents cannot change. A rejection needs a `reason`, moves an `under_review` application to `documents_pending` only when a required type is then missing, and sends `admissions.document-rejected` after commit, stamped `source_type="application_document"` with the document's id so a redelivered task sends it once; verifying the last required document moves `documents_pending` back to `under_review`.
  - **Interviews.** `apps/api/apps/admissions/interviews/` (ADR-0010 resource package). Reads take `admissions.interview.view` (the interview roles and the report readers); scheduling takes `admissions.interview.create`; `:reschedule`, `:record-result` and `:cancel` take `admissions.interview.update`. An interview is on its application's campus for record scope.
    - **Scheduling** (`POST /interviews`: `application_id`, `interviewer_id`, `scheduled_at`, `duration_minutes` 5–480, default 30, `mode`, `location`) moves the application `under_review → interview_scheduled` through `assert_transition`; from any other status it is a 409 `invalid_transition` (D8 lists only that edge). `application_id` resolves under the caller's record scope for both interview keys, as document attaching does: one outside it is a 404. The interviewer must be a live `staff` row of the school in `active` employment, with an active portal account (`contacts.assert_staff_user`), else a 400 on `interviewer_id`. `scheduled_at` must be in the future. A partial unique keeps one `scheduled` interview per application.
    - **Double-booking.** A booking that overlaps one of the interviewer's `scheduled`, `completed` or `no_show` interviews is a 400 on `scheduled_at`; back-to-back is allowed. The check locks the interviewer's `staff` row (`SELECT … FOR NO KEY UPDATE`, which still lets other tables' foreign-key checks through), so two concurrent bookings run one after the other (`interviews/tests/test_concurrency.py`). An exclusion constraint on a `tstzrange` was not used: it needs `btree_gist`, which `infra/postgres/init/01-extensions.sql` does not install, and a stored end time (`timestamptz + interval` is not immutable).
    - **`:reschedule`** (`scheduled_at`, optionally `interviewer_id`, `duration_minutes`, `mode`, `location`; the rest is carried over) marks the old row `rescheduled` and books a new `scheduled` row whose `rescheduled_from_id` points at it, under the same checks. The application stays `interview_scheduled`.
    - **`:record-result`** takes `status` `completed` (needs `score` and `recommendation`, also a CHECK on the table) or `no_show` (takes neither), plus `remarks`, and moves the application back to `under_review`. A result before the interview's `scheduled_at` is a 422. **`:cancel`** does the same for a cancelled booking; when the application has already left `interview_scheduled` (withdrawn), it keeps its status. Only a `scheduled` interview can be rescheduled, recorded or cancelled (422 otherwise). `:withdraw` cancels the application's booked interview in the same transaction, so the interviewer's slot is free again. The list and detail never serve an interview whose application is soft-deleted.
    - **Notification.** `admissions.interview-scheduled` goes after commit to the applicant's email (skipped when blank) and to the interviewer in-app and by email, as two `notify()` calls, with the time in the school's timezone. Each is stamped `source_type="interview"` with the booking's id, so a redelivered task sends once and a reschedule is announced again; `soft_delete_application` sweeps those stamps too. The day-before reminder is described under **Offers and reminders** below.
  - **Decisions.** `apps/api/apps/admissions/admission_decisions/` (ADR-0010 resource package; `services/draft.py`, `services/approve.py`, `services/offers.py`, `services/enroll.py`). Reads take `admissions.decision.view` (the drafters, the approvers and the report readers); drafting takes `admissions.decision.create`; `:approve` and `:return` take `admissions.decision.approve`; `:confirm-offer` takes `admissions.application.update`. A decision is on its application's campus for record scope, and the list never serves one whose application is soft-deleted.
    - **Drafting** (`POST /admission-decisions`: `application_id`, `decision`, `reason`, `offer_expires_at`) resolves `application_id` under the caller's record scope for both decision keys (404 outside it). `rejected` and `waitlisted` need a `reason`; `accepted` needs an `offer_expires_at` in the future, and only `accepted` takes one (400 on the field). The application must be `under_review` or `waitlisted` (409 `invalid_transition` otherwise, which also refuses a second draft) and complete (`is_complete`; 400 with one detail per missing item, e.g. `documents.birth_certificate`). The draft is `pending_approval` with `created_by` = the drafter, and the application moves to `decision_pending`. After commit, `admissions.decision-pending` goes to every user holding a role that approves by default (`permissions.APPROVERS`), except the drafter. With a campus on the application, only school-wide (`all`) assignments and `campus` assignments on that campus count (`core.notifications.services.role_recipients(..., campus_id=)`), so a campus approver is not told about a decision they cannot open; an application with no campus reaches every approver. `admissions.application-received` is scoped the same way. Waitlist places are not chosen at draft time.
    - **Approval** takes the campaign's seat lock first: `campaigns.services.lock_campaign_seats`, a `pg_advisory_xact_lock` in the shared `ADMISSION_SEATS` namespace (`core/tenancy/locks.py`) keyed by the campaign id, which enrollment (C4) takes too. It then locks the application and the decision. The decision must still be `pending_approval` (409; a second approver racing the first gets this), and the approver must not be its `created_by` (409, before the CHECK; a decision with no recorded drafter is refused too). An accept needs an unexpired `offer_expires_at` (400) and, when the campaign's `seats_filled` (the same `seat_holders()` definition the campaign list annotates) has reached `seats_target`, a `seat_override_reason` (400 `seat_target_exceeded`, `meta: {seats_target, seats_filled}`), stored on the decision. The application's approved decision (a waitlist row) becomes `superseded` in the same transaction; the `approve` audit entry names it (`superseded_id`) and the superseded row gets a `supersede` entry of its own (`superseded_by`). A waitlisted outcome keeps the place of the waitlist row it replaces, or takes one past the last approved waitlist place of its `(campaign, class)`. The application moves to `accepted`, `rejected` or `waitlisted`, and after commit `admissions.decision-outcome` goes to the applicant's email (skipped when blank): the outcome, and the offer deadline in the school's timezone or the waitlist place; never the reason or a token. Both races are proven in `admission_decisions/tests/test_concurrency.py`.
    - **`:return`** needs a `comment`, recorded on the audit entry (the table has no column for it). The decision becomes `returned`, and the application goes back to `waitlisted` while an approved waitlist row stands, else to `under_review` (D7); one that has left `decision_pending` (withdrawn) keeps its status. Only a `pending_approval` decision can be approved or returned.
    - **Events.** There is no separate event bus: §10's `admission.decision.made` is the `admissions.decision-outcome` trigger plus the `approve` audit entry.
    - **Offers and reminders (D7, D9).** `services/offers.py`.
      - **`:confirm-offer`** (no body) records the parent's acceptance at the desk; `confirm_offer(decision=, actor_id=)` also serves PR D's public route with `actor_id=None`. It locks the application, then the decision; it reads no seats, so it takes no campaign lock. Only an approved accept can be confirmed (409). A second confirm is a 409 `offer_already_confirmed` with `meta.offer_confirmed_at`, not a silent success, so the audit trail holds exactly one `confirm_offer` entry; a client retrying after a lost response treats it as done. After `offer_expires_at` it is a 409 `offer_expired`, and an application no longer `accepted` (withdrawn, lapsed) is a 409. The application's status does not change: D8 has no "confirmed" state, and `offer_confirmed_at` is what `:enroll` requires. The decision is resolved in the caller's record scope (campus of its application), so another campus's decision is a 404.
      - **The offer sweep** `apps.admissions.tasks.sweep_offers` (beat entry `admissions-offers`, daily 06:30 UTC) runs `lapse_and_remind_offers` school by school through `for_each_tenant`. It reads the unconfirmed, unenrolled approved accepts on `accepted` applications expiring before the start of the school's day T-3+1, then handles each in its own savepoint under the application and decision locks, re-checking the row: a failure is logged with the decision id and left for the next run, and the others go ahead.
      - **The lapse.** An offer past `offer_expires_at` moves its application to `offer_lapsed` through `assert_transition`. No decision is created or changed: the approved accept stays (it is history), and the seat frees because `seat_holders()` counts only `accepted` or `enrolled` applications. `admissions.offer-lapsed` goes to the approving roles that reach the application's campus (read once per campus per sweep), naming the first approved waitlist place in that (campaign, class), or saying nobody waits; staff then draft a new accept, which still needs approval (D9). The lapse is a system audit entry `offer_lapse` on the decision.
      - **Reminders.** Days to expiry are counted between dates in the school's timezone. At 3 days or fewer an offer with no reminder gets T-3; at 1 day or fewer one without T-1 gets T-1 (an offer first seen within a day skips T-3). Each is `admissions.decision-outcome` to the applicant with the deadline as `decision.next_step`, and `offer_reminder_stage` records it in the same savepoint, so each is sent once. An applicant with no email gets nothing, and the stage is still recorded.
      - **Interview reminder.** `apps.admissions.tasks.remind_interviews` (beat entry `admissions-interview-reminders`, daily 07:00 UTC) runs `interviews.services.remind_interviews` per school: every `scheduled` interview on a live application whose `scheduled_at` falls on tomorrow's date in the school's timezone gets `admissions.interview-scheduled` again, to the applicant (skipped without an email) and the interviewer. It is deduplicated by a column, `interviews.reminder_sent_at`, stamped in the same savepoint, not by the notification source, because the booking announcement already carries `source_type="interview"` with the same id. A reschedule books a new row, so the new day is reminded too. Locked rows are skipped, and a failure is logged and not retried (the day has passed by the next run).
    - **Enrollment (D11).** `POST /admission-decisions/{id}:enroll` (`services/enroll.py`) takes `admissions.application.enroll` and, checked before the handler by `HoldsAlsoRequiredKeys` (`apps/admissions/views.py`, the all-of the RBAC declarations lack), `students.student.create` too: 403 without it. `HoldsAlsoRequiredKeys` refuses any action that names extra keys but has no route key of its own in `required_permission_map`, and `tests/test_views.py` checks every routed view maps such actions. Body: `first_name`, `last_name`, `gender`, `campus_id`, `section_id`, `admission_date`, `relationship`, exactly one of `guardian_id` and `new_guardian` (`first_name`, `last_name`, `phone`, `email`; 400 on `guardian_id` for both or neither), optional `roll_number`, `duplicate_override_reason`, `capacity_override_reason`.
      - **Body ids** resolve in the caller's scope, 400 on the field otherwise: `guardian_id` among the guardians student-management's `GUARDIAN_SCOPE` lets the caller read under `students.guardian.view`; `section_id` and `campus_id` within the school.
      - **Campus.** The application's campus, else the campaign's, else `campus_id` (400 when none names one, or when `campus_id` names a different campus than the one fixed). It must be in the caller's reach under both the enroll key and `students.student.create` (`assert_campus_in_reach`; a campus-scoped role cannot enroll onto another campus). The section must be live, in the applicant's class and on that campus (400 on `section_id`); the enrollment is in the campaign's session.
      - **Order and locks.** The campaign's seat lock, then the application, then the decision (approval's order). The decision must be an approved accept on an `accepted` application (409) and not yet enrolled (409 `already_enrolled`, with `meta.enrolled_student_id`, so a client retrying after a lost response can treat it as done), with `offer_confirmed_at` set (409 `offer_not_confirmed`; the confirmation itself is C5's staff `:confirm-offer` and PR D's public route). Then, through student-management's services: `create_student` (a name + date-of-birth match is a 400 `duplicate_student` until a `duplicate_override_reason` is given), `create_guardian` for a new guardian, `link_guardian` as primary and fee-responsible, `add_emergency_contact` with the guardian's name and phone, `enroll_student` into the section (`capacity_override_reason` counts only for a caller holding `students.student.update` on that section, as student-management's own `:enroll` reads it), and last the documents. Every verified document's file must still be servable (`ready`, not deleted): otherwise 409 `document_unavailable` naming it in `meta` (`document_id`, `document_type`), before any write. A second enroll of the same applicant waits on the lock, then gets the 409 (`test_enroll.py`'s `EnrollRaceTests`).
      - **Documents.** Each live `verified` application document becomes a new `student.document` File (`core.files.services.copy_file`, server-side copy) and a `student_documents` row, typed by `DOCUMENT_TYPE_MAP`: `birth_certificate` as is, `photo` → `photo_id`, `transfer_certificate` → `prior_transfer_certificate`, `report_card` → `prior_report_card`, `id_document` and `guardian_id` → `other` titled "Applicant ID document" / "Guardian ID document", `other` keeping its title. Other types are titled with their admissions label. Any exception after a copy deletes every copied object before re-raising (`core.files.services.discard_copies`); a rollback after the service returns can still orphan them (`deferred-work.md`).
      - **Result.** The decision gets `enrolled_student_id` and `enrolled_at`, the application moves to `enrolled`, and the response is the decision (201). §10's `admission.enrolled` is the `enroll` audit entry on the decision (with `student_id`, `guardian_created` and any override reasons); §12 has no enrollment notice.
      - **`GET /admission-decisions/{id}/guardian-candidates`** (same key, no `students.student.create`) lists at most 20 guardians the caller may read whose phone equals the application's `guardian_phone` in E.164: guardian phones are stored as typed, so SQL narrows on the last seven digits and `normalize_phone` confirms each. Each row is `{id, first_name, last_name, phone, email, children_count}` (`email` `""` when unset; `children_count` counts live links). Nothing is linked automatically: staff pick one or send `new_guardian`.
  - **Retention (ADR-0042 §8).** `soft_delete_application` soft-deletes the application, its documents, its interviews (a booked one is cancelled first) and the external (`recipient_email`) notifications stamped with the application's, its documents', its interviews' or its decisions' ids, and clears its tokens with `''`. Staff notifications stay. The `delivery_logs` rows of those notifications are not touched by the soft delete: they are meant to leave through the 12-month communications retention (`database-architecture.md` §5), which no job enforces yet, or through the `ON DELETE CASCADE` when a notification is hard-deleted. No purge path for applications exists yet, and no route deletes an application; any future delete route must go through `soft_delete_application`.
- **Public API (PR D).** `apps/api/apps/admissions/public/`, mounted at `/api/v1/public/admissions/` by the app's `urls.py`. No authentication: the school is the one `X-Tenant-Slug` names, and an `Origin`, when sent, must be one of that school's hosts (subdomain or active custom domain). The views reuse the contact form's request helpers, factored into `apps/website_cms/public/request.py` (`tenant_for_request`, `json_body`, `bound_website_tenant`; ADR-0013 lets another app import it, not the view modules). Each request is bound with `bound_website_tenant`, then refused unless `module.admissions` is on; an unknown slug, another school's `Origin`, a suspended school, a site that is not live and the module being off are all the same 404.
  - **`GET campaigns`** lists the school's campaigns that are `open`, published on the website and in their dates on the school's today: `id`, `name`, `description`, `start_date`, `end_date`, `application_fee` (information only, D1), `form_schema`, `required_documents` and `classes` (`{id, name}` of the live, active target classes; empty means any class). No seat counts, statuses or staff fields. Two queries whatever the count. Throttled per IP at the `anon` rate (`PublicReadThrottle`), so browsing does not spend the form's bucket.
  - **`POST enquiries`** (`enquirer_name`, `phone` required; `email`, `child_name`, `child_dob`, `message` up to 2,000 characters, `admission_campaign_id`, `class_id` optional) creates a `new` enquiry with `source=website` and no creator through `create_enquiry`, so staff get `admissions.enquiry-received`. A named campaign must be one the list would show, and a class must be live, active and one the campaign admits (400 on the field; another school's id is refused the same way). Unset strings are stored as `""`. Headers are checked before the body is read: `X-Tenant-Slug`/`Origin` (404), then `Idempotency-Key` (400 `idempotency_key_required` when missing, 422 over 255 characters). The body must be JSON (415) of at most 8 KB (413, `PUBLIC_BODY_MAX_BYTES`, the WAF's limit). A filled honeypot `company_website` returns 201 and stores nothing. The CAPTCHA (`CF-Turnstile-Response`, action `admissions-enquiry`) is verified inside the idempotent `execute()`, so a replay never verifies again and a retry with a fresh token after `turnstile.reset()` replays rather than reading as a new body. The expected hostname is always `<slug>.<PLATFORM_DOMAIN>`, even when the request comes from a custom domain (D2b). Throttles: 5/min per IP, and 200/hour per school spent only once an enquiry is stored.
  - **CORS.** `website_cms.cors.allow_tenant_origin` grants the school's own origins on the contact path and on every path under `PUBLIC_ADMISSIONS_PREFIX`; `CORS_ALLOW_HEADERS` adds `x-application-token` and `cf-turnstile-response`.
