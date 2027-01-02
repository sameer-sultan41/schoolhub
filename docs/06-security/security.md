# Security Requirements

> **Agent Context**
> **Summary:** The complete security requirement register (scope §17) as numbered requirements **SEC-01 … SEC-21**, each with mitigation/implementation notes. Authentication detail defers to `auth-and-rbac.md`; tenant-isolation detail defers to `multi-tenancy.md`; AI data handling defers to `ai-governance.md`. Security is a first-class requirement: every SEC item maps to tests or checks in `testing-strategy.md`.
> **Co-load with:** [`../02-architecture/auth-and-rbac.md`](../02-architecture/auth-and-rbac.md) · [`../02-architecture/multi-tenancy.md`](../02-architecture/multi-tenancy.md) · [`../07-quality/testing-strategy.md`](../07-quality/testing-strategy.md) · [`../04-ai/ai-governance.md`](../04-ai/ai-governance.md)

## Principles

1. **Defense in depth** — isolation and authorization enforced at database, ORM, API, and UI layers; the database is authoritative.
2. **Deny by default** — no endpoint ships without a declared permission key; no module runs without its feature flag.
3. **Children are data subjects** — the platform stores minors' PII; privacy requirements (SEC-17) constrain every other feature, including AI.
4. **Everything audited** — mutations and security events are append-only logged (SEC-14).
5. **Secure by default** — new features ship flag-off, new endpoints ship permission-guarded, new tables ship with RLS; the safe state is always the default state.
6. Alignment target (recommendation): OWASP ASVS Level 2 for the application, OWASP Top 10 coverage verified each release.

## SEC-01 Authentication Hardening

**Requirement:** All human and machine access authenticates via the central auth layer; no alternative login paths.
**Implementation** (full detail: [`auth-and-rbac.md`](../02-architecture/auth-and-rbac.md) §1):
- JWT access (15 min) + rotating refresh (30 days); refresh reuse revokes the whole token family (theft detection).
  *As built ([ADR-0065](../decisions/0065-json-refresh-tokens-for-non-browser-clients.md)):* a reused token is refused; revoking its family is not built yet. A client that is not a browser carries its refresh token in JSON; the browser's cookie token never appears in a response body.
- Login rate limiting per account and per IP; lockout with exponential backoff; secure one-time-token reset. *As built ([ADR-0084](../decisions/0084-password-lockout.md)):* ten wrong passwords in a row lock the account for a minute, doubling up to 15 minutes, never for good; every refusal is the same 401 after the same number of password hashes; checks of a signed-in person's current password are limited per user.
- Machine access (website renderer → API) uses scoped, read-only tokens ([`api-architecture.md`](../02-architecture/api-architecture.md) §2.2) — never shared human credentials.
- Impersonation by platform support only via audited, time-boxed elevation grants with visible banner. *As built ([ADR-0037](../decisions/0037-impersonation-grants.md)):* a hashed, single-use, two-minute handoff code becomes an access-only token (`act`, `grant_id`, `amr=["impersonation"]`, no refresh); the grant and its holder are re-checked on every request (401 `impersonation_ended`); password and MFA changes are refused under it; every grant, exchange, release, revocation and expiry is a security event.

## SEC-02 Role-Based Access Control

**Requirement:** Every API endpoint declares a required permission key; record scopes constrain rows; no direct user→permission grants; student/guardian accounts can never hold staff keys.
**Implementation** (detail: auth-and-rbac.md §2–3):
- Declared permission decorators per endpoint, published in OpenAPI — an undecorated endpoint fails CI.
- Record-scope filters (`own`/`assigned`/`campus`/`all`) applied in base querysets, never in view code.
- Approval steps enforce segregation of duties (initiator ≠ approver); financial permissions always audited with amounts.
- Verified by the RBAC permission-matrix test suite ([`../07-quality/testing-strategy.md`](../07-quality/testing-strategy.md) §4).

## SEC-03 Tenant Isolation

