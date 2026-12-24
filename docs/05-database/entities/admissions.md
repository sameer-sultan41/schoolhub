# Entities: Admissions & Lead Management

> **Agent Context**
> **Summary:** Column-level specs for the 8 tables owned by the admissions module: campaigns, enquiries, leads, applications, application documents, public upload slots, interviews, and decisions. Every table is tenant-owned and implicitly carries `id UUID PK`, `tenant_id FK`, `created_at`/`updated_at`, `created_by`/`updated_by`, `deleted_at` (soft delete) — exceptions stated per table. Public-website submissions create rows with `created_by = null` (unauthenticated channel; captured source retained). Monetary columns are `numeric(12,2)` in the tenant's configured currency.
> **Co-load with:** `../../03-modules/admissions.md` · `academics.md` (sessions, classes, campuses) · `people.md` (students) · `finance.md` (fee_invoices) · `tenancy.md` (users, files)

**Unset optional strings are `""`, never NULL.** A `varchar`/`text` column marked "no" null with default `''` below is optional; the app stores `""` for "not given" (website-cms convention, so no nullable text column exists). Clear a token or hash with `""`, never `None`: the partial uniques on `public_token` and `tracking_link_hash` exclude only `''`, and a NOT NULL column rejects `None` outright. `CHECK`s that "require" a reason test `<> ''`.

### admission_campaigns

Admission drive per academic session, optionally per campus, with seats, fee, form, and document checklist configuration.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| name | varchar(160) | no | — | e.g. "2027–28 Primary Intake" |
| academic_session_id | uuid | no | — | FK → `academic_sessions.id` |
| campus_id | uuid | yes | null | FK → `campuses.id`; null = all campuses |
| target_class_ids | jsonb | no | `'[]'` | Array of `classes.id` the campaign admits into |
| start_date | date | no | — | |
| end_date | date | no | — | Applications rejected after this date (permissioned override) |
| seats_target | integer | yes | null | Seat-fill target; accepts beyond target trigger override warning |
| application_fee | numeric(12,2) | yes | null | Null = free. Shown on the public page only; invoicing is deferred (D1) |
| form_schema | jsonb | no | `'{}'` | Configurable application-form field definitions (D12 subset) |
| required_documents | jsonb | no | `'[]'` | Document-type checklist (see `application_documents.document_type`) |
| status | varchar(15) | no | `'draft'` | Enum: `draft`, `open`, `closed`, `archived` |
| is_published_on_website | boolean | no | `false` | Exposed to the public site read path when true |
| description | text | no | `''` | Public-facing campaign description |

Indexes: unique `(tenant_id, academic_session_id, campus_id, name)` where `deleted_at IS NULL`, `NULLS NOT DISTINCT` (two all-campus campaigns of the same name collide); `(tenant_id, status, is_published_on_website)`.
Checks: `end_date >= start_date`.
Relationships: many→one `academic_sessions`, `campuses`; one→many `enquiries`, `leads`, `applications`.

### enquiries

Raw first-contact records from any source; promoted to leads when qualified.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| admission_campaign_id | uuid | yes | null | FK → `admission_campaigns.id`; null for general enquiries |
| source | varchar(20) | no | `'walk_in'` | Enum: `website`, `walk_in`, `phone`, `referral`, `event`, `other` |
| enquirer_name | varchar(160) | no | — | Parent/guardian making contact |
| phone | varchar(30) | no | — | Duplicate-merge key with email |
| email | varchar(160) | no | `''` | |
| child_name | varchar(160) | no | `''` | |
| child_dob | date | yes | null | |
| class_id | uuid | yes | null | FK → `classes.id` (class applied for) |
| message | text | no | `''` | Free-text enquiry content |
| status | varchar(15) | no | `'new'` | Enum: `new`, `contacted`, `converted`, `closed` |
| closed_reason | varchar(160) | no | `''` | Required when status = `closed` |
| handled_by | uuid | yes | null | `users.id` (owner) |

