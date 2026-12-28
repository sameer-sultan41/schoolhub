# Entities: Tenancy, Identity & Platform Core

> **Agent Context** — Load this block first.
> **Summary:** Column-level specs for the platform core: tenants, settings, plans/subscriptions, feature flags, custom domains, identity & RBAC (`users`, `roles`, `permissions`, junctions), `audit_logs`, `files`, webhooks, background jobs, and the reporting configuration tables (`saved_reports`, `report_schedules`, `report_schedule_runs`, `report_deliveries`). These tables underpin every other entity file — their names are the locked vocabulary for all FKs into the platform core.
> **Co-load with:** `../../02-architecture/multi-tenancy.md` · `../../02-architecture/auth-and-rbac.md` · `../../03-modules/platform-admin.md`

**Conventions (locked, per [`database-architecture.md`](../../02-architecture/database-architecture.md)):** every **tenant-owned** table implicitly has `id UUID PK`, `tenant_id UUID NOT NULL FK → tenants(id)` (RLS-enforced), `created_at`/`updated_at`, `created_by`/`updated_by` (FK → users), and `deleted_at` (soft delete). These are **not repeated** below; only exceptions are stated. Tables marked **Platform scope** have **no `tenant_id`** (and no RLS policy); they retain `id`, timestamps, actor, and soft-delete columns unless noted.

---

### tenants
**Platform scope — no `tenant_id`.** One row per school organization; the root of all tenant isolation.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| name | varchar(200) | no | — | Legal/display name |
| slug | varchar(63) | no | — | Unique, DNS-safe; becomes `<slug>.<platform-domain>`; immutable after provisioning |
| status | varchar(20) | no | `'provisioning'` | Enum: `provisioning` `trial` `active` `past_due` `suspended` `deprovisioned` (multi-tenancy §7) |
| contact_name | varchar(200) | no | `''` (database default) | Primary commercial contact; `''` when unknown |
| contact_email | varchar(254) | no | `''` (database default) | Owner invite target; `''` only on rows that predate the column, and `:provision` refuses one |
| contact_phone | varchar(30) | no | `''` (database default) | |
| trial_ends_at | timestamptz | yes | — | Set at provisioning |
| provisioned_at | timestamptz | yes | — | Seed transaction completed |
| suspended_at | timestamptz | yes | — | With reason in `audit_logs` |
| deprovision_after | timestamptz | yes | — | End of 90-day retention window |
| current_plan | varchar(50) | no | `''` (database default) | The live plan's `code`; blank without one. Denormalised read model |
| subscription_status | varchar(20) | no | `''` (database default) | The live subscription's `status`; blank without one. Denormalised read model |
| billing_provider_ref | varchar(120) | no | `''` (database default) | The billing provider's reference; unique when set. Denormalised read model |

Indexes: unique(slug); (status); unique(billing_provider_ref) where not blank.

The last three columns let a platform-wide lookup (the billing webhook, "is this plan in use?") read subscription state with no tenant bound, which the RLS-bound `subscriptions` table cannot answer. The subscription services write them in the same transaction as the `subscriptions` row, which stays the source of truth. They are plain columns, not a foreign key to `plans`, because `core` never references the platform console's app (ADR-0013). `contact_email` is stored blank (not null) on rows older than the column; the console requires it, since `:provision` invites the owner there.
Relationships: 1:1 `tenant_settings`; 1:N `subscriptions`, `custom_domains`, `users`, and every tenant-owned table platform-wide.

### tenant_settings
Per-tenant configuration and branding; exactly one row per tenant (multi-tenancy §5).

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| locale | varchar(10) | no | `'en'` | Default tenant locale; additional locales in `settings` |
| timezone | varchar(50) | no | `'UTC'` | Tenant-configurable, no country assumed; required when a school is created |
| currency | char(3) | no | — | ISO 4217, tenant-configurable until an amount is recorded ([ADR-0062](../../decisions/0062-explicit-timezone-and-currency.md)) |
| logo_file_id | uuid | yes | — | FK → files |
| favicon_file_id | uuid | yes | — | FK → files |
| branding | jsonb | no | `'{}'` | Colors, fonts — consumed by dashboard theming and website theme |
| workflow_settings | jsonb | no | `'{}'` | Approval-chain configuration per module (module docs §7) |
| settings | jsonb | no | `'{}'` | Remaining typed-later configuration (JSONB per multi-tenancy §5) |