**Requirement:** No user, job, AI feature, file URL, search query, or report may ever read or write another tenant's data. Cross-tenant references in payloads return `404` (never `403`) to avoid existence leaks.
**Implementation:** PostgreSQL RLS on every tenant-owned table with a non-`BYPASSRLS` app role; ORM default tenant manager; storage key prefixes + tenant-checked signed URLs; `tenant_id`-filtered search indexes. Detail: [`multi-tenancy.md`](../02-architecture/multi-tenancy.md) §3.
**Test mandate:** CI runs a **cross-tenant access test for every endpoint class of every module** — reads and writes attempted with another tenant's IDs must fail. A module cannot merge without these tests (testing-strategy.md §3).

## SEC-04 Password Security

**Requirement:** Argon2id hashing (no reversible storage anywhere, including logs); minimum 10 characters with breach-list (k-anonymity) check; no forced periodic rotation (NIST-aligned); no password hints or security questions.
**Implementation:** Password fields excluded from serializers, logs, and audit `before/after` snapshots. Reset tokens single-use, 15-minute expiry, delivered via verified email/SMS. Bulk-created student accounts get random initial passwords with forced change on first login. A password reset ends every session; a password change ends every session but the caller's, whose refresh token is replaced ([ADR-0065](../decisions/0065-json-refresh-tokens-for-non-browser-clients.md)).

## SEC-05 Session Management

**Requirement:** Users can list and revoke their active sessions/devices; admins can force logout; refresh-token theft is detected and contained.
**Implementation:** Server-side refresh-token registry with rotation; reuse of a rotated token revokes the whole family. Web refresh token in HttpOnly, Secure, SameSite=Lax cookie; access token in memory only (never localStorage). A client that is not a browser opts in to JSON at sign-in and keeps its refresh token in the platform's secure storage ([ADR-0065](../decisions/0065-json-refresh-tokens-for-non-browser-clients.md); family revocation is not built yet). Idle and absolute session lifetimes configurable per tenant for staff roles (recommendation: 12 h idle / 30 d absolute).

## SEC-06 MFA / 2FA Readiness

**Requirement:** TOTP MFA available at launch for platform roles and tenant owners/admins; per-tenant policy can enforce MFA for all staff; architecture supports adding SMS-OTP/WebAuthn without contract changes.
**Implementation:** `second_factor` step in the login state machine (auth-and-rbac.md §1); recovery codes generated at enrollment; MFA changes are security-audited events.
**As built (school staff and platform users, [ADR-0085](../decisions/0085-two-step-sign-in-for-school-staff.md)):** TOTP via `pyotp` in `apps/api/core/rbac/mfa.py`; the secret encrypted with `INTEGRATIONS_ENCRYPTION_KEYS`; replay prevented by the stored last time step; a per-account lockout that doubles every `MFA_MAX_FAILED_ATTEMPTS` consecutive wrong codes and holds until it is lifted (`create_platform_admin --unlock-mfa`, `reset_school_user_mfa --unlock`, or a reset) at 100, so no more than 100 consecutive failures are possible (NIST SP 800-63B §5.2.2); ten SHA-256-hashed single-use recovery codes; tokens carry `amr` and the platform console requires `"otp"`; no self-service disable for a platform user (`create_platform_admin --reset-mfa`). Any staff member may turn it on, and off with their password and a factor; a colleague who covers their roles resets a lost one (`POST /staff/{id}:reset-mfa`), and SchoolHub support resets a sole owner's. The holder is emailed about each change. Per-tenant enforcement is deferred (`docs/deferred-work.md`).

## SEC-07 API Security

