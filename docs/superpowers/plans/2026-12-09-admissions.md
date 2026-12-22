# Admissions & Lead Management: Implementation Plan

> **For agentic workers:**
> - REQUIRED SUB-SKILL: superpowers:subagent-driven-development (or superpowers:executing-plans). Steps use `- [ ]`.
> - Per task: one implementer pass. Per PR: one `change-reviewer` pass with this plan, and one fix pass.
> - **Never run tests, lint, typecheck or `manage.py` locally** (ADR-0007). Push, then read `gh pr checks <n> --watch` / `gh run view <id> --log-failed`. "Run" steps below mean: push and read that CI job.
> - Generators are not checks and must run whenever a contract changes (L2): `apps/api/scripts/generate-openapi.sh`, then `pnpm --filter @schoolhub/api-client generate`.
> - Every subagent brief carries the L11 overrides and `docs/07-quality/agent-lessons.md` §2: no local test/lint/typecheck runs; stage only your own files, by path; never touch `.env*`; no AI attribution; never `--no-verify`; `fix` commits carry `Root cause:`; write the report early.
> - Load skills per task: `schoolhub-backend-module` + `schoolhub-testing` (API), `schoolhub-api-services` + `schoolhub-dashboard-screen` (dashboard), `next-best-practices` (renderer), `schoolhub-ui-port` only if a new `packages/ui` primitive is needed.
> - Library mechanics come from Context7, version-matched: Cloudflare Turnstile (`/websites/developers_cloudflare_turnstile`: siteverify, client widget, test keys), boto3 `generate_presigned_post` (POST policy conditions), `django-cors-headers` (`check_request_enabled`).

**Work tier:** 2

**Goal:** A school runs its whole intake in SchoolHub. Staff run campaigns, enquiries, leads, applications, document checks, interviews and approved decisions. Parents apply, upload documents, track status and confirm an offer on the school website. An accepted applicant becomes an enrolled student in one action.

**Architecture:**
- **Backend:** a new Django app, `apps/api/apps/admissions/`, on the ADR-0010 module spine: `TenantOwnedModel` + RLS, registries for permissions, the feature flag, uploads and notifications, fat services, and one package per resource.
- **Two API surfaces:**
  - **Staff API:** JWT.
  - **Public applicant API** under `/api/v1/public/admissions/…`:
    - unauthenticated, with the tenant resolved like the contact POST;
    - every write is guarded by a Turnstile CAPTCHA, IP and per-school throttles, and `Idempotency-Key`;
    - access to one application goes through a hashed, per-application bearer token.
- **Three core additions:**
  - a CAPTCHA verifier, as an adapter plus a fake (ADR-0041);
  - **external-recipient notifications**, so applicants without accounts receive school-overridable emails (ADR-0042);
  - **presigned-POST uploads** for token holders, which need neither S3 CORS nor a body through the WAF (ADR-0043).
- **Enrollment** calls student-management's own services (ADR-0013).

**Tech stack:**
- Python 3.14, Django 6.1, DRF, drf-spectacular, Celery 5.6, PostgreSQL 18 (RLS), boto3 (already a dependency).
- Next.js 16 / React 19, TanStack Query and Table, react-hook-form + zod, next-intl.
- Jest + RTL, Playwright (mocked `dashboard` and `website` projects, nightly `live` lane).
- No new runtime dependencies: Turnstile siteverify is one HTTPS POST through the existing `httpx`/`requests` client the payments adapters use.

**Spec:**
- `docs/03-modules/admissions.md`: §4 keys, §5–8, §11 validations, §12 notifications, §13 reports, §16 endpoints, §17 integrations.
- `docs/05-database/entities/admissions.md`.
- `docs/02-architecture/notifications.md`.
- `docs/02-architecture/api-architecture.md` §2.5 (idempotency), §2.8 (uploads).
- `docs/06-security/security.md` (CAPTCHA on admissions forms).
- ADRs 0003/0004 (RLS, 404), 0005 (generated contract), 0010 (layout), 0013 (cross-app services), 0014 (no hardcoding), 0027 (`AnyOf`), 0031 (row scope), 0033 (auth email exception), 0034 (adapter + fake), 0039 (public API).

**Plan file in the repo:** PR A's first commit adds this plan, with its review block.

**Workspace:** a worktree from `main`: `git worktree add ../schoolhub-admissions -b feat/admissions-core-prereqs origin/main`. Following L21:
- run `pnpm install` and `uv sync` inside the worktree;
- before each push, confirm `node -p "require.resolve('@schoolhub/api-client')"` resolves inside the worktree.

**ADR numbers reserved:** 0041 (CAPTCHA verifier), 0042 (external notification recipients), 0043 (the public applicant token flow and presigned-POST uploads).

---

## Context

All Tier 0–5 modules are on `main` (as of 2026-12-09), and no PRs are open. Admissions opens Tier 6. The interface survey found five gaps between the spec and the code:

1. **`fee_invoices.student_id` is NOT NULL.** An applicant cannot be invoiced.
2. **No CAPTCHA exists anywhere.** The contact form uses a honeypot plus throttles. `apps/website/AGENTS.md:36` wrongly says it is CAPTCHA-protected.
3. **`notify()` only reaches users.** `Recipient` has only `user_id`, and `notifications.user_id` is NOT NULL. The only raw-address path is `send_auth_email` (ADR-0033), which uses platform templates and cannot be overridden.
4. **No unauthenticated upload exists.** The bucket's CORS lists only the dashboard and platform origins. Every request through CloudFront also passes `AWSManagedRulesCommonRuleSet`, whose `SizeRestrictions_BODY` blocks bodies over 8 KB (`infra/terraform/modules/cdn/main.tf:503`). So neither a browser PUT from a school's custom domain nor a multipart POST through the API can carry a document.
5. **The entity spec has no draft state for decisions.** `admission_decisions.decided_by` is NOT NULL, but §7.1 drafts a decision before someone approves it. The spec also has no status for a lapsed offer and no columns to deduplicate reminders.

## Decisions

The user decided D1–D4 on 2026-12-09. D5–D12 are design decisions this plan makes, each justified here and challengeable in review.

- **D1. The application fee is deferred.**
  - `admission_campaigns.application_fee` is stored and shown on the public campaign page as information.
  - Nothing is invoiced, and no fee gate blocks a decision.
  - `applications.application_fee_invoice_id` ships null, kept for the later fee work.
  - §5.4, §7.1 (the fee branch), §11 (the fee before drafting) and §13.2 (fee income) are marked deferred in the module doc and in `deferred-work.md`.
- **D2. CAPTCHA is a Cloudflare Turnstile adapter with a fake** (ADR-0041).
  - `core/integrations/captcha/` holds `CaptchaVerifier` (a Protocol), `TurnstileVerifier` and `FakeCaptchaVerifier`.
  - The adapter is chosen by `CAPTCHA_PROVIDER` (`turnstile` | `fake`; settings only, ADR-0014). `fake` is refused under production settings.
  - The secret is `TURNSTILE_SECRET_KEY`. The site key reaches the renderer as runtime config `TURNSTILE_SITE_KEY`.
  - Admissions' public writes require it. The contact form can opt in later; that is listed in deferred-work.
  - **The CAPTCHA token travels in the `CF-Turnstile-Response` header, never in the body**, so it stays out of the `Idempotency-Key` fingerprint. A retry after `turnstile.reset()` therefore replays instead of returning 422.
  - Siteverify's own `idempotency_key` is `uuid5(tenant_id, client Idempotency-Key)`.
  - The verifier checks `success`, `hostname ∈ expected_hosts` and `action` (one of `admissions-enquiry`, `admissions-apply`, `admissions-submit`, `admissions-request-link`).
  - Staging runs `config.settings.prod` with its own real Turnstile widget and secret (ADR-0041 §7). Cloudflare's test secret answers with hostname `example.com` and no action, so it would fail the checks above.
- **D2b. Custom-domain schools apply on their platform subdomain** (user, 2026-12-09).
  - One free Turnstile widget registered for the platform domain covers every `<slug>.<platform>` host.
  - On a custom domain, the renderer turns the `application_form` section and the Track link into a link card pointing to `https://<slug>.<PLATFORM_DOMAIN>/admissions/…`. The theme is the same; only the URL differs.
  - `expected_hosts` is therefore always `{<slug>.<PLATFORM_DOMAIN>}`.
  - Provisioning hostnames through Cloudflare's widget API goes in deferred-work.
- **D3. The full public token flow ships:**
  - apply (or save a draft), track status, upload required documents, and confirm an offer;
  - applicant emails are school-overridable templates sent through `notify()` to external recipients (ADR-0042).
  - Applicant and staff messages use **separate triggers**, so a staff render never shares the applicant's context:
    - `admissions.application-submitted` goes to the applicant;
    - the new `admissions.application-received` goes to staff.
    - This is a §12 change.
  - **`guardian_email` stays optional everywhere** (user, 2026-12-09). A phone-only applicant gets no messages until SMS ships. Recovery is at the desk through the staff `:reissue-token` action (D5). The gap is recorded in deferred-work and stated in the apply form's copy.
- **D4. All AI is deferred** (AI-ADM-01..04).
  - `lead_score`, `score_factors` and `extracted_data` ship and stay null.
  - Lists sort by follow-up date instead of score.
- **D5. Public tokens are stored hashed.**
  - `applications.public_token` holds `sha256(token).hexdigest()` (64 chars, so the column fits).
  - The raw token (`secrets.token_urlsafe(32)`) is **never written to any row**: not `applications`, not `idempotency_records`, not `notifications`, not `delivery_logs`.
    - It is minted **after** `replay_or_execute` returns. `execute()` stores a response without it, and the view then rotates the token and adds it to that response. A replayed submit therefore issues a fresh token, and the previous one stops working.
    - The apply page shows it once and asks the parent to bookmark the tracking page.
  - **Emails carry no session token** (user, 2026-12-09: request-a-link).
    - The tracking page offers "Email me my link". `POST application:request-link` takes `{application_no, guardian_email}`, runs the CAPTCHA, and always returns 202 so nobody can probe which applications exist.
    - It sends `admissions.tracking-link` with a **single-use link token valid for 15 minutes** (`track#l=…`), stored hashed in `applications.tracking_link_hash` / `tracking_link_expires_at`.
    - `POST application:exchange-link` turns it into a fresh session token, rotating the old one.
    - Only that short-lived, single-use value ever appears in a stored email body, the same accepted exposure as a password-reset email. ADR-0043 records it.
  - Staff `POST /applications/{id}:reissue-token` (`admissions.application.update`) rotates the token and returns it once, shown as a link and QR code at the desk. This is how phone-only parents recover access.
  - The website's tracking page takes it in the **URL fragment** (`/admissions/track#t=…`), so the website server, CDN logs and `Referer` never see it.
  - The browser sends it to the API in the `X-Application-Token` header, not the path. §16's `GET /public/applications/{token}` becomes `GET /public/admissions/application` with that header. The spec is updated.
  - Industry reference: password-reset tokens (OWASP Forgot Password Cheat Sheet): hashed at rest, single channel, never in server logs.