Indexes: unique(tenant_id).
Relationships: 1:1 `tenants`; referenced by website-cms and all modules for branding/workflow config.

The implementation splits the spec's single `settings` column into named namespaces on the same
row — `branding`, `academic`, `features`, `hr`, `ai`, `onboarding`, `library`, `certificates`, `inventory` and `transport` — so each module reads a key it owns rather than
one shared bag. `academic` carries the school calendar: `working_days` (weekday numbers, 0=Monday),
`holidays` (`[{start_date, end_date, name, campus_id}]`, null `campus_id` = every campus) and `day_window`
(`{start, end, grace_minutes}`). `apps/school_organization/calendar.py` is the only reader;
`attendance` refuses to mark on a non-working day and computes `late_minutes` from the window.
Its writers are `/holiday-calendar` and `/attendance-settings`, each merging only its own keys
under the row lock; `/school-settings` returns `academic` but ignores it in a PATCH.
`ai` holds the platform-set AI quota: `monthly_token_budget` overrides
`AI_MONTHLY_TOKEN_BUDGET_DEFAULT` for one school (`core/ai/budget.py`). No tenant-facing endpoint
writes it, because the quota is the platform's, not the school's (SEC-16); the school-settings API
refuses the key.
`onboarding` (jsonb, not null, database default `'{}'`) holds the setup wizard's stored choices:
`profile_confirmed_at`, `skipped` (step keys) and `completed_at`; every other step's progress is
computed from the school's rows (platform-admin §5.6). It has two writers: `PATCH /onboarding`,
which merges `profile_confirmed_at` and `skipped` under the row lock, and `GET /onboarding`, which
stamps `completed_at` once with a conditional `UPDATE … WHERE onboarding->>'completed_at' IS NULL`.
`library` (jsonb, not null, database default `'{}'`) holds the library policy: loan limits, fine
rates, number patterns and the fee head fines post to (library §5.8). Its only writer is
`PATCH /library-settings`, which merges the sent keys under the row lock.
`certificates` (jsonb, not null, database default `'{}'`) holds the certificate settings:
`default_approval_chain` (`[{kind, role_id?}]`, never `reports_to`; absent = one `any` step) and
`tc_requires_clear_dues` (absent = true). Its writer is `PATCH /certificate-settings`, which merges
only those keys under the row lock.
`inventory` (jsonb, not null, database default `'{}'`) holds the inventory settings:
`asset_tag_pattern`, `po_no_pattern`, `po_auto_approve_limit`, `po_approval_tiers`,
`stock_requests_need_approval` and `default_expense_category_id`. Its only writer is
`PATCH /inventory/settings`, under the row lock; a missing or malformed key reads as its default.

`transport` (jsonb, not null, database default `'{}'`) holds `part_month`, `require_approval`,
`fee_head_id` and `billing_starts_on` (first of a month); its one writer is `PATCH /transport-settings` ([`transport.md`](../../03-modules/transport.md) §20).

### plans
**Platform scope — no `tenant_id`.** Subscription tier catalog controlling modules and limits (multi-tenancy §6).

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| name | varchar(100) | no | — | e.g. Basic / Standard / Premium |
| code | varchar(50) | no | — | Unique, stable key |
| description | text | yes | — | |
| price_amount | numeric(12,2) | no | — | Per billing period |
| currency | char(3) | no | — | Per-plan billing currency, none assumed |
| billing_period | varchar(10) | no | `'monthly'` | Enum: `monthly` `annual` |
| trial_days | integer | no | `14` | *(default is a recommendation)* |
| enabled_modules | jsonb | no | `'[]'` | Module keys enabled at this tier |
| limits | jsonb | no | `'{}'` | Quotas: `students`, `staff`, `storage_gb`, `sms_credits`, `ai_tokens`, … |
| is_active | boolean | no | `true` | Inactive plans hidden from new subscriptions |

Indexes: unique(code); (is_active).
Relationships: 1:N `subscriptions`.

