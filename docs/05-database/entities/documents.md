# Entities: Certificates & Documents

> **Agent Context** — Load this block first.
> **Summary:** Column-level specs for the document engine: versioned merge-field templates, every rendered document (with workflow status and merge-data snapshot), the approval steps of each document, the immutable certificate issuance registry (serial numbers, public verification codes, revocation), and the platform table that finds a certificate from its verification code. Birthday cards are deferred, so there is no `birthday_card` category yet. Owned by [`certificates-documents.md`](../../03-modules/certificates-documents.md).
> **Co-load with:** `../../03-modules/certificates-documents.md` · `tenancy.md` (for `files`) · `people.md` (for `students`, `staff`)

**Conventions:** every table here is tenant-owned and implicitly has `id UUID PK`, `tenant_id FK`, `created_at`/`updated_at`, `created_by`/`updated_by`, `deleted_at` (soft delete) — exceptions only are stated. Optional text columns are `''` when unset, never null. Rendered PDFs live in object storage via `files` ([`tenancy.md`](tenancy.md)); report cards, admit cards, and fee receipts are owned by their own modules, not here.

---

### document_templates
Versioned, tenant-scoped merge-field template for a certificate or letter category.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| name | varchar(150) | no | — | Display name |
| code | varchar(60) | no | — | Stable key across versions (e.g. `bonafide`) |
| category | varchar(40) | no | — | Enum: `bonafide` `transfer_certificate` `character_certificate` `staff_experience_letter` `staff_appointment_letter` `staff_noc` `custom` |
| subject_type | varchar(20) | no | — | Enum: `student` `staff` `other` — drives the merge-field catalog |
| body_html | text | no | — | HTML with `{{merge.field}}` placeholders, cleaned on write ([ADR-0049](../../decisions/0049-school-written-templates-are-untrusted-html.md)); rendered by WeasyPrint |
| merge_fields | jsonb | no | `'[]'` | Declared placeholders: `{key, label, source(record|manual), required, requester_may_fill}`; `source` follows from the key, and a manual key is `manual.<slug>` |
| paper_size | varchar(10) | no | `'A4'` | Enum: `A4` `Letter` |
| orientation | varchar(10) | no | `'portrait'` | Enum: `portrait` `landscape` |
| header_config | jsonb | no | `'{}'` | `{show_logo, show_school_name, title, subtitle, align(start|center|end)}`; the logo itself is the tenant's |
| signatory_config | jsonb | no | `'[]'` | Signature blocks: `{title, name_source(approver|fixed), name, signature_file_id}`, up to 4; name and signature for `fixed` only |
| locale | varchar(10) | no | `''` | Per-locale template variants; blank = tenant default |
| version | integer | no | `1` | A draft is edited in place; any other version is changed through a new one. Issued docs pin their version |
| status | varchar(20) | no | `'draft'` | Enum: `draft` `active` `superseded` `deactivated`; only `active` can generate |
| requires_approval | boolean | no | `true` | False issues without approval; allowed for `bonafide` only (service rule) |
| approval_chain | jsonb | yes | — | `[{kind, role_id?}]` (ADR-0047); null = `tenant_settings.certificates.default_approval_chain` |
| one_per_session | boolean | no | `false` | One active certificate per student, type and session, or per student, template code and session for `custom`; student templates only, and always true for `transfer_certificate` (service rules) |
| requestable_in_portal | boolean | no | `false` | Students and guardians may request it |
| serial_format | varchar(60) | no | `''` | Tokens `{session}`, `{year}`, `{seq}` (required), e.g. `BON/{session}/{seq:05d}`; blank = the default format. Padding is at most 12 digits, and the longest expected serial must fit `issued_certificates.serial_number` |

Indexes: unique(tenant_id, code, locale, version) where not deleted (`document_templates_unique_version`); unique(tenant_id, code, locale) where `status = 'active'` and not deleted (`document_templates_one_active`); (tenant_id, category, status).
Relationships: 1:N `generated_documents`. A new version is a new draft row (same `code` and `locale`, incremented `version`); activating it flips the active row to `superseded`. Deactivating keeps the row: `deleted_at` is not used.