- **D6. Applicant uploads use S3 presigned POST** (ADR-0043).
  - The API returns a POST policy (`generate_presigned_post` on the public-endpoint `_signing_client`, as PUT does), pinned to the key, to `Content-Type` (both as a condition and in `Fields`), and to `content-length-range [size_bytes, size_bytes]`. Pinning the exact declared size, which `confirm_upload` already checks, stops a larger object replacing the file after `:confirm`. The file must be the **last** FormData part.
  - Caps: at most 3 uploads per document type and 20 per application, counting confirmed **and live pending** files (live pending = `File.objects.alive()` with `status=pending`; the sweep removes them after expiry + 5 min). A core sweep expires `pending` Files once the presign expiry (900 s) plus 5 minutes has passed: it soft-deletes the row and deletes the object. The uploads bucket is versioned, so the deleted bytes stay as a noncurrent version until the 90-day noncurrent-version lifecycle rule removes them (ADR-0043 §6).
  - `:confirm` checks only that the object exists and its size, not its content. Magic-byte checks and AV scanning are deferred, and ADR-0043 says so.
  - The browser sends the multipart form straight to S3 with `fetch(url, {method: "POST", mode: "no-cors", body: formData})`. A multipart POST is a CORS-simple request, so it needs no bucket CORS change. It never passes the CloudFront WAF.
  - The response is opaque, so the client then calls `:confirm`, which HEADs the object (the existing `confirm_upload`) and is the real verification.
  - The size limit is enforced by S3, not trusted to the client.
- **D7. Decisions carry a lifecycle.** `admission_decisions` gains:
  - `status` (`pending_approval`, `approved`, `returned`, `superseded`);
  - `decided_by` and `decided_at` become nullable, set on approval;
  - the drafter is `created_by`;
  - `offer_reminder_stage` (null | `t3` | `t1`), plus `seat_override_reason`.
  - "One active decision" becomes **two partial uniques**: one `pending_approval` per application, and one `approved` per application.
    - A waitlisted applicant can therefore get a new draft while the approved `waitlisted` decision stays.
    - `approve_decision` supersedes the old approved row in the same transaction.
    - `return_decision` restores the status the application had before the draft: `waitlisted` if an approved waitlisted decision exists, otherwise `under_review`. Nobody loses a waitlist place by accident.
  - Spec §11 says "drafter ≠ approver". The approver must differ from `created_by`, enforced in the service and by a CHECK `decided_by IS NULL OR decided_by <> created_by`.
- **D8. Application statuses** add `offer_lapsed`. The state machine, the only allowed edges, lives in `applications/state.py`:
  - `draft → submitted → under_review`
  - `under_review ↔ documents_pending`
  - `under_review → interview_scheduled → under_review`, when an interview is completed, cancelled or a no-show
  - `under_review → decision_pending`, when a decision is drafted
  - `decision_pending → under_review`, when a decision is returned
  - `decision_pending → accepted | rejected | waitlisted`
  - `waitlisted → decision_pending`
  - `accepted → enrolled | offer_lapsed`
  - every state before `accepted`, and also `accepted` itself, can move to `withdrawn`

  An interview is not required before a decision.
