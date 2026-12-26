# Architecture Decision Records

> **Agent Context**
> **Summary:** Why SchoolHub is built the way it is. Each record captures one decision, the alternatives that were rejected and why, and — the part that matters most — what mechanically enforces it. Read the relevant record before proposing to change something it covers.
> **Co-load with:** [`../02-architecture/repo-structure.md`](../02-architecture/repo-structure.md) (where code goes) · the root [`../../AGENTS.md`](../../AGENTS.md) (invariants)

## The rule

**A change that picks between real alternatives, or reverses an earlier choice, adds or
supersedes a record in the same pull request.** A reviewer who has to ask "why this and
not the obvious other thing?" is looking at a missing record.

A record's decision is never edited to say something different. When a decision changes,
write a new record, set the old one's status to `Superseded by NNNN`, and link forward. Two
lines *are* kept current in place: **Status**, and **Enforced by** — updated when the
enforcement it names actually ships. Typos and broken links are fine to fix in place too.

## Writing one

Copy [`0000-template.md`](0000-template.md) to `NNNN-short-title.md` using the next free
number. Aim for 20–40 lines. Quote existing rationale with its source rather than
paraphrasing it from memory.

The **Enforced by** line is not optional. Name the exact tool, config file or test that
fails when the decision is violated. If nothing does, write `review only` — an honest
`review only` is how an unenforced rule becomes visible instead of silently drifting.

## Index