### generated_documents
Every rendered document instance with its workflow status and reproducibility snapshot.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| document_template_id | uuid | no | — | FK → document_templates (specific version row) |
| subject_type | varchar(20) | no | — | Enum: `student` `staff` `other` (mirrors template) |
| student_id | uuid | yes | — | FK → students ([`people.md`](people.md)); required when subject_type = `student` |
| staff_id | uuid | yes | — | FK → staff; required when subject_type = `staff` |
| merge_data | jsonb | no | `'{}'` | Resolved merge values snapshot — re-render reproducible even after source records change |
| purpose | varchar(300) | no | `''` | Free-text purpose (e.g. "visa application"), printed if the template uses it |
| status | varchar(30) | no | `'draft'` | Enum: `draft` `pending_approval` `approved` `rejected` `cancelled` `issued` |
| requested_in_portal | boolean | no | `false` | A student or guardian (`created_by`) asked for it through the portal |
| preparer_ids | uuid[] | no | `'{}'` | users(id) of everyone who created or edited it, append-only; none of them may approve it (segregation of duties) |
| approved_by | uuid | yes | — | users(id) of the final approver; never in `preparer_ids` |
| approved_at | timestamptz | yes | — | |
| rejection_reason | text | no | `''` | Required when status = `rejected` |
| cancel_reason | text | no | `''` | Required when a submitted document is cancelled, and when staff cancel a portal request they did not make; the requester sees it |
| file_id | uuid | yes | — | FK → files; frozen PDF; null until the render after issue stores it, never changed after that |
| batch_job_id | uuid | yes | — | FK → background_jobs for bulk generation; set null if the job row is removed |

Check: `generated_documents_subject_matches` — `student` has a student and no staff, `staff` has staff and no student, `other` has neither.

Unique: `generated_documents_one_open_request` — (tenant_id, student_id, document_template_id) where `requested_in_portal`, status is `draft`, `pending_approval` or `approved`, and the row is not deleted. The service also refuses a request while one is open for another version or language of the same template `code`.

Unique: `generated_documents_one_per_batch_student` — (tenant_id, batch_job_id, student_id) where both are set; `generated_documents_one_per_batch_staff` — the same with staff_id. A bulk job that runs again makes no second document. Documents whose job was removed never clash.

Indexes: (tenant_id, status); (tenant_id, student_id); (tenant_id, staff_id); (document_template_id).
Relationships: N:1 `document_templates`, `students`, `staff`, `files`, `background_jobs`; 1:N `certificate_approvals`; 1:1 optional `issued_certificates`.
Record scope: `own` and `assigned` go through the student, so they never match a staff row. `campus` is the student's or the staff member's campus; an `other` document has no campus and is visible to school-wide roles only.

### certificate_approvals
One step of a document's approval chain ([ADR-0047](../../decisions/0047-shared-approval-chains-and-number-patterns.md)). Every step is created when the document is submitted.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| generated_document_id | uuid | no | — | FK → generated_documents |
| level | smallint | no | — | 1-based step order |
| step_kind | varchar(20) | no | — | Enum: `reports_to` `role` `any`, copied from the chain |
| assignee_role_id | uuid | yes | — | roles(id) for a `role` step |
| assignee_user_id | uuid | yes | — | users(id); filled when the step becomes current, changed by a reassignment |
| approver_id | uuid | yes | — | users(id); set on decision, never a preparer |
| decision | varchar(20) | no | `'pending'` | Enum: `pending` `approved` `rejected` `skipped` |
| decided_at | timestamptz | yes | — | |
| note | varchar(500) | no | `''` | |

Indexes: unique(tenant_id, generated_document_id, level) (`certificate_approvals_unique_level`); (tenant_id, approver_id, decision); (tenant_id, assignee_user_id, decision).
Relationships: N:1 `generated_documents`.