- **D9. Offer lapse never auto-accepts the next applicant.** A daily sweep:
  - moves `accepted` with `offer_expires_at < now` and no `offer_confirmed_at` to `offer_lapsed`;
  - notifies the approvers that the top waitlisted applicant for that `(campaign, class)` is next;
  - staff then draft a new accept, which still needs approval (Invariant 5's spirit: a human decides).
  - Reminders go out at T-3 and T-1 days, deduplicated by `offer_reminder_stage`.
- **D10. The follow-up reminder** is deduplicated by a new `leads.follow_up_reminded_at`. The hourly sweep sends one reminder per `next_follow_up_at` value and resets when that value changes.
- **D11. The enrollment handoff** is one transaction in `admission_decisions/services/enroll.py`, calling student-management's services:
  1. `create_student(campus=…, duplicate_override_reason=…)`;
  2. **guardian, chosen by staff, never auto-linked.**
     - `GET /admission-decisions/{id}/guardian-candidates` lists the guardians whose `phone` equals `guardian_phone`.
     - The enroll body carries either `guardian_id` (link that one) or `new_guardian` (`first_name`, `last_name`, `phone`, `email`), which is created through a new `student_management.guardians.services.create_guardian`.
     - `GuardianViewSet.create` is re-routed through that service, so there is one write path.
  3. `link_guardian` from `student_management.student_guardians.services` (the routed copy), with `relationship` from the enroll body, `is_primary=True` and `is_fee_responsible=True`;
  4. **`add_emergency_contact`** (`services.py:441`) using the guardian's name, phone and relationship. `enroll_student`'s `assert_enrollment_prerequisites` (`services.py:555`) refuses without one;
  5. `enroll_student` into the section the staff member picks;
  6. documents: each verified application document becomes a **new** `student.document` File through a new core helper, `core.files.services.copy_file(*, source: File, purpose: str, actor_id) -> File`, which does a server-side S3 `CopyObject` (no bytes pass through the app). Then `add_student_document` runs. `assert_file_usable` keeps its purpose rule.
     - Type map in `admission_decisions/services/enroll.py`:

       | Admissions type | Student type |
       | --------------- | ------------ |
       | `birth_certificate` | `birth_certificate` |
       | `photo` | `photo_id` |
       | `transfer_certificate` | `prior_transfer_certificate` |
       | `report_card` | `prior_report_card` |
       | `id_document` | `other`, titled "Applicant ID document" |
       | `guardian_id` | `other`, titled "Guardian ID document" |
       | `other` | `other`, keeping the application's title |

  Further rules:
  - Enroll body: `first_name`, `last_name` (the dashboard prefills them by splitting `applicant_name`), `gender`, `campus_id` (required when the application and campaign have none), `section_id`, `admission_date`, `relationship`, guardian choice, optional `roll_number`, `duplicate_override_reason` and `capacity_override_reason`.
  - **Permissions follow §17, "the acting user's permission context":**
    - `enroll` maps to the new `admissions.application.enroll` (§4 addition; default roles `school_admin` and `admission_staff`).
    - The view also requires `students.student.create`, giving a 403 without it. This rule does not depend on the data; it lives in the view because the RBAC layer has no all-of combinator, and §20 records it.
    - `actor_has_capacity_override` comes from `students.student.update`, as student-management computes it (`services.py:595`).
  - Seat counting and enrollment take `pg_advisory_xact_lock` on the campaign (see C3).
- **D12. `form_schema`** is a small validated subset, not free JSON Schema:
  - shape: `{"fields": [{"key", "label", "type": text|textarea|date|number|select|boolean, "required", "options"?}]}`, at most 30 fields;
  - keys are `^[a-z][a-z0-9_]{0,39}$`;
  - `form_data` is validated against it in `applications/form_schema.py`;
  - public JSON bodies are capped at **8 KB**, the same limit the WAF enforces, so dev and prod refuse the same body with the same 413 code instead of prod returning a CloudFront HTML 403.
  - The byte budget keeps a full form under that limit on the staff API too, which passes the same WAF:
    - each label at most 120 characters;
    - at most 20 options per select, each at most 80 characters;
    - the serialized `form_schema` at most 4096 bytes;
    - `text` answers at most 150 characters and `textarea` answers at most 500;
    - the serialized `form_data` at most 5120 bytes (UTF-8; Urdu is 2–3 bytes per character);
    - the limits are enforced by the API and mirrored in the zod schemas of the dashboard and the renderer.

### Public applicant API (all under `/api/v1/public/admissions/`)

Tenant resolution:
- `X-Tenant-Slug` plus the `Origin` cross-check, as in `contact_views._tenant_for`.
- Every route runs inside `bound_website_tenant(tenant, require_live=…)` and also needs `module.admissions` on. A refusal is always 404.
- `require_live=True` for `campaigns`, `enquiries` and `applications` (new applications). It is `False` for every token route, so a school that takes its site offline does not cut applicants off from tracking, uploads or offer confirmation.

Headers:
- `CF-Turnstile-Response` carries the CAPTCHA token.
- `X-Application-Token` carries the session token.
- Both are added to `CORS_ALLOW_HEADERS`.
- `Idempotency-Key` is **required** (400 `idempotency_key_required` if missing) wherever the table lists it.

| Method & path | Guard | Notes |
| ------------- | ----- | ----- |
| `GET campaigns` | throttle | Published `open` campaigns: name, description, classes, dates, `application_fee` (information only), `form_schema`, `required_documents` |
| `POST enquiries` | CAPTCHA, throttle, Idempotency-Key, honeypot | Creates an `enquiries` row with `source=website` |
| `POST applications` | CAPTCHA, throttle, Idempotency-Key, honeypot | Body `{campaign_id, …fields, form_data, submit: bool}`. Returns `{application_no, status, token}`; the token is minted after the idempotency layer (D5) |
| `POST application:request-link` | CAPTCHA, throttle | `{application_no, guardian_email}`; always 202; emails a 15-minute single-use link |
| `POST application:exchange-link` | throttle | `{link_token}` → `{token}` (rotates the session token); a used or expired link is 404 |
| `GET application` | `X-Application-Token`, throttle | Status, documents checklist with states and rejection reasons, the next interview, the decision outcome and the offer expiry |
| `PATCH application` | token, throttle | Only while `draft`; same validation |
| `POST application:submit` | token, CAPTCHA, Idempotency-Key | `draft → submitted` |
| `POST application/documents` | token, throttle | `{document_type, title, original_name, mime_type, size_bytes}` → `{upload_id, upload: {url, fields, expires_at}}` (D6; amended in D3: an `application_document_uploads` slot, not a document, until `:confirm`) |
| `POST application/documents/{upload_id}:confirm` | token | HEAD-verifies; the document becomes `pending` verification with its file ready. A missing object is 409 `upload_missing`, mapped in the admissions view from core's 400 so `confirm_upload`'s existing callers are unchanged |
| `POST application:confirm-offer` | token, Idempotency-Key | Only `accepted` and before `offer_expires_at` |
| `POST application:withdraw` | token, Idempotency-Key | Any non-terminal status |

## Alternatives considered (why not)

| Alternative | Why not |
| ----------- | ------- |
| Make `fee_invoices.student_id` nullable to bill applicants | Changes the append-only money module, its duplicate guard and its CHECKs, for a feature the user deferred (D1) |
| hCaptcha / reCAPTCHA | Turnstile is free, needs no image puzzles (accessibility), and its siteverify is the same shape. The adapter keeps the choice reversible |
| Honeypot + throttle only | The user chose a real CAPTCHA, and `security.md` requires one for admissions |
| Raw token in the URL path (spec §16 as written) | Leaks to access logs, CDN logs and `Referer`. Fragment + header is the reset-token practice (D5) |
| Store the raw token | A database read would then give live access to every applicant's file |
| Put the tracking link in every applicant email | The rendered body is stored in `delivery_logs`/`notifications`, which reopens the risk above. The user chose request-a-link (D5) |
| Send-time substitution from an encrypted column | Needs new plumbing in core notifications for one feature; request-a-link reuses `notify()` unchanged |
| Auto-link a guardian matched by phone | The phone comes from unauthenticated input and `guardians.phone` is not unique; a match could attach a child to a stranger's portal (D11) |
| Reuse the application document's `file_id` on the student | `assert_file_usable` refuses the purpose, and loosening it weakens a rule every module relies on. A server-side copy keeps both rules intact |
| Turnstile widget-API provisioning per custom domain | 10 hostnames per widget and 20 widgets per account on the free plan force sharding plus a Cloudflare API credential. Deferred; the user chose subdomain apply (D2b) |
| Browser PUT to a presigned URL | Needs bucket CORS for every school's custom domain, which cannot be listed statically and must never be `*` (`storage/variables.tf:72`) |
| Multipart upload through the API or the website server | The CloudFront WAF's `SizeRestrictions_BODY` blocks it above 8 KB. Exempting the path weakens the WAF for an upload channel |
| Applicant emails via `send_auth_email` | Platform-only templates, not school-overridable, and no `notifications` record, which breaks notifications.md §3.4 (the DB is the source of truth) |
| A separate `external_notifications` table | Duplicates the dispatcher, retries and delivery logs. A nullable `user_id` plus `recipient_email` with a CHECK reuses all of it |
| Auto-accept the next waitlisted applicant on lapse | An admission decision would happen with no human approver |
| Full JSON Schema for `form_schema` | The dashboard would need a schema editor, and the renderer and validator a general engine. Six field types cover the paper forms collected in Phase 0 |

## Deferred (written to `docs/deferred-work.md` in the PR that skips each)

- The application fee and its invoicing, payment gate and fee-income report (D1).
- AI-ADM-01..04 (D4).
- SMS and push: the adapters still raise `ChannelUnavailable`. Applicant messages go by email, and staff messages by in-app plus email.
- Decision letters through a documents module; the interview calendar view (a list by date ships); applicant portal accounts.
- AV scanning, which is not wired for any upload yet (`File.av_scanned_at`).
- Turnstile on the contact form; Turnstile hostname provisioning for custom domains (D2b).
- Messages to phone-only applicants (no `guardian_email`) until SMS ships; until then they recover access through the desk `:reissue-token`.
- Magic-byte content checks on public uploads (only existence and size are checked).
- Promoting the number-pattern helpers to `core/tenancy/numbering.py` for the other three copies (fees, notices, staff); admissions uses the promoted helper first.
- Sibling and staff-ward priority flags; UTM capture beyond `source`.

## Global Constraints

- Feature flag `module.admissions`, `default_enabled=False`.
- Every §4 key is registered exactly as spelled, plus the new `admissions.application.enroll`. Role slugs come only from `core/rbac/roles.py` (`reception`, `admission_staff`, `school_admin`, `principal`, `school_owner`).
- Money columns are `numeric(12,2)`.
- Paging: staff list endpoints use `PageNumberPagination`; the dashboard pages by number.
- Throttle scopes are `public_form` (5/min per IP) and `public_form_tenant` (200/hour per school), reused unchanged. A new `public_application_token` scope (60/min per token hash) covers the token reads and writes. Rates live in `THROTTLE_RATES`.
- Cross-tenant: every staff route has an entry in `apps/admissions/tests/test_cross_tenant.py` asserting 404. A token from school A sent with school B's slug is 404.
- Application number pattern: `TenantSettings.academic["application_number_pattern"]`, default `"APP-{year}-{seq:05d}"` (the promoted helper's grammar), with sequence scope `application_number`. It is rendered by the helpers promoted from `student_management.services` (`_render_pattern`, `assert_pattern_tokens_valid`) to `core/tenancy/numbering.py`. Student-management then imports them from there, so there is still one copy.
- Concurrency tests (L30) are `TransactionTestCase`s with two real connections or threads; a sequential "concurrent" test proves nothing.
- Public JSON body maximum: 8192 bytes. The upload purpose `admissions.application-document` accepts `image/jpeg`, `image/png` and `application/pdf` up to 10 MB, the same as `student.document`.
- Notification template codes are exactly §12's, plus three new ones added to §12 in the PR that ships each: `admissions.offer-lapsed` (D9, to approvers), `admissions.application-received` (D3, to staff) and `admissions.tracking-link` (D5, to the applicant).
- Colors use theme tokens only (`CLAUDE.md`). Dashboard copy goes through next-intl, `en` + `ur` keys.

## Review Focus

1. **A retried public POST after the CAPTCHA token was spent, or after the widget reset.**
   - Siteverify runs **inside** `execute()`, and the CAPTCHA token is in a header outside the fingerprint. So a retry with the same key and body replays, whether it carries the old token or a new one, without re-verifying.
   - Tests: D1 `test_replayed_submission_does_not_reverify_captcha` and `test_retry_with_new_captcha_header_replays_not_422`.
2. **An expired or wrong token, or one from another school.** Every case returns the same 404 body and runs a constant-time compare on the hash, so a caller cannot tell "no such application" from "wrong school". Test: D2 `test_token_from_other_tenant_is_404_and_indistinguishable`.
3. **Confirming a document whose S3 POST failed or was oversized.** `:confirm` must 409 with `upload_missing`, and the checklist must still show the slot as missing so the parent can retry. Test: D3 `test_confirm_without_object_is_409_and_slot_stays_open`.
4. **Two staff approving the same decision, two approvers filling the last seat with different applications, or one approving while another enrolls.**
   - Approval and enrollment take the campaign's advisory lock, then the decision row.
   - A second approve returns 409. Counts of seats and waitlist positions are read under the lock. A second enroll returns 409 `already_enrolled`, never two students.
   - Tests (L30, `TransactionTestCase`): C3 `test_concurrent_approve_second_is_conflict`, `test_two_approvers_last_seat_one_needs_override`; C4 `test_enroll_twice_creates_one_student`.
5. **A parent confirming the offer one second after expiry, racing the lapse sweep.** Both paths lock the decision. Whichever commits second sees the other's state: a late confirm returns 409 `offer_expired`, and the sweep skips a confirmed offer. Tests: C5 `test_confirm_after_expiry_is_409` and `test_sweep_skips_confirmed_offer`.
6. **The raw session token at rest.** It must appear in no row of `applications`, `idempotency_records`, `notifications` or `delivery_logs`. Test: D2 `test_raw_token_in_no_table`, which scans those tables' text columns after a submit, a replay and every applicant email.

---

## PR A: `feat/admissions-core-prereqs` (core, backend)

Core-only changes, reviewable without admissions.

### Task A1: CAPTCHA verifier (ADR-0041)

**Files:**
- Create: `apps/api/core/integrations/captcha/{__init__,base,turnstile,fake,registry}.py`
- Create: `apps/api/core/integrations/captcha/tests/test_turnstile.py`, `test_registry.py`
- Modify: `apps/api/config/settings/base.py` (`CAPTCHA_PROVIDER`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_VERIFY_URL`, `CAPTCHA_TIMEOUT_SECONDS = 5`); `config/settings/prod.py` (refuse `fake`); `config/settings/dev.py`/test (`fake`)
- Modify: `infra/terraform/envs/{staging,production}/` (the `TURNSTILE_SECRET_KEY` secret wired to the API task). The renderer's `TURNSTILE_SITE_KEY` ships in E1 together with the `env.ts` field that reads it (L91). **If the base guardrail hook blocks the Terraform edit, stop and report it to the user. Do not route around it.**
- Create: `docs/decisions/0041-captcha-verifier.md`

**Interfaces:**
- Produces:
  - `CaptchaResult(ok: bool, error_codes: tuple[str, ...], hostname: str | None)`
  - `get_verifier() -> CaptchaVerifier`
  - `CaptchaVerifier.verify(*, token: str, remote_ip: str | None, idempotency_key: uuid.UUID) -> CaptchaResult`
  - `CaptchaResult` also carries `action: str | None`.
  - `require_captcha(*, token: str | None, remote_ip: str | None, expected_hosts: set[str], expected_action: str, idempotency_key: uuid.UUID) -> None`: raises `CaptchaFailed` (a `DomainRuleViolation`, 400, code `captcha_failed`).
  - `captcha_idempotency_key(*, tenant_id: uuid.UUID, client_key: str) -> uuid.UUID` returns `uuid5(tenant_id, client_key)`.
  - `FakeCaptchaVerifier`: `pass:<action>@<host>` passes with that action and hostname (build it with `core.integrations.captcha.testing.fake_captcha_token(action, host)`); a bare `"pass"` is refused; `"spent"` fails with `timeout-or-duplicate`; anything else fails with `invalid-input-response`. The live lane and the renderer's fake mode use `fake_captcha_token`'s grammar.

- [ ] **Step 1: Write the failing tests.**
  - `test_turnstile_posts_secret_response_remoteip`: mock the HTTP client; assert one POST to `TURNSTILE_VERIFY_URL` with `secret`, `response`, `remoteip` and `idempotency_key`.
  - `test_turnstile_network_error_fails_closed`: the client raises a timeout, so `ok is False` with `("internal-error",)`.
  - `test_require_captcha_rejects_hostname_mismatch`: success with `hostname="evil.test"` and `expected_hosts={"school.test"}` raises `CaptchaFailed`.
  - `test_require_captcha_missing_token`: `None` raises `CaptchaFailed`.
  - `test_fake_refuses_bare_pass` and `test_fake_honours_action_and_host_scope`: `"pass"` fails; `pass:<action>@<host>` passes only for that action and host.
  - `test_require_captcha_rejects_action_mismatch`: `action="admissions-apply"` against `expected_action="admissions-enquiry"` raises `CaptchaFailed`.
  - `test_captcha_idempotency_key_is_stable_uuid5`.
  - `test_prod_settings_refuse_fake_provider`.
- [ ] **Step 2: Push. CI `api` fails on the missing module.**
- [ ] **Step 3: Implement.** Use the payments adapter layout (`core/integrations/payments/{base,fake,registry}.py`). Token length must be at most 2048, or it fails without a network call.
- [ ] **Step 4: Write ADR-0041.** Cover the context (`security.md`, no CAPTCHA anywhere), the decision, the alternatives (hCaptcha, reCAPTCHA, honeypot only), and "Enforced by" naming the tests above. Fix `apps/website/AGENTS.md:36` to say what is actually protected. Correct the CAPTCHA claim in `docs/06-security/security.md`. Add ADR-0041 to `docs/decisions/README.md`. Record two operational facts: staging has its own real widget and secret, and the widget's hostname is the platform apex (D2b).
- [ ] **Step 5: Push. CI `api` is green.** Commit `feat(core): add a captcha verifier with a Turnstile adapter`.

### Task A2: External notification recipients (ADR-0042)

**Files:**
- Modify: `apps/api/core/notifications/models.py`: `Notification.user_id` becomes nullable; add `recipient_email` (varchar 254, null); CHECK `notifications_one_recipient`: exactly one of `user_id` and `recipient_email` is set (XOR), matching `Recipient.__post_init__`.
- Create: migration `core/notifications/migrations/00NN_external_recipients.py`.
- Modify: `core/notifications/services.py`: `Recipient`, `notify`, address resolution; preferences skip external recipients (transactional); in-app is skipped for external recipients.
- Modify: the inbox query `Notification.objects.alive().filter(user_id=user.pk)`. It is unchanged, but a test must prove that external rows never appear.
- Test: `core/notifications/tests/test_external_recipients.py`
- Create: `docs/decisions/0042-external-notification-recipients.md`; update `docs/02-architecture/notifications.md`.

**Interfaces:**
- Produces:
  - `Recipient(user_id: uuid.UUID | None = None, email: str | None = None)`. `__post_init__` raises `ValueError` unless exactly one is set.
  - `notify(...)` keeps its signature. For external recipients it persists `Notification(user_id=None, recipient_email=…)` and delivers only on channels in `EXTERNAL_CHANNELS = {EMAIL}`.
  - Template rendering resolves school overrides (`notification_templates`) exactly as it does for users.

- [ ] **Step 1: Write the failing tests.**
  - `test_external_recipient_gets_email_delivery_log`: the masked address is stored in `delivery_logs.recipient_address`, and the adapter is called with the full address.
  - `test_external_recipient_skips_in_app_and_preferences`.
  - `test_external_rows_never_in_any_users_inbox`.
  - `test_recipient_requires_exactly_one_target`.
  - `test_school_override_template_used_for_external`.
  - `test_db_check_rejects_row_with_neither_and_with_both`.
- [ ] **Step 2: Push. Red.**
- [ ] **Step 3: Implement.** Retries re-read `recipient_email` from the row (notifications.md §3.4); the address is never carried only in the task payload. Then regenerate the OpenAPI schema and the client, in case the notification serializer exposes `user_id`.
- [ ] **Step 4: Write ADR-0042.** Explain why this beats the `send_auth_email` route and a separate table (see Alternatives). Record that PII retention follows the source row's soft delete. Add it to the ADR index.
- [ ] **Step 5: Push. Green.** Commit `feat(notifications): deliver to external email recipients through notify()`.

### Task A3: Presigned-POST uploads for an unauthenticated owner (ADR-0043, part 1)

**Files:**
- Modify: `apps/api/core/files/services.py`: `create_upload(..., actor_id: uuid.UUID | None, presign: Literal["put","post"] = "put")`; `confirm_upload(*, file, actor_id: uuid.UUID | None)`.
- Modify: `core/files/storage.py` to add a `post` mode through boto3 `generate_presigned_post` on `_signing_client` (the public endpoint, as PUT uses). Pass `Fields={"Content-Type": mime}` and `Conditions=[["content-length-range", size_bytes, size_bytes], {"Content-Type": mime}]`, with the key bound by the call and the same 900 s expiry as PUT. Add a `NullPresigner` counterpart for tests.
- Modify: `core/files/services.py`: add `copy_file(*, source: File, purpose: str, actor_id: uuid.UUID | None) -> File`. It does a server-side `CopyObject` to a new tenant-prefixed key and creates a READY row with the new purpose; C4 uses it.
- Create: `core/files/tasks.py` `expire_pending_uploads()`, per tenant through `for_each_tenant`. It soft-deletes `pending` Files older than the presign expiry plus 5 minutes and deletes their objects (one transaction per row), so they stop counting toward the `storage_gb` quota. On the versioned bucket a delete leaves a noncurrent version for 90 days. Add a beat entry every 15 minutes.
- Modify: `core/files/purposes.py`: add `public_uploadable: bool = False` to `UploadPurposeSpec`. A purpose with `actor_id=None` must be `public_uploadable`. This is separate from `portal_uploadable`, which is about an authenticated portal user; this one means no user at all, a different trust level. The docstring says so.
- Test: `core/files/tests/test_presigned_post.py`

**Interfaces:**
- Produces: `create_upload(..., presign="post")` returns `(File, {"upload_url": str, "fields": dict[str,str], "expires_at": str})`. `create_upload(actor_id=None, purpose=<not public_uploadable>)` raises `ImproperlyConfigured`: it is a programming error, not a 403. `copy_file(...) -> File`. `expire_pending_uploads() -> dict[str, int]`.

- [ ] **Step 1: Write the failing tests.**
  - `test_post_presign_pins_exact_length_and_type`: decode the policy; assert `content-length-range` is `[size_bytes, size_bytes]` and `Content-Type` is both in the conditions and in `fields`.
  - `test_post_presign_uses_public_signing_endpoint`.
  - `test_copy_file_creates_new_ready_row_with_new_purpose`: the source is untouched.
  - `test_expire_pending_uploads_frees_quota`: a pending file older than the cut-off is soft-deleted and a newer one is kept; assert `count_storage_bytes` before and after.
  - `test_the_sweep_deletes_the_stored_object_of_each_expired_upload`: delete is called for each swept key and never for a fresh one.
  - `test_confirm_refuses_a_swept_or_ready_file`: core `confirm_upload` writes through `File.objects.alive().filter(pk, status=pending).update(...)`; a swept row or an already-ready row raises `Conflict`.
  - `test_anonymous_upload_requires_public_uploadable_purpose`.
  - `test_put_mode_unchanged_for_existing_callers`: the existing `POST /files` response shape is identical.
- [ ] **Step 2: Push. Red. Step 3: Implement. Step 4: Push. Green.**
- [ ] **Step 5: Docs and PR A.**
  - Write ADR-0043 part 1: the upload transport and its WAF and CORS reasoning, citing `cdn/main.tf:503` and `storage/variables.tf:72`. State that the check is existence and size only, with content checks deferred. Update `docs/02-architecture/api-architecture.md` §2.8 and the ADR index.
  - Add the deferred items.
  - Commit the plan.
  - Open PR A (`--assignee @me --label "needs review"`, add an ELI5 section).
  - Then `change-reviewer`.

---

## PR B: `feat/admissions-funnel` (backend, stacked on PR A)

### Task B1: App skeleton, all seven models, RLS, permissions, feature

**Files:**
- Create: `apps/api/apps/admissions/{__init__,apps,models,permissions,features,uploads,notifications,views,urls,constants}.py`, `migrations/0001_initial.py`, `migrations/0002_rls.py`, `tests/{base,factories,test_cross_tenant}.py`
- Modify: `config/api_v1.py` (one include), `config/settings/base.py` (`MODULE_APPS`), `core/rbac/registry.py` (only if `withdraw`, `submit` or `record-result` are missing from `EXTRA_ACTIONS`; their keys map to `.update`, so probably none)

**Interfaces:**
- Produces, in `models.py`:
  - `AdmissionCampaign`, `Enquiry`, `Lead`, `Application`, `ApplicationDocument`, `Interview`, `AdmissionDecision`, with columns per the entity spec as amended by D5/D7/D8/D10;
  - `TextChoices`: `CampaignStatus`, `EnquirySource`, `EnquiryStatus`, `LeadStage`, `ApplicationStatus`, `SubmittedVia`, `DocumentType`, `VerificationStatus`, `InterviewMode`, `InterviewStatus`, `Recommendation`, `DecisionOutcome`, `DecisionStatus`.
- Produces, in `views.py`: `FEATURE = "module.admissions"`, `STAFF_PERMISSIONS`.
- Produces, in `uploads.py`: `APPLICATION_DOCUMENT = "admissions.application-document"` (`public_uploadable=True`, `module_gated=True`).
- Produces, in `constants.py`: `FORM_SCHEMA_MAX_FIELDS = 30`, `FORM_SCHEMA_MAX_BYTES = 4096`, `FORM_DATA_MAX_BYTES = 5120`, `TEXT_ANSWER_MAX = 150`, `TEXTAREA_ANSWER_MAX = 500`, `PUBLIC_BODY_MAX_BYTES = 8192`, `OFFER_REMINDER_DAYS = (3, 1)`, `TRACKING_LINK_TTL = timedelta(minutes=15)`, `MAX_UPLOADS_PER_TYPE = 3`, `MAX_UPLOADS_PER_APPLICATION = 20`.
- Produces, in `core/tenancy/numbering.py`: `render_pattern(pattern: str, *, seq: int, on_date: date, tokens: Mapping[str, str] | None = None) -> str` and `assert_pattern_tokens_valid(pattern: str) -> None`, promoted from `student_management/services.py:92-193`. Student-management imports them from here, with no behaviour change and its existing numbering tests unchanged.
- Entity amendments in the models: `applications.tracking_link_hash` (varchar 64, null) and `tracking_link_expires_at` (D5); `leads.follow_up_reminded_at` (D10); the D7 decision columns.

- [ ] **Step 1: Write the failing tests.**
  - `test_rls_coverage` (existing, auto) must cover the 7 tables.
  - `test_all_section4_keys_registered`: assert the exact §4 list plus `admissions.application.enroll`.
  - `test_decision_partial_uniques`: a second `pending_approval` raises `IntegrityError`; a second `approved` raises `IntegrityError`; one `approved` plus one `pending_approval` is allowed; a `superseded` plus an `approved` is allowed.
  - `test_decision_check_approver_not_drafter`.
  - `test_application_token_unique_partial`.
- [ ] **Step 2: Push. Red.**
- [ ] **Step 3: Implement.** Add the indexes from the entity spec. Also add the CHECKs: `closed_reason` required when `closed`; `lost_reason` required when `lost`; `rejection_reason` required when `rejected`; `reason` required for `rejected`/`waitlisted`; `offer_expires_at` required for an `accepted` + `approved` decision.
- [ ] **Step 4: Push. Green.** Commit `feat(admissions): app skeleton, models, RLS and permission keys`.

### Task B2: Campaigns

**Files:** `apps/admissions/campaigns/{serializers,viewset,urls,filters,services}.py`, `campaigns/tests/test_endpoints.py`, `apps/admissions/form_schema.py`, `tests/test_form_schema.py`

**Interfaces:**
- Produces:
  - `create_campaign(*, data: dict, actor_id, tenant_id) -> AdmissionCampaign`
  - `update_campaign(*, campaign, data, actor_id) -> AdmissionCampaign`
  - `publish_campaign(*, campaign, actor_id) -> AdmissionCampaign`: sets `is_published_on_website=True` and `draft → open`.
  - `clone_campaign(*, source, academic_session, actor_id) -> AdmissionCampaign`: a new `draft`, with classes remapped by `classes.code` into the target session, or dropped.
  - `campaign_is_open(campaign, *, on: date) -> bool`
  - The campaign serializer includes read-only `seats_filled` (count of approved accepts, plus enrolled) for §6's seat-fill progress, annotated in the queryset rather than counted per row.
  - `validate_form_schema(schema: dict) -> None` and `validate_form_data(schema: dict, data: dict) -> dict`, both raising `ValidationError` with per-field codes.
- Routes:
  - `GET/POST/PATCH /admission-campaigns`
  - `POST /admission-campaigns/{id}:publish`, mapped to `admissions.campaign.publish`
  - `POST /admission-campaigns/{id}:close` → `.update`
  - `POST /admission-campaigns/{id}:clone` → `.create`. This is a §6 sub-feature; add it to §16.

- [ ] **Step 1: Write the failing tests.**
  - `test_dates_outside_session_rejected`: `start_date` before the session's start returns 400 `{"start_date": ...}`.
  - `test_target_classes_must_belong_to_session`.
  - `test_publish_requires_publish_key`: `campaign.update` alone gets 403, and the 404 check is in cross-tenant.
  - `test_form_schema_rejects_31_fields_and_bad_key`.
  - `test_validate_form_data_required_and_select_option`.
  - `test_clone_remaps_classes_by_code`.
  - Cross-tenant entries for every route.
- [ ] **Step 2: Push. Red. Step 3: Implement. Step 4: Push. Green. Commit.**

### Task B3: Enquiries and leads (with import and the follow-up sweep)

**Files:**
- `apps/admissions/enquiries/…`, `apps/admissions/leads/…` (same five files plus tests each)
- `apps/admissions/leads/importing.py`, `apps/admissions/tasks.py`
- `config/settings/base.py` (`CELERY_BEAT_SCHEDULE["admissions-follow-ups"]`, hourly at minute 5)

**Interfaces:**
- Produces:
  - `create_enquiry(*, data, source, actor_id: UUID | None, tenant_id) -> Enquiry`: links `duplicate_of` in the response meta when an open enquiry has the same `phone` or `email`. It is not merged automatically.
  - `merge_enquiries(*, keep: Enquiry, drop: Enquiry, actor_id) -> Enquiry`: closes `drop` with reason `merged`. This is the §11 merge.
  - `convert_enquiry_to_lead(*, enquiry, assigned_to, actor_id) -> Lead`
  - `convert_lead(*, lead, campaign, actor_id) -> Application`: creates a `draft` application with `submitted_via=dashboard` and sets the lead's stage to `application_started`. The lead becomes `converted` when the application is submitted.
  - `import_leads_task`, via the `StudentImportViewSet` 202+job pattern.
  - `remind_tenant_follow_ups(tenant_id) -> int`
- Routes:
  - `/enquiries` (+ `:convert-to-lead`, `:merge`)
  - `/leads` (+ `:convert`), `POST /leads:import`
  - Filters as listed in §16 (`score__gte` is accepted and documented as inert until AI-ADM-01).

- [ ] **Step 1: Write the failing tests.**
  - `test_closed_enquiry_requires_reason`.
  - `test_duplicate_phone_flagged_in_meta_not_blocked`.
  - `test_reception_can_create_lead_not_convert`: the convert route requires `admissions.lead.convert`.
  - `test_lost_requires_reason`.
  - `test_convert_twice_is_409`.
  - `test_import_rows_dedupe_on_phone_and_report_errors_per_row`.
  - `test_follow_up_reminded_once_per_due_time`: the sweep runs twice and sends one notification; changing `next_follow_up_at` re-arms it.
  - `test_enquiry_received_notifies_handler_or_role`.
- [ ] **Step 2: Push. Red. Step 3: Implement.**
  - Register the notifications `admissions.enquiry-received` (in-app + email) and `admissions.followup-due` (in-app).
  - Recipients: `handled_by`/`assigned_to`, else `role_recipients(("admission_staff","reception"))`.
  - Emit with `transaction.on_commit` → a `TenantAwareTask`.
- [ ] **Step 4: Push. Green. Commit.**
- [ ] **Step 5: Docs and PR B.**
  - Module doc §4: add `enroll`.
  - §16: the colon actions above.
  - §20 "Built (PR B)".
  - Entity doc amendments (D7, D8, D10).
  - `project-status.md`.
  - Open PR B, then `change-reviewer`.

---

## PR C: `feat/admissions-pipeline` (backend, stacked on PR B)

### Task C1: Applications, the state machine and documents (staff side)

**Files:** `apps/admissions/applications/{serializers,viewset,urls,filters,services,state}.py`, `apps/admissions/application_documents/…`, tests

**Interfaces:**
- Produces:
  - `assert_transition(application, to: str) -> None`: raises `Conflict` (409, code `invalid_transition`).
  - `create_application(*, campaign, data, submitted_via, actor_id: UUID | None, tenant_id, actor_has_late_override: bool = False) -> Application`. The number is allocated at creation, including for drafts.
  - `submit_application(*, application, actor_id) -> Application`: sets `submitted_at`, flags duplicates in `meta.duplicates` by name + DOB + `guardian_phone` within the campaign, and emits `admission.application.submitted`. Two separate triggers follow (D3): `admissions.application-submitted` to the applicant (email, **no token** in the context) and `admissions.application-received` to staff (in-app + email).
  - `withdraw_application(*, application, reason, actor_id)`
  - `soft_delete_application(*, application, actor_id)` (and the purge path, if one exists): it also soft-deletes the `notifications` rows with `source_type="application"`, `source_id=application.id` and a non-null `recipient_email` (ADR-0042 §8). Every applicant `notify()` call passes that `source_type`/`source_id`. Every applicant trigger also registers an in-app template, because the notification row's title and body are rendered from it, even though in-app delivery is skipped for external recipients.
  - `is_complete(application) -> tuple[bool, list[str]]`: required fields plus every `required_documents` type with a `verified` row.
  - `issue_public_token(application) -> str`: rotates `public_token` to the new hash and returns the raw token. Callers are the public views after `replay_or_execute` (D5) and the staff `:reissue-token`.
  - `issue_tracking_link(application) -> str` and `exchange_tracking_link(*, tenant, raw_link: str) -> tuple[Application, str]`: the link is single-use (its hash is cleared on exchange) and expires after `TRACKING_LINK_TTL`.
  - Documents: `attach_document(*, application, document_type, file, actor_id)`, `verify_document(*, document, actor_id)`, `reject_document(*, document, reason, actor_id)`. A rejection sends `admissions.document-rejected` to the applicant. When all required documents are verified, `documents_pending → under_review`.
- Routes:
  - `/applications` (+ `:submit`, `:withdraw`, `:review`, which sets `under_review` and `reviewed_by`/`review_notes`, and `:reissue-token` → `admissions.application.update`, which returns `{token}` once)
  - `/application-documents?application=` (+ `:verify`, `:reject`), mapped to `admissions.application-document.verify`

- [ ] **Step 1: Write the failing tests.**
  - `test_closed_campaign_refuses_without_override`; `test_late_override_needs_campaign_update_key_and_is_audited`.
  - `test_every_disallowed_transition_is_409`: parametrised over the whole matrix from `state.py`.
  - `test_duplicate_applicant_flagged`.
  - `test_reject_requires_reason_and_notifies_applicant_email`.
  - `test_is_complete_lists_missing_required_docs`.
  - `test_token_stored_hashed`: the raw token appears nowhere in the DB row.
  - `test_soft_delete_application_soft_deletes_its_applicant_notifications`: the external rows are gone; staff rows for the same source are kept.
  - `test_reissue_token_invalidates_previous`.
  - `test_tracking_link_single_use_and_expires`.
  - `test_submitted_email_context_has_no_token`, and `test_staff_received_notification_has_no_token`.
  - Cross-tenant entries.
- [ ] **Step 2: Push. Red. Step 3: Implement. Step 4: Push. Green. Commit.**

### Task C2: Interviews

**Files:** `apps/admissions/interviews/…`

**Interfaces:**
- Produces:
  - `schedule_interview(*, application, scheduled_at, interviewer, duration_minutes, mode, location, actor_id) -> Interview`: the application moves to `interview_scheduled`, and `admissions.interview-scheduled` goes to the applicant (email) and the interviewer (in-app + email).
  - `reschedule_interview(...)`: the old row becomes `rescheduled` and a new row is created.
  - `record_result(*, interview, status: completed|no_show, score, recommendation, remarks, actor_id)`: `score` and `recommendation` are required when `completed`, and the application returns to `under_review`.
  - `cancel_interview(...)`
- Routes: `/interviews?date=&interviewer=` (+ `:record-result`, `:reschedule`, `:cancel`)

- [ ] **Step 1: Write the failing tests.**
  - `test_interviewer_must_be_active_staff`.
  - `test_interviewer_double_booked_overlap_is_400`.
  - `test_record_completed_requires_score_and_recommendation`.
  - `test_reschedule_keeps_history`.
- [ ] **Step 2–4: Red, implement, green. Commit.**

### Task C3: Decisions: draft, approve, return

**Files:** `apps/admissions/admission_decisions/{serializers,viewset,urls,filters}.py`, `services/{draft,approve}.py`, tests

**Interfaces:**
- Produces:
  - `draft_decision(*, application, decision, reason, offer_expires_at, waitlist_position: int | None, actor_id) -> AdmissionDecision`. It refuses unless `is_complete` (400 listing what is missing), and moves the application to `decision_pending`. `admissions.decision-pending` goes to holders of `admissions.decision.approve`.
  - `approve_decision(*, decision, actor_id, seat_override_reason: str | None) -> AdmissionDecision`:
    - takes `pg_advisory_xact_lock` on the campaign, then `select_for_update` on the decision, so seat counts and waitlist positions are read under the lock;
    - checks `actor_id != decision.created_by`;
    - supersedes the application's earlier `approved` decision in the same transaction (D7);
    - for accepts beyond `seats_target`, requires `seat_override_reason` (400 `seat_target_exceeded` with the counts otherwise);
    - waitlist positions are appended per `(campaign, class)`;
    - sets the application status from the outcome;
    - emits `admission.decision.made` and `admissions.decision-outcome` (email to the applicant).
  - `return_decision(*, decision, comment, actor_id)`: sets `returned` and restores the application's previous status: `waitlisted` when an approved waitlisted decision exists, otherwise `under_review` (D7).
- Routes: `POST /admission-decisions`, `GET /admission-decisions?status=&campaign=` (the approver queue), `:approve`, `:return`. Approve and return map to `admissions.decision.approve`. `admissions.decision-pending` recipients: `role_recipients` over the roles whose default keys include `admissions.decision.approve`, minus the drafter.

- [ ] **Step 1: Write the failing tests.**
  - `test_draft_refused_when_incomplete`.
  - `test_drafter_cannot_approve`.
  - `test_concurrent_approve_second_is_conflict` (`TransactionTestCase`, two threads).
  - `test_two_approvers_last_seat_one_needs_override` (`TransactionTestCase`): two applications and one seat left; exactly one approve succeeds without a reason.
  - `test_return_of_redraft_keeps_waitlisted`: waitlisted → draft accept → return leaves the application still `waitlisted` with the same position.
  - `test_accept_beyond_seats_requires_reason`.
  - `test_waitlist_positions_append_per_class`.
  - `test_reject_requires_reason`.
  - `test_new_decision_supersedes_waitlisted_decision`.
  - `test_outcome_email_to_applicant_external_recipient`.
- [ ] **Step 2–4: Red, implement, green. Commit.**

### Task C4: Enrollment handoff (D11)

**Files:**
- `apps/admissions/admission_decisions/services/enroll.py`
- `apps/api/apps/student_management/guardians/services.py` (new): `create_guardian`. Re-route `guardians/viewset.py` `GuardianViewSet.create` through it (the serializer validates, the service writes). Its test goes in `guardians/tests/test_services.py`, and the existing guardian endpoint tests must stay green unchanged.
- `admission_decisions/views` for `GET /admission-decisions/{id}/guardian-candidates` (`admissions.application.enroll`): `{id, first_name, last_name, phone, email, children_count}` for guardians whose phone equals `guardian_phone`.
- Tests: `admission_decisions/tests/test_enroll.py`

**Interfaces:**
- Consumes:
  - `create_student(*, campus, …, duplicate_override_reason, actor_id, tenant_id)` (`services.py:285`).
  - `add_emergency_contact(...)` (`services.py:441`).
  - `enroll_student(...)` (`services.py:610`).
  - `add_student_document(*, student, file, document_type, title, …)` (`services.py:482`).
  - `link_guardian` from **`student_management.student_guardians.services`** (the copy `student_guardians/viewset.py:12` routes; L40).
  - `core.files.services.copy_file` (A3). It cleans up its copy only when its own insert fails, so enroll copies documents **last**, and collects the copied keys: any exception inside the service deletes them before re-raising. A rollback after the service returns (`ATOMIC_REQUESTS=True`: idempotency record or response rendering) can still orphan copies; that remaining risk goes in `deferred-work.md` and ADR-0043 in C4's docs step. Test: a forced failure after the copies leaves no copied objects.
  - New: `create_guardian(*, first_name: str, last_name: str, phone: str, email: str | None, actor_id, tenant_id) -> Guardian`.
- Produces:
  - `enroll_applicant(*, decision, first_name, last_name, gender, campus, section, admission_date, relationship: str, guardian: Guardian | None, new_guardian: NewGuardian | None, roll_number=None, duplicate_override_reason=None, capacity_override_reason=None, actor_has_capacity_override=False, actor_id, tenant_id) -> Student`.
    - Exactly one of `guardian` and `new_guardian` must be given.
    - It requires an `approved` + `accepted` decision with `offer_confirmed_at`.
    - It runs D11's steps 1–6 under the campaign advisory lock plus `select_for_update` on the decision.
    - It sets `enrolled_student_id`, `enrolled_at` and the application status `enrolled`, and emits `admission.enrolled`.
  - `DOCUMENT_TYPE_MAP: dict[str, tuple[str, str | None]]`, the D11 table.
  - Route: `POST /admission-decisions/{id}:enroll`, mapped to `admissions.application.enroll`. The view also requires `students.student.create` and computes `actor_has_capacity_override` from `students.student.update`.

- [ ] **Step 1: Write the failing tests.**
  - `test_enroll_creates_student_guardian_contact_enrollment_documents`: assert each row exists; the guardian is primary and fee-responsible; the emergency contact carries the guardian's phone; each verified document is a **new** `student.document` File with the mapped type (e.g. `transfer_certificate` becomes `prior_transfer_certificate`).
  - `test_existing_guardian_linked_only_when_chosen`: with two guardians on one phone, the candidates list returns both, and the enroll links exactly the `guardian_id` sent.
  - `test_guardian_and_new_guardian_both_or_neither_is_400`.
  - `test_enroll_key_alone_without_student_create_is_403`.
  - `test_campus_required_when_application_and_campaign_have_none`.
  - `test_enroll_requires_confirmed_offer`.
  - `test_enroll_twice_creates_one_student` (`TransactionTestCase`, two threads).
  - `test_student_duplicate_rule_surfaces_as_400_not_500`.
  - `test_section_must_belong_to_campaign_session_and_class`.
  - `test_failure_mid_handoff_rolls_back_everything`: force `enroll_student` to raise; assert no student, guardian or link remains.
- [ ] **Step 2–4: Red, implement, green. Commit.**

### Task C5: Offer confirmation (staff), the lapse sweep and reminders

**Files:** `apps/admissions/admission_decisions/services/offers.py`, `apps/admissions/tasks.py`, `CELERY_BEAT_SCHEDULE["admissions-offers"]` (daily 06:30), `["admissions-interview-reminders"]` (daily 07:00)

**Interfaces:**
- Produces:
  - `confirm_offer(*, decision, actor_id: UUID | None) -> AdmissionDecision`: takes `select_for_update` and returns 409 `offer_expired` after `offer_expires_at`.
  - `lapse_and_remind_offers(tenant_id) -> int`: handles T-3 and T-1 via `offer_reminder_stage`, plus the lapse (D9) and `admissions.offer-lapsed` to approvers, naming the top waitlisted applicant.
  - `remind_interviews(tenant_id) -> int`
  - Staff route: `POST /admission-decisions/{id}:confirm-offer` → `admissions.application.update`, for parents who confirm at the desk.

- [ ] **Step 1: Write the failing tests.**
  - `test_confirm_after_expiry_is_409`.
  - `test_sweep_skips_confirmed_offer`.
  - `test_t3_then_t1_reminder_once_each`.
  - `test_lapse_notifies_approvers_with_top_waitlisted`.
  - `test_lapse_does_not_create_any_decision`.
  - `test_interview_reminder_sent_day_before` (moved from C2: the sweep is built here).
- [ ] **Step 2–4: Red, implement, green. Commit.**

### Task C6: Reports and export

**Files:** `apps/admissions/reports/{services,viewset,urls}.py`, tests

**Interfaces:**
- Produces: `funnel`, `campaign_performance`, `lead_pipeline`, `application_register`, `interview_outcomes` and `waitlist`, each `(filters: AdmissionReportFilters) -> list[dict]`. Filters are campaign, session, campus, class, source, stage and date range, per §13.
- Routes:
  - `GET /reports/admissions-<kind>` (`admissions.report.view`)
  - `POST` to the **same path** for export (`required_permission_map={"post": "admissions.report.export"}`, as `fees_finance/urls.py:209` and `views.py:1747` do), rendered by `core.exports.tabular.render`.
- Campaign performance omits fee income (D1).

- [ ] **Step 1: Write the failing tests.**
  - `test_funnel_counts_and_rates_on_known_fixture`: a fixture of 10 enquiries, 6 leads, 4 applications, 3 interviewed, 2 accepted and 1 enrolled gives exact rates.
  - `test_waitlist_ordered_with_lapse_history`.
  - `test_export_requires_export_key`.
  - `test_csv_cells_spreadsheet_safe`: imported lead cells are stored raw, so the export must neutralise a cell starting with `=`, `+`, `-` or `@`; the test covers all four.
  - `test_report_query_count_constant`: `assertNumQueries` gives the same count for 5 and for 50 rows.
- [ ] **Step 2–4: Red, implement, green. Commit.**
- [ ] **Step 5: Docs and PR C.**
  - Module doc §7.1 marks the fee branch deferred and adds `offer_lapsed`.
  - §11; §12 adds `offer-lapsed` and `application-received`, and splits the applicant and staff rows; §16 adds `:reissue-token`; §20.
  - `deferred-work.md`; `project-status.md`.
  - Regenerate the contract.
  - Open PR C, then `change-reviewer`.

---

## PR D: `feat/admissions-public-api` (backend, stacked on PR C)

### Task D1: Public campaigns and enquiries, CORS

**Files:**
- `apps/admissions/public/{views,serializers,services,urls}.py`, `public/tests/`
- Modify: `apps/api/apps/website_cms/cors.py`: allow `CONTACT_PATH` **or** any path under `PUBLIC_ADMISSIONS_PREFIX = "/api/v1/public/admissions/"`. Keep one receiver and add a test there.
- Modify: `apps/website_cms/public/urls.py` or `config/api_v1.py` (mount `public/admissions/`)
- Modify: `core/tenancy/middleware.py` (already exempts `/api/v1/public/`; just verify)
- Modify: `config/settings/base.py` `CORS_ALLOW_HEADERS`: add `x-application-token` and `cf-turnstile-response`, with a preflight test in `tests/test_cors_headers.py` (L23)
- Create: `apps/website_cms/public/request.py` (see Interfaces); modify `public/views.py` and `contact_views.py` to import from it

**Interfaces:**
- Consumes: `_tenant_for`-equivalent resolution, `bound_website_tenant`, `PublicFormThrottle`, `PublicFormTenantThrottle`, `replay_or_execute`, `require_captcha`, `client_ip`. Factor `_tenant_for`, `_json_body` **and `bound_website_tenant`** out of `public/views.py`/`contact_views.py` into `apps/website_cms/public/request.py`: `tenant_for_request(request) -> Tenant`, `json_body(request, *, max_bytes) -> dict`, `bound_website_tenant(tenant, *, require_live=True)`. `public/views.py` is an ADR-0013 internal module (`tests/test_import_boundaries.py:29`), so admissions may import only from `request.py`. Behaviour is unchanged, and the existing website_cms public tests stay green.
- `require_idempotency_key(request) -> str`: 400 `idempotency_key_required` when the header is missing.
- Produces:
  - `PublicAdmissionsView` (base: `authentication_classes = []`, `AllowAny`, `JSONParser`, throttles, a `required_feature`-equivalent check inside the bound block);
  - `PublicCampaignListView`, `PublicEnquiryCreateView`.

- [ ] **Step 1: Write the failing tests.**
  - `test_unpublished_or_closed_campaign_not_listed`.
  - `test_module_off_is_404`.
  - `test_enquiry_requires_captcha`.
  - `test_honeypot_returns_201_and_stores_nothing`.
  - `test_body_over_8kb_is_413`.
  - `test_origin_of_other_school_is_404`.
  - `test_cors_allows_admissions_prefix_for_tenant_origin_only`.
  - `test_replayed_submission_does_not_reverify_captcha`: the fake verifier counts calls, and the count is 1 after two POSTs with the same key.
  - `test_retry_with_new_captcha_header_replays_not_422`.
  - `test_missing_idempotency_key_is_400`.
  - `test_preflight_allows_token_and_captcha_headers_for_tenant_origin` (OPTIONS with PATCH and the two headers).
  - `test_captcha_expected_host_is_platform_subdomain_even_on_custom_domain_origin` (D2b).
- [ ] **Step 2–4: Red, implement, green. Commit.**

### Task D2: Public applications and the token

**Files:** `apps/admissions/public/{application_views,token}.py`, tests; throttle class `PublicApplicationTokenThrottle` in `core/api/throttling.py`

**Interfaces:**
- Produces:
  - `application_for_token(*, tenant, raw_token: str | None) -> Application`: hashes the token, looks it up and compares with `hmac.compare_digest`. Any failure raises `NotFound`.
  - Views for every row of the public table, except the documents rows.
  - The create/submit response includes `token`, minted **after** `replay_or_execute` returns (D5); `execute()`'s stored response never contains it.
  - `request_link` and `exchange_link` views. The emailed link is `https://<slug>.<PLATFORM_DOMAIN>/admissions/track#l=<link>`, built from settings and the tenant slug, never a hardcoded domain.
  - Token routes are bound with `require_live=False`.

- [ ] **Step 1: Write the failing tests.**
  - `test_create_returns_token_once_and_get_never_returns_it`.
  - `test_token_from_other_tenant_is_404_and_indistinguishable`: the response bodies are byte-equal.
  - `test_patch_only_while_draft`.
  - `test_form_data_validated_against_campaign_schema`.
  - `test_status_payload_hides_staff_fields`: no `review_notes`, interviewer remarks, score, waitlist position or staff names.
  - `test_confirm_offer_via_token`.
  - `test_withdraw_via_token`.
  - `test_token_throttle_per_token`.
  - `test_raw_token_in_no_table`: after create, a replay, submit, request-link and a decision email, scan the text and JSON columns of `applications`, `idempotency_records`, `notifications` and `delivery_logs` for the raw session token.
  - `test_replay_issues_fresh_token_and_old_one_is_404`.
  - `test_request_link_always_202_unknown_or_mismatched_email`.
  - `test_exchange_link_single_use`.
  - `test_token_routes_work_when_site_offline`.
- [ ] **Step 2–4: Red, implement, green. Commit.**

### Task D3: Public document upload (ADR-0043, part 2)

**Files:** `apps/admissions/public/document_views.py`, tests

**Interfaces:**
- Consumes: `create_upload(..., actor_id=None, presign="post")`, `confirm_upload(file=…, actor_id=None)`, `attach_document`.
- Produces: the `POST application/documents` and `POST application/documents/{id}:confirm` routes.
  - Uploads are allowed only while the application is `draft`, `submitted`, `under_review` or `documents_pending`.
  - Re-uploading a `rejected` type creates a new row, and the rejected row stays as history.
  - Caps are `MAX_UPLOADS_PER_TYPE` and `MAX_UPLOADS_PER_APPLICATION`, counting confirmed and live pending files; over the cap is 409 `upload_limit_reached`.
  - `:confirm` loads the File through `File.objects.alive()` and requires its id to belong to the token's application (404 otherwise); core `confirm_upload`'s conditional write (A3) returns 409 when the sweep got there first.
  - `:confirm` maps core's missing-object 400 to 409 `upload_missing`, in this view only.

- [ ] **Step 1: Write the failing tests.**
  - `test_presign_returns_post_policy_for_allowed_type`.
  - `test_document_type_not_in_campaign_checklist_or_other_is_400`.
  - `test_confirm_without_object_is_409_and_slot_stays_open`.
  - `test_upload_refused_after_decision`.
  - `test_per_type_and_total_caps_count_confirmed_and_live_pending`: a swept pending file frees its slot.
  - `test_confirm_of_another_applications_file_is_404` and `test_confirm_of_a_swept_file_is_409`.
  - `test_reupload_after_reject_keeps_history`.
- [ ] **Step 2–4: Red, implement, green. Commit.**
- [ ] **Step 5: Docs and PR D.**
  - Complete ADR-0043: token hashing; minting after the idempotency layer; fragment + header; request-a-link and its accepted 15-minute exposure in `delivery_logs`; desk re-issue; the upload transport, caps and sweep; HEAD-only verification.
  - Module doc §16 public routes replaced by the table above; `website-cms.md` §17.
  - Live-lane API spec `e2e/tests/live/api/admissions-public.spec.ts` (with the fake CAPTCHA in the live stack).
  - Contract regenerated.
  - Open PR D, then `change-reviewer`.

---

## PR E: `feat/admissions-website` (renderer, stacked on PR D)

### Task E1: Enquiry form, apply form and Turnstile widget

**Files:**
- Modify: `apps/website/src/lib/public-api.ts`: `admission_enquiry` now posts to `public/admissions/enquiries`. Add the typed calls `listCampaigns`, `createApplication`, `getApplication`, `patchApplication`, `submitApplication`, `presignDocument`, `confirmDocument`, `confirmOffer`, `withdraw`, `requestLink` and `exchangeLink`, all from the generated contract. The CAPTCHA token goes in `CF-Turnstile-Response` and the session token in `X-Application-Token`.
- Modify: `apps/website/src/lib/env.ts` (the `TURNSTILE_SITE_KEY` field), `infra/terraform/envs/{staging,production}/` (pass `TURNSTILE_SITE_KEY` to the website task, with its variables, tfvars examples and tftests; L91), and the renderer's fake mode, which emits `pass:<action>@<host>`.
- Modify: the renderer's runtime config: `TURNSTILE_SITE_KEY` and `PLATFORM_DOMAIN` (reuse it if it already exists). On a custom-domain host, `application_form` and the Track link render a link card to `https://<slug>.<PLATFORM_DOMAIN>/admissions/…` (D2b).
- Create: `apps/website/src/components/turnstile.tsx` (`"use client"`, explicit render, `onToken`, a reset after each failed submit).
- Create: section type `application_form`:
  - add it in `apps/api/apps/website_cms/constants.py`, `themes/default.json` and the schema (prop `campaign_id: string | null`, where null means the parent picks from the open campaigns);
  - renderer `apps/website/src/themes/default/sections/application-form.tsx`;
  - register it in `themes/default/index.ts`;
  - add it to the default Admissions page seed below `admissions_cta`.
- Create: `apps/website/src/components/application-form/{fields,form,use-application-draft}.tsx`.
  - Fields are rendered from `form_schema`, with zod limits that mirror D12.
  - The draft is saved via PATCH, with the token kept in `sessionStorage`.
  - After submit, a confirmation screen shows the tracking link once with "Bookmark this page" and states that a phone-only applicant should ask the school's office for the link. It then goes to `/admissions/track#t=`.
- Modify: if a CSP is added later, `challenges.cloudflare.com` must be allowed in `script-src`/`frame-src`. Today there is none; note it in `apps/website/AGENTS.md`.

- [ ] **Step 1: Write the failing tests** (Jest + RTL; the website project is mocked).
  - `renders_fields_from_form_schema`.
  - `submit_disabled_until_turnstile_token`.
  - `server_field_errors_mapped_to_inputs`.
  - `same_idempotency_key_reused_on_retry`, and `captcha_token_sent_in_header_not_body`.
  - `custom_domain_host_renders_link_card_to_platform_subdomain`.
  - `zod_limits_match_D12_budget`.
  - `waf_html_403_shows_generic_retry_message`: a non-JSON 403 shows the friendly error, not a crash.
- [ ] **Step 2–4: Red, implement, green. Commit.**

### Task E2: The tracking page

**Files:** `apps/website/src/app/admissions/track/page.tsx` (a server shell with `Referrer-Policy: no-referrer` and `robots: noindex`) and `track-client.tsx` (reads `location.hash`, then calls the API with the header)

- [ ] **Step 1: Write the failing tests.**
  - `reads_token_from_fragment_never_query`.
  - `shows_checklist_with_rejection_reason_and_upload_button`.
  - `upload_posts_form_to_s3_no_cors_then_confirms`: assert `fetch` is called with `mode: "no-cors"`, then `:confirm`.
  - `file_part_appended_last_after_policy_fields`.
  - `email_me_my_link_always_shows_check_your_inbox`.
  - `link_fragment_exchanged_then_replaced_with_session_token` (`history.replaceState` removes `#l=`).
  - `confirm_offer_hidden_after_expiry`.
  - `invalid_token_shows_not_found`.
  - Playwright (mocked `website` project): `e2e/tests/website/admissions-apply.spec.ts`, a happy path from the apply form to tracking.
- [ ] **Step 2–4: Red, implement, green. Commit.**
- [ ] **Step 5: Docs and PR E.** `website-cms.md` (the new section type), `apps/website/AGENTS.md`, `project-status.md`. Open PR E, then `change-reviewer`.

---

## PR F: `feat/admissions-dashboard-funnel` (dashboard, stacked on PR D)

### Task F1: Services, shell, campaigns

**Files:**
- `apps/dashboard/src/services/modules/admissions/{campaigns,enquiries,leads,applications,application-documents,interviews,decisions,reports}/` (the `schoolhub-api-services` layout); `services/endpoints-admissions.ts`
- `apps/dashboard/src/features/admissions/admissions-sections.ts`, `admissions-labels.ts`, `admissions-status-badge.tsx`
- `src/config/menu-config.ts` (group `{ title: "Admissions", module: "admissions", children: sectionMenuItems(ADMISSIONS_SECTIONS) }`), `src/config/paths.ts`
- `src/app/(app)/admissions/{layout,page}.tsx`, `campaigns/page.tsx`
- `features/admissions/campaigns/` (directory table, filters, form dialog with a **form-field builder** for D12's six types, a required-documents checklist picker, and publish, close and clone dialogs)

- [ ] **Step 1: Write the failing tests.**
  - `menu shows Admissions only with an admissions.* key`.
  - `campaign form rejects end before start`.
  - `field builder enforces key pattern and 30 max`.
  - `publish button hidden without admissions.campaign.publish`.
  - `clone dialog requires target session`.
- [ ] **Step 2–4: Red, implement, green. Commit.**

### Task F2: Enquiries and leads

**Files:** `features/admissions/{enquiries,leads}/…`, `app/(app)/admissions/{enquiries,leads}/page.tsx`, the lead import wizard (reuse the student import wizard's components)

- [ ] **Step 1: Write the failing tests.**
  - `quick capture enquiry form submits with source walk_in by default`.
  - `duplicate warning from meta shown with link`.
  - `lead queue sorted by next_follow_up_at, overdue highlighted`.
  - `lost stage requires reason`.
  - `convert to application navigates to the new draft`.
  - `import shows per-row errors from the job result`.
- [ ] **Step 2–4: Red, implement, green. Commit.**
- [ ] **Step 3b:** Mocked Playwright `e2e/tests/dashboard/admissions-funnel.spec.ts`.
- [ ] **Step 5: Docs and PR F.** Module doc §20 "Built (dashboard, PR F)". Open PR F, then `change-reviewer`.

## PR G: `feat/admissions-dashboard-pipeline` (dashboard, stacked on PR F)

### Task G1: Applications and the application page

**Files:** `features/admissions/applications/…`, `app/(app)/admissions/applications/{page,[id]/page}.tsx`. The application page has tabs for Overview (form data), Documents (verify, reject with reason, staff upload via the normal `/files` PUT flow), Interviews and Decision.

- [ ] **Step 1: Write the failing tests.**
  - `actions offered match status`: buttons are derived from the same transition list the API exposes; e.g. there is no Draft decision while incomplete, and the missing items are listed.
  - `reject document requires reason`.
  - `late application shows override reason field only for campaign.update holders`.
  - `reissue token shows link and QR once and warns the old link stops working`.
- [ ] **Step 2–4: Red, implement, green. Commit.**

### Task G2: Interviews, the decision queue and enroll

**Files:** `features/admissions/{interviews,decisions}/…`, `app/(app)/admissions/{interviews,decisions}/page.tsx`

- [ ] **Step 1: Write the failing tests.**
  - `interviews list grouped by date with record result dialog requiring score and recommendation when completed`.
  - `approve button hidden on decisions the viewer drafted`: the server is still the enforcement.
  - `seat_target_exceeded refusal reopens dialog with override reason`.
  - `enroll dialog prefills split name and requires section from the campaign session and class`.
  - `enroll dialog lists guardian candidates and requires an explicit link-or-create choice` (no default selection).
  - `enroll dialog requires relationship, and campus when the application has none`.
  - `enroll action hidden without students.student.create` (the server is still the enforcement).
  - `enroll success links to the new student`.
- [ ] **Step 2–4: Red, implement, green. Commit.**

### Task G3: Reports, live lane, docs, PR G

- [ ] **Step 1: Write the failing tests.** `reports render each kind with filters in URL`; `export requires admissions.report.export`.
- [ ] **Step 2:** Live-lane journey `e2e/tests/live/admissions-journey.spec.ts`: a campaign, a public application (fake CAPTCHA), a document uploaded through the presigned POST to the live stack's S3-compatible store, document verify, an interview, a draft by user A, approval by user B, a token confirm, then enroll (create a new guardian). Assert the student exists in `/students` with a guardian, an emergency contact, an enrollment and the copied document.
- [ ] **Step 3: Docs and PR G.** Module doc §20 "Built (dashboard, PR G)"; `project-status.md` (admissions full-stack); `agent-lessons.md` if a reviewer caught anything. Open PR G, then `change-reviewer`.

---

## Verification

- CI green on every PR (`api`, `frontend`, `repo-hygiene`, `infra-terraform` for PR A). `e2e-live` dispatched manually on PR G's branch.
- The OpenAPI diff in each backend PR matches only the routes that PR lists.
- In PRs A and D, `change-reviewer` runs the security pass (unauthenticated input, files, PII, tenancy).

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-09
- **Verdict:** REVISE. The architecture is sound, but the enrollment handoff could not succeed as written, the raw token was persisted in idempotency and delivery rows, and Turnstile hostname provisioning for custom domains was missing.
- **Findings addressed:**
  1. D11 adds `add_emergency_contact` before `enroll_student` (the prerequisite at `student_management/services.py:555`). C4 test asserts the contact row.
  2. D11 copies each verified document to a new `student.document` File (`core.files.services.copy_file`, A3) and maps the types explicitly; `assert_file_usable` is untouched.
  3. D11/C4 signatures fixed: the guardian's first and last name, `relationship`, `campus`, `duplicate_override_reason`, `link_guardian` from `student_guardians.services`, and `GuardianViewSet.create` routed through `create_guardian`.
  4. Guardian phone matches are listed as candidates and staff choose; there is no auto-link. Tested with two guardians on one phone.
  5. The raw token is minted after `replay_or_execute` and never stored. Emails carry no session token (user chose request-a-link, a 15-minute single-use link). Staff and applicant triggers are split. `test_raw_token_in_no_table` covers all four tables.
  6. The CAPTCHA token travels in `CF-Turnstile-Response`, outside the fingerprint. `Idempotency-Key` is required. The siteverify key is `uuid5(tenant, key)`. A retry with a new CAPTCHA header replays.
  7. User chose subdomain apply for custom-domain schools (D2b). Widget-API provisioning is deferred. `expected_hosts` is the platform subdomain.
  8. `x-application-token` and `cf-turnstile-response` are in `CORS_ALLOW_HEADERS`, with a preflight test.
  9. `bound_website_tenant` moved to `website_cms/public/request.py` with the other helpers. `require_live=False` on token routes.
  10. Upload caps per type and per application, counting confirmed and pending files, plus the `expire_pending_uploads` sweep (which also deletes objects; versioning keeps them 90 days).
  11. POST policy pinned to the exact size, `Fields` Content-Type, `_signing_client`, the 409 `upload_missing` mapped in the admissions view only, the file part last, and HEAD-only verification recorded.
  12. A campaign advisory lock in approve and enroll. Race tests are `TransactionTestCase`s (L30).
  13. Two partial uniques; supersede on approve; a returned re-draft restores `waitlisted`.
  14. Enroll also requires `students.student.create`; the capacity override comes from `students.student.update`.
  15. User chose `guardian_email` optional everywhere. The phone-only gap is in deferred-work, recovery is the desk `:reissue-token`, and the form copy says so.
  16. D12 byte budget: per-field and per-schema limits, mirrored in zod.
  17. Report export is `POST` to the same path, following fees-finance.
  18. Turnstile `action` check, staging gets its own real widget (not test keys), the XOR CHECK, and `ImproperlyConfigured` instead of 403.
  19. Number-pattern helpers promoted to `core/tenancy/numbering.py`; `public_uploadable` vs `portal_uploadable` justified.
  20. The ADR index, `api-architecture.md` §2.8 and `security.md` are in PR A's docs steps.
- **Unresolved:** none. The user decided findings 5, 7 and 15 on 2026-12-09.

## Independent review (amendments, 2026-12-10)

- **Reviewer:** plan-reviewer agent, 2026-12-10
- **Verdict:** REVISE. The amendments 41bfee36..6da696dc are sound and agree with ADR-0041 §4/§7, ADR-0042 §8 and ADR-0043 §6; the application-number grammar matches the promoted helper. Five fixes were required: D3 confirm vs sweep (conditional write in core `confirm_upload` requiring `deleted_at IS NULL`); C4 copy cleanup under `ATOMIC_REQUESTS`; stale A1 Step 4 and D3 test name; E1 Files list for the site-key wiring; missing tests for the sweep delete, D3 404/409 and fake scope.
- **Findings addressed:** all five. Core `confirm_upload` becomes a conditional `alive().filter(status=pending).update()` in PR A's fix wave; A1 Step 4, D3's tests and E1's Files list are corrected; tests added to A1, A3 and D3; "live pending" defined.
- **Unresolved:** none. Ruling: the C4 orphan risk after the service returns is recorded as deferred, not fixed.