Indexes: `(tenant_id, status, handled_by)`; `(tenant_id, phone)`; `(tenant_id, admission_campaign_id, source)`.
Checks: `status <> 'closed' OR closed_reason <> ''`.
Relationships: many→one `admission_campaigns`, `classes`, `users`; one→one optional `leads` (via `leads.enquiry_id`).

### leads

Qualified prospects tracked through the pipeline with ownership, follow-ups, and AI score.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| enquiry_id | uuid | yes | null | FK → `enquiries.id`; null for imported/direct leads |
| admission_campaign_id | uuid | yes | null | FK → `admission_campaigns.id` |
| guardian_name | varchar(160) | no | — | |
| phone | varchar(30) | no | — | Duplicate-detection key |
| email | varchar(160) | no | `''` | |
| student_name | varchar(160) | no | — | Prospective student |
| student_dob | date | yes | null | |
| class_id | uuid | yes | null | FK → `classes.id` (desired class) |
| stage | varchar(25) | no | `'new'` | Enum: `new`, `contacted`, `engaged`, `application_started`, `converted`, `lost` |
| lost_reason | varchar(160) | no | `''` | Required when stage = `lost` |
| assigned_to | uuid | yes | null | `users.id` (owner) |
| lead_score | smallint | yes | null | 0–100, written by `AI-ADM-01`; null until first scoring (deferred, D4) |
| score_factors | jsonb | yes | null | Explanation payload for the score (transparency) |
| last_contact_at | timestamptz | yes | null | |
| next_follow_up_at | timestamptz | yes | null | Drives the follow-up queue |
| follow_up_reminded_at | timestamptz | yes | null | When the reminder for the current `next_follow_up_at` went out; the hourly sweep sends one per value and resets when it changes (D10) |
| notes | text | no | `''` | Activity log summary (detailed activity via audit trail) |

Indexes: `(tenant_id, stage, assigned_to)`; `(tenant_id, next_follow_up_at)`; `(tenant_id, phone)`; `(tenant_id, lead_score)`.
Checks: `stage <> 'lost' OR lost_reason <> ''`; `lead_score IS NULL OR lead_score BETWEEN 0 AND 100`.
Relationships: many→one `enquiries`, `admission_campaigns`, `classes`, `users`; one→one optional `applications` (via `applications.lead_id`).

### applications

Formal admission applications with configurable form data and funnel status.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| application_no | varchar(30) | no | — | Tenant sequence; unique `(tenant_id, application_no)` |
| admission_campaign_id | uuid | no | — | FK → `admission_campaigns.id` |
| lead_id | uuid | yes | null | FK → `leads.id`; null for direct applications |
| applicant_name | varchar(160) | no | — | |
| applicant_dob | date | no | — | |
| applicant_gender | varchar(20) | no | `''` | Tenant-configurable value list |
| guardian_name | varchar(160) | no | — | |
| guardian_phone | varchar(30) | no | — | Applicant contact for notifications |
| guardian_email | varchar(160) | no | `''` | Optional everywhere (D3) |
| class_id | uuid | no | — | FK → `classes.id` (applied class) |
| campus_id | uuid | yes | null | FK → `campuses.id` |
| form_data | jsonb | no | `'{}'` | Answers to the campaign's `form_schema` |
| submitted_via | varchar(20) | no | `'dashboard'` | Enum: `public_website`, `dashboard` |
| public_token | varchar(64) | no | `''` | `sha256(token)` hex of the applicant's session token; `''` when none. The raw token is never stored (D5) |
| public_token_issued_at | timestamptz | yes | null | When the session token was issued; it stops working `ADMISSIONS_PUBLIC_TOKEN_TTL_DAYS` (30) days later (D5, ADR-0043) |
| tracking_link_hash | varchar(64) | no | `''` | `sha256` hex of the single-use "email me my link" token; `''` when none (D5) |
| tracking_link_expires_at | timestamptz | yes | null | 15 minutes after the link is issued (D5) |
| status | varchar(25) | no | `'draft'` | Enum: `draft`, `submitted`, `under_review`, `documents_pending`, `interview_scheduled`, `decision_pending`, `accepted`, `rejected`, `waitlisted`, `withdrawn`, `enrolled`, `offer_lapsed` (D8) |
| submitted_at | timestamptz | yes | null | |
| application_fee_invoice_id | uuid | yes | null | FK → `fee_invoices.id` (see `finance.md`); always null until the application fee ships (D1) |
| reviewed_by | uuid | yes | null | `users.id` |
| review_notes | text | no | `''` | |
| withdrawal_reason | varchar(500) | no | `''` | Why the application was withdrawn. Kept on the row, not in the append-only audit: a public withdrawal's audit entry records only `reason_length` |