As built (`apps/platform_admin/models.py`): `description` is stored blank, not null. Deleting a plan soft-deletes it (`deleted_at`, `is_active=false`) and keeps its `code` reserved, since `tenants.current_plan` may name it; it is refused while any school is on the plan. `code` cannot change once created. `trial_days` defaults to `PLATFORM_DEFAULT_TRIAL_DAYS`. `enabled_modules` holds registered `module.*` flag keys; `limits` keys come from `QUOTA_METRICS` (`students`, `staff`, `storage_gb`, `sms_credits`, `ai_tokens`), each a non-negative integer or null (unlimited).

### subscriptions
A tenant's subscription to a plan; billing state drives the tenant lifecycle.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| plan_id | uuid | no | — | FK → plans |
| status | varchar(20) | no | `'trialing'` | Enum: `trialing` `active` `past_due` `canceled` |
| current_period_start | timestamptz | no | — | |
| current_period_end | timestamptz | no | — | |
| canceled_at | timestamptz | yes | — | |
| billing_provider | varchar(30) | yes | — | Adapter key (provider-agnostic, platform-admin §17) |
| billing_provider_ref | varchar(120) | yes | — | External subscription/customer id |
| limits_override | jsonb | yes | — | Negotiated per-tenant limit overrides *(recommendation)* |

Indexes: (tenant_id, status); unique(tenant_id) where status in (`trialing`,`active`,`past_due`) — one live subscription per tenant.
Relationships: N:1 `tenants`, `plans`.

As built: `billing_provider` and `billing_provider_ref` are stored blank, not null; the reference is mirrored onto `tenants.billing_provider_ref`, which is unique when set. The one-live index also requires `deleted_at IS NULL` (`subscriptions_one_live_per_tenant`). `plan_id` is `ON DELETE PROTECT`; plans are only ever soft-deleted.

### feature_flags
**Platform scope — no `tenant_id`.** Registry of feature flags with per-plan defaults; kill-switch capable.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| key | varchar(100) | no | — | Unique, e.g. `module.transport`, `ai.nl-queries` |
| description | text | no | — | |
| default_enabled | boolean | no | `false` | Fallback when neither plan nor override applies |
| is_kill_switch | boolean | no | `false` | Kill switches cannot be overridden per tenant |

Indexes: unique(key).
Relationships: 1:N `tenant_feature_overrides`; referenced by plan `enabled_modules` resolution.