**Requirement:** All API traffic over TLS; authentication on every endpoint (public website content endpoints use scoped read-only machine tokens); standard security headers; no sensitive data in URLs or query strings.
**Implementation:**
- Security headers: HSTS, `X-Content-Type-Options: nosniff`, frame-ancestors denial; strict CORS allowlist per environment.
- Error responses never leak stack traces, SQL, or internal paths (RFC 9457 envelope, api-architecture.md §2.3).
- `X-Request-ID` on every response for forensic correlation with logs and audit rows.
- OpenAPI spec reviewed each release for unintentionally unauthenticated endpoints; the endpoint registry drives this check.
- **The public content API** ([ADR-0039](../decisions/0039-public-content-api.md)):
  - Every `/api/v1/public/` route is either machine-guarded (scope `website.public-content.view`, tokens rotated with overlap, constant-time compare, per-host throttle) or one of a short anonymous allowlist, enforced by `PublicEndpointContractTests`.
  - Three anonymous routes exist besides the payment callback: `GET /public/files/{tenant_id}/{file_id}` (302 for a `ready`, `public`, live file of an operational school, an identical 404 for every other case, 120/min per IP and file), `POST /public/contact-submissions` (see SEC-16) and `GET /public/certificates:verify?code=…` (five facts about one certificate, an identical 404 for every other code, 30/min per IP, never cached; [ADR-0050](../decisions/0050-public-certificate-check.md)). That code is in a query string, so the API's log lines and gunicorn's access log leave query strings out; gunicorn's error log still writes the full URL when a worker times out. A file's visibility is recomputed from published content, so a draft's media is never served; a link already issued stays valid for up to about 65 minutes after unpublishing.
  - The preview token is in a query string in one place only: the editor's link to the renderer, `/api/preview?token=…`, so for its 600 s life it can appear in that request's access log and the browser's history. On the renderer-to-API hop it travels only in the `X-Preview-Token` header, never a query string, so it stays out of the API's logs. It is signed, bound to one school and one page, and expires after 600 s. The renderer keeps it in one httpOnly, Secure, `SameSite=Lax` cookie of the same lifetime, and that cookie is the only preview switch: Next's Draft Mode is not used, because its `__prerender_bypass` cookie is one value for the whole build and would unlock uncached renders on every school's host. Only the `pages` and `site` reads send the token, uncached; a refused token falls back to the cached published read. The API counts reads carrying the header in their own bucket, per (machine client, school host) (`public_preview`, 60/min), instead of the per-host machine quota, so forged cookies replayed against a school can only exhaust that school's previews (which then show published content); its published reads and every other school are unaffected.
  - Branding values reach the page as CSS custom properties only after a per-key pattern check, and every link field passes `safe-url`.
  - CORS: a receiver (`website_cms/cors.py`) allows a school's own origin on `/api/v1/public/` only, resolved from the database, cached 60 s, https only outside `DEBUG`, and closed on any error.

## SEC-08 Input Validation

**Requirement:** All input validated server-side at the serializer layer with **field allowlists** — unknown fields rejected, types/lengths/ranges enforced; client-side validation is UX only.
**Implementation:**
- DRF serializers with explicit `fields` lists — `__all__` is banned on writable serializers (lint rule).
- Filterable/sortable query params whitelisted per endpoint (api-architecture.md §2.4); unknown params rejected.
- File metadata validated separately (SEC-12); numeric money fields validated as decimals with currency-aware precision.
- Import pipelines validate row-by-row with a full error report before anything is applied ([`../07-quality/non-functional.md`](../07-quality/non-functional.md) §10).

## SEC-09 SQL Injection Prevention

**Requirement:** No string-built SQL. All data access goes through the ORM with parameterized queries.
**Implementation:** Raw SQL (`.raw()`, `cursor.execute`) requires explicit security review and a code-owner approval, is parameterized only, and is limited to migration/reporting code. Lint rule flags raw-SQL usage in CI. RLS provides a second barrier: even an injected query runs inside the tenant's row visibility.

## SEC-10 XSS Protection

**Requirement:** No untrusted content is rendered as HTML anywhere in dashboard or public websites.
**Implementation:** React/Next.js auto-escaping as baseline; `dangerouslySetInnerHTML` banned except for the CMS rich-text path, which sanitizes server-side against an element/attribute allowlist. **Content-Security-Policy** on all surfaces (recommendation: default-src 'self', no inline script, nonce-based where needed). User uploads never served from the app origin (SEC-12).

