# Module: Certificates & Documents

> **Agent Context** — Load this block first.
> **Summary:** Template-driven generation, approval, issuance, and verification of official school documents — student certificates (bonafide, transfer, character), staff letters, and other merge-field documents rendered to PDF (WeasyPrint). Used by school admins, principals (approval), HR, and class teachers; students/guardians can request certificates. Business value: replaces manual letter-typing with an auditable digital registry of every document the school has ever issued.
> **Co-load with:** `../02-architecture/auth-and-rbac.md` · `../05-database/entities/documents.md` · `../02-architecture/api-architecture.md`
> **Owns entities:** `document_templates`, `generated_documents`, `certificate_approvals`, `issued_certificates`, `certificate_verification_routes`
> **Depends on modules:** student-management, staff-management, examinations, communication

## 1. Purpose

Every school regularly issues official documents: bonafide certificates for bank/visa purposes, transfer certificates when a student leaves, character certificates, staff experience and appointment letters. Today these are typed by hand, inconsistently formatted, and unrecorded. This module provides tenant-configurable **document templates** with merge fields, renders them to PDF, routes them through an approval workflow, and keeps a permanent, tamper-evident **issuance registry** with unique serial numbers.

Report cards and admit cards are rendered by the examinations module using its own entities; this module owns the general-purpose template engine and the certificate registry. Fee receipts are owned by fees-finance.

Not every document this module renders is an official, approval-gated certificate: it also owns lightweight, **system-triggered** cards — starting with student/staff birthday cards *(recommendation)* — that reuse the same template engine without the registry, approval gate, or serial numbering (§5, §7.3).

## 2. Business Objective

- Reduce certificate turnaround from days to minutes; measurable via request→issue time.
- Eliminate forged/backdated certificates through serialized issuance and public verification.
- Give schools a complete digital record (scope §5 "Certificates & Documents": digital records) usable during audits, board inspections, and student transfers.

## 3. Target Users

| Role | How they use this module |
| ---- | ------------------------ |
| `school_admin` | Manages templates, generates and issues documents, runs the registry |
| `principal` | Approves certificate issuance (approval gate); signs off on transfer certificates |
| `class_teacher` | Initiates certificate requests for students in their section |
| `hr_staff` | Generates staff letters (experience, appointment, NOC) |
| `it_admin` | Configures templates and their branding. The verification page has no settings: one platform page serves every school |
| `student` / `guardian` | Requests certificates for self/child; downloads issued PDFs (recommendation) |

## 4. Permissions

Permissions follow the RBAC model in [`auth-and-rbac.md`](../02-architecture/auth-and-rbac.md). Permission keys use `<module>.<resource>.<action>`. Module-specific verbs declared here: `generate`, `issue`, `revoke`, `request`, `reassign`.

| Permission key | Description | Default roles |
| -------------- | ----------- | ------------- |
| `certificates.template.view` | View document templates | `school_admin`, `hr_staff`, `principal`, `class_teacher`, `it_admin` |
| `certificates.template.create` | Create templates, and ask AI for draft wording | `school_admin`, `it_admin` |
| `certificates.template.update` | Edit a draft, activate it, start a new version | `school_admin`, `it_admin` |
| `certificates.template.delete` | Deactivate templates (the row stays, because issued documents point at it) | `school_admin` |
| `certificates.document.generate` | Render a document draft from a template | `school_admin`, `hr_staff`, `class_teacher` |
| `certificates.document.view` | View generated documents (record-level scope applies) | `school_admin`, `hr_staff`, `principal`, `class_teacher` |
| `certificates.document.reassign` | Reassign a stuck approval step | `school_admin` |
| `certificates.certificate.request` | Request a certificate (scope `own`) | `student`, `guardian` |
| `certificates.certificate.approve` | Approve/reject pending issuance | `principal`, `school_admin` |
| `certificates.certificate.issue` | Issue an approved certificate (assign serial) | `school_admin` |
| `certificates.certificate.revoke` | Revoke an issued certificate | `principal`, `school_admin` |
| `certificates.certificate.export` | Read and export the issuance register and the template usage report | `school_admin`, `principal` |
| `certificates.revocation.view` | See who revoked a certificate and why; the reason can be sensitive, so `document.view` does not show it | `school_owner`, `principal`, `school_admin` |

`/certificate-settings` uses the school-settings keys: `school.settings.view` to read and `school.settings.update` to change.

`GET /document-templates/approver-roles` takes any key that can save a chain: `certificates.template.create`, `certificates.template.update` or `school.settings.update`.

Approvers cannot approve documents they generated (segregation of duties, RBAC §2.4).

## 5. Main Features

1. **Document template management** — tenant-scoped, versioned HTML templates, cleaned on save ([ADR-0049](../decisions/0049-school-written-templates-are-untrusted-html.md)), with declared merge fields, per-category (student certificate, staff letter, custom), with school branding (logo, header/footer, signatory block) pulled from tenant settings.
2. **Merge-field document generation** — pick template + subject (student/staff); the system resolves merge fields from live records, shows a preview, and renders a PDF via WeasyPrint ([`tech-stack.md`](../02-architecture/tech-stack.md) §2).
3. **Issuance approval workflow** — configurable approval gate (default: principal) before a certificate becomes official; approval chain configurable per tenant per [`multi-tenancy.md`](../02-architecture/multi-tenancy.md) §5.
4. **Certificate registry** — every issued certificate gets a tenant-unique serial number and an immutable registry entry with the rendered PDF snapshot.
5. **Public verification** — verify-by-code page: anyone holding a certificate can confirm authenticity via a unique verification code/QR without logging in ([ADR-0050](../decisions/0050-public-certificate-check.md)).
6. **Digital records** — searchable archive of all generated/issued documents per student and staff member, surfaced on their profiles.
7. **Birthday cards** *(recommendation)* — a branded, non-official card (no signatory block or serial number, unlike certificates) auto-generated daily for students/staff whose birthday falls that day, and delivered via the communication module (§7.3).

## 6. Sub-features

- **Templates:** merge-field catalog per subject type (e.g. `{{student.full_name}}`, `{{student.admission_no}}`, `{{session.name}}`, `{{tenant.name}}`); free-text fields named `manual.<slug>`; six built-in starters to copy from; versioning (issued documents keep the version they were rendered with; one draft at a time per code and language); preview with sample data; paper size/orientation; multiple language templates per tenant locale.
- **Generation:** single and bulk generation (e.g. bonafide for a whole section) via background job (api-architecture §2.7), then bulk submission and bulk issue of up to 100 documents at a time; merge-data snapshot stored so re-rendering is reproducible. A draft can be edited, previewed and cancelled. Record fields always come from the live record; only the template's `manual.<slug>` fields and the purpose are typed.
- **Approval:** request queue with filters; reject with reason; auto-approval configurable for low-risk categories (bonafide) *(recommendation)*.
- **Issuance:** serial number format configurable (tokens `{session}`, `{year}` and `{seq}`; blank means `{PREFIX}/{session}/{seq:05d}`, where the prefix is fixed per category); QR code embedding the verification URL; duplicate-copy issuance marked "DUPLICATE" and cross-referenced.
- **Verification:** rate-limited public endpoint returning the type, holder name, issue date, validity status and school name only.
- **Revocation:** revoke with reason, together with every duplicate; verification page reflects revoked status; original PDF retained.
- **Birthday cards:** template category `birthday_card` on `document_templates` — merge fields limited to name/photo/tenant branding; no approval, serial number, or verification code; tenant can opt out of the daily trigger entirely (§7.3, communication.md §12).

