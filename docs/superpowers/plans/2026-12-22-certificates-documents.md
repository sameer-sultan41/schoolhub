# Certificates & Documents: Implementation Plan

> **For agentic workers:**
> - REQUIRED SUB-SKILL: superpowers:subagent-driven-development (or superpowers:executing-plans). Steps use `- [ ]`.
> - Per task: one implementer pass. Per PR: one `change-reviewer` pass with this plan, and one fix pass.
> - **Never run tests, lint, typecheck or `manage.py` checks locally** (ADR-0007). Push, then read `gh pr checks <n> --watch` / `gh run view <id> --log-failed`. "Read CI" below means that.
> - Generators must run whenever the contract changes (L2): `apps/api/scripts/generate-openapi.sh`, then `pnpm --filter @schoolhub/api-client generate`, committed with the backend change. Never hand-merge their output.
> - Every subagent brief carries the L11 overrides and `docs/07-quality/agent-lessons.md` §2: no local checks; stage only your own files, by path; never touch `.env*`; no AI attribution; never `--no-verify`; `fix` commits carry `Root cause:`.
> - Skills: `schoolhub-backend-module` + `schoolhub-testing` + `django-celery` (API); `schoolhub-api-services` + `schoolhub-dashboard-screen` (dashboard). Library APIs come from Context7.

**Work tier:** 2

## Context

SchoolHub has no way to issue official documents: bonafide, transfer and character certificates, or staff letters. `docs/project-status.md` lists the module as "Not started". This plan builds it end to end, in nine stacked PRs, backend before dashboard.

**Goal:**
- A school writes versioned templates and generates documents from live student and staff records, singly or in bulk.
- Each document passes a configurable 1–5 step approval chain, and nobody approves a document they prepared or are the subject of.
- An issued certificate has a gapless serial, a QR code and a PDF that never changes. Anyone can verify it on a public page, and it can be revoked or reissued as a marked duplicate.
- Students and guardians request and download their own certificates in the portal.

**Architecture:**
- New app `apps/api/apps/certificates_documents` (ADR-0010 layout), prefix `certificates`, flag `module.certificates`, default off.
- The generic half of HR leave's approval chain moves to `core/approvals/`. Certificates keep their own `certificate_approvals` table and engine.
- Template HTML is untrusted input: sanitised on save, merge values escaped, and the PDF renderer may load only `data:` URIs.
- Issuing commits the registry row, serial and code first. A Celery task then renders the PDF from the frozen snapshot.
- The public page is `/verify` in the dashboard app on the bare app host, so one URL serves every school for good.

**Tech stack:** as pinned in `docs/02-architecture/tech-stack.md` §8, plus one new runtime dependency, `nh3` (HTML sanitiser).

**Spec:** `docs/03-modules/certificates-documents.md`; `docs/05-database/entities/documents.md`; `entities/tenancy.md`; BR-05 in `docs/00-overview/requirements.md`; `docs/02-architecture/{auth-and-rbac,multi-tenancy,notifications}.md`; `docs/04-ai/{ai-features,ai-governance}.md`.