## SEC-11 CSRF Protection

**Requirement:** All cookie-authenticated flows are CSRF-protected.
**Implementation:** The refresh-token cookie endpoint uses SameSite=Lax plus a double-submit CSRF token; bearer-token API calls are inherently CSRF-safe, and so is a refresh token sent in the body ([ADR-0065](../decisions/0065-json-refresh-tokens-for-non-browser-clients.md)): the request then ignores the cookie. Public website forms (admissions/contact) use per-form tokens plus SEC-16 throttles.

## SEC-12 Secure File Uploads

**Requirement:** Uploaded files cannot execute, cannot be mistyped, cannot exceed limits, and are only reachable by authorized tenant members.
**Implementation:** presigned-URL two-step upload (api-architecture.md §2.8) with:
- **Type validation:** extension **and** magic-byte content-type check must agree; per-type allowlists (a student-document slot accepts PDF/JPEG/PNG, nothing else).
- **Size limits** per file type and per plan quota; filename normalization (no path traversal, no unicode tricks).
- **Antivirus scan** (e.g. ClamAV — recommendation) before a file flips from `pending` to `ready`; detections quarantined and alerted (SEC-19).
- **No inline execution:** private bucket; delivery only via short-lived tenant-checked signed URLs; `Content-Disposition: attachment` for non-image types; SVG never served inline without sanitization; uploads never served from the application origin (CSP-relevant, SEC-10).
- **Tenant scoping:** storage keys prefixed `tenants/{tenant_id}/…`; signed-URL issuance re-checks the requester's tenant and permission.

## SEC-13 Encryption

**Requirement:** All data encrypted in transit and at rest; extra-sensitive fields encrypted at column level.
**Implementation:**
- **Transit:** TLS 1.2+ everywhere (external and service-to-service); HSTS preload; auto-renewed certificates including tenant custom domains.
- **At rest:** disk/volume encryption for database, backups, and object storage (provider-managed keys minimum; KMS-managed recommended).
- **Column-level (application-layer) encryption** for the most sensitive fields — staff **salary and bank details**, government ID numbers, medical notes on student profiles — so DB dumps and read replicas don't expose them in plaintext. Keys in the secrets manager (SEC-15), rotation procedure documented.
- **As built — integration credentials.** Each school's payment-gateway credentials are encrypted with `MultiFernet` over `INTEGRATIONS_ENCRYPTION_KEYS` (comma-separated, newest first) in `apps/api/core/integrations/crypto.py`. Rotation procedure: [`infra/runbooks/rotate-integration-credentials.md`](../../infra/runbooks/rotate-integration-credentials.md) — add a key at the front, run `manage.py rotate_integration_credentials`, then drop the old key. Fernet has no associated data, so a ciphertext is not bound to its tenant; Row-Level Security is the tenant boundary ([ADR-0034](../decisions/0034-online-fee-payments.md)).

## SEC-14 Audit Logging

**Requirement:** Every mutation and every security event is logged append-only with actor, tenant, before/after, request ID, IP, and user agent; logs are immutable and retained per policy.
**Implementation** (detail: auth-and-rbac.md §4):
- `audit_log` table with no UPDATE/DELETE grants for the app role — immutability enforced at the database, tested in CI.
- Security events logged in addition to mutations: logins (success/fail), password/MFA changes, role/permission changes, exports, impersonation grants.
- Before/after snapshots are PII-minimized (no password/secret material, sensitive fields referenced not embedded).
- Tenant-visible to `school_owner`/`it_admin` with filters; retention per [`../07-quality/non-functional.md`](../07-quality/non-functional.md) §8.

## SEC-15 Secrets Management