Indexes: unique `(tenant_id, application_no)`; unique partial `(tenant_id, public_token)` where `public_token <> ''`; unique partial `(tenant_id, tracking_link_hash)` where `tracking_link_hash <> ''`; `(tenant_id, admission_campaign_id, status)`; `(tenant_id, guardian_phone)`; `(tenant_id, applicant_name, applicant_dob)` for duplicate flagging.
Relationships: many→one `admission_campaigns`, `leads`, `classes`, `campuses`, `fee_invoices`, `users`; one→many `application_documents`, `application_document_uploads`, `interviews`, `admission_decisions`.

### application_documents

Uploaded applicant documents with verification state and OCR extraction.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| application_id | uuid | no | — | FK → `applications.id` |
| document_type | varchar(30) | no | — | Enum: `birth_certificate`, `photo`, `transfer_certificate`, `report_card`, `id_document`, `guardian_id`, `other` |
| title | varchar(160) | no | `''` | Names the document; required when `document_type = 'other'`, and kept on the student's copy at enrollment (D11) |
| file_id | uuid | no | — | FK → `files.id` (tenant-scoped object storage; purpose `admissions.application-document`) |
| verification_status | varchar(15) | no | `'pending'` | Enum: `pending`, `verified`, `rejected` |
| verified_by | uuid | yes | null | `users.id`; who verified or rejected it; requires `admissions.application-document.verify` |
| verified_at | timestamptz | yes | null | When it was verified or rejected |
| rejection_reason | varchar(255) | no | `''` | Required when status = `rejected` |
| extracted_data | jsonb | yes | null | OCR field extraction from `AI-ADM-03` (advisory only; deferred, D4) |

Indexes: `(tenant_id, application_id, document_type)`; `(tenant_id, verification_status)`.
Checks: `verification_status <> 'rejected' OR rejection_reason <> ''`.
Relationships: many→one `applications`, `files`, `users`.

### application_document_uploads

Upload slots handed out by the public presign (D6, [ADR-0043](../../decisions/0043-public-uploads-presigned-post.md)): which application, type and title a `pending` file is for. `:confirm` turns a slot into an `application_documents` row; the slot stays as the record that it was issued.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| application_id | uuid | no | — | FK → `applications.id` |
| file_id | uuid | no | — | FK → `files.id` (purpose `admissions.application-document`); `pending` until confirmed, soft-deleted by the pending sweep if never confirmed |
| document_type | varchar(30) | no | — | Same enum as `application_documents.document_type` |
| title | varchar(160) | no | `''` | Required when `document_type = 'other'`; copied to the document |

Indexes: unique `(file_id)`; `(tenant_id, application_id, document_type)`.
Relationships: many→one `applications`, `files`. Soft-deleted with its application (`soft_delete_application`). A still-`pending` file is left to the pending sweep, which removes row and object after the POST policy expires.

### interviews