**Start gate:** the user lifted it on 2026-12-22. The stack is built on `feat/hr-dashboard-reports` (#228), which holds the whole HR stack, because Task A1 moves code that stack adds. PR A targets that branch and cannot merge before it. When HR review fixes land, or HR reaches `main`, rebase and regenerate the contract; once HR is on `main`, retarget PR A to `main`.

**Workspace:** worktree `../schoolhub-certificates`, branched from `origin/feat/hr-dashboard-reports`. No other checkout is touched. Until HR is on `main`, "rebase on `origin/main`" below means that branch.

**Reserved numbers:** ADR-0047, 0049 and 0050. Main ends at 0040, admissions holds 0041–0043, HR 0044, library 0045, inventory 0046 and 0048. On a clash, the PR opened second renumbers.

## Decisions

Decisions 1–4 are the user's (2026-12-22). The rest are this plan's.

**Additions the spec does not ask for.** Approving this plan accepts them; strike any you don't want:
1. Six built-in starter templates (decision 25).
2. Manual fields that the school lets the requester fill in on a portal request (task A3, B2).
3. The school's name on the public verify answer (decision 17).
4. Transfer certificates for graduates, not only for withdrawn or transferred students (decision 12).
5. Two new permission keys: `certificates.document.reassign` (decision 7) and `certificates.revocation.view` (decision 20).

| # | Topic | Decision |
| - | ----- | -------- |
| 1 | Verify page | Dashboard app, public `/verify?code=…` on `app.<PLATFORM_DOMAIN>`. No website PR. |
| 2 | Approval | Multi-step chains as in HR leave: 1–5 ordered steps per template. |
| 3 | AI | AI-CRT-02 only: it drafts template wording that a person must save and activate. AI-CRT-01 and 03 wait until the gateway accepts files. |
| 4 | Birthday cards | Deferred. The `birthday_card` category is not added to the enum yet. |
| 5 | Chain storage | `document_templates.approval_chain` JSONB; NULL → `tenant_settings.certificates.default_approval_chain` → `[{"kind":"any"}]`. Step definitions are copied at submission, and people are resolved when a step becomes current. `reports_to` is valid only on staff-subject templates and never in the tenant default. |
| 6 | Who may not approve | `generated_documents.preparer_ids` (UUID array, append-only) records everyone who created, edited or submitted. They and the subject's own user are refused at every step (L25, L57, L62). One person decides at most one step. |
| 7 | Nobody eligible | A step nobody can decide is `skipped`. If no step has an eligible person, submission is refused with a 422 naming the problem, so a document never waits for nobody. A step stranded later is cleared by `:reassign` (new key `certificates.document.reassign`, `school_admin`), which picks from `GET /generated-documents/{id}/eligible-approvers`. When that list is empty, `:cancel` ends the document. No admin override: `school_admin` already holds the approve key. |
| 8 | Auto-approval | `requires_approval=false` is accepted for `bonafide` only (constant `AUTO_APPROVABLE_CATEGORIES`). `issued_certificates.approved_by` becomes nullable with `auto_approved`; a check constraint requires one or the other. |
| 9 | Statuses | Add `cancelled`, reachable from `draft`, `pending_approval` and `approved`; a reason is required once submitted, and it is audited. Drop `delivered`, which nothing would set. `rejected` is final; a new document replaces it. |
| 10 | Snapshot | Record fields resolve at draft, resolve again at submit, then freeze. Approvers see exactly what prints, except the serial, QR and `document.date`. That date is the certificate's own issue date, filled at render from `IssueStamp`, so print and `/verify` always agree; previews show today's date. Eligibility rules (decision 12) run at draft, submit **and** issue (L49). |
| 11 | Issue | One transaction: lock the document row, recheck, allocate serial, create registry and route rows. On commit, a task renders and stores the PDF and sends `certificates.issued`. A stored PDF is never overwritten. `:render` retries a failed render. |
| 12 | Transfer certificate | The latest enrolment must be `withdrawn`, `transferred_out` or `graduated` with no active one, and there must be no dues when `tc_requires_clear_dues` (default true) and the fees module is on. The spec omits graduates; they need leaving certificates too. Dues mean the unpaid balance of every issued invoice, due or not, excluding drafts. |
| 13 | One active certificate | Template flag `one_per_session` (student templates only; forced on for `transfer_certificate`) is copied to the registry row, which also gains `academic_session_id` and `template_code`. A partial unique constraint on (tenant, student, certificate_type, academic_session), with `nulls_distinct=False`, covers rows where `one_per_session` is true, `student` is not null, status is issued and the row is not a duplicate. It leaves out `custom` certificates, which have a second constraint, `issued_certificates_one_active_custom`, on (tenant, student, template_code, academic_session) with the same conditions: two custom codes are two certificates, while versions and languages of one code are the same one (amended after the review of PR A; the user approved it on 2026-12-22). Without those conditions, two staff letters or two bonafides would clash. `expires_at` is refused on a `one_per_session` certificate, so an expired one never blocks its replacement. |
| 14 | Duplicates | `:issue-duplicate` creates a new document and registry row from the original's snapshot and template version, with its own serial, code and issue date, marked "DUPLICATE", with a footer naming the original's serial and issue date. Refused on a revoked original. Revoking an original revokes its duplicates in the same transaction. Both actions lock the original row first, so a duplicate cannot slip in during a revocation. |
| 15 | Serials | Pattern tokens `{session}`, `{year}`, `{seq}`; default `{PREFIX}/{session}/{seq:05d}` by category. Four copies of the pattern code exist (student, staff, fees, notices), so it moves to `core/tenancy/number_patterns.py` and all four switch to it. Each keeps its public functions, scope, default pattern, error key and exact series strings, so existing counters continue. |
| 16 | Verification lookup | 256-bit random code (`secrets.token_urlsafe(32)`, 43 characters). A platform table without RLS, `certificate_verification_routes` (code → tenant, certificate), follows `CustomDomainRoute`, including its composite foreign key. |
| 17 | Verification answer | Type, holder name, issue date, status (`valid`, `expired`, `revoked`) and **school name**. The spec omits the school, but an outside reader cannot judge the certificate without it. Works when the school is suspended or the module is off, because printed certificates outlive both. |
| 18 | Portal access | A separate resource `/my-certificates` under the existing `certificates.certificate.request` key (scope `own`): request, list, cancel, download. No new key; staff endpoints keep `DenyRestrictedPrincipals`. Each person sees their own requests plus every issued certificate of the student. |
| 19 | Approver access | `/certificate-approvals` (list, detail, preview) runs under the approve key, so an approver without `.document.view` can still work, and no `AnyOf` lists a `.view` key (L127). |
| 20 | Key gaps in §4 | `it_admin` gains `certificates.template.view` (it already holds create and update). §13 gives `school_owner` the revocation log only, but §4 has one export key that would open all four reports. So the revocation log gets its own key, `certificates.revocation.view` (`school_owner`, `principal`, `school_admin`), and `school_owner` gets nothing else. |
| 21 | Bulk | `POST /generated-documents:bulk-generate` returns 202 and a job. The spec overloads `POST /generated-documents` with two response shapes. `:bulk-submit`, `:bulk-approve` and `:bulk-issue` take up to 100 ids and return a result per row. |
| 22 | Template versions | PATCH edits drafts only. `:new-version` copies a template into a draft; `:activate` supersedes the old version in the same transaction. The unique key gains `locale`: (tenant, code, locale, version), and one `active` per (tenant, code, locale). |
| 23 | Examinations | Nothing in v1 reads from it. Spec §18 marks the link as outbound only, and report and admit cards stay there. Grades or conduct on a character certificate are manual fields. If results are wanted later, `visible_results` (published, not `withheld`) is the read. |
| 24 | Notifications | Dotted codes per `docs/AGENTS.md`: `certificates.request-received` (new, to the office), `.request-submitted`, `.issued`, `.rejected`, `.revoked`. Category `general`, so no enum migration. SMS is recorded as skipped, as the platform does today. |
| 25 | Starter templates | Six built-in bodies in code. Without them a new school's first screen is an empty HTML box, and `packages/ui` has no rich-text editor. |

## Alternatives considered (why not)

- **Import HR's chain code from `hr_leave`.** Certificates would then need the HR module to exist, and ADR-0013 allows only `models` and `services` across apps.
- **Copy the chain code.** Two validators for one JSON shape would drift, and the dashboard editor needs a single shape.
- **One shared approvals table for leave and certificates.** It needs a generic foreign key, which loses database-enforced links, and a data migration of `leave_approvals`.
- **One approval step.** Simpler, and offered; the user chose chains.
- **Django templates for the body.** School-written template code can reach object attributes and settings (server-side template injection). The placeholder approach in `core/notifications/templates.py` already avoids this.
- **Escape everything instead of sanitising.** Schools need tables and layout in the body.
- **Render inside the issue request.** The serial counter's row lock would be held for the whole render, so all issuing in a school would queue behind it, and a render failure would block issuing.
- **Allocate the serial in the render task.** A failed render would leave an issued certificate with no number.
- **`SECURITY DEFINER` function for the code lookup.** The repo has none, and the route-table pattern is already reviewed and tested.
- **Verify page on the school's website or subdomain.** An unpublished site or changed slug would break the QR codes on printed paper.
- **Signed codes with no lookup table.** They cannot show revocation.
- **An advisory lock for one-active-certificate.** The partial unique constraint is stronger, and it avoids the lock number HR and admissions both claim (4).

ADRs added: **0047** shared approval chains in `core/approvals` (PR A), **0049** school-written templates are untrusted HTML (PR A), **0050** public certificate verification and permanent URLs (PR D).

## Global Constraints

- Permission keys exactly as §4, plus the two new keys and the grant in decisions 7 and 20, mapped as in "Endpoint keys" below. Every write is in `required_permission_map`. `STAFF_PERMISSIONS` and `FEATURE` are local to `certificates_documents/views.py`.
- Every tenant table uses `rls_operations(...)`. Every route has an entry in `tests/test_cross_tenant.py` and returns 404 across tenants. A disabled module returns 403 `module_disabled`.
- Cross-app writes go through the owner's `services` (ADR-0013); `KNOWN_VIOLATIONS` does not grow.
- Domain refusals are raised in services as `DomainRuleViolation` (422), field-keyed (L90).
- Issued certificates are never deleted. Only the revocation fields change, plus `file_id` once.
- Files use `module_gated=True` purposes and are downloaded through the module's own `:download` routes (ADR-0021, L29).
- "Today" is `Tenant.local_date()`. No hardcoded thresholds, URLs or role checks by slug.
- Dashboard: five-file services, 400-line cap, strings in `en.json` and `ur.json`, tokens only, reload-safe URL state, usable at 390px.
- Shared files (contract, messages, menu, settings, status, deferred work) get additive edits only. Rebase on `origin/main` and regenerate before opening each PR.
- Docs change in the PR that changes behaviour. Every divergence in the table above is written into the module doc or entity doc by the PR that builds it.
- Commit and push only with the user's go-ahead. The agent stops at "PR open, CI green". PRs: assignee `@me`, labels `needs review` and `enhancement`, ELI5 section.

- Concurrency tests use `TransactionTestCase`, hold one side's transaction open, and bind both with `tenant_atomic` (L30, L68). A test that runs the two calls one after the other proves nothing.

### Endpoint keys

`test_default_role_keys` (A2) also asserts that every default role holding an action key holds the read key its screen needs (L44, L55).

| Key (`certificates.` unless shown) | Endpoints |
| --- | --- |
| `template.view` | read `/document-templates`, `:preview`, `/certificate-merge-fields`, `/document-template-starters` |
| `template.create` | create, `:draft-with-ai` |
| `template.update` | PATCH, `:activate`, `:new-version` |
| `template.delete` | DELETE |
| `AnyOf(template.create, template.update, school.settings.update)` | `/document-templates/approver-roles` |
| `document.view` | read `/generated-documents` and `:preview`; read `/issued-certificates` and `:download`; the profile tabs |
| `document.generate` | create, PATCH, `:cancel`, `:submit-for-approval`, `:bulk-generate`, `:bulk-submit` |
| `document.reassign` | `:reassign`, `/{id}/eligible-approvers` |
| `certificate.approve` | `/certificate-approvals*`, `:approve`, `:reject`, `:bulk-approve`, pending-ageing report |
| `certificate.issue` | `:issue`, `:render`, `:issue-duplicate`, `:bulk-issue` |
| `certificate.revoke` | `:revoke` |
| `certificate.export` | issuance and template-usage reports |
| `revocation.view` | revocation report |
| `certificate.request` | `/my-certificates*` |
| `school.settings.view` / `.update` | `/certificate-settings` |

A report's `:export` uses the same key as the report.

## Review Focus

1. **HTML or CSS in a template or a student's name that reaches the network, the file system or the page layout.** Expected: stripped on save, escaped on merge, refused by the renderer. Tests: `test_script_style_and_remote_urls_are_stripped`, `test_placeholder_inside_an_attribute_is_refused` (A3), `test_render_pdf_refuses_file_and_http_urls` (A1), `test_merge_value_with_markup_prints_as_text` (B1).
2. **A preparer approving through a side route:** a second editor, the person who submitted a guardian's request, a staff member's own letter, or the only admin in a small school. Expected: refused, or the submission itself is refused with a reason. Tests: `test_every_past_editor_is_refused`, `test_staff_subject_cannot_approve_own_letter`, `test_submission_with_no_eligible_approver_is_refused` (C1).
3. **Something changes between approval and issue:** the fee is re-raised, the student is readmitted, two people press Issue. Expected: a 422 naming the rule, one certificate, no serial gap. Tests: `test_dues_added_after_approval_block_issue`, `test_concurrent_issue_creates_one_certificate`, `test_failed_issue_burns_no_serial` (D1).
4. **A revoked certificate whose duplicate still verifies, or revocation during rendering.** Expected: all copies show revoked. The PDF is still stored for the record, and "issued" is not sent. Tests: `test_revoking_original_revokes_duplicates` (D3), `test_revoke_during_render_sends_no_issued_notice` (D2).
5. **A guardian seeing too much:** another child, a staff-only draft, a revoked PDF, or a link after portal access ends. Expected: 404. Tests: `test_guardian_cannot_see_staff_draft`, `test_guardian_without_portal_access_gets_404` (B2), `test_portal_cannot_download_revoked` (D2).

---

## PR A: `feat/certificates-foundation` (backend)

### Task A1: Shared core pieces

**Files:**
- Create `apps/api/core/approvals/{__init__,chain,approvers}.py` + tests; `core/tenancy/number_patterns.py` + test
- Modify HR: `apps/hr_leave/{leave_policies/chain,leave_requests/eligibility,settings/services}.py`
- Modify numbering: `apps/fees_finance/numbering.py`, `apps/staff_management/staff/services/numbering.py`, `apps/communication/notices/numbering.py`, the admission-number code in `apps/student_management/services.py`, and `apps/library/numbering.py` and `apps/inventory_assets/numbering.py` (each only if already on `main`)
- Modify core and config: `core/documents/pdf.py`, `core/tenancy/urls.py`; in `config/settings/base.py`, the enum override `LeaveApprovalStepKindEnum` becomes `ApprovalStepKindEnum` → `core.approvals.chain.StepKind`; regenerate, and update its one dashboard use, `src/services/modules/leave-policies/leave-policies-type.ts`; ADR-0047

**Interfaces:**
- `core.approvals.chain`: `StepKind`, `STEP_KINDS`, `MIN_CHAIN_STEPS=1`, `MAX_CHAIN_STEPS=5`, `DEFAULT_CHAIN`, `assignable_roles()` (moved from HR), `validate_chain(raw: list[dict], *, allow_reports_to: bool = True) -> list[dict]`
- `core.approvals.approvers`: `Approver` (`user_id`, `approve_scopes`, `role_ids`, method `reaches_campus(campus_id) -> bool`, names as HR has them today), `approver_for(user_id, *, permission: str) -> Approver`
- HR keeps thin names so its callers and tests don't change: `eligibility.approver_for(user_id)` passes `APPROVE_KEY`; `settings/services.py` re-exports `StepKind`, `STEP_*` and the two limits; `leave_policies/chain.py` re-exports `validate_chain` and `assignable_roles` and keeps `effective_chain`
- `core.tenancy.number_patterns`: `assert_pattern_is_valid(pattern, *, field, tokens, require_seq: bool)`, `series_for(pattern, *, values)`, `allocate(*, tenant_id, scope, pattern, values: dict[str, str]) -> str`. Student and staff pass `require_seq=False` (they accept `"STATIC-PREFIX"` today); fees, notices and certificates pass `True`.
- `core.tenancy.urls.platform_app_url(path: str) -> str` → `<scheme>://app.<PLATFORM_DOMAIN>[:port]<path>`
- `render_pdf` keeps its signature and passes a WeasyPrint `URLFetcher(allowed_protocols=("data",))`

- [ ] **Step 1: Tell the hr-leave session** (SendMessage) which HR files this task edits.
- [ ] **Step 2: Failing tests.** `test_render_pdf_refuses_file_and_http_urls` (a real temp file and a local HTTP server; assert that neither is read and that a `data:` image renders. WeasyPrint swallows fetch errors, so "the PDF was produced" proves nothing), `test_reports_to_refused_when_not_allowed`, `test_two_patterns_differing_in_session_use_separate_counters`, `test_pattern_without_seq_is_refused_only_when_required`, `test_existing_counter_continues_after_the_move` (one per moved caller), `test_platform_app_url_ignores_request_host`.
- [ ] **Step 3: Implement as moves.** HR, fees, student, staff and notices behaviour is unchanged, and **their existing tests pass without edits**; that is the proof. (Reviewed: no existing `render_pdf` caller loads a remote image.)
- [ ] **Step 4: Commit** `refactor(core): share approval chains and number patterns, lock PDF fetching`, push, read CI.

### Task A2: App skeleton, tables, settings

**Files:** `apps/api/apps/certificates_documents/` (`apps`, `features`, `permissions`, `models`, `views`, `urls`, `migrations/0001_initial`, `settings/*`, `tests/{base,factories,test_cross_tenant}`); a `TenantSettings.certificates` migration in `core/tenancy`; `config/api_v1.py`; `MODULE_APPS`; `entities/{documents,tenancy}.md`; `erd-overview.md`.

**Interfaces:**
- Models: `DocumentTemplate`, `GeneratedDocument`, `CertificateApproval`, `IssuedCertificate`, `CertificateVerificationRoute`, with the entity doc's columns as changed by decisions 5–9, 13, 16 and 22. Templates also gain `requestable_in_portal` (default false).
- `CertificateApproval`: `generated_document`, `level`, `step_kind`, `assignee_role_id`, `assignee_user_id`, `approver_id`, `decision`, `decided_at`, `note`(500); unique (tenant, document, level).
- `GeneratedDocument` and `IssuedCertificate` define `filter_owned_by_user`, `filter_assigned_to_user` (both delegate to `Student`; `assigned` never matches staff documents) and `filter_by_campus`.
- `settings.services.certificate_settings() -> CertificateSettings` (`default_approval_chain`, `tc_requires_clear_dues`), read defensively as `hr_settings_from` does.
- `GET/PATCH /certificate-settings`: keys `school.settings.view` and `school.settings.update`; merges under `lock_settings_row`.

- [ ] **Step 1: Failing tests.** `test_default_role_keys` (`keys_for_role` for each §4 role, plus decision 20), `test_settings_patch_keeps_other_namespaces`, `test_default_chain_refuses_reports_to`, `test_malformed_stored_settings_fall_back_to_defaults`, `test_registry_requires_approver_or_auto_approved` (`IntegrityError`), `test_second_active_certificate_refused_even_with_null_session` (`IntegrityError`), `test_two_staff_may_hold_the_same_letter_type_in_one_session`, `test_student_may_hold_two_bonafides`, `test_route_tenant_must_match_certificate_tenant` (the key is deferred, so the test runs `SET CONSTRAINTS ALL IMMEDIATE` to raise `IntegrityError`), `test_class_teacher_scope_excludes_staff_documents`.
- [ ] **Step 2: Implement**, regenerate the contract, commit `feat(certificates): app skeleton, tables, keys and settings`, push, read CI.

### Task A3: Templates

**Files:** `certificates_documents/templates/{serializers,viewset,urls,filters,services,sanitise,starters}.py`, `merge/{catalog,placeholders}.py`, `rendering/{layout,images}.py`, tests; `pyproject.toml` and `uv.lock` (`nh3`); `apps/api/Dockerfile` and `api.yml` (font package); ADR-0049.

**Interfaces:**
- `merge.catalog.MERGE_FIELDS: dict[str, MergeField]`, `MergeField(key, label, subject_type, sample)`. Student keys: `student.{full_name, admission_no, date_of_birth, gender, father_name, mother_name, class_name, section_name, roll_no, admission_date, leaving_date}`. Staff keys: `staff.{full_name, employee_number, designation, department, joining_date, exit_date, employment_type}`. Shared keys: `session.name`, `campus.name`, `tenant.name`, `document.{date, purpose}`. Medical, religion and national-id fields are excluded.
- Manual fields: `manual.<slug>` with `{label, required, requester_may_fill}`.
- `sanitise.clean_body(html: str) -> str`: a module-level `nh3.Cleaner` with text, table and layout tags, `class`, `colspan`, `rowspan` and `style`; no `img`, `style`, `script` or `a` tags; no URL schemes. Allowed CSS properties: `text-align`, `font-family`, `font-size`, `font-style`, `font-weight`, `text-decoration`, `line-height`, `letter-spacing`, `padding*`, `width`, `border*` (except `border-image*`), `border-collapse`, `vertical-align`, `color`. nh3 filters by property name, not value, so anything that can load a URL or move content over the footer (`background*`, `position`, `transform`, `margin*`, `content`, `z-index`) stays off the list.
- `placeholders.assert_body_is_valid(body, merge_fields, subject_type)`: 422 with `meta.undeclared_variables`; refuses a placeholder inside a tag.
- `rendering.layout.document_html(*, template, merge_data, mode: Literal["sample","draft","issued","duplicate"], issue: IssueStamp | None) -> str`: header, body, signatory, and a footer with serial and QR. Every value is escaped; images are `data:` URIs; `draft` and `duplicate` print their word across the page; `dir` follows the locale.
- Endpoints: CRUD on `/document-templates`; `:preview` (PDF with sample data), `:activate`, `:new-version`; DELETE deactivates; `GET /certificate-merge-fields`; `GET /document-template-starters`; `GET /document-templates/approver-roles` (from `assignable_roles()`, because HR's own list is closed when the HR module is off).

- [ ] **Step 1: Failing tests.** `test_approver_roles_opens_with_each_key_alone_and_with_hr_off`, `test_one_per_session_refused_on_staff_template`, `test_position_and_background_css_are_stripped`, `test_script_style_and_remote_urls_are_stripped`, `test_placeholder_inside_an_attribute_is_refused`, `test_undeclared_placeholder_is_422_with_names`, `test_staff_field_on_student_template_is_refused`, `test_active_template_cannot_be_edited`, `test_activate_supersedes_previous_version_of_same_locale_only`, `test_concurrent_activation_leaves_one_active`, `test_auto_approval_refused_for_transfer_certificate`, `test_transfer_template_forces_one_per_session`, `test_it_admin_can_list_but_not_delete`, `test_every_starter_passes_validation`, `test_urdu_preview_embeds_an_arabic_font`.
- [ ] **Step 2: Implement.** Check the font package name and its Urdu coverage in the Debian index before choosing it; add it to both the Dockerfile and the CI job.
- [ ] **Step 3: Regenerate, update docs (§4–6, §11, §16, §20 new "As built"), commit** `feat(certificates): versioned templates with sanitised HTML`, push, read CI, open PR A.

## PR B: `feat/certificates-generation` (backend)

### Task B1: Drafts and merge resolution

**Files:** `certificates_documents/documents/{serializers,viewset,urls,filters,services,rules}.py`, `merge/resolve.py`, tests; `apps/fees_finance/services.py` + test.

**Interfaces:**
- `fees_finance.services.student_dues(*, student_id) -> Decimal` (decision 12): sums `balance_due` over the existing `outstanding_invoices(queryset)`, minus drafts
- `merge.resolve.resolve(*, template, subject, manual) -> dict[str, str]`: never contains `document.date` (decision 10); raises a field-keyed 422 naming every unresolved required field. Parents come from live guardian links by relationship; class and session from the active enrolment, else the latest one; the leaving date from the enrolment end date, else the transfer's effective date.
- `rules.assert_subject_eligible(template, subject)`: decision 12, plus, for `one_per_session` templates only, an existing active certificate of the same type and session (for `custom`, of the same `template_code` and session), which points the user to `:issue-duplicate`
- `documents.services`: `create_draft(...)`, `update_draft(...)` (both append to `preparer_ids`), `cancel(document, *, actor_id, reason)`
- Endpoints: `GET/POST /generated-documents`, `GET/PATCH /{id}`, `GET /{id}:preview` (PDF, "DRAFT"), `:cancel` (key `certificates.document.generate`)

- [ ] **Step 1: Failing tests.** `test_merge_value_with_markup_prints_as_text`, `test_missing_required_fields_are_all_named`, `test_only_active_template_generates`, `test_transfer_certificate_refused_with_dues`, `test_dues_check_skipped_when_setting_or_fees_module_off`, `test_draft_invoices_are_not_dues`, `test_graduate_may_get_transfer_certificate`, `test_class_teacher_cannot_generate_outside_own_section` (404), `test_guardian_link_removed_drops_father_name`, `test_list_query_count_is_constant`.
- [ ] **Step 2: Implement**, regenerate, commit `feat(certificates): generate document drafts from live records`, push, read CI.

### Task B2: Portal requests

**Files:** `certificates_documents/my_certificates/{serializers,viewset,urls,services}.py`, `notifications.py`, tests.

**Interfaces:**
- `GET /my-certificates` (filter `student`), `GET /{id}`, `POST` (`student_id`, `template_id`, `purpose`, requester-fillable `manual`), `:cancel` (own draft only); `GET /my-certificates:options?student=` lists active templates with `requestable_in_portal`
- The portal serializer omits merge data, preparers and approver names. It returns the rejection reason.
- One open request per (student, template) from the portal, enforced by a partial unique constraint
- A request notifies holders of `certificates.document.generate` whose scope reaches the student

- [ ] **Step 1: Failing tests.** `test_guardian_cannot_see_staff_draft`, `test_guardian_without_portal_access_gets_404`, `test_guardian_requesting_for_another_child_gets_404`, `test_non_requestable_template_is_refused`, `test_requester_cannot_fill_office_only_field`, `test_second_open_request_is_refused`, `test_office_notified_only_within_campus`, `test_works_with_bearer_token_only` (L63), `test_staff_user_without_key_gets_403`.
- [ ] **Step 2: Implement**, regenerate, update §8, §12 and §16, commit `feat(certificates): portal certificate requests`, push, read CI, open PR B.

## PR C: `feat/certificates-approvals` (backend)

### Task C1: Chain engine and decisions

**Files:** `certificates_documents/approvals/{serializers,viewset,urls,services,eligibility,steps}.py`, tests; actions on `documents/viewset.py`.

**Interfaces:**
- `services.submit(document, *, actor_id)`: locks the row, resolves again, freezes, copies the effective chain, enters the first step or auto-approves
- `services.decide(document, *, actor_id, level, approve: bool, note)`; `services.reassign(document, *, level, assignee_user_id, actor_id, reason)`. `level` is the step the user saw; another step is a 409 (ADR-0051, added 2026-12-25)
- `eligibility.step_refusal(step, document, user_id, *, approver=None) -> str | None`; `eligibility.decidable_documents(queryset, user_id)`; `steps.enter_step(step, document)` assigns or skips
- `POST /generated-documents/{id}:submit-for-approval`, `:approve`, `:reject` (reason required), `:reassign`; `GET /generated-documents/{id}/eligible-approvers`; `GET /certificate-approvals`, `/{id}`, `/{id}:preview`; `POST /generated-documents:bulk-approve`
- `:approve` and `:reject` look rows up in the union of what the user may view (`document.view` scope) and what they may decide. Outside it: 404. Inside it but not theirs to decide: 422 with `step_refusal`'s reason, as HR leave does, so a preparer learns why.

- [ ] **Step 1: Failing tests.** `test_visible_but_ineligible_is_422_with_reason`, `test_invisible_document_is_404_on_approve`, `test_pending_document_can_be_cancelled_when_no_approver_is_left`, `test_cancel_after_submit_requires_reason`, `test_eligible_approvers_omits_preparers_and_subject`, `test_every_past_editor_is_refused`, `test_staff_subject_cannot_approve_own_letter`, `test_submission_with_no_eligible_approver_is_refused`, `test_one_person_cannot_decide_two_steps`, `test_template_chain_edit_does_not_change_pending_document`, `test_manager_changed_before_step_is_current_routes_to_new_manager`, `test_role_step_with_no_holder_is_skipped`, `test_campus_approver_cannot_decide_other_campus`, `test_reassign_refuses_a_preparer`, `test_record_change_after_submit_does_not_change_snapshot`, `test_concurrent_approve_and_reject_decides_once`, `test_approver_without_view_key_can_open_queue_item`, `test_auto_approved_bonafide_has_no_approver`, `test_next_approvers_notified_when_step_becomes_current`.
- [ ] **Step 2: Implement**, regenerate, update §7.1 and §16, commit `feat(certificates): multi-step approval chains`, push, read CI, open PR C.

## PR D: `feat/certificates-issuance` (backend)

### Task D1: Issue and registry

**Files:** `certificates_documents/registry/{serializers,viewset,urls,filters,services,numbering}.py`, tests; `apps/student_management/services.py` (`attach_transfer_certificate(*, student_id, document_id)`).

**Interfaces:**
- `registry.services.issue(document, *, actor_id, expires_at=None) -> IssuedCertificate` (decision 11). Copies `template_code` from the template. A hit on `issued_certificates_one_active` or `issued_certificates_one_active_custom` becomes a 422, not a 500. So does a finished serial longer than `serial_number` holds: a session name can be 50 characters, and the check on save assumes `2026-2027`.
- `POST /generated-documents/{id}:issue` (`Idempotency-Key` through `replay_or_execute`) returns 202 with the certificate and job; `GET /issued-certificates`, `/{id}` (filters type, student, staff, session, status, `issued_at__gte`, `issued_at__lte`)
- Issuing a transfer certificate sets `student_transfers.certificate_document_id` through the owner's service, when a transfer exists

- [ ] **Step 1: Failing tests.** `test_dues_added_after_approval_block_issue`, `test_readmitted_student_blocks_transfer_certificate`, `test_concurrent_issue_creates_one_certificate`, `test_failed_issue_burns_no_serial`, `test_serials_restart_per_session`, `test_same_idempotency_key_returns_same_certificate`, `test_unapproved_document_cannot_be_issued`, `test_issue_links_the_transfer_record`, `test_expiry_refused_on_one_per_session`, `test_serial_too_long_for_its_column_is_422_and_burns_no_number`.
- [ ] **Step 2: Implement**, regenerate, commit `feat(certificates): issue certificates into the registry`, push, read CI.

### Task D2: Render, store, download

**Files:** `certificates_documents/{tasks,file_purposes}.py`, `rendering/qr.py`, tests.

**Interfaces:**
- `render_certificates_task(self, *, tenant_id, job_id, actor_id)`: modelled on `render_admit_cards_task`; one `tenant_atomic` per certificate, selects `file__isnull=True`, collects failures, safe to run twice
- `POST /issued-certificates/{id}:render` (retry; key `certificates.certificate.issue`), `GET /issued-certificates/{id}:download`, `GET /my-certificates/{id}:download`

- [ ] **Step 1: Failing tests.** `test_rerun_does_not_replace_a_stored_pdf`, `test_one_failed_render_does_not_stop_the_batch`, `test_issued_notice_sent_once_after_pdf_is_stored`, `test_revoke_during_render_sends_no_issued_notice`, `test_later_template_and_student_changes_do_not_alter_render`, `test_portal_cannot_download_revoked`, `test_download_before_render_is_404`, `test_printed_date_is_the_issue_date` (submitted and issued on different days), and `assert_sent_on_commit` for the enqueue (L26).
- [ ] **Step 2: Implement**, regenerate, commit `feat(certificates): render and store frozen PDFs`, push, read CI.

### Task D3: Revoke, duplicate, verify

**Files:** `registry/services.py`, `certificates_documents/public/{views,urls,serializers}.py`, `core/api/throttling.py`, `config/settings/base.py` (rate), `tests/test_endpoint_contracts.py`, tests; ADR-0050.

**Interfaces:**
- `revoke(certificate, *, actor_id, reason)`; `issue_duplicate(original, *, actor_id)`; both take `Idempotency-Key` and are audited
- `GET /api/v1/public/certificates:verify?code=`: `authentication_classes = []`, `CertificateVerifyThrottle` keyed on `client_ip`, scope `certificate_verify`, 30/min. It resolves the route, enters `tenant_atomic`, and returns the decision 17 fields. An unknown or malformed code gets the same 404. Added to `PUBLIC_ANONYMOUS_ROUTES` with its reason.

- [ ] **Step 1: Failing tests.** `test_revoking_original_revokes_duplicates`, `test_duplicate_of_revoked_is_refused`, `test_duplicate_uses_original_snapshot_and_version`, `test_duplicate_prints_its_own_date_and_the_originals_serial`, `test_concurrent_duplicate_and_revoke_leaves_nothing_valid`, `test_revoke_requires_reason`, `test_verify_returns_only_the_public_fields` (exact key set), `test_verify_works_for_suspended_school_and_disabled_module`, `test_expired_certificate_is_not_valid`, `test_malformed_and_unknown_codes_answer_the_same`, `test_verify_has_its_own_throttle_bucket`, `test_reissue_allowed_after_revocation`.
- [ ] **Step 2: Implement**, regenerate, update §5, §6, §12 and §16, commit `feat(certificates): revoke, duplicate and verify`, push, read CI, open PR D.

## PR E: `feat/certificates-bulk-reports-ai` (backend)

### Task E1: Bulk generation and actions

**Interfaces:** `bulk_generate_task`; `POST /generated-documents:bulk-generate` (template plus section, class, department or an id list); `:bulk-submit`, `:bulk-issue`. A partial unique constraint on (batch job, subject) makes a retry safe. The job result lists each failed subject with its reason.

- [ ] **Failing tests, then implement:** `test_retried_job_creates_no_second_draft`, `test_ineligible_students_are_reported_not_fatal`, `test_bulk_respects_requesters_scope`, `test_requester_scope_rechecked_in_task`, `test_bulk_issue_partial_failure_keeps_serials_gapless`. Regenerate, commit `feat(certificates): bulk generate, submit and issue`.

### Task E2: Reports and exports

**Interfaces:** `GET /certificate-reports/{issuance,pending-ageing,revocations,template-usage}` and `POST …:export` (202), keys as in "Endpoint keys". Issuance filters: type, date range, class, section, issued-by (§13). `core.exports.tabular.render` gives CSV, Excel and PDF; copies the `export_finance_report_task` lane.

- [ ] **Failing tests, then implement:** `test_report_figures_match_registry`, `test_issuance_filters_by_section_and_issuer`, `test_ageing_uses_school_date`, `test_export_recomputes_requester_scope`, `test_school_owner_reads_revocations_and_no_other_report`, `test_formula_cells_are_neutralised`. Regenerate, commit `feat(certificates): reports and exports`.

### Task E3: AI-CRT-02 template drafting

**Files:** `certificates_documents/ai.py`, `prompts/template_draft_v1.txt`, `features.py` (`ai.certificate-template-draft`, default off), golden set under the existing evals, `ai-governance.md` (classification: staff-facing draft, no personal data), `ai-features.md`.

**Interfaces:** `POST /document-templates:draft-with-ai` (`category`, `subject_type`, `locale`, `instructions` ≤ 1000 characters), key `certificates.template.create`, `non_atomic_requests`. The prompt holds merge-field keys and labels only, never records. `validate_output` applies `clean_body` and `assert_body_is_valid`. The reply is text for the editor; **nothing is saved**.

**Evals:** golden set modelled on `fees_finance/tests/test_ai_evals_golden.py`. PR runs of `ai-evals` test `fees.report-summary` only, so this set runs by `workflow_dispatch` with `feature=ai.certificate-template-draft`. It needs the `ai-evals` environment's key, which is not set today; until then PR E reports the eval as not run.

- [ ] **Failing tests, then implement:** `test_draft_is_not_saved_or_activated`, `test_prompt_contains_no_student_or_staff_data`, `test_output_with_unknown_field_is_rejected`, `test_flag_off_is_403`. Commit `feat(certificates): AI template drafting`, regenerate, update docs, push, read CI, open PR E.

## PR F: `feat/certificates-dashboard-templates` (dashboard)

**Files:** `src/services/modules/certificates/` (five files), `src/features/certificates/{templates,settings}/*`, `certificates-sections.ts`, routes under `(app)/certificates/`, `paths.ts`, `menu-config.ts`, messages, `e2e/tests/dashboard/certificates-templates.spec.ts`. Move `features/hr/config/chain-editor/` to `src/components/chain-editor/`, with `roles` and `allowReportsTo` props, so each module supplies roles from its own endpoint. Its types, constants and helpers (`ChainStep*`, `CHAIN_*`, `chainProblem`, `toChainBody` and the rest) move out of `src/services/modules/leave-policies` to `src/lib/approval-chain.ts`, and the `hr.chain` messages to a shared `approvalChain` namespace.

**Behaviour:**
- Template list with category and status filters. Editor: starter picker, HTML body, a merge-field picker that inserts at the cursor, manual fields, header and signatory (signature upload), approval chain, portal and one-per-session flags.
- Preview opens the server's PDF, so what the user checks is what prints.
- An active template shows "Create new version" in place of Edit. Activation states which version it replaces.
- "Draft with AI" fills the editor and is labelled as a draft; shown only when the flag and key allow it.
- Settings: default chain and the dues rule.

- [ ] **Tests, then implement:** unknown-field 422 shows on the body field; chain editor hides "Reports to" for student templates; HR's chain-editor tests pass unedited apart from import paths; an AI failure keeps typed text; 390px layout. Commit, push, read CI, open PR F.

## PR G: `feat/certificates-dashboard-documents` (dashboard)

**Files:** `src/features/certificates/{documents,approvals}/*`, routes, messages, `certificates-documents.spec.ts`, `certificates-approvals.spec.ts`. Reuses `StudentPicker`, `src/services/approval-queue.ts`, `src/lib/approval-queue.ts` and the shared `@/components/approval-steps`.

**Behaviour:** document list with status tabs and a "Requested from portal" filter; generate dialog (template, subject, manual fields, preview); bulk generate with job progress and a list of failures; detail sheet with chain progress; approval queue with preview, approve, reject with reason, and bulk approve; reassign.

- [ ] **Tests, then implement:** all missing fields shown at once; actions follow permission keys; a decision taken by someone else refreshes the queue; bulk result names each failure; filters survive reload. Commit, push, read CI, open PR G.

## PR H: `feat/certificates-dashboard-registry` (dashboard)

**Files:** `src/features/certificates/{registry,reports}/*`, a "Certificates" tab in the student and staff detail sheets, messages, `certificates-registry.spec.ts`.

**Behaviour:** issue (single and bulk) with an optional expiry date; registry list and detail with download, copy verification link, issue duplicate, revoke with reason; "Preparing PDF" and "Retry" states; four reports with export through `ReportJobPanel`.

- [ ] **Tests, then implement:** double click on Issue sends one idempotency key; revoke dialog says duplicates are revoked too; download hidden until the PDF is ready; the profile tab is hidden without the view key. Commit, push, read CI, open PR H.

## PR I: `feat/certificates-dashboard-portal-verify` (dashboard)

**Files:** `(portal)/portal/[studentId]/certificates/page.tsx`, `src/features/portal/certificates/*`; `src/app/(public)/{layout,verify/page}.tsx`, `src/features/verify/*`, `src/proxy.ts`, `paths.ts`; `e2e/tests/dashboard/{portal-certificates,verify}.spec.ts`, `e2e/tests/live/certificates.spec.ts`; `seed_e2e_data.py`; `docs/project-status.md`, `docs/deferred-work.md`.

**Behaviour:**
- Portal: request dialog, status list with the rejection reason, cancel, download. Mirrors `features/portal/leave/`.
- `/verify`: public, never redirected, signed in or not; joins `proxy.ts` as its own `OPEN_PATHS` list. The code comes from the URL or a form. Results use words as well as colour: valid, expired, revoked, not found, too many attempts, service unavailable. `noindex`.

- **Added 2026-12-25:** `certificates` in `modules` of `GET /parent-portal/dashboard` (request key and `module.certificates`), because the portal shows its tabs from that answer only and had no way to hide this one.

- [ ] **Tests, then implement:** signed-in and signed-out visitors both see `/verify`; a network failure is not shown as "not found"; Urdu renders right to left; the portal hides revoked downloads.
- [ ] **Live E2E:** template → generate → approve as principal → issue → download → verify → revoke → verify shows revoked; school B gets 404 for school A's document.
- [ ] **Docs, commit, push, read CI, open PR I.**

---

## Verification

1. Each PR: CI green on its own head after rebasing on the PR below it (`gh pr checks <n> --watch`): RLS coverage, endpoint contracts, OpenAPI current, import boundaries, migrations, mocked E2E, repo hygiene.
2. After PR I: dispatch `e2e-live` on the branch and read the certificates spec.
3. With the user's go-ahead, on the local stack: issue one English and one Urdu certificate, scan the printed QR with a phone, and check that the page reads "Valid", then "Revoked".
4. Before each hand-back: lessons §2 checklist; every spec § below is either built or in `deferred-work.md`.

## Deferred (recorded in `docs/deferred-work.md` by PR I)

Birthday cards; AI-CRT-01 and 03; request fee; cryptographic PDF signing; outbound webhooks for `certificate.*` events (no emitter exists); one merged print file for a bulk issue; staff self-service download; access for leavers whose portal account is closed (the office hands over the PDF); exam results as merge fields; a rich-text template editor; counting generated PDFs against a school's storage quota (`create_ready_file` skips `check_quota` for every module today, so the fix belongs in core).

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-22
- **Verdict:** REVISE — right approach; fix the one-active constraint and the missing approver-role list, plus the Medium items, before approval.
- **Findings addressed:** both High (one-active constraint, decision 13; approver-role list, A1, A3 and F). Medium: four numbering copies (decision 15, A1); HR code as a true move with the enum rename (A1); 422 against 404 on approve (C1); cancelling and reassigning stranded documents (decisions 7 and 9, C1); one issue date on print and verify (decision 10, D2); tests that could pass on broken code (A1, A2, Global Constraints); endpoint-to-key table; `school_owner` report access (decision 20). Low: all nine, in the tasks they belong to. The author checked both High findings and most of the Medium ones against the code. The revised plan has not had a second review.
- **Unresolved:** not verified by the reviewer: Urdu coverage of the font package (checked in A3, step 2), ADR numbers on other sessions' branches, and the admissions half of the lock-number-4 clash.

## Self-review notes

- **Spec coverage:** §4 A2; §5–6 A3, B1, C1, D1–D3; §7.1 B1–D2; §7.2 A3; §7.3 deferred; §8 B2, E1, H, I; §9–10 B1, E1; §11 A3, B1, C1, D1, D3; §12 B2–D3; §13 E2; §14 E3 (01 and 03 deferred); §16 all backend PRs.
- **Known limits:** staff letters are handed over by HR, because notifications carry no attachments. "Verification page settings" (§3, `it_admin`) has no content now that one platform page serves every school; the doc row is amended.
- **Agreed with the library session (2026-12-22):** ADR numbers as reserved above. Library takes `core/tenancy` migration 0012; inventory adds one too, so check `main` and renumber ours at rebase. Library generates accession and member numbers in `apps/library/numbering.py`; if that is on `main` when Task A1 starts, A1 switches it to `core/tenancy/number_patterns.py` as well, otherwise library does. Library owns the only clearance and exit registry (`exit_hooks.py` in student and staff management). Certificates does not use it: the transfer certificate checks fee dues through `student_dues`. If library clearance is wanted later, call `student_management.services.clearance_blockers(student)`.
- **Agreed with the inventory session (2026-12-22):** its asset-tag and PO patterns live in `apps/inventory_assets/numbering.py`. If that is on `main` when Task A1 starts, A1 switches it over; otherwise inventory does. Inventory also adds `allocate_numbers(*, scope, series, tenant_id, count) -> range` to `core/tenancy/sequences.py`. Its block allocation must keep working after the switch, so check how it is used before moving that file.
- **Cross-session:** HR and admissions both add advisory-lock number 4. This plan uses no advisory lock; whichever of those stacks merges second must renumber.