*As built:* rows come from code (`core.tenancy.features`'s registry, synced on `post_migrate`). A new key takes the code's `default_enabled` and `is_kill_switch`; after that the platform console owns both (`PATCH /platform/feature-flags/{id}`), and the sync updates only `description`.

### tenant_feature_overrides
Per-tenant flag override on top of plan defaults.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| feature_flag_id | uuid | no | — | FK → feature_flags |
| enabled | boolean | no | — | Override value |
| reason | text | no | — | Why the override exists (pilot, support, commercial) |
| expires_at | timestamptz | yes | — | Auto-lapse back to plan default |

Indexes: unique(tenant_id, feature_flag_id).
Relationships: N:1 `tenants`, `feature_flags`.

*As built:* the unique index is partial (`deleted_at IS NULL`): replacing or removing an override soft-deletes the old row, and the hourly `lapse_overrides` sweep soft-deletes expired ones.

### billing_event_receipts
**Platform scope — no RLS.** One row per billing-provider event received: the webhook's idempotency record (platform-admin §7.6). It is claimed before the school is known, so it cannot be tenant-owned.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| provider | varchar(30) | no | — | The adapter's key, e.g. `fake` |
| event_id | varchar(200) | no | — | The provider's event id |
| kind | varchar(40) | no | — | `payment_succeeded` / `payment_failed` |
| provider_ref | varchar(120) | no | — | The reference the event named |
| tenant_id | uuid | yes | — | FK → tenants; null when no school carries the reference |
| outcome | varchar(20) | no | — | Enum: `applied` `ignored` `unknown_ref` `no_subscription` |

Indexes: unique(provider, event_id).

### tenant_usage_snapshots
**Platform scope — no RLS, append-only.** One school's aggregate usage and plan state at one moment (platform-admin §7.7): counts and metrics, never a row of school data. Written with that one school bound (the nightly `snapshot_all` visit or `:refresh-usage`); read with nothing bound by the console, the platform reports and the over-usage check (multi-tenancy §8). The app role has UPDATE and DELETE revoked.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| id | uuid | no | — | PK |
| tenant_id | uuid | no | — | FK → tenants (`PROTECT`) |
| taken_at | timestamptz | no | now | |
| status | varchar(20) | no | — | The school's lifecycle status then |
| plan_code | varchar(50) | no | '' | The live plan's code; blank for none |
| mrr_amount | decimal(12,2) | no | 0 | The plan's price per month while `active` or `past_due`; 0 otherwise |
| currency | char(3) | no | '' | The plan's currency |
| students | integer | no | — | Students not withdrawn, graduated, transferred or soft-deleted |
| staff | integer | no | — | Staff not resigned, retired, terminated or soft-deleted |
| storage_bytes | bigint | no | — | Sum of the school's non-deleted `files.size_bytes` |
| impersonations_30d | integer | yes | — | Impersonation grants taken for the school in the 30 days before the snapshot, not counting a grant superseded by the same operator's retry for the same person; null on rows taken before PR E |
| modules_enabled | jsonb | no | [] | The `module.*` keys on for the school |

Indexes: (tenant_id, taken_at DESC). Retention is not built yet (deferred-work.md).

### impersonation_grants
**Platform scope — no RLS.** One operator's time-boxed permission to act as one school user (platform-admin §7.3, [ADR-0037](../../decisions/0037-impersonation-grants.md)). Read on every impersonated request, before any school is bound. Mutable: it is released, and its handoff code spent.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| id | uuid | no | — | PK; the token's `grant_id` claim |
| tenant_id | uuid | no | — | FK → tenants (`PROTECT`) |
| target_user_id | uuid | no | — | FK → users: the school user acted as |
| granted_to_id | uuid | no | — | FK → users: the platform operator holding it |
| reason | text | no | — | Required |
| expires_at | timestamptz | no | — | 1 to `PLATFORM_IMPERSONATION_MAX_MINUTES` after creation |
| released_at | timestamptz | yes | — | Set when it ends; `expires_at` for an expiry |
| end_reason | varchar(20) | no | '' | Enum: `released` `revoked` `superseded` `expired` |
| handoff_code_hash | char(64) | no | — | SHA-256 of the one-time handoff code; unique |
| handoff_expires_at | timestamptz | no | — | `PLATFORM_HANDOFF_CODE_TTL_SECONDS` after creation, never after `expires_at` |
| handoff_used_at | timestamptz | yes | — | Set by the one exchange that spends the code |
| created_at, updated_at, created_by, updated_by, deleted_at | | | | The standard audit columns |

Indexes: (tenant_id, created_at DESC); (expires_at) where `released_at IS NULL`; unique(granted_to_id, target_user_id) where `released_at IS NULL` (one open grant per holder and person).

### custom_domains
A tenant's custom domain claims for its public website (multi-tenancy §4). **Owned by
`website_cms`** (`apps/api/apps/website_cms/models.py`), not platform-admin: the
`website.custom-domain.*` keys and the website are its only users, and the tenancy app's
migrations are platform-admin's in flight (website-cms plan, decision 7). A `TenantOwnedModel`
with RLS.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| domain | varchar(253) | no | — | Lowercase A-label FQDN (UTS #46), at least two labels, never under `PLATFORM_DOMAIN`. Unique per tenant among live rows, **not** globally: a claim proves nothing until DNS does |
| status | varchar(20) | no | `'pending_dns'` | Enum: `pending_dns` `verifying` `active` `failed` `disabled` |
| verification_token | varchar(64) | no | — | Random token the school publishes as TXT `_schoolhub-verify.<domain>` |
| verified_at | timestamptz | yes | — | Set on activation |
| tls_status | varchar(20) | no | `'pending'` | Enum: `pending` `issued` `failed` (edge-automated; v1 has no provider, so `pending`) |
| is_primary | boolean | no | `false` | At most one live primary per tenant; only an `active` domain may be primary (CHECK), and the service also requires `tls_status = 'issued'` |
| last_error | varchar(300) | no | `''` | Why the last check failed, shown to the school |
| last_error_code | varchar(30) | no | `''` | Enum: `txt_missing` `txt_mismatch` `cname_missing` `cname_mismatch` `lookup_timeout` `lookup_failed` `domain_taken` `target_unconfigured`, or empty |
| failure_notified_at | timestamptz | yes | — | When `website.domain-failed` was sent, so it is sent once |
| consecutive_failures | smallint | no | `0` | Definite failures of an active domain's daily re-check in a row (an inconclusive lookup is not counted); three lapse it to `failed` |

Indexes: partial unique `(tenant_id, domain)` and `(tenant_id) WHERE is_primary` among live rows;
unique `(id, tenant_id)` (the route table's foreign-key target). Checks: `domain` is lowercase;
`is_primary` implies `status = 'active'`.
Relationships: N:1 `tenants`; 1:0..1 `custom_domain_routes`.

### custom_domain_routes
Active custom domain → tenant, read by host resolution before any tenant is known. **Platform
scope:** no RLS (the lookup has no tenant to bind), owned by `website_cms`. Holds only active
domains; services insert a row on activation and hard-delete it on failure or delete, in the
same transaction as the status change. A soft-deleted tenant's route is deleted when another
school's activation needs its domain.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| domain | varchar(253) | no | — | Globally unique: the database decides which school holds an active domain |
| tenant_id | uuid | no | — | FK → tenants |
| custom_domain_id | uuid | no | — | Unique; composite FK `(custom_domain_id, tenant_id)` → `custom_domains (id, tenant_id)`, deferrable, so a route always names its domain's own tenant |

Indexes: unique(domain); unique(custom_domain_id). Check: `domain` is lowercase. Every write and
delete filters by both `custom_domain_id` and `tenant_id`.

### users
All user accounts — tenant members **and** platform staff. **Exception:** `tenant_id` is **nullable**; `NULL` = platform-scope account (auth-and-rbac §1).

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| email | varchar(254) | yes | — | Unique per tenant; young students may have none |
| phone | varchar(30) | yes | — | Alternate credential |
| username | varchar(100) | yes | — | School-issued (`{tenant-slug}\{admission-no}` style), unique per tenant |
| password_hash | varchar(255) | no | — | Argon2id |
| first_name | varchar(100) | no | — | |
| last_name | varchar(100) | yes | — | |
| avatar_file_id | uuid | yes | — | FK → files |
| status | varchar(20) | no | `'invited'` | Enum: `invited` `active` `disabled` `locked` |
| locale | varchar(10) | yes | — | Falls back to tenant locale |
| timezone | varchar(50) | yes | — | Falls back to tenant timezone |
| mfa_enabled | boolean | no | `false` | TOTP (auth-and-rbac §1); true only once a first code is confirmed |
| mfa_secret | bytea | yes | — | The TOTP secret, Fernet-encrypted with `INTEGRATIONS_ENCRYPTION_KEYS` (`core.integrations.crypto`); set at enrolment |
| mfa_last_timecode | bigint | yes | — | TOTP time step of the last accepted code; an equal or older one is a replay |
| mfa_failed_attempts | smallint | no | `0` (database default) | Consecutive wrong second-factor codes; counted before each check, cleared only by a success, a new enrolment, a reset or an unlock (auth-and-rbac §1). At `MFA_PERMANENT_LOCKOUT_ATTEMPTS` (100) the factor stays locked until it is reset or unlocked |
| mfa_locked_until | timestamptz | yes | — | Second factor refused until then; set at every `MFA_MAX_FAILED_ATTEMPTS`-th consecutive failure, doubling each time |
| password_failed_attempts | smallint | no | `0` (database default) | Consecutive wrong passwords at sign-in ([ADR-0084](../../decisions/0084-password-lockout.md)); starts again after a day without one, and set to 0 by a sign-in, a new password or `create_platform_admin --unlock-password` |
| password_last_failed_at | timestamptz | yes | — | When the last of them was counted; the end of a lock is worked out from this and the count |
| last_login | timestamptz | yes | — | The last password or second-factor sign-in, not a token refresh or an impersonation; null for an account that has not signed in since it was first recorded |
| password_changed_at | timestamptz | yes | — | |

Indexes: unique(tenant_id, email) [partial: email not null]; unique(tenant_id, username) [partial]; partial unique(email) where tenant_id is null (platform staff); (tenant_id, status).
Relationships: 1:N `user_roles`, `mfa_recovery_codes`, `audit_logs` (as actor); 1:1 optional links from `students`/`staff`/guardians in [`people.md`](people.md).

### mfa_recovery_codes
Single-use fallbacks for a lost authenticator, issued ten at a time when MFA is confirmed (auth-and-rbac §1). **Exception:** no `tenant_id` and no RLS, like `users`; no `updated_at`/actor/soft-delete columns. A new set replaces the old one.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| user_id | uuid | no | — | FK → users, cascade |
| code_hash | varchar(64) | no | — | SHA-256 hex of the normalised code (80 random bits); the code itself is never stored |
| used_at | timestamptz | yes | — | Set once, by a conditional update, when the code signs someone in |
| created_at | timestamptz | no | now() | |

Indexes: unique(user_id, code_hash).
Relationships: N:1 `users`.

### roles
Named permission sets. **Exception:** `tenant_id` nullable — `NULL` = platform-seeded default role (visible to all tenants, release-managed); non-null = tenant custom role.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| slug | varchar(60) | no | — | Locked vocabulary from [`users-and-roles.md`](../../00-overview/users-and-roles.md) for defaults |
| name | varchar(100) | no | — | Display name |
| description | text | yes | — | |
| scope | varchar(10) | no | `'tenant'` | Enum: `platform` `tenant` — platform roles never assignable to tenant users |
| is_default | boolean | no | `false` | True for platform-seeded roles |
| is_restricted | boolean | no | `false` | True for `student`/`guardian` (can never receive staff permission keys) |

Indexes: unique(tenant_id, slug) [defaults: partial unique(slug) where tenant_id is null].
Relationships: 1:N `role_permissions`, `user_roles`.

### permissions
**Platform scope — no `tenant_id`.** Code-defined permission keys, migration-seeded; tenants never create rows. **Exception:** no soft delete (`deleted_at` absent) — keys are only ever added.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| key | varchar(120) | no | — | Unique, `module.resource.action` (auth-and-rbac §2.1) |
| module | varchar(40) | no | — | e.g. `fees`, `website`, `platform` |
| description | text | no | — | |
| is_financial | boolean | no | `false` | Extra audit requirements (RBAC §2.4) |
| is_staff_only | boolean | no | `false` | Never grantable to restricted roles |

Indexes: unique(key); (module).
Relationships: 1:N `role_permissions`.

### role_permissions
Junction: which permissions a role contains. **Exception:** `tenant_id` nullable, always mirrors `roles.tenant_id`.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| role_id | uuid | no | — | FK → roles |
| permission_id | uuid | no | — | FK → permissions |

Indexes: unique(role_id, permission_id).
Relationships: N:1 `roles`, `permissions`.

### user_roles
Junction: role assignment to a user, with optional record-level scope (auth-and-rbac §2.3).

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| user_id | uuid | no | — | FK → users |
| role_id | uuid | no | — | FK → roles; role scope must match user scope |
| record_scope | varchar(20) | no | `'all'` | Enum: `own` `assigned` `campus` `all` |
| scope_ref | uuid | yes | — | e.g. campus id when record_scope = `campus` |

Indexes: unique(user_id, role_id); (role_id).
Relationships: N:1 `users`, `roles`.

### audit_logs
Immutable audit trail of every mutation and security event (auth-and-rbac §4). **Exceptions:** append-only — no `updated_at`/`updated_by`/`deleted_at`; `tenant_id` nullable (platform-scope actions); `created_by` replaced by explicit `actor_id`.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| actor_id | uuid | yes | — | FK → users; null for system jobs |
| impersonated_by | uuid | yes | — | FK → users (platform support) when acting under a grant |
| action | varchar(60) | no | — | e.g. `update`, `approve`, `export`, `login_failed` |
| resource_type | varchar(80) | no | — | Table/entity name |
| resource_id | uuid | yes | — | |
| before | jsonb | yes | — | PII-minimized snapshot |
| after | jsonb | yes | — | PII-minimized snapshot |
| request_id | varchar(64) | yes | — | Correlates with `X-Request-ID` |
| ip | inet | yes | — | |
| user_agent | varchar(400) | yes | — | |

Indexes: (tenant_id, created_at); (tenant_id, resource_type, resource_id); (actor_id, created_at).
Relationships: N:1 `users` (actor, impersonator). App DB role has INSERT/SELECT only.

### files
Registry of every uploaded/generated object in storage (api-architecture §2.8). **Exception:** `tenant_id` nullable (platform assets, e.g. theme previews).

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| storage_key | varchar(512) | no | — | Unique; prefixed `tenants/{tenant_id}/…` (multi-tenancy §3) |
| original_name | varchar(255) | no | — | |
| mime_type | varchar(120) | no | — | Whitelist-validated |
| size_bytes | bigint | no | — | Counted against storage quota |
| checksum | varchar(64) | yes | — | SHA-256 |
| status | varchar(20) | no | `'pending'` | Enum: `pending` `ready` `quarantined` (AV scan) |
| visibility | varchar(20) | no | `'private'` | Enum: `private` `public` (public-website media) |
| av_scanned_at | timestamptz | yes | — | |

Indexes: unique(storage_key); (tenant_id, status).
Relationships: referenced by every module storing documents/media (FK columns named `*_file_id`).

### webhooks
Tenant-configured outbound webhook endpoints (api-architecture §2.6).

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| url | varchar(500) | no | — | HTTPS only |
| secret | varchar(255) | no | — | Encrypted; HMAC-SHA256 signing key |
| events | jsonb | no | `'[]'` | Subscribed event types, e.g. `["fee.paid","result.published"]` |
| description | varchar(200) | yes | — | |
| is_active | boolean | no | `true` | Auto-disabled after sustained dead-lettering *(recommendation)* |

Indexes: (tenant_id, is_active).
Relationships: 1:N `webhook_deliveries`.

### webhook_deliveries
Delivery attempts per webhook event. **Exceptions:** no soft delete; no `updated_by` (system-written); pruned by retention policy.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| webhook_id | uuid | no | — | FK → webhooks |
| event_type | varchar(80) | no | — | |
| payload | jsonb | no | — | Signed body as sent |
| status | varchar(20) | no | `'pending'` | Enum: `pending` `delivered` `failed` `dead_letter` |
| attempt_count | integer | no | `0` | Max 8, exponential backoff |
| last_response_status | integer | yes | — | HTTP status of last attempt |
| next_retry_at | timestamptz | yes | — | |
| delivered_at | timestamptz | yes | — | |

Indexes: (webhook_id, status); (status, next_retry_at).
Relationships: N:1 `webhooks`.

### background_jobs
Tracked long-running operations surfaced at `GET /api/v1/jobs/{id}` (api-architecture §2.7). **Exceptions:** `tenant_id` nullable (platform jobs); no soft delete — pruned by retention policy.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| job_type | varchar(60) | no | — | e.g. `report.export`, `import.students`, `documents.bulk-generate` |
| status | varchar(20) | no | `'queued'` | Enum: `queued` `running` `succeeded` `failed` |
| progress | integer | no | `0` | 0–100 |
| payload | jsonb | no | `'{}'` | Input parameters (PII-minimized). An uploaded import file waits here as `content_base64`: `claim_import_job` removes it as the job starts, and the daily sweep removes any older than 24 hours and fails its job if unfinished |
| result | jsonb | yes | — | Result summary / link (e.g. `result_file_id`) |
| error | text | yes | — | Failure detail |
| idempotency_key | varchar(64) | yes | — | Unique per tenant when present |
| celery_task_id | varchar(64) | yes | — | Broker correlation |
| started_at | timestamptz | yes | — | |
| finished_at | timestamptz | yes | — | |

Indexes: (tenant_id, status, created_at); unique(tenant_id, idempotency_key) [partial].
Relationships: initiator = `created_by`; permission context is the initiator's (RBAC §3).

### saved_reports
Named report + filter configuration owned by [`reporting-analytics.md`](../../03-modules/reporting-analytics.md). The owner is `created_by`.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| name | varchar(150) | no | — | Unique per owner (`created_by`) |
| report_key | varchar(80) | no | — | Catalog report identifier |
| config | jsonb | no | `'{}'` | `{filters, period, compare}`; a named period is stored as its name |
| visibility | varchar(20) | no | `'private'` | Enum: `private` `role` `tenant`; viewers re-checked against source permissions at run time |
| shared_role_id | uuid | yes | — | FK → roles, set only when visibility = `role` |

Indexes: unique(tenant_id, created_by, name) [live rows]; (tenant_id, report_key).
Relationships: 1:N `report_schedules`; N:1 `roles`.

### report_schedules
Recurring delivery of a saved report (reporting-analytics §20). The owner is `created_by`.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| saved_report_id | uuid | no | — | FK → saved_reports |
| frequency | varchar(20) | no | — | Enum: `daily` `weekly` `monthly` `term_end` |
| run_at | jsonb | no | `'{}'` | `time` (quarter hour), `weekday` (0 is Monday) or `day`, in the school's timezone |
| format | varchar(10) | no | `'pdf'` | `pdf` `xlsx` `csv`, as the report offers |
| recipients | jsonb | no | `'{}'` | `{user_ids, role_ids}` |
| timezone | varchar(64) | no | — | The school's timezone when `next_run_at` was worked out |
| is_active | boolean | no | `true` | False exactly when `paused_reason` is set (check constraint) |
| paused_reason | varchar(20) | no | `''` | Enum: `by_user` `owner_inactive` `owner_lost_access` |
| last_run_at | timestamptz | yes | — | |
| last_run_status | varchar(20) | no | `''` | Enum: `running` `succeeded` `failed` `skipped` |
| next_run_at | timestamptz | yes | — | Null while paused, and while `term_end` has no later term |

Indexes: (tenant_id, is_active, next_run_at); (saved_report_id).
Relationships: N:1 `saved_reports`; 1:N `report_schedule_runs`.

### report_schedule_runs
One due time of a schedule.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| schedule_id | uuid | no | — | FK → report_schedules |
| scheduled_for | timestamptz | no | — | |
| local_date | date | no | — | The date of `scheduled_for` in the school's timezone |
| status | varchar(20) | no | `'running'` | Enum: `running` `succeeded` `failed` `skipped`. Closed once, when no delivery is pending: `skipped` when every delivery was skipped |
| reason | varchar(40) | no | `''` | A code, not a sentence (reporting-analytics §20) |

Indexes: unique(tenant_id, schedule_id, local_date) [live rows]; (tenant_id) [status `running`].
Relationships: N:1 `report_schedules`; 1:N `report_deliveries`.

### report_deliveries
One recipient's copy of one run, built under that person's own access.

| Column | Type | Null | Default | Notes |
| ------ | ---- | ---- | ------- | ----- |
| run_id | uuid | no | — | FK → report_schedule_runs |
| user_id | uuid | no | — | FK → users |
| report_key | varchar(80) | no | — | Copied, so a later edit does not change it |
| config | jsonb | no | `'{}'` | The filters, with the period fixed to dates, and the `format`; `rows` once a file is made |
| scopes | jsonb | no | `'{}'` | The recipient's record scopes under each source key when the file was made. The download is refused when they differ |
| status | varchar(20) | no | `'pending'` | Enum: `pending` `delivered` `skipped` `failed` |
| reason | varchar(40) | no | `''` | A code, not a sentence |
| attempts | smallint | no | `0` | At most 3. The number identifies the worker that holds it |
| next_attempt_at | timestamptz | no | now | When a worker may take it: 30 minutes ahead while one holds it |
| file_id | uuid | yes | — | FK → files. Null when the recipient may only view the report; the file is deleted after 30 days |
| delivered_at | timestamptz | yes | — | |

Indexes: unique(tenant_id, run_id, user_id) [live rows]; (tenant_id, next_attempt_at) [status `pending`].
Relationships: N:1 `report_schedule_runs`; N:1 `users`; N:1 `files`.

---

## Relationship overview

- `tenants` 1:1 `tenant_settings`; 1:N `subscriptions` (one live), `custom_domains`, `tenant_feature_overrides`, `users` (nullable for platform staff).
- Identity: `users` N:M `roles` via `user_roles` (with record scope); `roles` N:M `permissions` via `role_permissions`.
- Platform-scope tables (`tenants`, `plans`, `feature_flags`, `billing_event_receipts`, `tenant_usage_snapshots`, `permissions`, `custom_domain_routes`, plus `themes` in [`website-cms.md`](website-cms.md)) are exempt from RLS. None carries a `tenant_id` scoping column except `tenant_usage_snapshots`, whose `tenant_id` names the school a row describes and is not an RLS key; every other table here participates in the RLS policy from [`multi-tenancy.md`](../../02-architecture/multi-tenancy.md) §3.