## 7. Workflows

### 7.1 Certificate issuance

```mermaid
flowchart TD
    A[Request created<br/>staff, or student/guardian self-service] --> B[Draft generated<br/>merge fields resolved, PDF preview]
    B --> S[Submitted<br/>record read a last time, values frozen]
    S --> C{Requires approval?}
    C -- no (bonafide only) --> K[Approved]
    C -- yes --> L{Can anyone decide<br/>the next step?}
    L -- no --> M[Step skipped]
    M --> L
    L -- yes --> D{Approver decision<br/>certificates.certificate.approve}
    D -- approve, steps left --> L
    D -- approve, no step left --> K
    D -- reject with reason --> F[Rejected → preparers and requester notified]
    K --> E[Issue: serial + verification code assigned,<br/>registry row written, PDF frozen]
    E --> G[Delivery: download / email to guardian]
    E --> H[Public verify-by-code available]
    E -.-> I[Revoke with reason<br/>certificates.certificate.revoke]
```

Steps: (1) requester (staff with `document.generate`, or student/guardian with `certificate.request`) selects template + subject; (2) system resolves merge fields, blocks generation on validation failures (§11); (3) staff submit the draft, which enters `pending_approval` unless its template needs no approval; (4) each step of the approval chain is approved in turn, or one approver rejects the document; (5) issuance assigns serial + verification code, writes `issued_certificates`, freezes the PDF file; (6) notification to requester/guardian; (7) optional later revocation, always with reason and audit entry.

**The approval chain.** A submission copies the template's chain, or the school's default when the template has none. Later edits of either do not change a document already submitted.

- **Submit** needs a draft and an active template. The eligibility rules (§11) run again, the record is read again, and every required field still blank is named in the 422. The values are then frozen, and the submitter becomes a preparer.
- **Who can decide a step.** The person needs `certificates.certificate.approve` reaching the document's campus, and the step's role if it names one. A `reports_to` step goes to the staff member's manager at the moment the step becomes current. The manager needs the approve key too, but it may be for another campus.
- **Who never can:** anyone who prepared, edited or submitted the document, and the person it is about. One person decides at most one step.
- **A step nobody can decide is skipped** when it becomes current. If that leaves no step at submission, the submission is refused with 422 and nothing changes. If it leaves no step after a real approval, the document is approved in the name of that last approver.
- **Reject** is final and needs a reason, which the family can read in the portal.
- **Reassign** (`certificates.document.reassign`) gives the current step to one person who can decide it, whatever role the step asked for. For a `reports_to` step, the staff member's manager now may have the approve key for another campus; anyone else's key must reach the document's campus. It is the way out when an approver is away or leaves. Someone who prepared the document may use it only when nobody else can decide the step, so they cannot choose who approves their own work.
- **Cancel** closes the steps still open.

### 7.2 Template lifecycle

Draft → active → superseded (new version) → deactivated. Only a draft can be edited. `:new-version` copies any other version into a draft, and `:activate` supersedes the active version of the same code and language in the same transaction. Only `active` templates can generate; existing issued documents always reference their frozen version and file.

### 7.3 System-triggered generation — birthday cards *(recommendation)*

> **Deferred, not built.** The `birthday_card` category and the `delivered` status below are not in the schema yet ([`deferred-work.md`](../deferred-work.md)).

Unlike §7.1/§7.2, this flow is **not** staff-initiated: a daily scheduled job checks active students'/staff's date of birth, generates a card from the active `birthday_card` template for each match, and hands it to communication for delivery. `generated_documents` rows are still written (for the digital-records archive) with status going straight from `draft` to `delivered` — the `pending_approval`/`approved`/`rejected`/`issued` states never apply, and the row never enters `issued_certificates` ([`../05-database/entities/documents.md`](../05-database/entities/documents.md)). Tenants can disable the trigger via the tenant's own settings record (`tenant_settings.settings`, [`../05-database/entities/tenancy.md`](../05-database/entities/tenancy.md)) — a per-feature toggle, not the module-level flag in BR-11.

## 8. User Journeys

- **Guardian or student:** opens the student's profile → "Request certificate" → picks one of the certificates the school offers in the portal → sees the fee (if the tenant charges one, cross-ref fees-finance; not built) → gives the purpose and the fields the template lets a requester fill → submits. The office is told and completes the draft. The requester follows the status and can cancel until the office sends it for approval. Once the issued PDF is ready they are told, and download it with its QR code.
- **School admin:** reviews the pending queue each morning → bulk-generates transfer certificates for departing students flagged by student-management → sends to principal for approval → issues and prints.
- **HR staff:** generates an experience letter for a resigning teacher from the staff-letter template → principal approves → letter emailed to the staff member.
- **External verifier (embassy/bank):** scans the QR / enters the code on the public verify page → sees "Valid · Bonafide Certificate · issued 2026-05-02".

## 9. Inputs

- Template editor content (HTML body, merge-field selection, signatory config).
- Generation requests: template id, subject (student/staff id), the template's `manual.<slug>` values (500 characters each) and a purpose (300 characters, e.g. "visa application"). A record field cannot be overridden.
- Bulk generation: one template, exactly one of a section, a class, a department, a list of students or a list of staff (at most 500 ids), and the `manual.<slug>` values and purpose that every document shares — background job.
- Approval decisions with optional reason.
- Verification code (public, unauthenticated).

## 10. Outputs

- Rendered PDF files (tenant-scoped object storage via `files`, api-architecture §2.8).
- `generated_documents` and `issued_certificates` records; issuance register export (CSV/Excel).
- Events emitted: `certificate.requested`, `certificate.issued`, `certificate.revoked` (webhooks, api-architecture §2.6). Not built: see [`deferred-work.md`](../deferred-work.md).
- Public verification responses (minimal-PII JSON/HTML).

## 11. Validations