### issued_certificates
The immutable issuance registry: serial number, public verification code, revocation state. **Exceptions:** rows are never soft-deleted (`deleted_at` unused — registry is permanent); post-issuance updates limited to revocation fields, enforced in the service layer and audited.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| generated_document_id | uuid | no | — | FK → generated_documents, unique (1:1) |
| certificate_type | varchar(40) | no | — | Copied from template category at issuance (survives template changes) |
| template_code | varchar(60) | no | — | Copied from template `code` at issuance; tells custom certificates apart |
| student_id | uuid | yes | — | FK → students; denormalized for registry queries |
| staff_id | uuid | yes | — | FK → staff |
| academic_session_id | uuid | yes | — | FK → academic_sessions; the session it was issued in |
| one_per_session | boolean | no | `false` | Copied from the template at issuance |
| serial_number | varchar(60) | no | — | Unique per tenant; gapless per sequence, formatted per `serial_format` |
| verification_code | varchar(43) | no | — | Globally unique, ≥128-bit random, base64url; drives the public verify page ([ADR-0050](../../decisions/0050-public-certificate-check.md)) |
| holder_name | varchar(200) | no | — | Name as printed — snapshot for verification display (minimal PII) |
| issued_at | timestamptz | no | — | `created_by` = issuing user |
| approved_by | uuid | yes | — | users(id), copied from the generated document at issuance; null when `auto_approved` |
| auto_approved | boolean | no | `false` | Issued from a template that needs no approval |
| expires_at | timestamptz | yes | — | For time-limited certificates (e.g. bonafide validity); a duplicate copies the original's |
| is_duplicate | boolean | no | `false` | Marked duplicate copy; `original_certificate_id` set, always to an original |
| original_certificate_id | uuid | yes | — | FK → issued_certificates (self) for duplicates |
| status | varchar(20) | no | `'issued'` | Enum: `issued` `revoked` |
| revoked_at | timestamptz | yes | — | |
| revoked_by | uuid | yes | — | FK → users |
| revoke_reason | text | no | `''` | Required when status = `revoked`; shown only with `certificates.revocation.view` |

Checks: `issued_certificates_approver_or_auto` — either `approved_by` is set or `auto_approved` is true, never both.
Indexes: unique(tenant_id, serial_number) (`issued_certificates_unique_serial`); unique(verification_code) [global]; unique(generated_document_id); unique(id, tenant_id) (`issued_certificates_id_tenant_uniq`, the target of the verification route's key); unique(tenant_id, student_id, certificate_type, academic_session_id) nulls not distinct where `one_per_session`, `student_id` is set, `status = 'issued'`, not `is_duplicate`, and the type is not `custom` (`issued_certificates_one_active`); unique(tenant_id, student_id, template_code, academic_session_id) nulls not distinct on the same conditions where the type is `custom` (`issued_certificates_one_active_custom`); (tenant_id, certificate_type, issued_at); (tenant_id, student_id).
Relationships: 1:1 `generated_documents`; N:1 `students`, `staff`, `users` (approver, revoker); self-FK for duplicate copies; 1:1 `certificate_verification_routes`.

### certificate_verification_routes
Verification code → tenant and certificate. **Exceptions:** platform scope, so it has no RLS policy, no `created_by`/`updated_by` and no `deleted_at`. The public page has only a code and no tenant to bind, and `issued_certificates` returns no rows without one; the page finds the tenant here, binds it, then reads the certificate under RLS. `custom_domain_routes` ([`tenancy.md`](tenancy.md)) solves the same problem the same way.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| code | varchar(43) | no | — | Unique; the certificate's `verification_code` |
| tenant_id | uuid | no | — | FK → tenants, cascade |
| certificate_id | uuid | no | — | FK → issued_certificates, unique (1:1), cascade |

Indexes: unique(code); unique(certificate_id).
Constraint: `certificate_routes_certificate_tenant_fk` — (certificate_id, tenant_id) → issued_certificates (id, tenant_id), deferred, so the database refuses a route whose tenant is not its certificate's.

---

## Relationship overview

- `document_templates` 1:N `generated_documents` 1:1 `issued_certificates` — draft → approval (`certificate_approvals`) → registry.
- Subjects resolve to `students` / `staff` ([`people.md`](people.md)); rendered PDFs to `files` ([`tenancy.md`](tenancy.md)).
- The public verification endpoint finds the tenant in `certificate_verification_routes`, then reads only `issued_certificates` and the school's name (type, holder name, issue date, status, school) — never the underlying PDF or full profile.
- One active (non-revoked) certificate per (tenant, student, certificate_type, session) for templates marked `one_per_session` (module doc §11) is a partial unique index. `custom` certificates use (tenant, student, template_code, session) in a second one: two custom templates are two certificates, while versions and languages of one code are the same certificate. Flagged duplicates are outside both, and two certificates with no session count as the same session.