**Requirement:** No secret (DB credentials, API keys, JWT signing keys, encryption keys) ever appears in source control, images, logs, or client bundles.
**Implementation:** Environment-injected secrets from a managed secret store (per [`../02-architecture/hosting-deployment.md`](../02-architecture/hosting-deployment.md)); gitleaks in pre-commit and CI; per-environment secrets with least privilege; JWT signing-key rotation supported via key IDs; provider keys (LLM, SMS) held platform-side only — tenants never see raw provider credentials.

**Amended by [ADR-0034](../decisions/0034-online-fee-payments.md) — payment credentials.** A school is the merchant of record for its own fee payments, so the payment-gateway credentials are the school's own, not the platform's. The school enters them once; they are **write-only** through the API, stored encrypted (SEC-13), never logged or audited in clear, and the only thing ever shown back is a masked merchant id the adapter derives server-side. The encryption keys themselves stay platform-side in the secret store.

## SEC-16 Rate Limiting & Abuse Prevention

**Requirement:** All endpoints rate-limited; authentication and public endpoints strictly; bulk-cost endpoints (SMS, AI, exports) quota-bound.
**Implementation:**
- Redis token-bucket per user and per tenant (api-architecture.md §2.5); stricter buckets on login, reset, and OTP endpoints.
- **Public forms: per-IP and per-tenant throttles + honeypot fields everywhere, and a Cloudflare Turnstile CAPTCHA on the admissions public writes (they will carry it from PR D of the admissions stack)** ([ADR-0041](../decisions/0041-captcha-verifier.md)). These are unauthenticated and internet-facing, and feed staff-visible queues (spam directly costs staff time). The API verifies the token server-side (`core/integrations/captcha`), checking the widget's hostname and the form's action, and fails closed. The contact form does not require it yet (`docs/deferred-work.md`).
- **`NUM_PROXIES` is required in production** (`prod.py` refuses to boot without it; Terraform's `num_proxies` input has no default). Per-IP throttles (the public form, the file redirect, login and reset) and the IPs stored on contact submissions and audit rows take the N-th address from the right of `X-Forwarded-For`; an unset or wrong value lets a client rotate the header to escape a limit, or records a proxy's address.
- **The ALB accepts our CloudFront distribution only.** Two layers, per AWS's "Restrict access to Application Load Balancers". Its security group admits HTTPS from the `com.amazonaws.global.cloudfront.origin-facing` managed prefix list, with no port 80, so a direct client cannot reach the origin and `X-Forwarded-For` carries exactly the CloudFront and ALB hops that `NUM_PROXIES = 2` trusts. That list covers every customer's distribution, so the HTTPS listener's default action is a fixed 403 and every forward rule also requires an `X-Origin-Verify` header matching a secret that only our distribution sends (a 64-character `random_password` in `modules/cdn`, sensitive in state and plans). Another distribution pointed at the ALB gets 403, so it cannot skip our WAF on login, password reset or the contact form. Rotation: [`infra/runbooks/rotate-origin-verify-header.md`](../../infra/runbooks/rotate-origin-verify-header.md).
- **The WAF rate rule exempts the platform's own egress.** The NAT addresses, which carry every renderer read and revalidation webhook, sit in an IP set that the rate rule's scope-down excludes; the managed rule groups still inspect that traffic. The webhook sends a `User-Agent` so the common rule set's `NoUserAgent_HEADER` admits it.
- The public contact `POST` has a per-IP bucket (5/min), a per-school bucket (200/hour), a 32 KB body cap, a honeypot field and an `Origin` check, all before anything is stored.
- Notification sends and AI calls capped by per-tenant plan quotas; exports throttled per user.
- Anomalous usage spikes (per tenant or per IP) alert the platform team (SEC-19); repeat abusers blockable at the edge.

## SEC-17 Data Privacy (children's data)

**Requirement:** The platform processes minors' PII and must minimize, gate, and govern it:
1. **Minimization** — collect only fields a configured feature needs; optional profile fields are tenant-choices, off by default.
2. **Guardian consent** — tenant onboarding includes consent-capture guidance; consent state recorded per student for photos/website publication (gallery/news must respect a per-student publication flag).
3. **Role-gated PII** — sensitive fields (medical, documents, contact details) require explicit permission keys; list endpoints return minimal projections by default.
4. **No PII to AI providers without redaction** — the AI gateway pseudonymizes/redacts direct identifiers before any external model call; see [`../04-ai/ai-governance.md`](../04-ai/ai-governance.md).
5. **Exports audited** — every export (who, what, when, row count) is a security-audited event; export permission is separate from view.
6. **Subject rights** — access/rectification/erasure request handling per non-functional.md §9; erasure respects legal retention of financial/academic records.

## SEC-18 Backup Security

**Requirement:** Backups are as protected as production data.
**Implementation:** Encrypted at rest, stored in a separate account/region from production, access restricted to a break-glass role and audited; restore drills each release cycle (non-functional.md §16); tenant deletion propagates via backup aging per multi-tenancy.md §7 — deleted-tenant data ages out of backups within the documented window.

## SEC-19 Security Monitoring & Alerting

**Requirement:** Security-relevant signals are detected and alerted on, not just logged.
**Implementation:** Alerts on: authentication failure spikes, lockout storms, RLS policy errors, cross-tenant `404` anomaly patterns, impersonation grants, export volume anomalies, rate-limit saturation, AV detections on uploads, and dependency CVE disclosures. Wired into the observability stack (non-functional.md §4) with an on-call escalation path.

## SEC-20 Vulnerability Management

**Requirement:** Known-vulnerable dependencies and configurations are found and fixed on a defined cadence.
**Implementation:** Dependabot (or equivalent) on all repos with a triage SLA (recommendation: criticals ≤ 72 h); container base-image scanning in CI; OWASP ZAP baseline scan against staging in CI; **annual external penetration test plus a pen test before initial launch** (Phase 5, [`../01-phases/phase-plan.md`](../01-phases/phase-plan.md)); findings tracked to closure with severity SLAs.

## SEC-21 Incident Response (recommendation)

**Requirement:** A written, rehearsed incident response procedure exists before launch.
**Roles:** an incident commander (rotating from the engineering team), a communications owner (tenant/regulator notices), and the platform on-call as first responder; contact tree kept current in the runbook.
**Rehearsal:** at least one tabletop exercise before launch (Phase 6 entry) and annually thereafter, using a cross-tenant-leak scenario as the canonical drill.
**Outline:**
1. **Detect & triage** — alert (SEC-19) or report → severity classification (S1 data breach / S2 active exploit / S3 vulnerability / S4 anomaly).
2. **Contain** — kill switches: feature flags, tenant suspension, token-family revocation, credential rotation, provider key rotation.
3. **Investigate** — request-ID-correlated logs + immutable audit trail; preserve evidence.
4. **Notify** — affected tenants (owners) within a defined window; regulator notification per applicable jurisdiction (placeholder until markets fixed — non-functional.md §9); children's-data breaches treated at highest severity.
5. **Recover & review** — restore, post-incident report with corrective actions tracked; runbook updated.

## Verification Matrix

| SEC | Verified by |
| --- | ----------- |
| 01, 04, 05, 06 | Auth test suite + pen test |
| 02 | RBAC permission-matrix tests (testing-strategy.md §4) |
| 03 | Mandatory cross-tenant suite (testing-strategy.md §3) + RLS-enabled test DB |
| 07–11 | ZAP baseline scan, serializer lint rules, CSP report-only rollout then enforce |
| 12 | Upload integration tests (bad magic bytes, oversize, EICAR) |
| 13, 15 | Infra review + gitleaks + config audit |
| 14 | Immutability tests (app role cannot UPDATE/DELETE audit rows) |
| 16 | Throttle tests + load profiles (testing-strategy.md §7) |
| 17 | AI-governance checklist + export audit tests |
| 18–21 | Restore drills, alert fire drills, dependency dashboards, annual pen test |