- Template body: disallowed markup is removed on save, and tags nested more than 30 deep are refused. So is a table wider than 50 columns, spans included. A placeholder inside a tag is refused, and so is one that is not declared; the error names them. A declared field must be in the catalogue for the template's subject, or be a `manual.<slug>` field with a label.
- Template category and subject must match: bonafide, transfer and character certificates are about a student, the staff letters about a staff member, `custom` about either or neither. Code, language, category and subject cannot change after creation.
- `requires_approval = false` is accepted for bonafide only. `one_per_session` and `requestable_in_portal` are for student templates only, and `one_per_session` is always on for transfer certificates.
- An approval chain has 1 to 5 steps. A `reports_to` step is accepted on staff templates only.
- A template code and language can be created once; a change to it is a new version. The code can be used again when every version is out of use.
- The languages of one code share a category, a subject and the one-per-session rule, so a second language cannot give a student a second certificate. It is checked when a template is created, against drafts and active versions, and again at activation, against active ones. To change the rule, take the other language out of use first.
- A signature image belongs to a signatory with a fixed name, and must be the caller's own ready `certificates.signature` upload. The file is read when the template is saved and again when it is activated, and one that is not a PNG, JPEG or WebP image is refused on `signatory_config`. A signatory filled with the approver's name has no stored signature.
- Every required merge field needs a value; one 422 names all that have none, keyed by field. The purpose is always keyed `purpose`, whether it is missing or too long. A typed value for a field the template does not declare as `manual.<slug>` is refused.
- Only an active template can start a document. The subject must be the kind the template is about, and one the caller may both see and prepare documents for; anyone else answers 404. The caller must also be able to open the finished draft.
- Only a draft can be edited. A draft, a document waiting for approval or an approved one can be cancelled, with a reason once it was submitted. Staff who cancel a request that a guardian or student made in the portal give a reason at any stage, and the family sees it. A rejected document is final.
- Transfer certificate: the student has no active enrolment, and the latest one is `withdrawn`, `transferred_out` or `graduated`. They must also owe no fees: every issued invoice with a balance counts, due yet or not, and a draft invoice does not. The dues check runs only when `tc_requires_clear_dues` is on and the fees module is enabled, and its error never names the amount.
- One active (non-revoked) certificate per (student, type, session) for uniqueness-sensitive types like transfer certificates. `custom` certificates are told apart by template code instead of type, so two custom templates can both be issued in one session, but two versions or languages of one cannot. The session is that of the student's active enrolment, else of the latest one. The rule is checked when a draft is made, for templates with `one_per_session`. Duplicates must be issued as marked duplicate copies.
- Serial format: `{seq}` is required and can be padded to 12 digits at most. The longest serial it is expected to make must fit in 60 characters, counting a session as `2026-2027` and a sequence of 999,999. A session name can be longer than that, so issue checks the finished serial again.
- Only an approved document can be issued. The eligibility rules above run again at that moment, so dues added or a student readmitted after the approval stop it.
- An expiry must be in the future, and is refused on a certificate given once per session.
- A school logo or stored signature that is set up but cannot be read refuses the issue, with the error on `logo_file_id` or `signatory_config`. For a signature, the way out is a new template version and a new document, because a document keeps the version it was made from. A signatory with no stored signature signs by hand.
- A refused issue uses no serial number. If two templates' formats make the same number, the issue is refused until one format changes.
- Serial numbers are tenant-unique and gapless per sequence; verification codes globally unique and unguessable (≥ 128-bit random).
- Approver ≠ generator; revocation requires a non-empty reason.

## 12. Notifications

| Event | Recipients | Channels | Template ref |
| ----- | ---------- | -------- | ------------ |
| Certificate request submitted | Staff whose `certificates.document.view` and `certificates.document.generate` both reach the student | In-app, email | `certificates.request-received` |
| Approval step waiting (at submission, when a step becomes current, on reassignment) | Everyone who can decide that step now; after a reassignment, the new assignee, even if told before | In-app, email | `certificates.request-submitted` |
| Certificate issued and its PDF ready | The student and the guardians who can open the portal; the document's preparers, and the portal requester, who can still open it | In-app, email | `certificates.issued` |
| Request rejected | The document's preparers, and the portal requester, who can still open it | In-app, email | `certificates.rejected` |
| Certificate revoked (one notice per request, however many duplicates) | The student and the guardians who can open the portal; the document's preparers, and the portal requester, who can still open it. The notice does not give the reason | In-app, email | `certificates.revoked` |

Channels and delivery behavior follow [`notifications.md`](../02-architecture/notifications.md).

## 13. Reports

Each report needs one key and covers only the records its reader reaches under that key. The roles are the default holders; a school can grant a key to others. All four export as CSV, Excel or PDF.

- **Issuance register** (`certificates.certificate.export`) — all issued certificates; filters: type, date range, class/section, issued-by. Visible to `school_admin`, `principal`.
- **Pending approvals ageing** (`certificates.certificate.approve`) — documents waiting for approval, by the days since they were submitted; visible to approvers, who see only what they may decide or view.
- **Revocation log** (`certificates.revocation.view`) — revoked certificates with who revoked them and why; filter: date range of the revocation. Visible to `school_owner`, `principal`, `school_admin`.
- **Template usage** (`certificates.certificate.export`) — documents generated and issued per template version; filter: date range. Visible to `school_admin`, `principal`.

**In the reporting catalog** ([reporting-analytics](reporting-analytics.md) §20) the same four reports hold the same rows. Each needs its own key above, for running and exporting alike. The issued-by filter is only in this module, because the catalog has no list of people to choose from.

## 14. AI Capabilities

Cross-referenced to [`ai-features.md`](../04-ai/ai-features.md). All AI outputs here are drafts — **human approval is mandatory before anything is issued**.

- **`AI-CRT-01` — AI document summarization** (scope §6): summarize uploaded student/staff documents (previous school records, medical notes) into profile-ready abstracts; summary stored as a draft annotation, never replaces the source file.
- **`AI-CRT-02` — AI template drafting assistant** *(recommendation)*: draft certificate/letter wording from a prompt ("formal character certificate, British English"), emitting valid merge-field placeholders; admin reviews and saves as a draft template version. **Built**, off by default (flag `ai.certificate-template-draft`); see §20 "AI drafting". `AI-CRT-01` and `AI-CRT-03` wait until the gateway accepts files.
- **`AI-CRT-03` — OCR/document extraction** (scope §6 "OCR/document extraction"): extract structured fields (name, dates, marks) from scanned legacy certificates during data migration; extracted values flagged for human confirmation.

## 15. Database Entities

Owned tables (full column specs in [`../05-database/entities/documents.md`](../05-database/entities/documents.md)); all tenant-scoped unless stated:

- `document_templates` — versioned merge-field templates per category.
- `generated_documents` — every rendered document with merge-data snapshot and workflow status.
- `certificate_approvals` — one row per step of a document's approval chain.
- `issued_certificates` — the immutable issuance registry (serial, verification code, revocation state).
- `certificate_verification_routes` — platform scope, no RLS: finds the school of a verification code before any tenant is bound.

Referenced (not owned): `students`, `staff` ([`people.md`](../05-database/entities/people.md)), `files` ([`tenancy.md`](../05-database/entities/tenancy.md)).

## 16. API Requirements

Conventions per [`api-architecture.md`](../02-architecture/api-architecture.md) (envelope, cursor pagination, filtering whitelists, colon-actions).