| # | Decision | Status | Enforced by |
| - | -------- | ------ | ----------- |
| [0001](0001-record-decisions.md) | Record architecture decisions as ADRs | Accepted | review only — PR template checklist, `plan-reviewer` / `change-reviewer` agents |
| [0002](0002-single-monorepo.md) | One monorepo, not four repositories | Accepted | review only |
| [0003](0003-tenant-isolation-rls.md) | Tenant isolation in PostgreSQL Row-Level Security | Accepted | `apps/api/tests/test_rls_coverage.py`, `test_rls_enforcement.py`, `infra-compose.yml` |
| [0004](0004-cross-tenant-404.md) | Cross-tenant access returns 404, never 403 | Accepted | per-app `tests/test_cross_tenant.py` |
| [0005](0005-generated-api-contract.md) | The API contract is generated and committed | Accepted | `api.yml` openapi job, `frontend.yml` staleness check |
| [0006](0006-merge-commits.md) | Pull requests land as merge commits | Accepted | review only (the corrected ruleset would enforce it; not applied) |
| [0007](0007-ci-source-of-truth.md) | CI is the source of truth; local hooks split by cost | Accepted | `.githooks/*` (auto-installed by `prepare`), CI workflows |
| [0008](0008-jest-not-vitest.md) | Jest + React Testing Library, not Vitest | Accepted | `apps/*/jest.config.ts` |
| [0009](0009-ported-ui-primitives.md) | UI primitives are ported vendor source, adapted for RTL and i18n | Accepted | TypeScript required props; ESLint physical-direction ban |
| [0010](0010-backend-module-layout.md) | Backend apps use one package per resource | Accepted | review only (`schoolhub-backend-module` skill) |
| [0011](0011-dashboard-services-layer.md) | Dashboard API calls go only through `src/services/` | Accepted | ESLint `no-restricted-imports` (UI layers) |
| [0012](0012-tests-in-dunder-tests.md) | Frontend tests live in sibling `__tests__/` folders | Accepted | `test-placement` CI job |
| [0013](0013-cross-app-dependencies.md) | Cross-app dependency rules for the backend | Accepted | `apps/api/tests/test_import_boundaries.py` |
| [0014](0014-no-hardcoded-values.md) | Every value has one owner — no hardcoding | Accepted | ESLint rules + shrink-only baselines (frontend); ruff `TID251`, `test_env_example.py`, `test_endpoint_contracts.py` (backend) |
| [0015](0015-independent-plan-review.md) | Non-trivial plans pass an independent reviewer before approval | Accepted | `.claude/hooks/plan_review_gate.py` (tested in `repo-hygiene.yml`), `plan-review-record` CI job |
| [0016](0016-commit-message-rules.md) | Commit messages: conventional subjects, no AI attribution, fixes name their root cause | Accepted | `.githooks/commit-msg`, `commit-messages` CI job |
| [0017](0017-generated-wire-types-for-new-domains.md) | A new domain's wire types come from the generated API contract, not a hand-written packages/types copy | Accepted | review only |
| [0018](0018-per-module-file-split-for-growing-domains.md) | A growing service module splits into constant/type/helper/schema files | Superseded by 0019 | review only — `schoolhub-api-services` skill checklist, `change-reviewer` agent |
| [0019](0019-every-module-uses-the-five-file-shape.md) | Every service module uses the five-file shape from creation | Accepted | review only — `schoolhub-api-services` skill checklist, `change-reviewer` agent |
| [0020](0020-client-fan-out-for-unembedded-nested-ids.md) | A nested list carrying only a foreign id resolves it client-side, by fan-out | Accepted | review only — `change-reviewer` agent, `schoolhub-api-services` skill checklist |
| [0021](0021-resource-scoped-download-actions-over-the-generic-files-endpoint.md) | A sensitive resource gets its own permission-gated `:download` action, not just the generic `core/files` endpoint | Accepted | review only — `change-reviewer` agent, `schoolhub-backend-module` skill checklist |
| [0022](0022-polymorphic-history-response-via-dict-dispatch.md) | A polymorphic list response documents with `PolymorphicProxySerializer`, dispatches at runtime with a plain dict lookup | Accepted | review only — `change-reviewer` agent, `schoolhub-backend-module` skill checklist |
| [0023](0023-shared-bulk-import-parser.md) | Every bulk importer reads its file through one shared parser in `core/imports/` | Accepted | `apps/api/core/imports/tests/test_tabular.py`, mypy `core.imports.*` ratchet; reuse by a new importer is review only |
| [0024](0024-list-state-in-the-url.md) | A directory's list state lives in the URL, written in place with `history.replaceState` | Accepted | `use-data-grid-url-state.test.tsx`, `use-url-params.test.tsx`, both directory tables' tests, `e2e/tests/dashboard/list-url-state.spec.ts`; adoption by a new list screen is review only |
| [0025](0025-minio-images-from-the-pgsty-community-build.md) | Local and CI object storage runs pgsty's community MinIO build, pinned by digest | Accepted | `infra-compose.yml`'s pinned-image step (tag and `@sha256:` digest kept); `e2e-live` (an image that can't be pulled or started fails it) |
| [0026](0026-live-lane-backend-in-compose-apps-on-the-runner.md) | The live lane runs the backend through `seed-dev.sh` and serves the apps on the runner | Accepted | `e2e-live.yml`; `infra-compose.yml`'s `images` job and base-image pin checks |
| [0027](0027-any-of-permission-keys.md) | A route two kinds of caller share declares `AnyOf(...)`, not the view key | Accepted | `core/rbac/tests/test_permissions.py`, `tests/test_endpoint_contracts.py`; using it rather than an in-body check is review only |
| [0028](0028-one-attendance-mode-per-tenant.md) | One attendance mode per tenant; period registers widen the markers; reports count derived days | Accepted | `attendance/tests/test_attendance_mode.py`, `attendance/tests/test_marking.py`, `examinations/tests/test_report_cards.py`; a new student report reading `derived_days` is review only |
| [0029](0029-emergency-broadcast-preview-and-digest-confirmation.md) | An emergency broadcast is sent only by repeating its preview's count and audience digest | Accepted | `communication/broadcasts/tests/test_dispatch.py`, `test_scope.py`, `test_task.py`; `e2e/tests/live/api/communication-threads-broadcast.spec.ts` |
| [0030](0030-message-thread-visibility-and-oversight.md) | A thread is visible to its participants; anyone else reads it only through audited oversight | Accepted | `communication/threads/tests/`, `communication/oversight/tests/test_oversight.py`, the live thread spec; a new thread endpoint using `visible_threads` is review only |
| [0031](0031-record-scope-per-role-assignment.md) | A record scope narrows only the keys its own role assignment grants; every scoped read names its key | Accepted | `scope_queryset`'s required `permission` keyword, `core/rbac/tests/test_scope_grants.py`, `core/rbac/tests/test_holds_key_for.py`, `tests/test_per_role_scope.py`, `tests/test_endpoint_contracts.py`; naming the right key at a new call site is review only |
| [0032](0032-parent-portal-in-dashboard-route-group.md) | The parent portal is a route group in the dashboard app, routed by a server flag | Accepted | `core/rbac/tests/test_me.py`, `parent_portal/tests/test_dashboard.py`; the `(portal)` route group and shell routing are review only until PR 2 |
| [0033](0033-account-invitations-and-auth-email.md) | Accounts activate through a hashed, single-use invitation; security emails bypass `notify()` | Accepted | `core/rbac/tests/test_invitations.py`, `test_invitations_cross_tenant.py`, `test_password_reset.py`, `test_sessions.py`; `tests/test_celery_routing.py`, `tests/test_throttle_rates.py`; dashboard `accept-invite-form.test.tsx`, `reset-password-form.test.tsx`, `proxy.test.ts`; `e2e/tests/live/api/account-invitations.spec.ts`; sending a new security email through `auth_emails.py` rather than `notify()` is review only |
| [0034](0034-online-fee-payments.md) | Online fee payments go through the school's own merchant account, confirmed by a re-fetched signed callback and reconciled nightly | Accepted | `fees_finance/tests/test_gateway_account.py`, `test_online_payment_initiate.py`, `test_payment_callback.py`, `test_gateway_issues.py`, `test_gateway_reconciliation.py`, `OnlinePaymentsCrossTenantTests`; `core/integrations/tests/`; `e2e/tests/live/api/online-payments.spec.ts`; the lock order and no provider call inside a transaction are review only |
| [0035](0035-ai-gateway-shape.md) | One AI provider behind `core/ai`; feature endpoints live in their owning module | Accepted | `core/ai/tests/test_boundaries.py`, `test_service.py`, `test_audit_commit.py`, `test_evals.py`; `fees_finance/tests/test_report_summary.py`; the `ai-evals` workflow; a new feature's endpoint placement is review only |
| [0036](0036-platform-scope-and-cross-tenant-access.md) | Platform roles hold scope-tagged keys; the console reads one school at a time, never past RLS | Accepted | `core/rbac/tests/test_platform_scope.py`, `test_default_role_sync.py`; `tests/test_role_permission_scope.py`; the `user_roles` scope trigger and `roles_platform_has_no_tenant` (rbac 0003); `tests/test_rls_coverage.py`; reading tenant data only through `PlatformTenantNestedMixin` is review only |
| [0037](0037-impersonation-grants.md) | Impersonation is a revocable grant behind an access-only token, re-checked on every request | Accepted | `apps/platform_admin/tests/test_impersonation.py`; the `impersonation_grants_one_open_per_pair` index (platform_admin 0004) |
| [0038](0038-website-content-blocks-and-schema-validated-sections.md) | Public website content is block rich text and theme-schema-validated sections, with `safe-url` links | Accepted | `website_cms/tests/test_registry.py`, `test_validation.py`, `pages/tests/`, `navigation/tests/`, `seo/tests/`; `core/files/tests/test_visibility.py`; an editor widget for a new schema keyword is review only |
| [0039](0039-public-content-api.md) | The public content API: a platform machine client, host-resolved tenancy, a media redirect honouring file visibility, and custom domains owned by `website_cms` | Accepted | `core/rbac/tests/test_machine.py`; `website_cms/tests/test_hosts.py`; `website_cms/public/tests/`; `PublicEndpointContractTests`; `tests/test_throttle_rates.py`; the `public.py` tests in the owning apps; `public.py` staying read-only is review only |
| [0040](0040-deploy-pipeline-github-actions-oidc.md) | Deploys run only in GitHub Actions, authenticated by OIDC, recorded as GitHub Deployments | Accepted | `bootstrap/tests/bootstrap.tftest.hcl` (trust policies), `modules/gha-deploy-policy` tests, `check_task_definition.py`, `.github/scripts/tests/` (migration guard, CI gate, Deployments), `deploy-env.yml` Environment and concurrency; the production reviewer rule (GitHub settings) and `.claude/settings.json` `ask` rules are review only |
| [0041](0041-captcha-verifier.md) | Public writes are CAPTCHA-verified through a Turnstile adapter with a fake: header token, hostname and action checks, fail closed | Accepted | `core/integrations/captcha/tests/test_turnstile.py`, `test_registry.py` (verifier requests, fail-closed, hostname and action mismatch, uuid5 key, production refuses the fake); `tests/test_api_contract.py` (`captcha_failed`) |
| [0042](0042-external-notification-recipients.md) | `notify()` delivers to external email recipients: nullable `user_id` plus `recipient_email` under a one-target CHECK, email only, no preferences, address read from the row | Accepted | `core/notifications/tests/test_external_recipients.py`; the `notifications_one_recipient` CHECK |
| [0043](0043-public-uploads-presigned-post.md) | Applicants without an account: a session token stored as its sha256, minted after the idempotency layer, sent in a header from a URL fragment, recoverable by a 15-minute single-use emailed link or at the desk; uploads by an S3 presigned POST pinned to the key, `Content-Type` and the exact size, through upload slots with caps; abandoned pending uploads swept every 15 minutes | Accepted | `core/files/tests/test_presigned_post.py`, `apps/admissions/public/tests/` |
| [0044](0044-hr-leave-approval-chains-balances-and-detectors.md) | hr-leave: per-policy approval chains resolved late, one balance per year, a year close that sets the carry, and deterministic AI detectors | Accepted | `hr_leave/leave_policies/tests/test_chain.py`, `hr_leave/leave_balances/tests/test_accrual.py`, `test_year_close.py`, `hr_leave/tests/test_cross_tenant.py`; the request-time and detector behaviour is enforced by PR B and PR C tests |
| [0045](0045-library-fines-and-clearance.md) | The library's boundary with finance, students and staff: `paid` is read from finance, never stored; fines go through finance services; clearance checks and exit handlers go through registries; open loans block withdrawal and staff exit but not transfer or graduation | Accepted | Planned: tests in the circulation and fines PRs of the library plan |
| [0046](0046-module-expenses.md) | Modules hand finance a submitted expense, once per source record | Accepted | `expenses_source_unique` and `expenses_source_is_complete` on `expenses`; `fees_finance/tests/test_module_expenses.py`, `test_cross_tenant.py` (receipt route) |
| [0047](0047-shared-approval-chains-and-number-patterns.md) | Approval chains and number patterns are shared from `core/`; each module keeps its own approvals table and counters | Accepted | `core/approvals/tests/`, `core/tenancy/tests/test_number_patterns.py`, and a `test_existing_counter_continues_after_the_move` in fees, notices, staff and student |
| [0048](0048-stock-ledger.md) | One writer keeps the stock balance, and its ledger is append-only | Accepted | CHECKs on `stock_items` and `stock_movements`; `stock_movements_request_key_unique`; append-only grants (`tests/test_append_only_coverage.py`); `inventory_assets/stock_movements/tests/` |
| [0049](0049-school-written-templates-are-untrusted-html.md) | A certificate template is untrusted HTML: cleaned with nh3, filled by plain substitution, and rendered without network access | Accepted | `certificates_documents/templates/tests/test_sanitise.py`, `merge/tests/`, `rendering/tests/` |
| [0050](0050-public-certificate-check.md) | Anyone can check a certificate by its code: a public route table, a permanent link, and five facts | Accepted | `certificates_documents/public/tests/test_verify.py`, `core/api/tests/test_logging.py`, `PublicEndpointContractTests` |
| [0051](0051-stale-action-version-conflict.md) | An action on a record that moves through steps sends the version the user saw, and a stale one gets 409 | Accepted | `hr_leave/leave_requests/tests/test_endpoints.py`, `attendance/tests/test_leave_api.py`, `certificates_documents/approvals/tests/` (stale `level` → 409) |
| [0052](0052-student-charges.md) | Other modules charge a student through a pending charge that the normal invoice run bills | Accepted | `student_charges_source_month_unique` on `student_charges`; `fees_finance/tests/test_student_charges.py`, `test_student_charge_api.py`, `test_cross_tenant.py` |
| [0060](0060-file-purposes-closed-by-default.md) | A file is served by the module that owns it; `/files` serves only the purposes listed as open to all staff | Accepted | `core/files/tests/test_upload_purposes.py` (the pinned open list), `core/files/tests/test_files.py`, `core/jobs/tests/downloads.py`, `staff_management/tests/test_own_records.py` |
| [0061](0061-staff-role-assignment.md) | A staff role is given with a record scope, by someone who could hold it themselves | Accepted | `staff_management/staff_roles/tests/`, `staff_management/staff/tests/test_invite_exit.py`, `staff_management/staff/tests/test_privacy.py` |
| [0065](0065-json-refresh-tokens-for-non-browser-clients.md) | A client that is not a browser gets, refreshes and ends its session in JSON, and the refresh cookie's token never appears in a response body | Accepted | `core/rbac/tests/test_json_tokens.py`, `core/rbac/tests/test_sessions.py` |
| [0067](0067-received-notices-route.md) | A recipient reads the notices sent to them on their own route; `notice.view` stays the authoring view | Accepted | `communication/my_notices/tests/test_endpoints.py`, `DefaultRoleReadKeyTests` |

"Planned" items land in the stacked PRs described in
[`../superpowers/specs/2026-09-26-engineering-standards-and-agent-workflow-design.md`](../superpowers/specs/2026-09-26-engineering-standards-and-agent-workflow-design.md);
each PR updates its row here when the enforcement actually exists.