Scheduled interviews with outcome scoring and recommendation.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| application_id | uuid | no | — | FK → `applications.id` |
| scheduled_at | timestamptz | no | — | |
| duration_minutes | smallint | no | `30` | |
| mode | varchar(15) | no | `'in_person'` | Enum: `in_person`, `online` |
| location | varchar(160) | no | `''` | Room name or meeting URL |
| interviewer_id | uuid | no | — | FK → `staff.id` (accountable interviewer; panel noted in remarks) |
| status | varchar(15) | no | `'scheduled'` | Enum: `scheduled`, `completed`, `no_show`, `canceled`, `rescheduled` |
| score | numeric(5,2) | yes | null | Tenant-defined scale; set on completion |
| remarks | text | no | `''` | |
| recommendation | varchar(15) | no | `''` | Enum: `recommend`, `hold`, `reject`; set on completion |
| rescheduled_from_id | uuid | yes | null | FK → `interviews.id`; the `rescheduled` row this booking replaced |
| reminder_sent_at | timestamptz | yes | null | When the day-before reminder was sent; the daily sweep sends it once |

Indexes: `(tenant_id, application_id)`; `(tenant_id, interviewer_id, scheduled_at)`; `(tenant_id, status, scheduled_at)`; unique partial `(application_id)` where `status = 'scheduled' AND deleted_at IS NULL` (one live booking per application).
Checks: a `completed` interview has a `score` and a non-empty `recommendation`.
Relationships: many→one `applications`, `staff`; self (reschedule history).

### admission_decisions

Drafted decisions with an approval lifecycle (D7), the offer window, waitlist ordering, and enrollment linkage. The drafter is `created_by`; the approver is `decided_by`.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| application_id | uuid | no | — | FK → `applications.id`; see the partial uniques below |
| decision | varchar(15) | no | — | Enum: `accepted`, `rejected`, `waitlisted` |
| status | varchar(20) | no | `'pending_approval'` | Enum: `pending_approval`, `approved`, `returned`, `superseded` (D7) |
| decided_by | uuid | yes | null | `users.id`; the approver holding `admissions.decision.approve`, set on approval; never `created_by` |
| decided_at | timestamptz | yes | null | Set on approval |
| reason | text | no | `''` | Required for `rejected`/`waitlisted` |
| offer_expires_at | timestamptz | yes | null | Required for an approved `accepted`; lapse moves the application to `offer_lapsed` and notifies approvers (D9) |
| offer_confirmed_at | timestamptz | yes | null | Guardian confirmation timestamp |
| offer_reminder_stage | varchar(5) | no | `''` | Enum: `t3`, `t1`; the last offer reminder sent, so each goes once (D9) |
| seat_override_reason | text | no | `''` | Why an accept beyond `seats_target` was approved |
| waitlist_position | smallint | yes | null | Ordered within `(campaign, class)` when `waitlisted`; given on approval, under the campaign's seat lock, as one past the last approved place (a re-waitlisted application keeps its place) |
| enrolled_student_id | uuid | yes | null | FK → `students.id` (see `people.md`); set by student-management handoff |
| enrolled_at | timestamptz | yes | null | |

Indexes: unique partial `(tenant_id, application_id)` where `status = 'pending_approval' AND deleted_at IS NULL`; unique partial `(tenant_id, application_id)` where `status = 'approved' AND deleted_at IS NULL` (so an approved `waitlisted` row can stand while a new draft waits); `(tenant_id, decision)`; `(tenant_id, waitlist_position)`; `(tenant_id, offer_expires_at)` for lapse jobs.
Checks: `decided_by IS NULL OR decided_by <> created_by` (approver ≠ drafter); `decision NOT IN ('rejected', 'waitlisted') OR reason <> ''`; `NOT (decision = 'accepted' AND status = 'approved') OR offer_expires_at IS NOT NULL`.
Relationships: many→one `applications`, `users`, `students`.

## Relationship Overview

```mermaid
erDiagram
    admission_campaigns ||--o{ enquiries : receives
    admission_campaigns ||--o{ leads : targets
    admission_campaigns ||--o{ applications : collects
    enquiries |o--o| leads : promoted_to
    leads |o--o| applications : converted_to
    applications ||--o{ application_documents : uploads
    applications ||--o{ application_document_uploads : "upload slots"
    applications ||--o{ interviews : scheduled_for
    applications ||--o{ admission_decisions : decided_by
    admission_decisions }o--|| students : enrolls_as
```