- `GET/POST /api/v1/document-templates` · `GET/PATCH/DELETE /api/v1/document-templates/{id}` (PATCH edits a draft; DELETE deactivates)
- `POST /api/v1/document-templates/{id}:activate` · `POST /api/v1/document-templates/{id}:new-version` · `POST /api/v1/document-templates/{id}:preview` (a PDF with sample data; stored signatures print only for a holder of `certificates.template.update`)
- `POST /api/v1/document-templates:draft-with-ai` (`category`, `subject_type`, `locale`, `instructions` up to 1,000 characters; returns wording for the editor and saves nothing; key `certificates.template.create`)
- `GET /api/v1/document-templates/approver-roles` · `GET /api/v1/certificate-merge-fields` · `GET /api/v1/document-template-starters`
- `GET/POST /api/v1/generated-documents` (POST = generate; filters: `status`, `subject_type`, `category`, `document_template_id`, `student_id`, `staff_id`, `requested_in_portal`, `search`; `missing_fields` names the required fields still blank) · `GET/PATCH /api/v1/generated-documents/{id}` (PATCH edits a draft's typed values and reads the record again)
- `GET /api/v1/generated-documents/{id}:preview` (a PDF marked as a draft; stored signatures print only for a holder of `certificates.template.update`) · `POST /api/v1/generated-documents/{id}:cancel`
- `GET/POST /api/v1/my-certificates` (filter: `student`; POST takes `student_id`, `template_id`, `purpose`, `manual`) · `GET /api/v1/my-certificates/{id}` · `GET /api/v1/my-certificates/{id}:download` (a signed link; 404 until the PDF exists and once the certificate is revoked; `can_download` is false in both cases, and `is_revoked` tells them apart, because a revoked certificate's document keeps the status `issued`) · `POST /api/v1/my-certificates/{id}:cancel` (own draft request only; the response shows a `cancel_reason` the office gave) · `GET /api/v1/my-certificates:options?student=…` (the certificates that can be asked for, and what the requester fills in). All use `certificates.certificate.request`. The POST that creates a request is limited to 20 an hour per user (scope `certificate_request`), apart from the general limits.
- `POST /api/v1/generated-documents/{id}:submit-for-approval` (`certificates.document.generate`) · `POST /api/v1/generated-documents/{id}:approve` (`level`, optional `note`) · `POST /api/v1/generated-documents/{id}:reject` (`level`, `reason`) · `POST /api/v1/generated-documents:bulk-approve` (`items` of `id` and `level`, at most 100, and `note`; answers one `outcome` per id: `approved`, `pending_approval`, `refused`, `not_found` or `failed`). The three decisions need `certificates.certificate.approve` alone.
- `POST /api/v1/generated-documents:bulk-generate` (`certificates.document.generate`; `document_template_id`, exactly one of `section_id`, `class_id`, `department_id`, `student_ids` and `staff_ids`, and `manual` and `purpose` for all; accepts `Idempotency-Key`; `202` + job). A section, class or department also needs its own `school.*.view` key. The job's result is `total`, `generated`, `failed` and `failures` (`subject_id`, `code`, `message`; `code` is `domain_rule_violation`, `not_found` or `server_error`). A job that stops part-way fails, and its result then holds only `total` and `generated`.
- `POST /api/v1/generated-documents:bulk-submit` (`certificates.document.generate`) · `POST /api/v1/generated-documents:bulk-issue` (`certificates.certificate.issue`; accepts `Idempotency-Key`). Both take `ids`, at most 100, and answer `200` with one `outcome` per id in the order sent: the document's new status, `refused`, `not_found` or `failed`. `:bulk-issue` adds `render_job_id`, the one job that makes every PDF, null when nothing was issued.
- `POST /api/v1/generated-documents/{id}:reassign` (`level`, `assignee_user_id`, optional `reason`) · `GET /api/v1/generated-documents/{id}/eligible-approvers`. Both use `certificates.document.reassign`.
- `GET /api/v1/certificate-approvals` (the documents whose current step the caller can decide, oldest first; same filters as `/generated-documents`) · `GET /api/v1/certificate-approvals/{id}` · `GET /api/v1/certificate-approvals/{id}:preview` (a draft PDF, with the same signature rule). All need `certificates.certificate.approve` alone, never the view key.
- `POST /api/v1/generated-documents/{id}:issue` (`certificates.certificate.issue`; optional `expires_at`; accepts `Idempotency-Key`; `202` with the certificate and the job that renders its PDF)
- `GET /api/v1/issued-certificates` (filters: `certificate_type`, `status`, `student_id`, `staff_id`, `academic_session_id`, `issued_at__gte`, `issued_at__lte`, `search`) · `GET /api/v1/issued-certificates/{id}` · `POST /api/v1/issued-certificates/{id}:render` (`certificates.certificate.issue`; `202` + job; 422 when the PDF exists) · `GET /api/v1/issued-certificates/{id}:download` (a signed link, for a revoked certificate too; 404 until the PDF exists)
- `POST /api/v1/issued-certificates/{id}:issue-duplicate` (`certificates.certificate.issue`; no body; accepts `Idempotency-Key`; `202` with the duplicate and the job that renders its PDF)
- `POST /api/v1/issued-certificates/{id}:revoke` (`certificates.certificate.revoke`; `reason`, 422 when blank; accepts `Idempotency-Key`; also revokes its duplicates)
- `GET /api/v1/certificate-reports/{report}` · `POST /api/v1/certificate-reports/{report}:export` (`format`: `csv`, `xlsx` or `pdf`, and the report's filters; `202` + job) · `GET /api/v1/certificate-reports/{report}/exports/{job_id}:download` (a signed link for the person who asked; 404 until the file exists and from 24 hours after the job finished). `{report}` is `issuance`, `pending-ageing`, `revocations` or `template-usage`; all three routes use the report's key (§13). `start_date` and `end_date` are required except for `pending-ageing`, and span at most 366 days. `issuance` also takes `certificate_type`, `class_id`, `section_id` and `issued_by`. A read of more than 2,000 rows answers `202` with a CSV job.
- `GET /api/v1/public/certificates:verify?code=…` — unauthenticated; answers `certificate_type`, `holder_name`, `issued_on`, `status` (`valid`, `expired` or `revoked`) and `school_name`; the same 404 for every other code; 30 a minute per address; never cached ([ADR-0050](../decisions/0050-public-certificate-check.md)).
- `GET/PATCH /api/v1/certificate-settings` — the default approval chain and whether a transfer certificate needs clear dues ([`tenancy.md`](../05-database/entities/tenancy.md), `tenant_settings.certificates`)
- Issuance (one or in bulk), bulk generation, duplicates and revocation accept `Idempotency-Key` (api-architecture §2.5). Each locks its row before it looks the key up, so a request sent twice at once gets one certificate and the same answer twice. Two different keys make two duplicates.

## 17. Integration Requirements

- **WeasyPrint** rendering service (internal, per tech-stack) with tenant branding assets from object storage.
- **Object storage** (S3-compatible) for frozen PDFs via the platform `files` service.
- **Notification service** for issuance/rejection messages; **communication module** templates.
- QR code generation (server-side library, no external service).

## 18. Dependencies on Other Modules

| Module | Direction | What is shared |
| ------ | --------- | -------------- |
| student-management | inbound | Student merge-field data; withdrawal status for transfer certificates |
| staff-management | inbound | Staff merge-field data for letters |
| fees-finance | inbound | Dues check before transfer certificate; optional certificate fee invoicing |
| examinations | outbound | Examinations consumes the template engine style guide but owns report cards/admit cards |
| communication | outbound | Issuance notifications delivered through its channels |
| platform-admin | inbound | Module feature flag; storage quota enforcement |

## 19. Open Questions / Recommendations

- Auto-approval per category is a **recommendation** — confirm with client.
- Birthday cards (§5, §7.3) are a **recommendation**, not client-confirmed: whether staff birthdays are included by default (vs. students only) and the default delivery channel need confirmation.
- Digital signatures (cryptographic PDF signing) are proposed as a future enhancement, not initial scope *(recommendation)*.
- Whether certificate requests may carry a configurable fee (invoiced via fees-finance) needs client confirmation.

## 20. As built

### Templates (PR A)

- **Code:** `apps/api/apps/certificates_documents/`: `templates/` (endpoints, services, cleaning, starters), `merge/` (field catalogue and placeholders) and `rendering/` (page layout and images).
- **Approver roles come from this module**, not from hr-leave's list, which is closed when the HR module is off.
- **Activation checks the content again.** A role or a signature file may have gone, or the file may no longer be readable, since the last edit.
- **Every page that is not an original says so.** A preview prints SAMPLE across the page, a draft DRAFT and a duplicate DUPLICATE. Previews and drafts have no serial number, and `document.date` shows today at the school. On an issued document it is the issue date.
- **Language:** the template's, or the school's when blank. Arabic, Persian, Hebrew, Pashto, Sindhi and Urdu print right to left. The API image and the CI job install `fonts-noto-core` for the Arabic and Urdu fonts.
- **A missing image prints as a blank space** in a preview and logs a warning. It stops an issue (§11).
- **A preview shows a stored signature only to a holder of `certificates.template.update`.** Anyone else with the view key gets a "Signature on file" box in its place.
- **Audited:** create, edit, activate, supersede and deactivate.
- **Sizes in a style are limited** (`templates/css_limits.py`): font size, line height, width, padding, borders, letter spacing and vertical shift. A save over a limit, or with a size that cannot be read, is refused with a 422 on `body_html` that names the property ([ADR-0049](../decisions/0049-school-written-templates-are-untrusted-html.md)).

#### Dashboard

- **Code:** `apps/dashboard/src/features/certificates/`, and `certificates/`, `certificate-documents/`, `certificate-registry/` and `certificate-reports/` under `src/services/modules/`. The routes are `/certificates/documents`, `/certificates/approvals`, `/certificates/registry`, `/certificates/reports/{kind}`, `/certificates/templates`, `/certificates/templates/new`, `/certificates/templates/{id}` and `/certificates/settings`.
- **The list** filters by status, category and subject, searches by name or code, and keeps all of it in the URL. A draft shows "Edit" to a holder of `certificates.template.update`; every other row shows "View".
- **Only a draft can be edited.** Any other version is read-only and offers "Create new version". The code, category, subject and language are fixed once a template is created.
- **A new template can start from a built-in one**, which fills the form. It asks first when something is already written. Nothing is saved until "Create draft".
- **The wording is edited as HTML and never rendered in the browser.** "Preview" opens the PDF of the saved template, so with unsaved changes the button reads "Save to preview" and is disabled. Activating and deactivating a draft wait for a save too.
- **A draft changed by someone else** is loaded into the form when nothing in it is unsaved. Otherwise the typed text stays, and a notice offers to load the changes. Saving instead replaces them.
- **"Insert a merge field" writes at the cursor** and declares the field. It offers the record fields for the template's subject and the manual fields the template declares.
- **A refusal shows on the field it names**, in the server's words. One that names no field on the form shows at the top.
- **The approval chain is the school's default or the template's own.** "Their manager" is offered for staff templates only. A template switched to another subject keeps such a step, says why it can't be used, and can't be saved until it is changed.
- **Activation names the version it replaces**, the active one with the same code and language, or says that nothing is replaced.
- **A role the viewer can't look up** keeps its place in the chain and says that its name can't be shown.
- **"Draft with AI"** shows in an editable template to a holder of `certificates.template.create`. It fills the wording and adds the merge fields the draft uses, keeps the manual fields already declared, and saves nothing. It asks first when there is wording to replace. The wording is labelled "AI draft" until it is saved, so a person checks it. A failure leaves the wording and the instructions as they were.
- **With AI drafting switched off**, the control disappears after the first refusal. The dashboard has no endpoint that tells it a feature flag, so it cannot know before then.
- **Documents** lists every prepared document by status, with filters for category, subject and source ("Requested from portal"). A draft with blank required fields says how many the office must fill.
- **"Prepare document" saves a draft, then opens it.** The preview prints a saved document only, so the draft comes first. The form asks for the person and the template's manual fields and purpose, and marks everything required that is blank before it sends anything. The server reads the rest, and names every blank in the person's record at once. It needs `certificates.document.generate` and `certificates.template.view`, because the form is made of the template's fields.
- **Editing a draft fills in what a portal request left blank.** A blank in the person's own record is named, to be corrected there; saving the draft reads the record again. Only the values the user changed are sent, so a value somebody else saved meanwhile stays. The form opens only on a fresh read of the draft. A change made elsewhere meanwhile is handled as in the template editor: a form with nothing typed takes it, and otherwise a notice offers to load it.
- **A document's sheet** shows what it prints, its approval steps (one that a rejection or cancellation closed says "Not reached"), and why it was rejected or cancelled. Submitting says whether it was sent on, skipped steps nobody could take, or was approved at once.
- **Cancelling asks for a reason**, except for a draft the office prepared itself. The family sees the reason given for its request.
- **When somebody else acted first**, the refusal shows the server's reason and the list and the sheet reload.
- **Several drafts can be submitted together**, up to 100, the ticked rows of one page. Each one left out is named with its reason and stays ticked.
- **"Prepare for a group"** takes a section, a class, a department or chosen people, and runs as a background job. A required value left blank is refused before the job starts, because it would fail every person. The dialog shows the job's progress and can be closed: the list still reloads when the job ends, and a notice above it opens the progress or the result again until it is dismissed. Leaving the Documents tab drops the notice, but not the job. The result names whoever was left out and why. A name the viewer can't read is said to be missing.
- **Approvals** lists the documents whose current step the viewer can decide, the longest waiting first. The list, a document's sheet and its preview read `/certificate-approvals` only, so `certificates.certificate.approve` is all an approver needs. Without `certificates.template.view`, the printed values are named from their keys.
- **Approving takes an optional note, and rejecting needs a reason.** Approving says whether the document is approved or waits for its next step. For a portal request, the reject dialog says that the family will see the reason.
- **Several documents can be approved together**, up to 100, under one note. Each one left out is named with its reason and stays ticked.
- **A decision that comes too late** shows the server's reason and reloads the queue and the sheet. Every decision names the step the user saw (ADR-0051), so a document that has moved to its next step refuses it, and the button stays disabled until the dialog is opened again. An approver without `certificates.document.view` gets a 404 for a document somebody else decided. The dashboard says that it no longer waits for them, and the sheet stops showing it.
- **"Reassign step"** shows in the documents list and sheet, on a waiting document, to a holder of `certificates.document.reassign`. It offers the people `eligible-approvers` returns. Someone who prepared the document is told the rule before they pick, and the action stays available, because they may still free a stuck step. The server's refusal shows on the field. The dialog says which step it reassigns: the one the sheet showed, or, opened from the list, the one it reads first. If the document has moved on, the server refuses, and the dialog must be opened again.
- **A dialog that has sent its request can't be closed until the server answers**, so its result is never lost. Preparing a group is held only until its job is accepted.
- **"Issue certificate"** shows on an approved document to a holder of `certificates.certificate.issue`. It takes an optional last valid day, sent as the end of that day in the school's time zone. The date is not offered for a transfer certificate or a template with `one_per_session`. Issuing waits until the template and the time zone have been read or have failed to load, so nobody issues before they see the field. A viewer who can't read the template is offered it, and the server's refusal shows on the field.
- **Several approved documents can be issued together**, up to 100, without an expiry date, because `:bulk-issue` takes none. The dialog names each document. Drafts and approved documents can be ticked at once; each button acts on its own rows and leaves the others ticked.
- **A PDF shows as "Preparing PDF"** until it is stored, then as "Download". The browser tab that started a render job keeps its id in session storage and follows it. Another tab or person goes by `has_pdf`: after 30 minutes, the longest a render job runs, the PDF counts as not made. A followed job counts as lost after the same time since it started, or since it was queued if nothing took it. "Retry" (`:render`) then shows to a holder of the issue key. When an image of the template could not be read, the tab that started the job says so; any other failure has one fixed text.
- **The registry** lists issued certificates, newest first, with search, status, category and session filters in the URL. "Expired" is worked out from `expires_at`. Dates are the school's. The sheet has the verification link the API returns, "Issue duplicate" (not on a duplicate or a revoked certificate) and "Revoke", which needs a reason and says that duplicates are revoked too. The duplicate of an expired certificate is expired as well, and its dialog says so. If the answer to "Issue duplicate" is lost, the next attempt from the same screen repeats that request, so it cannot make a second duplicate. A revoked certificate's PDF can still be downloaded.
- **Student and staff profiles have a Certificates tab** for a holder of `certificates.document.view`, with that person's newest 100 certificates. While the module is off, the tab says so and the rest of the profile works.
- **Reports** has a tab for each report the viewer holds the key of: issued certificates and template usage (`certificates.certificate.export`), waiting for approval (`certificates.certificate.approve`) and revoked certificates (`certificates.revocation.view`). A school owner holds only the last of these keys, so the Reports section asks for nothing else in the module. The owner also sees Settings (`school.settings.view`).
- **A report's options are in the URL**, so a link that names its dates runs when it is opened. The dates start as the 30 days up to today at the school, and take up to 366 days. "Waiting for approval" takes no dates and runs at once. The issuance report also filters by category, class, section and issuer. The issuer list has staff with an active record and a sign-in, so somebody who has left can't be picked. A filter whose list the viewer can't read is not offered. If a link sets it, a chip says that it is applied and can remove it. "Waiting for approval" says that it lists only the documents the viewer may see or decide.
- **A report of more than 2,000 rows** is built as a CSV in the background instead of shown. A reconnect does not build it again; "Run report" does, and so can opening it again after a certificate changed. "Export CSV", "Export XLSX" and "Export PDF" export the report that was run. "Export PDF" is off for a report this large, with the reason beside it. An export keeps running while the viewer opens another report or another page. The server names the file, and the message on screen says which report, dates and format it was. The dashboard stops checking after 2 minutes, or when it can't reach the server; a message then offers "Check again" and stays until it is used or closed. A reload of the browser tab drops the export. The file comes from the report's own download route, because the general file route refuses it.
- **The portal has a Certificates page for each child** (`/portal/{studentId}/certificates`) for a student or guardian with `certificates.certificate.request`. The tab shows while `modules.certificates` of the portal summary is true. It lists the viewer's own requests and every certificate issued to that child, from `/my-certificates` only.
- **A portal request asks only for what `:options` lists:** the certificate, the fields the school lets the family fill in, and the purpose. Required blanks are refused before anything is sent. A refusal, such as a request already open, shows in the server's words.
- **A family sees** where each request stands, the issue date once it is issued, and the school's reason for a rejection or a cancellation. Cancel shows while the request is a draft. An issued certificate without its PDF is said to be being prepared, with advice to contact the school office if it stays missing. A revoked one offers no download.
- **The request and cancel dialogs stay open while the server answers.** A refused request reloads the certificates on offer, so one the school has withdrawn leaves the list.
- **Settings** hold the default approval chain and the dues rule for transfer certificates. The tab needs `school.settings.view`; saving needs `school.settings.update`, and without it the screen is read-only. "Their manager" is not offered, because the default chain also covers students. Only the settings the user changed are sent, and a refetch updates the others. If the chain was changed elsewhere while the user was changing it, a notice offers to load that change.

### Drafts

- **Code:** `documents/` (endpoints, services, `rules.py` for eligibility) and `merge/resolve.py` (values from the record). Dues come from `fees_finance.services.student_dues`.
- **Which enrolment:** class, section, roll number and session come from the active enrolment, else the latest one. A staff letter or a document about nobody uses the current session.
- **Parents** come from live guardian links to live guardians; the primary guardian is used when two share a relationship.
- **Leaving date** is the enrolment's end date (for a graduate, the last day of the session), else the effective date of the latest completed outgoing transfer. It is blank while the student is enrolled.
- **`document.date` is never stored** in `merge_data`: a preview prints today at the school.
- **An edit reads the record again** but does not repeat the eligibility checks or ask for the template to be still active. Eligibility is checked when the draft is made and at submission, and must be checked again at issue.
- **Each write locks the document** and reads its status, values and preparers under that lock, so two people editing at once both stay in `preparer_ids`.
- **A class teacher prepares for current students of their own section only.** They cannot reach a student who has left, so transfer certificates need a campus or school-wide role. They cannot write staff letters either: `assigned` never matches a staff document (entity doc), so they could not open one again. A document about nobody needs a school-wide role for the same reason.
- **Audited:** create, edit and cancel. A row holds the status, template, subject and preparer ids, and for an edit the names of the merge fields that changed. It never holds a merge value, the purpose or a cancel reason, only whether a purpose or reason was given, because these can be personal data and an audit row is never deleted.

### Portal requests

- **Code:** `my_certificates/` (endpoints, services) and `notifications.py`. A request is an ordinary draft with `requested_in_portal` set. The requester is its `created_by` and first preparer, so they can never approve it.
- **Whose student:** the caller's own student record, or a child they are linked to with portal access. Anyone else answers 404, however wide the scope of the caller's key.
- **What a person sees:** their own requests in any status, and every issued certificate of the student. A staff draft and another guardian's open request answer 404. The response leaves out the printed values, the preparers and the approver.
- **The purpose is shown to the requester only.** `purpose` is filled when the document was requested in the portal by the caller, and blank on everything else, because it is free text: another guardian's reason, or a note of the office. The office can edit the purpose of a request, and the requester then reads the edited text; the edit form says so. A template that prints the purpose still shows it on the PDF, which the whole family can download. The rejection and cancel reasons need no such rule: such a document is seen by its requester only.
- **The issue date** is `issued_on`, a date in the school's time zone, because a guardian cannot read the school's settings.
- **One open request** (draft, waiting for approval or approved) per student and certificate `code`, whatever the template's version or language. A partial unique constraint on the template row also stops two requests sent at once; two sent at once for different versions of one code can both be stored. A staff draft does not count. The refusal does not say who asked first.
- **Blank fields:** a required field the requester can fill, or a required purpose, is refused with 422 when blank. A required field that only the office can supply is stored blank, and `missing_fields` on `/generated-documents` names it by its merge key. Every office edit and the submission demand it.
- **The office is told by a task** queued once the request is saved, so a failed notice does not undo the request. The task tells nobody twice, and nobody at all if the document is no longer a draft. A request that nobody can be told of logs a warning.
- **Cancelled by the office:** needs a reason, unless the canceller is the requester. The family sees it as `cancel_reason`.
- **One certificate per session:** the refusal tells the family to ask the office, not to issue a duplicate as the staff message does.
- **Audited:** create and cancel, with the same content as a staff draft.

### Approvals

- **Code:** `approvals/`: `eligibility.py` (who may decide), `steps.py` (entering and skipping steps), `services.py` (submit, decide, reassign, bulk approve) and the queue endpoints. The write routes are in `documents/viewset.py`. The chain format and the approver's scopes come from `core/approvals` ([ADR-0047](../decisions/0047-shared-approval-chains-and-number-patterns.md)).
- **The current step** is the lowest `pending` step of a document waiting for approval. Rejecting or cancelling marks the steps left as `skipped`, so none still looks open. `is_closed` is true on those steps, and false on one skipped because nobody could decide it.
- **Each write locks the document** and checks that its current step is still the `level` the user saw, which approve, reject, reassign and each bulk item must send. If the document has moved to another step, the answer is a 409 and nothing changes ([ADR-0051](../decisions/0051-stale-action-version-conflict.md)). A document no longer waiting for approval is a 422.
- **A manager without the approve key** cannot use the approve route, so a `reports_to` step for them is skipped instead of leaving the document stuck. HR leave differs: its route also admits staff without that key.
- **Bulk approve** decides each document in its own savepoint, in id order, so two overlapping batches cannot deadlock. The row locks last until the request ends. The approvers' roles and scopes are read once per request.
- **Notices** are sent by tasks queued once the write commits. Each person is told once each time the step is assigned, and nobody is told if the document has moved on. A rejection notice leaves out the reason, which is free text about a person.
- **A reassignment's reason** is the step's note until the decision's own note replaces it.
- **Audited:** submit, approve, reject and reassign. A row says whether a note or reason was given, never what it says. Submissions and decisions list the levels skipped because nobody could decide them, not those closed by a rejection.

### Bulk work

- **Code:** `bulk/`: `services.py` (whom a job covers, and the three actions), `outcomes.py` (one savepoint and one result per row, shared with bulk approve) and the endpoints. The task is `bulk_generate_task`, on the `bulk` queue.
- **The job checks the requester again** when it runs: account, `certificates.document.generate`, record scope, and that the module is on. If any but the scope fails, it creates nothing and fails with the reason. A person now out of scope is a `not_found` failure.
- **Out of scope:** a section, class or department answers 404, also when the caller can prepare for nobody in it. An id in a list is reported as `not_found` in the job's result, the same as an id that does not exist. A group covers only the people the caller can reach, and does not say that others were left out.
- **Who is in a group:** students actively enrolled in the current session, or active and on-leave staff. For a transfer certificate, students who left during the session are included.
- **Each draft is its own transaction**, made by the same service as a single draft, so eligibility and the requester's place in `preparer_ids` are the same. A refusal is listed and the rest go on.
- **Nothing restarts a job.** One that breaks part-way keeps the drafts it made. It fails with their number and a message to check the drafts before asking again. A new request is a new job, so it makes a second draft for anyone who already has one. Within one job a person gets one draft: it skips anyone who has one from it, and a unique constraint on the job and the person backs that up.
- **Bulk issue** locks the documents in id order, then issues each in its own savepoint, so a refused one gives its serial number back. Certificates are issued in the order of their number series: the serial format with the student's session and the year filled in. Each series has a counter that stays locked until the batch ends, so two batches take the counters in the same order and cannot deadlock. Each template's logo and signatures are read once, before the first counter is taken. An unreadable one refuses only that template's documents.
- **Notices:** each submitted document tells its approver separately, so a batch of 100 sends 100.
- **Audited:** each draft, submission and issue as if done alone. Drafts from a job name the requester as the actor.

### Issuing

- **Code:** `registry/`: `services.py` (issue, duplicate, revoke), `numbering.py` (serials), `verification.py` (the public link) and the register's endpoints. The `:issue` route is in `documents/viewset.py`.
- **One transaction** locks the document, checks it again, takes the serial number, writes the `issued_certificates` row and its verification route, and marks the document `issued`. The serial comes last, so other issues wait for the counter only briefly.
- **The template version is the document's own**, even if a newer one is active by now.
- **The default serial prefix** is `BON`, `TC`, `CHR`, `EXP`, `APT`, `NOC` or `DOC` (custom). `{session}` is the certificate's session, else the school's current one, else the year. `{year}` and the issue date are the school's local date.
- **The session on the register** is the student's own, as in the once-per-session rule. A staff letter takes the current session.
- **A transfer certificate** is linked to the latest completed outgoing transfer of a student whose status is `transferred`. A later certificate replaces the link. Without such a transfer it is still issued.
- **The register does not say who revoked a certificate or why**: that needs `certificates.revocation.view`.
- **Audited:** issue, with the certificate's id and type, whether an expiry was given and whether a transfer was linked. The verification code and the holder's name are never in an audit row.

### The issued PDF

- **Code:** `registry/pdfs.py` (render and store), `tasks.py` and `rendering/qr.py`. The files use the purpose `certificates.issued-pdf` in `uploads.py`, which `/files/{id}` refuses.
- **A task renders it** once the issue commits. The job succeeds even when a certificate fails, and its result names the failed ones by id and serial number, with `image_unavailable` or `render_failed`. `:render` tries again.
- **Time limit:** `CERTIFICATE_RENDER_TIME_LIMIT_SECONDS` in `config/settings/base.py` (1800, sized for the 100 certificates of one bulk issue). A minute before it, the job stops and is marked failed. PDFs already stored are kept, and `remaining` in the result lists the certificates that still need `:render`.
- **What it prints:** the stored `merge_data`, the document's own template version and the issue date at the school. Nothing is read again from the student or staff record. The school's name and logo and the approver's name are read at render time.
- **Stored once.** A stored PDF is never replaced: a second run skips it, and of two runs at once the later one drops its PDF.
- **A logo or signature that is set up but cannot be read** fails the render, so no PDF is stored with a blank in its place.
- **Lock order:** the document's row, then the certificate's (`pdfs.lock_certificate`). Issuing a duplicate and revoking take them in the same order.
- **Revoked while rendering:** the PDF is still stored for the record, and nobody is told that it was issued.
- **The notice** goes out from a second task after the PDF is stored, once per certificate. It holds no link and no verification code.
- **Audited:** `:render`, with the job's id.

### Duplicates

- **A new certificate that prints the original's content:** the same `merge_data`, template version, expiry, session and approver. It has its own serial number, code, issue date and PDF. The page says DUPLICATE and names the original's serial number and issue date.
- **No new approval and no eligibility check.** The student may have left or owe dues by now, and the duplicate states only what the original did.
- **Refused** for a revoked certificate, and for a duplicate, which points to the original. An expired original can be duplicated, and the duplicate is expired too.
- **The once-per-session rule** does not count duplicates. A transfer record keeps pointing to the original.
- **Audited:** `issue_duplicate`, with the original's id.

### Revoking

- **Revoking an original revokes its duplicates** with the same reason, person and time. One that was revoked earlier keeps its own. Revoking a duplicate leaves the original valid.
- **Lock order:** the original's document and certificate, then each duplicate's in id order (`registry/services.py`). So a duplicate made at the same moment is either revoked too or refused.
- **It is final.** A corrected certificate is a new document, and the once-per-session rule allows it again. After a new transfer certificate is issued, the transfer record points to it.
- **The PDF stays** for staff. The family can no longer download it.
- **Who sees the reason and the person:** only holders of `certificates.revocation.view`. The revocation log (Reports, below) is the only endpoint that returns them.
- **Audited:** `revoke`, with the ids of the duplicates revoked with it and whether a reason was given, never what it says.

### Reports

- **Code:** `reports/`: `builders.py` (each report's key and rows), `services.py` (the export and its file) and the endpoints. The task is `export_certificate_report_task`, on the `bulk` queue.
- **A read and its export build the same rows.** The job checks the requester again when it runs, as bulk generation does (`job_requester.py`): account, module, key and record scope. A lost key fails the job; a narrower scope gives fewer rows.
- **Dates** include both days, in the school's time zone. The issuance register uses the issue date, the revocation log the revocation date, and template usage the day the document was made.
- **Class and section** are those of the student's enrolment in the certificate's own session, so a student who moved on is still found. Staff letters have neither, so these filters leave them out.
- **Days waiting** run from the submission to the school's current date, longest first.
- **Template usage counts every document made**, including drafts, cancelled ones and duplicates.
- **Never shown:** verification codes and merge values. Only the revocation log says who revoked a certificate, when and why; the issuance register shows the status alone. A person with no name on their account is left blank, never shown by email.
- **The file is private to the person who asked.** Its purpose, `certificates.report-export`, is refused by `/files/{id}`, because a file can hold revocation reasons. They need the report's key each time they download it. The file is not made again, so it keeps the rows they could read when it was made. It can be downloaded for 24 hours after the job finished (`DOWNLOAD_WINDOW`), then answers 404 like an unknown one.
- **A PDF holds at most 2,000 rows.** The job of a larger one fails, so the dashboard does not offer it. A cell that starts like a formula is written as text.
- **Audited:** `export`, with the job's id, also when a large read becomes a job.

### AI drafting (AI-CRT-02)

- **Code:** `ai.py` (prompt, checks and golden set), `prompts/template_draft_v1.txt` and `templates/draft_view.py`. The gateway key and the flag are both `ai.certificate-template-draft`. The flag is off by default, and `module.certificates` must be on too.
- **Nothing is saved or activated.** The reply is `body_html` and the `merge_fields` it uses, in the shape a save takes. A person reviews, saves and activates it.
- **The prompt holds** the category, the subject, the language, the user's instructions, and the keys and labels of the merge fields that fit the subject. No student, staff or school record is read, and the catalogue's sample values are left out.
- **The instructions are untrusted.** They sit in their own fence, with angle brackets and double braces neutralised. They are sent as typed, so a name the user writes there reaches the provider; the field's help text says to leave names out.
- **A draft passes the checks of a save** (`templates/body.py`, used by both): cleaning, nesting, style sizes and merge fields. An answer that fails, is not HTML or is cut off is a 503 `ai_unavailable`, which the user can retry. No part of it is returned.
- **Only record fields are offered,** never `manual.*`, because a manual field is declared by the template. The model leaves a blank line for a detail with no field.
- **A category that does not fit the subject** is a 422 on `subject_type`, before the provider is called.
- **Language:** the one asked for, or the school's when blank.
- **Not evaluated yet.** The golden set (`tests/evals/template_draft_golden.json`) has never been run, because the `ai-evals` environment has no provider key, and there is no baseline. Run the `ai-evals` workflow by hand with `feature=ai.certificate-template-draft` before any school gets the flag.
- **Audited:** `draft-with-ai`, with the category, the subject and the `ai_requests` id, never the instructions or the wording. It has no resource id, because no template exists yet. A refused draft has only its `ai_requests` row.

### The public check

- **Code:** `public/`. The decisions are in [ADR-0050](../decisions/0050-public-certificate-check.md).
- **The QR link's page** is `/verify` on the app's own host (`apps/dashboard/src/features/verify/`). It needs no school host, no session and no token, and never redirects, signed in or not. It checks the code in the link at once. A reader can also type the code or paste the whole link, and a typed code is never put in the address. Changing the field, or submitting it blank, clears the last result and the link's code, so one certificate's answer never stands beside another's code.
- **It says one of six things in words**, with an icon and a colour that only repeat them: valid, expired, revoked, not found, too many checks, or not available. The last two say that they are no verdict on the certificate and offer "Try again"; the page never repeats a check by itself. Only the server's 404 is "not found": a network failure, a 5xx and any other answer are "not available". A screen reader hears the result as it arrives.
- **It shows the endpoint's five facts and nothing else**, in English or Urdu, chosen on the page.
- **The code stays out of referrers and search engines:** the app sends `Referrer-Policy: no-referrer` for the page, which is `noindex` and has no analytics. The check's request carries no cookie and no token. **Not yet true in production:** CloudFront replaces the referrer policy, and drops the cookie the language switch needs. Both are launch blockers in [`deferred-work.md`](../deferred-work.md).
- **Status:** revoked comes before expired, and expired before valid.
- **It answers for a suspended school and with the module off**, because the paper outlives both. A browser holding a Django session for a suspended school's user is still refused (ADR-0050, decision 7).
- **Logs:** request lines in the API's logs have no query string (`core/api/logging.py` and the gunicorn format in `apps/api/Dockerfile`). Gunicorn's error log still writes the full URL when a worker times out, and the WAF's request samples hold it too.
