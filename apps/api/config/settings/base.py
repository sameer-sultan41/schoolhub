"""Base settings shared by all environments.

Conventions come from the specification repo (docs/):
docs/02-architecture/tech-stack.md, api-architecture.md, multi-tenancy.md.
"""

from datetime import timedelta
from pathlib import Path
from urllib.parse import quote

import environ
from celery.schedules import crontab
from corsheaders.defaults import default_headers

from core.notifications.queues import EMERGENCY_QUEUE

BASE_DIR = Path(__file__).resolve().parent.parent.parent

env = environ.Env()
environ.Env.read_env(BASE_DIR / ".env")

SECRET_KEY = env("DJANGO_SECRET_KEY", default="insecure-dev-key-override-in-env")
DEBUG = env.bool("DJANGO_DEBUG", default=False)
ALLOWED_HOSTS = env.list("DJANGO_ALLOWED_HOSTS", default=["localhost", "127.0.0.1"])

# Apex domain for tenant wildcard subdomains: `<slug>.<PLATFORM_DOMAIN>`. Mirrors
# apps/website's PLATFORM_DOMAIN — same concept, backend side.
PLATFORM_DOMAIN = env("PLATFORM_DOMAIN", default="localhost")
# Links the API hands out to the dashboard (invitation and password-reset emails, a
# payment's return URL) point at the dashboard on
# `<slug>.app.<PLATFORM_DOMAIN>`, built from these and never from the request's Host
# header (host-header poisoning). An empty port means the scheme's default.
DASHBOARD_URL_SCHEME = "https"
DASHBOARD_URL_PORT = ""
# Where this API is reachable from outside, e.g. `https://api.<PLATFORM_DOMAIN>`: the base
# of URLs a third party calls back (a payment provider's callback). Configured, never read
# from the request's Host header. Empty here; prod.py requires it, dev and test set their own.
API_PUBLIC_URL = env("API_PUBLIC_URL", default="")

# The renderer's cache-invalidation webhook (website_cms.revalidation). Empty URL = disabled,
# so a stack with no renderer never errors. The secret is the renderer's
# REVALIDATE_WEBHOOK_SECRET; the URL reaches the renderer through the public edge.
WEBSITE_REVALIDATE_URL = env("WEBSITE_REVALIDATE_URL", default="")
WEBSITE_REVALIDATE_SECRET = env("WEBSITE_REVALIDATE_SECRET", default="")
# Platform services calling the API with a static bearer token (core.rbac.machine). Each
# client's tokens come from the named setting: comma-separated, newest first, so a token
# rotates with overlap. An empty setting rejects every token. Scopes must be in MACHINE_SCOPES.
MACHINE_CLIENTS: dict[str, dict[str, str | list[str]]] = {
    "website-renderer": {
        "tokens_setting": "WEBSITE_MACHINE_TOKENS",
        "scopes": ["website.public-content.view"],
    },
}
WEBSITE_MACHINE_TOKENS = env("WEBSITE_MACHINE_TOKENS", default="")
# The hostname a school's custom domain must CNAME to (website_cms custom domains).
WEBSITE_CNAME_TARGET = env("WEBSITE_CNAME_TARGET", default="")
# Custom-domain adapters (website_cms.custom_domains.adapters), selected as ADR-0034 selects a
# payment provider. `dnspython` checks real DNS; `fake` (dev and tests) passes `*.test` only.
# `null` is the only TLS provisioner until an edge provider ships: tls_status stays `pending`.
# An empty value (a copied .env.example) means the default.
WEBSITE_DNS_VERIFIER = env("WEBSITE_DNS_VERIFIER", default="") or "dnspython"
WEBSITE_EDGE_PROVISIONER = env("WEBSITE_EDGE_PROVISIONER", default="") or "null"
# The renderer's dev server port in links onto a tenant's site (preview); empty means the
# scheme's default. The scheme is DASHBOARD_URL_SCHEME, as both front ends share it.
WEBSITE_URL_PORT = ""
# How many proxies in front of the API append to X-Forwarded-For. Unset keeps DRF's default
# (None: the header is used whole); set it in any deployment behind a known proxy chain, or a
# client can rotate the header to reset its per-IP throttles.
_num_proxies = env("NUM_PROXIES", default="")
NUM_PROXIES: int | None = int(_num_proxies) if _num_proxies else None
# Keys the dashboard signs the browser's IP with on relayed auth calls (core.api.client_ip):
# comma-separated, newest first, so a key rotates with overlap. Empty ignores the headers.
DASHBOARD_CLIENT_IP_SECRET_MIN_LENGTH = 32


def key_list(values: list[str]) -> list[str]:
    """A newest-first comma list of keys, each stripped, empties dropped (as the dashboard does)."""
    return [key.strip() for key in values if key.strip()]


DASHBOARD_CLIENT_IP_SECRETS = key_list(env.list("DASHBOARD_CLIENT_IP_SECRETS", default=[]))

# Encrypts each school's payment-gateway credentials (core.integrations.crypto): Fernet
# keys, newest first. No default here, so production must set it (prod.py reads it from the
# environment and fails at boot without it); dev.py and test.py supply their own.
INTEGRATIONS_ENCRYPTION_KEYS: list[str] = []

# Payment providers that may be used (core.integrations.payments.registry). Empty until a
# real provider ships; dev and test enable the fake one.
PAYMENT_PROVIDERS_ENABLED: list[str] = []
# How far a callback's signed timestamp may be from now (replay window).
PAYMENT_CALLBACK_TOLERANCE_SECONDS = 300
# How long an online checkout stays pending before it is failed. Revisit against the chosen
# provider's session lifetime when it ships.
PAYMENT_PENDING_TTL_MINUTES = 60
# The fake provider records a checkout as paid when it starts
# (core.integrations.payments.fake). Dev only, for the live E2E lane; tests and every
# real environment leave it off.
PAYMENT_FAKE_SETTLES_ON_INITIATE = False

# CAPTCHA on public forms (ADR-0041). The provider is a setting, not an env var (ADR-0014):
# dev.py and test.py choose `fake`, and prod.py refuses it. The secret is injected in
# production and staging, each from its own widget. Cloudflare's test keys cannot pass the
# hostname and action checks, so they are for local runs only.
CAPTCHA_PROVIDER = "turnstile"
TURNSTILE_SECRET_KEY = env("TURNSTILE_SECRET_KEY", default="")
TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
CAPTCHA_TIMEOUT_SECONDS = 5

# Object storage (core.files) — matches infra/compose's MinIO service in dev, real S3 in
# prod. Empty S3_ENDPOINT_URL selects NullPresigner (core.files.storage.get_presigner),
# which is what test/CI runs on since neither talks to a real object store.
S3_ENDPOINT_URL = env("S3_ENDPOINT_URL", default="")
# Host the *browser* reaches storage on, for presigned URLs. In compose the API talks to
# `minio:9000`, a name only the Docker network resolves. Empty means same as above.
S3_PUBLIC_ENDPOINT_URL = env("S3_PUBLIC_ENDPOINT_URL", default="")
S3_BUCKET_NAME = env("S3_BUCKET_NAME", default="schoolhub-dev")
S3_REGION_NAME = env("S3_REGION_NAME", default="us-east-1")
AWS_ACCESS_KEY_ID = env("AWS_ACCESS_KEY_ID", default="")
AWS_SECRET_ACCESS_KEY = env("AWS_SECRET_ACCESS_KEY", default="")
# How long an inline display link (e.g. a staff `photo_url`) stays valid. It only reaches
# someone already allowed to see the record, and must outlive the dashboard's query cache.
FILE_DISPLAY_URL_TTL_SECONDS = env.int("FILE_DISPLAY_URL_TTL_SECONDS", default=3600)

# The per-purpose type/size whitelist (student-management.md §11: "type/size
# whitelist, AV scan") lives in core/files/purposes.py, not here — each module
# declares its own purposes in its uploads.py, the same way it declares
# permission keys and feature flags. See that module's docstring for why.
DJANGO_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    # ArrayField needs it (certificates' `preparer_ids`).
    "django.contrib.postgres",
]

THIRD_PARTY_APPS = [
    "rest_framework",
    "rest_framework_simplejwt",
    # Enables refresh-token revocation, which rotation depends on for theft detection.
    "rest_framework_simplejwt.token_blacklist",
    "django_filters",
    "corsheaders",
    "drf_spectacular",
]

# Platform foundation. Order matters: tenancy and rbac are imported by every module app.
CORE_APPS = [
    "core.tenancy",
    "core.rbac",
    "core.audit",
    "core.files",
    "core.idempotency",
    "core.integrations",
    "core.jobs",
    "core.notifications",
    "core.ai",
    "core.reports",
]

# One app per module doc in docs/03-modules/.
MODULE_APPS = [
    "apps.school_organization",
    "apps.student_management",
    "apps.staff_management",
    "apps.academics",
    "apps.timetable",
    "apps.attendance",
    "apps.hr_leave",
    "apps.examinations",
    "apps.fees_finance",
    "apps.communication",
    "apps.parent_portal",
    "apps.website_cms",
    "apps.library",
    "apps.certificates_documents",
    "apps.platform_admin",
    "apps.admissions",
    "apps.inventory_assets",
    "apps.reporting_analytics",
    "apps.transport",
]

INSTALLED_APPS = DJANGO_APPS + THIRD_PARTY_APPS + CORE_APPS + MODULE_APPS

MIDDLEWARE = [
    # Answers the ALB's /healthz probe before the host and SSL checks below.
    "core.api.middleware.HealthCheckMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    # Assigns X-Request-ID and binds it to logs.
    "core.api.middleware.RequestIDMiddleware",
    # Inside the request id's scope: logs each impersonated request, and scopes the
    # impersonation the authenticator binds for the log formatter (ADR-0037).
    "core.rbac.middleware.ImpersonationLogMiddleware",
    # Collects the request's `meta.warnings` (core.api.warnings).
    "core.api.warnings.ResponseWarningsMiddleware",
    # Resolves the tenant from the authenticated principal and sets app.tenant_id
    # for the transaction, which is what the RLS policies read.
    "core.tenancy.middleware.TenantMiddleware",
]

# The dashboard calls the API cross-origin, so a request header the preflight doesn't allow
# never reaches it. `Idempotency-Key` is the one custom header the dashboard sends (§2.5);
# `X-Tenant-Slug` is the renderer's browser-side contact form's (website_cms public API).
CORS_ALLOW_HEADERS = (
    *default_headers,
    "idempotency-key",
    "x-tenant-slug",
    # The public admissions API: the applicant's session token (D5) and the Turnstile token
    # (ADR-0041), both sent from the school's site.
    "x-application-token",
    "cf-turnstile-response",
)

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

DATABASES = {
    "default": env.db(
        "DATABASE_URL",
        default="postgres://schoolhub:schoolhub@localhost:5432/schoolhub",
    ),
}
# RLS requires SET LOCAL inside a transaction; see docs/02-architecture/database-architecture.md.
DATABASES["default"]["ATOMIC_REQUESTS"] = True

AUTH_USER_MODEL = "rbac.User"

# Students often log in with a school-issued username rather than an email.
#
# ModelBackend is deliberately NOT also listed here. IdentifierBackend already extends
# it and inherits everything else it provides (get_user, permission checks) — adding
# bare ModelBackend as a second backend would only add back its authenticate(), which
# looks a user up by email alone with no tenant_slug awareness at all. Django tries
# backends in order and accepts the first non-None result, so whenever IdentifierBackend
# correctly rejects a cross-tenant login attempt (empty candidate set), a plain
# ModelBackend entry would silently authenticate the same user anyway — defeating the
# multi-tenancy check IdentifierBackend exists for. Confirmed by reproducing exactly
# that: logging into another school's subdomain with a valid identifier/password from a
# *different* tenant succeeded before this backend was removed.
AUTHENTICATION_BACKENDS = [
    "core.rbac.backends.IdentifierBackend",
]

# auth.W004 warns that USERNAME_FIELD is not unique and asks that the backend be
# able to handle non-unique usernames. That is deliberate here: an email is unique
# per tenant (enforced by a partial unique constraint), because the same parent may
# hold accounts at two schools. IdentifierBackend handles the multiplicity — it
# verifies the password against every candidate and asks which school only when
# more than one matches.
SILENCED_SYSTEM_CHECKS = ["auth.W004"]

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
        "OPTIONS": {"min_length": 10},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

# A reset link lives one hour (ADR-0033); Django's default is three days.
PASSWORD_RESET_TIMEOUT = 3600

PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.Argon2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
]

# The most pending bytes anonymous uploads may reserve in one school at once. They count toward
# the school's storage quota, so without this cap a few drafts could fill it for staff (ADR-0043).
PUBLIC_UPLOAD_PENDING_BYTES_PER_SCHOOL = 500 * 1024 * 1024

# An applicant's session token stops working this many days after it is issued; reissue and a
# tracking-link exchange issue a fresh one (ADR-0043).
ADMISSIONS_PUBLIC_TOKEN_TTL_DAYS = 30

# api-architecture.md §2.5's limits, fixed here and in production. Only the dev settings
# (local and e2e-live) let the environment lift them.
THROTTLE_RATES: dict[str, str] = {
    "tenant": "600/min",
    "user": "60/min",
    "anon": "20/min",
    "auth": "10/min",
    "public_form": "5/min",
    # The public contact form, per school: bounds spam from many IPs at one school.
    "public_form_tenant": "200/hour",
    # The admissions public writes, per school: the same limit in a bucket of their own.
    "public_admissions_tenant": "200/hour",
    # The applicant's token routes, per session token hash (admissions D5).
    "public_application_token": "60/min",
    # The applicant's upload requests, per application: twice its 20-upload cap (ADR-0043).
    "public_application_upload": "40/hour",
    # Endpoints that call the AI provider (core.api.throttling.AIRequestThrottle).
    "ai": "10/min",
    # Portal certificate requests, each of which can notify the whole school office.
    "certificate_request": "20/hour",
    # Checks of a signed-in person's current password, per user: a stolen token must not guess it.
    "password_check": "10/hour",
    # The public certificate check, per address: a person or an office checking a few papers.
    "certificate_verify": "30/min",
    # The public payment callback: per (school, callback token), and failed signatures per IP.
    "payment_callback": "600/min",
    "payment_callback_failure": "30/min",
    # The platform's billing webhook: per provider, and failed signatures per IP.
    "billing_event": "600/min",
    "billing_event_failure": "30/min",
    # Emailed-link endpoints (ADR-0033): reset per account and per IP, and a roomier
    # per-IP bucket for invitations so onboarding behind one NAT is not starved.
    "password_reset_email": "5/hour",
    "password_reset_ip": "20/hour",
    "invitation_ip": "600/hour",
    # Machine-client reads (core.rbac.machine.MachineClientThrottle), per (client, host):
    # about 8 reads per page render, ISR misses only (plan decision 2a).
    "machine_client": "1200/min",
    # The anonymous public file redirect, per (client IP, file).
    "public_file": "120/min",
    # Machine reads with a page preview token (uncached), per (client, host), instead of
    # `machine_client`, so forged preview cookies cannot spend a school's content quota.
    "public_preview": "60/min",
}

REST_FRAMEWORK = {
    # SimpleJWT's class plus the impersonation-grant check on every request (ADR-0037).
    "DEFAULT_AUTHENTICATION_CLASSES": (
        "core.rbac.authentication.ImpersonationAwareJWTAuthentication",
    ),
    "DEFAULT_PERMISSION_CLASSES": ("rest_framework.permissions.IsAuthenticated",),
    "DEFAULT_RENDERER_CLASSES": ("core.api.renderers.EnvelopeJSONRenderer",),
    # JSON only, so DRF's `?format=` renderer override buys nothing, and it would 404
    # the documents' own `?format=pdf|thermal` before the view runs.
    "URL_FORMAT_OVERRIDE": None,
    "DEFAULT_PAGINATION_CLASS": "core.api.pagination.CursorPagination",
    "PAGE_SIZE": 25,
    "DEFAULT_FILTER_BACKENDS": (
        "django_filters.rest_framework.DjangoFilterBackend",
        # Not DRF's OrderingFilter: a cursor paginator adopts whatever the ordering
        # backend returns as its cursor key, and none of the columns people sort by is
        # unique. See core.api.filters.StableOrderingFilter.
        "core.api.filters.StableOrderingFilter",
        "rest_framework.filters.SearchFilter",
    ),
    "EXCEPTION_HANDLER": "core.api.exceptions.envelope_exception_handler",
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_THROTTLE_CLASSES": (
        "core.api.throttling.TenantRateThrottle",
        "core.api.throttling.UserRateThrottle",
    ),
    "DEFAULT_THROTTLE_RATES": THROTTLE_RATES,
    "NUM_PROXIES": NUM_PROXIES,
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=15),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=30),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "UPDATE_LAST_LOGIN": True,
    "USER_ID_FIELD": "id",
    "USER_ID_CLAIM": "sub",
    # Refresh applies this: a suspended or deleted school's user stops getting tokens.
    "USER_AUTHENTICATION_RULE": "core.tenancy.access.user_may_authenticate",
}

SPECTACULAR_SETTINGS = {
    "TITLE": "SchoolHub API",
    "DESCRIPTION": "Multi-tenant School Management SaaS — see the specification in docs/.",
    "VERSION": "1.0.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "SCHEMA_PATH_PREFIX": "/api/v1",
    # Two unrelated choice sets are both called `decision`: the verified/rejected
    # verdict on a student or staff document, and a student's promotion outcome.
    # The two verification ones are identical and merge on their own; the
    # promotion one has different values, which is the actual collision. Left
    # unnamed it gets a hash suffix (`DecisionBb7Enum`) that churns the generated
    # TypeScript client whenever the choices move.
    # A nullable choice field otherwise renders as
    # `(SomeEnum | BlankEnum | NullEnum) | null` — a union whose BlankEnum and
    # NullEnum members duplicate the trailing `null`, which fails
    # `@typescript-eslint/no-duplicate-type-constituents` in the *generated*
    # client and so cannot be lint-fixed by hand. `?: X | null` already says
    # everything a TypeScript consumer needs.
    "ENUM_ADD_EXPLICIT_BLANK_NULL_CHOICE": False,
    "ENUM_NAME_OVERRIDES": {
        # The `{status: "received"}` every anonymous public form answers (the contact form and
        # the admissions enquiry): one name, so a second form does not collide on `status`.
        "PublicFormReceivedStatusEnum": ["received"],
        # The guardian review list; `state` and `problem` are too generic to own the bare names.
        "InviteStateEnum": "apps.student_management.portal_invitations.review.InviteState",
        "InviteProblemEnum": "apps.student_management.portal_invitations.review.InviteProblem",
        # The onboarding checklist's step keys, shared by the step's `key` and the PATCH body's
        # `confirm`/`skip`/`unskip`; named so it never takes a bare `KeyEnum`.
        "OnboardingStepKeyEnum": "apps.platform_admin.onboarding.services.OnboardingStepKey",
        # A role assignment's scope as stored, and the narrower set a school may give a staff role.
        "RecordScopeEnum": "core.rbac.models.RecordScope",
        "AssignableScopeEnum": "core.rbac.role_assignments.AssignableScope",
        "PromotionDecisionEnum": "apps.academics.models.PromotionDecision",
        # What is unfinished before a year-end step; its field is a bare `code`.
        "UnfinishedCodeEnum": "apps.school_organization.session_readiness.UnfinishedCode",
        # An approval step's `kind`: report and import bodies elsewhere also have a `kind`.
        "ApprovalStepKindEnum": "core.approvals.chain.StepKind",
        # An hr anomaly rule (AI-HRL-01): `rule` is too generic a field name to own `RuleEnum`.
        "HrAnomalyRuleEnum": "apps.hr_leave.analytics.anomalies.AnomalyRule",
        # A leave policy's `accrual_frequency` has the same choices (annual, monthly) as a
        # subscription's billing period, and one choice set gets one component. Pinned to the
        # name the platform schemas already carry, so they are not renamed in the client.
        "BillingPeriodEnum": "apps.platform_admin.models.BillingPeriod",
        # `staff_type` on a staff member and `staff_types` in a policy's applicability.
        "StaffTypeEnum": "apps.staff_management.models.StaffType",
        # A job's `status`, in `GET /jobs/{id}` and the console's job poll alike: pinned to
        # the name the first component gave it, so a second one does not rename it.
        "BackgroundJobStatusEnum": "core.jobs.models.JobStatus",
        # One name for the batch summary's `status` and the decision rows' `status`.
        "PromotionStatusEnum": "apps.academics.models.PromotionStatus",
        # A plain list of tuples, per drf-spectacular's own FAQ: the two document
        # `decision` fields declare their choices inline in
        # student_management/staff_management serializers, and neither module may
        # import the other's serializers (that would invert the dependency
        # direction docs/03-modules declares), so there is no shared symbol to
        # point at.
        "DocumentVerificationDecisionEnum": [
            ("verified", "verified"),
            ("rejected", "rejected"),
        ],
        # `status` is the most reused field name on the platform, and attendance
        # adds two more sets of choices to it. Named here rather than left to
        # drf-spectacular's hash suffix (`StatusEdcEnum`), which changes whenever
        # any *other* module's status choices move and churns the generated
        # TypeScript client for a diff that has nothing to do with it.
        "AttendanceStatusEnum": "apps.attendance.models.AttendanceStatus",
        # Both conflict engines' `severity` (timetable's and examinations'): the
        # same hard/soft split, so one shared name rather than one owner's. Named
        # so a later `severity` choice elsewhere can't take the bare `SeverityEnum`.
        "ConflictSeverityEnum": [("hard", "hard"), ("soft", "soft")],
        "LibraryMemberStatusEnum": "apps.library.models.MemberStatus",
        "BookIssueStatusEnum": "apps.library.models.LoanStatus",
        "LibraryFineTypeEnum": "apps.library.models.LibraryFineType",
        "ChargeableFineTypeEnum": "apps.library.models.CHARGEABLE_FINE_TYPES",
        "LibraryFineStatusEnum": "apps.library.models.ShownFineStatus",
        "StockAuditStatusEnum": "apps.library.models.StockAuditStatus",
        "BookCopyStatusEnum": "apps.library.models.CopyStatus",
        "BookCopyConditionEnum": "apps.library.models.CopyCondition",
        "ReturnConditionEnum": "apps.library.models.ReturnCondition",
        # `view` is too generic a field name to own `ViewEnum`.
        "LibraryUtilizationViewEnum": "apps.library.reports.services.utilization.UtilizationView",
        # Every module's report export; pinned because the catalogue's `format` has no PDF.
        "FormatEnum": [("csv", "csv"), ("xlsx", "xlsx"), ("pdf", "pdf")],
        "CatalogueExportFormatEnum": "apps.library.titles.serializers.EXPORT_FORMATS",
        "AttendanceCorrectionStatusEnum": "apps.attendance.models.CorrectionStatus",
        "AttendanceSourceEnum": "apps.attendance.models.AttendanceSource",
        # Student or staff: attendance corrections and library members share the choice set.
        "PersonTypeEnum": "apps.attendance.models.CorrectionSubjectType",
        # The new StudentHistoryEvent polymorphic response (GET
        # /students/{id}/history) reuses StudentEnrollmentSerializer's/
        # StudentTransferSerializer's own status choice sets in a second
        # component each, which drf-spectacular would otherwise rename with a
        # hash suffix.
        "StudentEnrollmentStatusEnum": "apps.student_management.models.EnrollmentStatus",
        "StudentTransferStatusEnum": "apps.student_management.models.TransferStatus",
        # A guardian's or student's portal account state (ADR-0033), on both serializers.
        "PortalStatusEnum": "apps.student_management.portal_accounts.services.PortalStatus",
        "StudentImportModeEnum": "apps.student_management.student_imports.serializers.ImportMode",
        # Pinned to the name it had before the import added a second `mode`.
        "ModeEnum": "apps.admissions.models.InterviewMode",
        # Same reasoning for examinations, which adds three more `status`/type
        # sets. Registered as each module PR ships the enum, not all at once —
        # an override pointing at a symbol that does not exist yet fails schema
        # generation rather than deferring gracefully.
        "VehicleOwnershipEnum": "apps.transport.models.VehicleOwnership",
        "VehicleStatusEnum": "apps.transport.models.VehicleStatus",
        # An asset's and a vehicle's maintenance move through the same statuses.
        "MaintenanceStatusEnum": "apps.transport.models.MaintenanceStatus",
        "VehicleMaintenanceTypeEnum": "apps.transport.models.MaintenanceType",
        # A driver's, a route's and a supplier's status have the same choices, and one choice set
        # can carry only one name.
        "ActiveStatusEnum": "apps.transport.models.RouteStatus",
        "RouteShiftEnum": "apps.transport.models.RouteShift",
        "TripShiftEnum": "apps.transport.models.TripShift",
        "RouteDelayReasonEnum": "apps.transport.routes.delays.DelayReason",
        "TransportReconciliationStateEnum": (
            "apps.transport.reports.reconciliation.ReconciliationState"
        ),
        "RouteUncoveredReasonEnum": "apps.transport.routes.allocation.UncoveredReason",
        "RouteWarningEnum": "apps.transport.routes.allocation.RouteWarning",
        "RouteStopWarningEnum": "apps.transport.route_stops.services.StopWarning",
        "TransportAssignmentStatusEnum": "apps.transport.models.AssignmentStatus",
        "TransportBulkOutcomeEnum": "apps.transport.assignments.services.BulkResult",
        "TransportCopyCheckEnum": "apps.transport.assignments.session_copy.CopyCheck",
        "FamilyRideStateEnum": "apps.transport.services.FamilyRideState",
        "TransportRefusalEnum": "apps.transport.assignments.services.Refusal",
        "ExamStatusEnum": "apps.examinations.models.ExamStatus",
        "ExamTypeEnum": "apps.examinations.models.ExamType",
        "GradingScaleTypeEnum": "apps.examinations.models.ScaleType",
        "ExamScheduleStatusEnum": "apps.examinations.models.ScheduleStatus",
        # The clash engine's finding types, from its own registry.
        "ExamConflictTypeEnum": "apps.examinations.conflicts.CONFLICT_TYPES",
        "AdmitCardStatusEnum": "apps.examinations.models.AdmitCardStatus",
        "MarksStatusEnum": "apps.examinations.models.MarksStatus",
        "ResultStatusEnum": "apps.examinations.models.ResultStatus",
        "ResultOutcomeEnum": "apps.examinations.models.ResultOutcome",
        # The billing webhook's `outcome`, distinct from a result's.
        "BillingOutcomeEnum": "apps.platform_admin.models.BillingOutcome",
        # A leave step's `decision`, the same set on the student and the staff chain.
        "LeaveApprovalDecisionEnum": "apps.attendance.models.ApprovalDecision",
        # A staff leave `:bulk-approve` item's `outcome`, distinct from the two above.
        "StaffLeaveBulkOutcomeEnum": "apps.hr_leave.leave_requests.serializers.BULK_OUTCOMES",
        # HR reports' generic field names (`view`, `exception`, `event`), named for their owner.
        "HrReportCalendarViewEnum": "apps.hr_leave.reports.serializers.CALENDAR_VIEW_CHOICES",
        "HrReportExceptionEnum": "apps.hr_leave.reports.serializers.EXCEPTION_CHOICES",
        "HrReportHistoryEventEnum": "apps.hr_leave.reports.serializers.HISTORY_EVENT_CHOICES",
        # The report catalog's generic field names (`kind`, `period`, `name`, `compare`).
        "ReportColumnKindEnum": "core.reports.types.COLUMN_KINDS",
        "ReportFilterKindEnum": "core.reports.types.FILTER_KINDS",
        "ReportPeriodKindEnum": "core.reports.types.PERIOD_KINDS",
        "ReportChartKindEnum": "core.reports.types.CHART_KINDS",
        "TileFigureKindEnum": "core.reports.tiles.FIGURE_KINDS",
        "ReportPeriodNameEnum": "apps.reporting_analytics.catalog.periods.PERIOD_NAMES",
        "ReportComparisonEnum": "apps.reporting_analytics.catalog.periods.COMPARISONS",
        # Pinned beside it: both are a field named `visibility`.
        "FileVisibilityEnum": "core.files.models.FileVisibility",
        "ReportVisibilityEnum": "apps.reporting_analytics.models.ReportVisibility",
        "ReportScheduleFrequencyEnum": "apps.reporting_analytics.models.ScheduleFrequency",
        "ReportSchedulePausedReasonEnum": "apps.reporting_analytics.models.SchedulePausedReason",
        "ReportScheduleRunStatusEnum": "apps.reporting_analytics.models.ScheduleRunStatus",
        "ReportDeliveryStatusEnum": "apps.reporting_analytics.models.ReportDeliveryStatus",
        "ReportResultReasonEnum": "apps.reporting_analytics.models.ReportResultReason",
        "ReportFileStateEnum": "apps.reporting_analytics.deliveries.serializers.FILE_STATES",
        "ReportCardStatusEnum": "apps.examinations.models.ReportCardStatus",
        "QuestionBankStatusEnum": "apps.examinations.models.QuestionBankStatus",
        "QuestionTypeEnum": "apps.examinations.models.QuestionType",
        "QuestionDifficultyEnum": "apps.examinations.models.QuestionDifficulty",
        "QuestionSourceEnum": "apps.examinations.models.QuestionSource",
        # An enquiry's `source`, on the enquiry and the admissions reports' filter alike.
        "EnquirySourceEnum": "apps.admissions.models.EnquirySource",
        # And for fees-finance. `LedgerReferenceType` in particular has to be
        # named: it is a polymorphic origin discriminator the TypeScript client
        # switches on, so a hash-suffixed name would make every consumer's
        # narrowing break on an unrelated module's diff.
        "LedgerAccountTypeEnum": "apps.fees_finance.models.LedgerAccountType",
        "LedgerReferenceTypeEnum": "apps.fees_finance.models.LedgerReferenceType",
        "FeeHeadCategoryEnum": "apps.fees_finance.models.FeeHeadCategory",
        "FeeStructureStatusEnum": "apps.fees_finance.models.FeeStructureStatus",
        "FeeFrequencyEnum": "apps.fees_finance.models.FeeFrequency",
        "FeeInvoiceStatusEnum": "apps.fees_finance.models.InvoiceStatus",
        "FeeInvoiceLineSourceEnum": "apps.fees_finance.models.InvoiceLineSource",
        "FeeGrantValueTypeEnum": "apps.fees_finance.models.GrantValueType",
        "FeeDiscountStatusEnum": "apps.fees_finance.models.DiscountStatus",
        "ScholarshipTypeEnum": "apps.fees_finance.models.ScholarshipType",
        "ScholarshipStatusEnum": "apps.fees_finance.models.ScholarshipStatus",
        "FineTypeEnum": "apps.fees_finance.models.FineType",
        "FineStatusEnum": "apps.fees_finance.models.FineStatus",
        "StudentChargeStatusEnum": "apps.fees_finance.models.StudentChargeStatus",
        "PaymentMethodEnum": "apps.fees_finance.models.PaymentMethod",
        "PaymentStatusEnum": "apps.fees_finance.models.PaymentStatus",
        "RefundStatusEnum": "apps.fees_finance.models.RefundStatus",
        "VoucherProviderEnum": "apps.fees_finance.models.VoucherProvider",
        "VoucherStatusEnum": "apps.fees_finance.models.VoucherStatus",
        "SettlementImportStatusEnum": "apps.fees_finance.models.ImportStatus",
        "ExpenseStatusEnum": "apps.fees_finance.models.ExpenseStatus",
        "BudgetStatusEnum": "apps.fees_finance.models.BudgetStatus",
        # Online payments: `kind` and `action` are reused field names (the finance report's
        # `kind`), so these are named for their owner.
        "GatewayIssueKindEnum": "apps.fees_finance.models.GatewayIssueKind",
        "GatewayIssueResolutionEnum": "apps.fees_finance.models.GatewayIssueResolution",
        "GatewayIssueActionEnum": [
            ("book_at_gateway_amount", "book_at_gateway_amount"),
            ("dismiss", "dismiss"),
        ],
        # One name for a statement line's type, on the statement endpoint's `kind` and
        # the `student-ledger` report row's `entry_type`.
        "FeeStatementEntryKindEnum": "apps.fees_finance.report_serializers.STATEMENT_ENTRY_KINDS",
        # The finance report's `kind`, shared by the report query and the AI summary request.
        "FinanceReportQueryKindEnum": "apps.fees_finance.reports.REPORT_KINDS",
        # core.notifications' enums are first exposed through the API here —
        # communication's PR A ships the first endpoints (notification-templates,
        # delivery-logs) that serialize them. Named for the same reason as every
        # entry above: `channel`, `status` and `event_category` are all reused
        # field names on the platform.
        "NotificationChannelEnum": "core.notifications.models.NotificationChannel",
        "NotificationCategoryEnum": "core.notifications.models.NotificationCategory",
        "DeliveryStatusEnum": "core.notifications.models.DeliveryStatus",
        # communication's PR B — announcements and notices add four more
        # `status`/type enums, `audience_type` shared between the two tables.
        "CommunicationAudienceTypeEnum": "apps.communication.models.AudienceType",
        "AnnouncementStatusEnum": "apps.communication.models.AnnouncementStatus",
        "NoticeTypeEnum": "apps.communication.models.NoticeType",
        "NoticeStatusEnum": "apps.communication.models.NoticeStatus",
        # The thread read serializer and its oversight subclass both expose `status`;
        # pinned so the name stays `MessageThreadStatusEnum` and the client does not churn.
        "MessageThreadStatusEnum": "apps.communication.models.ThreadStatus",
        # A bare `value` would otherwise take the generic `ValueEnum`, which any later
        # `value` choice set anywhere on the platform would collide with.
        "AIFeedbackValueEnum": "core.ai.models.FEEDBACK_VALUES",
        # website_cms: one `status` shared by pages, news, events and albums; `section_type`
        # is the OpenAPI enum the renderer's registry is typed against (plan decision 6).
        "WebsiteContentStatusEnum": "apps.website_cms.models.ContentStatus",
        "WebsitePageTypeEnum": "apps.website_cms.models.PageType",
        "ContactSubmissionStatusEnum": "apps.website_cms.models.ContactStatus",
        "NavigationMenuLocationEnum": "apps.website_cms.models.MenuLocation",
        "SeoTargetTypeEnum": "apps.website_cms.models.SeoTargetType",
        "NavigationTargetTypeEnum": "apps.website_cms.constants.NavTargetType",
        "SectionTypeEnum": "apps.website_cms.constants.SectionType",
        "GalleryMediaTypeEnum": "apps.website_cms.models.MediaType",
        "CustomDomainStatusEnum": "apps.website_cms.models.CustomDomainStatus",
        "CustomDomainTlsStatusEnum": "apps.website_cms.models.TlsStatus",
        "CustomDomainErrorCodeEnum": "apps.website_cms.models.DomainErrorCode",
        "SupplierTagEnum": "apps.inventory_assets.models.SupplierTag",
        "AssetStatusEnum": "apps.inventory_assets.models.AssetStatus",
        "AssetConditionEnum": "apps.inventory_assets.models.AssetCondition",
        "AssetDisposalOutcomeEnum": "apps.inventory_assets.models.DisposalOutcome",
        "AssetAssigneeTypeEnum": "apps.inventory_assets.models.AssigneeType",
        "AssetAssignmentStatusEnum": "apps.inventory_assets.models.AssignmentStatus",
        "AssetReturnConditionEnum": "apps.inventory_assets.models.ReturnCondition",
        "AssetMaintenanceTypeEnum": "apps.inventory_assets.models.MaintenanceType",
        "StockAdjustmentKindEnum": "apps.inventory_assets.models.StockAdjustmentKind",
        "StockRequestStatusEnum": "apps.inventory_assets.models.StockRequestStatus",
        "InventoryStockAuditStatusEnum": "apps.inventory_assets.models.StockAuditStatus",
        "PurchaseOrderStatusEnum": "apps.inventory_assets.models.PurchaseOrderStatus",
        "PurchaseOrderItemTypeEnum": "apps.inventory_assets.models.PurchaseOrderItemType",
        # The platform console: a school's `status` (the tenant row) and `tenant_status` (its
        # billing state) are one choice set, and a subscription's `status` is another. The public
        # content API's tenant `status` is the same set, beside pages' `status`.
        "TenantStatusEnum": "core.tenancy.models.TenantStatus",
        "SubscriptionStatusEnum": "apps.platform_admin.models.SubscriptionStatus",
        "WebsiteStatusEnum": "apps.website_cms.constants.WebsiteStatus",
        "TextDirectionEnum": "apps.website_cms.constants.TextDirection",
        # certificates_documents: `status`, `category` and `source` are names other modules use.
        "CertificateTemplateStatusEnum": "apps.certificates_documents.models.TemplateStatus",
        "CertificateCategoryEnum": "apps.certificates_documents.models.TemplateCategory",
        "CertificateSubjectTypeEnum": "apps.certificates_documents.models.SubjectType",
        "CertificatePaperSizeEnum": "apps.certificates_documents.models.PaperSize",
        "CertificateOrientationEnum": "apps.certificates_documents.models.Orientation",
        "CertificateMergeFieldSourceEnum": (
            "apps.certificates_documents.merge.catalog.FieldSource"
        ),
        "CertificateHeaderAlignEnum": "apps.certificates_documents.rendering.layout.HeaderAlign",
        "CertificateNameSourceEnum": "apps.certificates_documents.rendering.layout.NameSource",
        "IssuedCertificateStatusEnum": "apps.certificates_documents.models.CertificateStatus",
        "GeneratedDocumentStatusEnum": "apps.certificates_documents.models.DocumentStatus",
        "CertificateBulkOutcomeEnum": (
            "apps.certificates_documents.approvals.serializers.BULK_OUTCOMES"
        ),
        # An application's `status`, on `/applications` and on the draft a lead `:convert` returns.
        "ApplicationStatusEnum": "apps.admissions.models.ApplicationStatus",
        # An interview's `status`, on `/interviews` and in the `:record-result` body.
        "InterviewStatusEnum": "apps.admissions.models.InterviewStatus",
        # A decision's `status` and outcome, on `/admission-decisions`.
        "AdmissionDecisionStatusEnum": "apps.admissions.models.DecisionStatus",
        "AdmissionDecisionOutcomeEnum": "apps.admissions.models.DecisionOutcome",
    },
}

CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.redis.RedisCache",
        "LOCATION": env("REDIS_URL", default="redis://localhost:6379/0"),
    },
}


def redis_settings(host: str, port: int, token: str) -> dict:
    """Cache and Celery settings for a TLS, token-authenticated Redis (ElastiCache in prod).

    Pure: reads no environment. Databases 0/1/2 match the local REDIS_URL/CELERY_* defaults;
    Celery refuses a rediss:// URL without ssl_cert_reqs.
    """

    def url(db: int) -> str:
        return f"rediss://:{quote(token, safe='')}@{host}:{port}/{db}?ssl_cert_reqs=required"

    return {
        "CACHES": {
            "default": {
                "BACKEND": "django.core.cache.backends.redis.RedisCache",
                "LOCATION": url(0),
            },
        },
        "CELERY_BROKER_URL": url(1),
        "CELERY_RESULT_BACKEND": url(2),
    }


# Outbound email goes through core.notifications' EmailAdapter, a thin wrapper over
# EMAIL_BACKEND: the console in dev, Mailpit in compose, locmem in tests, and the provider's
# SMTP relay in prod, whose settings `prod.py` requires.
EMAIL_BACKEND = env("EMAIL_BACKEND", default="django.core.mail.backends.console.EmailBackend")
DEFAULT_FROM_EMAIL = env("DEFAULT_FROM_EMAIL", default="no-reply@schoolhub.local")
# Seconds. Django's default is no limit, so a silent mail server would hold a worker for good.
EMAIL_TIMEOUT = 10

CELERY_BROKER_URL = env("CELERY_BROKER_URL", default="redis://localhost:6379/1")
CELERY_RESULT_BACKEND = env("CELERY_RESULT_BACKEND", default="redis://localhost:6379/2")
CELERY_TASK_ROUTES = {
    # core.notifications does not exist yet (communication is a later tier) —
    # the routes docs/02-architecture/notifications.md describes land with
    # that module. Bulk, non-urgent background work routes to "bulk" for now.
    "apps.academics.tasks.*": {"queue": "bulk"},
    "apps.student_management.tasks.*": {"queue": "bulk"},
    "apps.student_management.student_imports.tasks.*": {"queue": "bulk"},
    "apps.student_management.portal_invitations.tasks.*": {"queue": "bulk"},
    "apps.staff_management.tasks.*": {"queue": "bulk"},
    "apps.inventory_assets.tasks.*": {"queue": "bulk"},
    # Not "bulk": §2 measures this module by whether a guardian hears about an
    # unexplained absence the same morning, and the bulk lane is rate-shaped.
    # notifications.md §5 puts absence alerts in the transactional lane by name.
    # "transactional", not the doc's dotted `notify.transactional` — see the note
    # below `core.notifications.tasks.*`: compose's `celery-worker` consumes the
    # plain names, and the dotted spelling is a queue nothing listens to.
    "apps.attendance.tasks.send_attendance_alerts": {"queue": "transactional"},
    # The nightly lock sweep is the opposite: nobody is waiting on it.
    "apps.attendance.tasks.lock_expired_attendance": {"queue": "bulk"},
    # Exports and the history import are bulk, as every other module's are.
    "apps.attendance.tasks.export_attendance_report_task": {"queue": "bulk"},
    "apps.admissions.tasks.export_admissions_report_task": {"queue": "bulk"},
    "apps.attendance.tasks.import_attendance_task": {"queue": "bulk"},
    # Rendering a hall's worth of admit-card PDFs is the heaviest thing this
    # platform does; nobody is waiting on it in real time.
    "apps.examinations.tasks.render_admit_cards_task": {"queue": "bulk"},
    # The schedule announcement is the opposite: a student who misses it misses
    # a paper, which is the same reason attendance's absence alert is here.
    "apps.examinations.tasks.notify_schedule_published": {"queue": "transactional"},
    "apps.examinations.tasks.notify_admit_cards_issued": {"queue": "transactional"},
    "apps.examinations.tasks.import_marks_task": {"queue": "bulk"},
    "apps.examinations.tasks.remind_marks_entry": {"queue": "bulk"},
    # Grading a whole school and rendering a cohort's report cards are the two
    # heaviest jobs on the platform.
    "apps.examinations.tasks.process_results_task": {"queue": "bulk"},
    "apps.examinations.tasks.generate_report_cards_task": {"queue": "bulk"},
    # Billing a term for a whole school is bulk work by definition; §7.1 makes
    # generation a background job precisely so nobody watches it.
    "apps.fees_finance.tasks.generate_invoices_task": {"queue": "bulk"},
    "apps.fees_finance.tasks.send_fee_reminders": {"queue": "bulk"},
    "apps.fees_finance.tasks.import_settlement_file_task": {"queue": "bulk"},
    "apps.fees_finance.tasks.render_receipt_task": {"queue": "bulk"},
    "apps.fees_finance.tasks.print_voucher_run_task": {"queue": "bulk"},
    "apps.fees_finance.tasks.expire_fee_vouchers": {"queue": "bulk"},
    "apps.fees_finance.tasks.export_finance_report_task": {"queue": "bulk"},
    "apps.fees_finance.tasks.expire_pending_online_payments": {"queue": "bulk"},
    "apps.fees_finance.tasks.reconcile_gateway_payments": {"queue": "bulk"},
    # The nightly overdue run, catalogue import and export, and label sheets.
    "apps.library.tasks.*": {"queue": "bulk"},
    # The custom-domain sweeps look DNS up for every claim; nobody waits on them.
    "website_cms.reverify_custom_domains": {"queue": "bulk"},
    "website_cms.recheck_active_custom_domains": {"queue": "bulk"},
    # A receipt confirmation is the one fee message a family is actively waiting
    # for — they are standing at the counter — so it takes the transactional
    # lane for the reason attendance's absence alert does.
    "apps.fees_finance.tasks.notify_payment_received": {"queue": "transactional"},
    "apps.fees_finance.tasks.notify_refund_status": {"queue": "transactional"},
    "apps.fees_finance.tasks.notify_invoice_issued": {"queue": "transactional"},
    # The three result announcements are the opposite: a student waiting on a
    # result, and an approver blocking every downstream step.
    "apps.examinations.tasks.notify_results_pending_approval": {"queue": "transactional"},
    "apps.examinations.tasks.notify_results_published": {"queue": "transactional"},
    "apps.examinations.tasks.notify_report_cards_ready": {"queue": "transactional"},
    "apps.examinations.tasks.assemble_paper_task": {"queue": "bulk"},
    "apps.examinations.tasks.export_exam_report_task": {"queue": "bulk"},
    # One notice to the office about a family's request.
    "apps.certificates_documents.tasks.notify_certificate_requested": {"queue": "transactional"},
    "apps.certificates_documents.tasks.notify_certificate_approvers": {"queue": "transactional"},
    "apps.certificates_documents.tasks.notify_certificate_rejected": {"queue": "transactional"},
    "apps.certificates_documents.tasks.notify_certificate_issued": {"queue": "transactional"},
    "apps.certificates_documents.tasks.notify_certificate_revoked": {"queue": "transactional"},
    "apps.certificates_documents.tasks.render_certificates_task": {"queue": "bulk"},
    "apps.certificates_documents.tasks.bulk_generate_task": {"queue": "bulk"},
    "apps.certificates_documents.tasks.export_certificate_report_task": {"queue": "bulk"},
    # Opening and recomputing every staff member's leave balances: nobody is waiting on it.
    "apps.hr_leave.tasks.*": {"queue": "bulk"},
    "apps.reporting_analytics.tasks.*": {"queue": "bulk"},
    "core.idempotency.tasks.*": {"queue": "bulk"},
    "core.jobs.tasks.*": {"queue": "bulk"},
    "core.files.tasks.*": {"queue": "bulk"},
    # notifications.md §5 names three lanes (emergency / transactional / bulk);
    # `celery-worker` in infra/compose already consumes exactly those queue names,
    # so this uses them rather than the doc's dotted `notify.*` spelling, which
    # nothing listens to. Transactional by default; an emergency-priority
    # trigger's deliveries override it per send to the emergency lane (see
    # `core.notifications.services._dispatch`). Bulk shaping arrives with
    # per-tenant rate limits.
    "core.notifications.tasks.*": {"queue": "transactional"},
    # Invitation and password-reset emails: someone is waiting at a sign-in screen.
    "core.rbac.*.tasks.*": {"queue": "transactional"},
    # notifications.md §5's always-warm lane: a school-closure broadcast must not
    # queue behind a term's invoice run or a morning of absence alerts.
    "apps.communication.tasks.send_emergency_broadcast_task": {"queue": EMERGENCY_QUEUE},
    # The platform console's sweeps: nobody waits on them. Their two notices are what a
    # school owner acts on (a trial ending, a failed payment), so they are transactional.
    "apps.platform_admin.tasks.trial_reminders": {"queue": "bulk"},
    "apps.platform_admin.tasks.expire_trials": {"queue": "bulk"},
    "apps.platform_admin.tasks.dunning_sweep": {"queue": "bulk"},
    "apps.platform_admin.tasks.lapse_overrides": {"queue": "bulk"},
    "apps.platform_admin.tasks.snapshot_all": {"queue": "bulk"},
    "apps.platform_admin.tasks.close_expired_impersonations": {"queue": "bulk"},
    # A whole school zipped to storage: the heaviest platform job, and nobody watches it.
    "apps.platform_admin.tasks.export_tenant": {"queue": "bulk"},
    "apps.platform_admin.tasks.send_trial_expiring_notice": {"queue": "transactional"},
    "apps.platform_admin.tasks.send_payment_failed_notice": {"queue": "transactional"},
    "apps.platform_admin.tasks.send_quota_threshold_notice": {"queue": "transactional"},
    # Admissions: the lead import and the follow-up sweep are bulk; a new enquiry is a
    # prospective family waiting on a call back, so its notice is transactional.
    "apps.admissions.tasks.import_leads_task": {"queue": "bulk"},
    "apps.admissions.tasks.remind_follow_ups": {"queue": "bulk"},
    "apps.admissions.tasks.sweep_offers": {"queue": "bulk"},
    "apps.admissions.tasks.remind_interviews": {"queue": "bulk"},
    "apps.admissions.tasks.notify_enquiry_received": {"queue": "transactional"},
    "apps.admissions.tasks.notify_application_submitted": {"queue": "transactional"},
    "apps.admissions.tasks.notify_document_rejected": {"queue": "transactional"},
    "apps.admissions.tasks.notify_interview_scheduled": {"queue": "transactional"},
    "apps.admissions.tasks.notify_decision_pending": {"queue": "transactional"},
    "apps.admissions.tasks.notify_decision_outcome": {"queue": "transactional"},
    "apps.admissions.tasks.send_tracking_link": {"queue": "transactional"},
    "apps.transport.tasks.send_ride_confirmations": {"queue": "transactional"},
    "apps.transport.tasks.send_route_change_notices": {"queue": "transactional"},
    # Families are at the stop, waiting for this bus.
    "apps.transport.tasks.send_delay_notices": {"queue": "transactional"},
    "apps.transport.tasks.transport_daily_notices": {"queue": "bulk"},
    "apps.transport.tasks.export_transport_report_task": {"queue": "bulk"},
    "apps.transport.tasks.bill_riders_task": {"queue": "bulk"},
}
# An unrouted task goes to a queue the workers consume. Celery's own default, "celery",
# is consumed by nothing here, so an unrouted task would wait on it forever.
CELERY_TASK_DEFAULT_QUEUE = "default"

# A sweep of report schedules, or a delivery it queues, that is still waiting after this long is
# dropped: the next sweep is due a minute later and queues again what is left.
REPORT_SWEEP_MESSAGE_EXPIRES_SECONDS = 14 * 60

# The `celery-beat` service (infra/compose/docker-compose.yml, and its
# singleton-guarded Terraform counterpart) has been running against an empty
# schedule: nothing was ever declared here, so every "a cleanup job will prune
# this" comment in core/ described work that had no runner. These two are the
# jobs that already had an owner and no scheduler.
#
# A static dict rather than django-celery-beat's database schedule, deliberately.
# Every entry is platform-level and identical for every tenant, so a DB-backed
# schedule would add a dependency, its migrations and an admin surface to store
# rows that only ever change in a commit. Schedules a school edits are rows of the
# module that owns them, read by a static sweep (`sweep-report-schedules` below):
# django-celery-beat's own tables have no tenant and no RLS policy (ADR-0053).
#
# Times are UTC (TIME_ZONE below). Both sweep tenant by tenant rather than doing
# one cross-tenant delete — core/tenancy/maintenance.py explains why an unbound
# delete would silently affect zero rows instead of failing.
CELERY_BEAT_SCHEDULE = {
    "prune-idempotency-records": {
        "task": "core.idempotency.tasks.prune_idempotency_records",
        # Hourly: the replay window is 24h, so rows fall out of it continuously
        # and a daily tick would leave up to a day of dead weight behind.
        "schedule": crontab(minute="17"),
    },
    # Every 15 minutes: an abandoned upload slot counts toward the school's storage quota
    # until it is swept, 5 minutes after its 15-minute presign expires (ADR-0043).
    "expire-pending-uploads": {
        "task": "core.files.tasks.expire_pending_uploads",
        "schedule": crontab(minute="*/15"),
        # A tick still queued when the next is due is dropped, so ticks never pile up.
        "options": {"expires": 14 * 60},
    },
    "prune-background-jobs": {
        "task": "core.jobs.tasks.prune_background_jobs",
        # Daily, off-peak: 30-day retention needs no finer granularity, and these
        # rows carry the base64 import payloads, so it is the heavier sweep.
        "schedule": crontab(hour="3", minute="40"),
    },
    "lock-expired-attendance": {
        "task": "apps.attendance.tasks.lock_expired_attendance",
        # Daily, after the two prunes and well clear of any school day in any
        # timezone this platform serves. `is_locked` is a rendering hint that the
        # marking service never trusts on its own (it recomputes from the date),
        # so a late or skipped tick degrades what a client shows, never the rule.
        "schedule": crontab(hour="4", minute="10"),
    },
    # Hourly: each school's staff notices start in its own early morning, before the morning run,
    # and later ticks of its day catch up (`NOTICE_HOURS`). Every tick sends lost route changes.
    "transport-daily-notices": {
        "task": "apps.transport.tasks.transport_daily_notices",
        "schedule": crontab(minute="30"),
        # After an outage only the latest tick is worth running; each does the same work. Two can
        # still overlap: `send_daily_notices` takes a lock for that.
        "options": {"expires": 59 * 60},
    },
    # Daily, UTC (beat has no per-school clock). The entitlement is computed from the policy,
    # the joining date and the adjustment, so a repeated tick changes nothing. A missed tick on
    # a year's last day leaves a monthly balance a month short until year close recomputes it.
    # It commits per staff member, so one bad record never stalls the school.
    "hr-leave-accrue-balances": {
        "task": "apps.hr_leave.tasks.accrue_leave_balances",
        "schedule": crontab(hour="4", minute="30"),
    },
    # After accrual, so the year it closes into already has its balances. Catches up every
    # ended, unclosed leave year; closing is idempotent, so a school that failed one night is
    # closed on the next. Sets the carry, so repeating it changes nothing.
    "hr-leave-close-years": {
        "task": "apps.hr_leave.tasks.close_leave_years",
        "schedule": crontab(hour="4", minute="50"),
    },
    # Escalation and coverage notices: early, so approvers and managers see them at the start
    # of the working day (UTC, like every entry here). Each runs once a day, so a due day
    # notifies once.
    "hr-leave-escalations": {
        "task": "apps.hr_leave.tasks.remind_pending_leave",
        "schedule": crontab(hour="5", minute="0"),
    },
    "hr-leave-coverage": {
        "task": "apps.hr_leave.tasks.notify_leave_coverage",
        "schedule": crontab(hour="5", minute="10"),
    },
    # Early morning, so a teacher meets §12's reminder at the start of a working
    # day rather than the end of one. The lead time is
    # `apps.examinations.tasks.REMINDER_LEAD_DAYS` — two days, so someone who
    # has not started still has a working day to do it in.
    "remind-marks-entry": {
        "task": "apps.examinations.tasks.remind_marks_entry",
        "schedule": crontab(hour="6", minute="30"),
    },
    # 07:00, after the marks reminder and before a school day starts in the
    # timezones this platform serves. The offsets are §12's T-7/T-1, overridable
    # per tenant through `TenantSettings.finance["reminder_days"]` — see
    # `apps.fees_finance.tasks.DEFAULT_REMINDER_DAYS`.
    #
    # This tick also moves due invoices to `overdue`, and it notifies **on that
    # transition** rather than on current status. A sweep that alerted on
    # current status re-sent every guardian the same message on each run, which
    # is the bug attendance's review found.
    "send-fee-reminders": {
        "task": "apps.fees_finance.tasks.send_fee_reminders",
        "schedule": crontab(hour="7", minute="0"),
    },
    # After the other nightly jobs. At 07:20 UTC, schools from UTC-7 to UTC+14 share one calendar
    # date. Further west it is late evening on the day before, and the job uses that date there.
    "run-library-overdue": {
        "task": "apps.library.tasks.run_library_overdue",
        "schedule": crontab(hour="7", minute="20"),
    },
    # Before the reminder sweep, deliberately: an expired voucher still sitting
    # `issued` would be matched by a late settlement file and post a payment for
    # an amount the invoice may no longer owe, so expiry runs first.
    "expire-fee-vouchers": {
        "task": "apps.fees_finance.tasks.expire_fee_vouchers",
        "schedule": crontab(hour="5", minute="20"),
    },
    # Every 15 minutes: an abandoned online checkout holds back the invoice's available
    # balance (the cashier is refused past it) until it is failed.
    "expire-pending-online-payments": {
        "task": "apps.fees_finance.tasks.expire_pending_online_payments",
        "schedule": crontab(minute="*/15"),
    },
    # Daily, after the voucher expiry: yesterday's online payments against each
    # provider's own transaction list, catching any callback that never arrived.
    "reconcile-gateway-payments": {
        "task": "apps.fees_finance.tasks.reconcile_gateway_payments",
        "schedule": crontab(hour="5", minute="40"),
    },
    # Daily, after the finance sweeps: warranties ending, overdue returns, maintenance due.
    "inventory-daily-notices": {
        "task": "apps.inventory_assets.tasks.inventory_daily_notices",
        "schedule": crontab(hour="5", minute="50"),
    },
    # Every 15 minutes: a school that has just set its DNS records sees its custom domain go
    # live without pressing Verify again. Claims older than 72 hours are left alone.
    "reverify-custom-domains": {
        "task": "website_cms.reverify_custom_domains",
        "schedule": crontab(minute="*/15"),
        # A tick still queued when the next is due is dropped, so ticks never pile up.
        "options": {"expires": 14 * 60},
    },
    # Daily: an active domain whose DNS no longer points at us lapses after three failed
    # checks in a row, and the site falls back to its subdomain (website-builder §1).
    "recheck-active-custom-domains": {
        "task": "website_cms.recheck_active_custom_domains",
        "schedule": crontab(hour="2", minute="50"),
    },
    # The platform console (platform-admin.md §7.2). Expiry and dunning first, so a school
    # suspended tonight is not also reminded; reminders before a school day starts.
    "platform-expire-trials": {
        "task": "apps.platform_admin.tasks.expire_trials",
        "schedule": crontab(hour="2", minute="10"),
    },
    "platform-dunning-sweep": {
        "task": "apps.platform_admin.tasks.dunning_sweep",
        "schedule": crontab(hour="2", minute="30"),
    },
    "platform-trial-reminders": {
        "task": "apps.platform_admin.tasks.trial_reminders",
        "schedule": crontab(hour="6", minute="0"),
    },
    # Hourly: an override's expiry is a time of day, and resolution already ignores it, so
    # this only tidies the console's list and records the lapse.
    "platform-lapse-overrides": {
        "task": "apps.platform_admin.tasks.lapse_overrides",
        "schedule": crontab(minute="23"),
    },
    # After expiry and dunning, so tonight's snapshot records tonight's suspensions; the
    # platform reports and the quota check read it.
    "platform-usage-snapshot": {
        "task": "apps.platform_admin.tasks.snapshot_all",
        "schedule": crontab(hour="2", minute="50"),
    },
    # Every five minutes: the authenticator refuses an expired grant's token by itself; this
    # records the expiry and tells the school's owners (ADR-0037).
    "platform-close-expired-impersonations": {
        "task": "apps.platform_admin.tasks.close_expired_impersonations",
        "schedule": crontab(minute="*/5"),
    },
    # Hourly: a lead's follow-up is a time of day, reminded once per `next_follow_up_at`
    # value (D10). Minute 5 keeps it off the top-of-hour ticks.
    "admissions-follow-ups": {
        "task": "apps.admissions.tasks.remind_follow_ups",
        "schedule": crontab(minute="5"),
    },
    # Daily, UTC: lapse unconfirmed offers past their expiry and send the T-3/T-1
    # reminders (D9). Day boundaries are each school's own timezone, read in the sweep.
    "admissions-offers": {
        "task": "apps.admissions.tasks.sweep_offers",
        "schedule": crontab(hour=6, minute=30),
    },
    # Daily, UTC: remind tomorrow's interviews (tomorrow in each school's timezone).
    "admissions-interview-reminders": {
        "task": "apps.admissions.tasks.remind_interviews",
        "schedule": crontab(hour=7, minute=0),
    },
    # Every 15 minutes: a report schedule's time is a quarter hour of the school's own day. The
    # sweep also sends again what a worker left unfinished.
    "sweep-report-schedules": {
        "task": "apps.reporting_analytics.tasks.sweep_report_schedules",
        "schedule": crontab(minute="*/15"),
        # A tick still queued when the next is due is dropped, so ticks never pile up.
        "options": {"expires": REPORT_SWEEP_MESSAGE_EXPIRES_SECONDS},
    },
    # Daily, off-peak: report files older than REPORT_FILE_RETENTION_DAYS.
    "prune-report-files": {
        "task": "apps.reporting_analytics.tasks.prune_report_files",
        "schedule": crontab(hour="3", minute="55"),
    },
}

# The AI gateway (core/ai). The API key is server-side only and never leaves the backend
# (ai-architecture.md §1). An empty key leaves the gateway unconfigured: every AI request
# then degrades to `503 ai_unavailable` rather than failing at import.
ANTHROPIC_API_KEY = env("ANTHROPIC_API_KEY", default="")
# Which adapter in core.ai.providers serves calls: "anthropic", or "fake" (tests).
AI_PROVIDER = env("AI_PROVIDER", default="anthropic")
# Tokens a tenant may use per calendar month in its own timezone, unless
# TenantSettings.ai["monthly_token_budget"] overrides it (platform-set, SEC-16).
AI_MONTHLY_TOKEN_BUDGET_DEFAULT = env.int("AI_MONTHLY_TOKEN_BUDGET_DEFAULT", default=1_000_000)
# Tokens one user may use per day in the tenant's timezone.
AI_USER_DAILY_TOKEN_CAP = env.int("AI_USER_DAILY_TOKEN_CAP", default=50_000)
# The model id each feature tier calls. Pinned; a change goes through the eval harness.
AI_MODEL_FAST = env("AI_MODEL_FAST", default="claude-haiku-5-5")
AI_MODEL_STANDARD = env("AI_MODEL_STANDARD", default="claude-sonnet-5-5")
# The whole provider call, its one retry included, finishes inside this (ai-architecture.md §3).
AI_REQUEST_DEADLINE_SECONDS = env.int("AI_REQUEST_DEADLINE_SECONDS", default=30)

# The platform console (docs/03-modules/platform-admin.md, ADR-0036).
# Days before a trial ends on which the school owner is reminded (§12).
PLATFORM_TRIAL_REMINDER_DAYS = tuple(
    env.list("PLATFORM_TRIAL_REMINDER_DAYS", cast=int, default=[7, 3, 1])
)
# Trial length when the plan names none.
PLATFORM_DEFAULT_TRIAL_DAYS = env.int("PLATFORM_DEFAULT_TRIAL_DAYS", default=14)
# Days a past-due school keeps access before the grace sweep suspends it.
PLATFORM_DUNNING_GRACE_DAYS = env.int("PLATFORM_DUNNING_GRACE_DAYS", default=14)
# Days a deprovisioned school's data is kept, restorable, before purge.
PLATFORM_RETENTION_DAYS = env.int("PLATFORM_RETENTION_DAYS", default=90)
# Usage share of a plan limit from which responses carry a quota warning.
PLATFORM_QUOTA_WARN_RATIO = env.float("PLATFORM_QUOTA_WARN_RATIO", default=0.8)
# Longest impersonation grant an operator may request.
PLATFORM_IMPERSONATION_MAX_MINUTES = env.int("PLATFORM_IMPERSONATION_MAX_MINUTES", default=60)
# Lifetime of the single-use code that hands an impersonation session to the dashboard.
PLATFORM_HANDOFF_CODE_TTL_SECONDS = env.int("PLATFORM_HANDOFF_CODE_TTL_SECONDS", default=120)
# Hard time limit of a tenant export (`export_tenant`); its soft limit is a minute earlier. A
# job in flight longer than this is treated as lost, failed, and replaced by the next `:export`.
PLATFORM_EXPORT_TIME_LIMIT_SECONDS = env.int("PLATFORM_EXPORT_TIME_LIMIT_SECONDS", default=14400)
# Hard time limit of one job making certificate PDFs; its soft limit is a minute earlier. Sized
# for the 100 certificates of one bulk issue.
CERTIFICATE_RENDER_TIME_LIMIT_SECONDS = 1800
# Hard time limit of one report export; its soft limit is a minute earlier.
REPORT_EXPORT_TIME_LIMIT_SECONDS = 1800
# Unfinished report exports one person, and one school, may have at a time.
REPORT_EXPORTS_PER_PERSON = 3
REPORT_EXPORTS_PER_SCHOOL = 10
# An unfinished export older than this is taken as lost and no longer counted. Longer than the
# time limit, so a running export always counts.
REPORT_EXPORT_COUNTED_SECONDS = 3600
# Active report schedules one school may have, and people one schedule may send to.
REPORT_SCHEDULES_PER_SCHOOL = 20
REPORT_SCHEDULE_RECIPIENTS = 50
# Hard time limit of making one recipient's scheduled report; its soft limit is a minute earlier.
REPORT_DELIVERY_TIME_LIMIT_SECONDS = 1200
# How long a worker holds a delivery before another may take it. Longer than the time limit, so
# two workers never make the same file at once.
REPORT_DELIVERY_CLAIM_SECONDS = 1800
# The wait before each retry of a failed delivery, so one gets three attempts.
REPORT_DELIVERY_RETRY_SECONDS = (300, 1800)
# A scheduled report still not sent this long after its due time is given up.
REPORT_DELIVERY_MAX_AGE_SECONDS = 24 * 3600
# Days a requested export or a scheduled report's file is kept.
REPORT_FILE_RETENTION_DAYS = 30
# Shared secret of the billing provider's webhook. Empty = the webhook answers 503.
PLATFORM_BILLING_WEBHOOK_SECRET = env("PLATFORM_BILLING_WEBHOOK_SECRET", default="")
# Billing providers whose webhook is accepted (apps/platform_admin/billing). Empty by default,
# so the fake provider is never live unless a deployment names it.
PLATFORM_BILLING_PROVIDERS_ENABLED: list[str] = env.list(
    "PLATFORM_BILLING_PROVIDERS_ENABLED", default=[]
)

# TOTP MFA (core/rbac/mfa.py, auth-and-rbac §1). Seconds a sign-in's MFA challenge stays valid.
MFA_CHALLENGE_TTL_SECONDS = env.int("MFA_CHALLENGE_TTL_SECONDS", default=300)
# The issuer an authenticator app shows beside the account.
MFA_ISSUER_NAME = env("MFA_ISSUER_NAME", default="SchoolHub")
# Codes one sign-in challenge accepts before the user must sign in again with the password.
MFA_CHALLENGE_MAX_ATTEMPTS = env.int("MFA_CHALLENGE_MAX_ATTEMPTS", default=5)
# Every this many consecutive wrong second-factor codes, across challenges, lock the second
# factor: for MFA_LOCKOUT_SECONDS the first time, twice as long each time after. Only a
# success resets the count.
MFA_MAX_FAILED_ATTEMPTS = env.int("MFA_MAX_FAILED_ATTEMPTS", default=10)
MFA_LOCKOUT_SECONDS = env.int("MFA_LOCKOUT_SECONDS", default=900)
# Consecutive failures from which the factor stays locked until a reset or an unlock
# (`create_platform_admin`, `reset_school_user_mfa`). NIST SP 800-63B §5.2.2 allows at most 100.
MFA_PERMANENT_LOCKOUT_ATTEMPTS = env.int("MFA_PERMANENT_LOCKOUT_ATTEMPTS", default=100)

# The password lockout (core/rbac/password_lockout.py, ADR-0084). This many wrong passwords in a row
# lock the account; each further one doubles the lock, up to the maximum, which the sign-in page
# names. After the last value without a failure the count starts again.
PASSWORD_MAX_FAILED_ATTEMPTS = 10
PASSWORD_LOCKOUT_SECONDS = 60
PASSWORD_LOCKOUT_MAX_SECONDS = 900
PASSWORD_FAILURE_RESET_SECONDS = 24 * 3600

# Whether `seed_e2e_data` may run. It creates accounts with public credentials (a console
# operator whose TOTP key is in the repo), so it is off unless a settings module (`dev.py`,
# `test.py`) or the environment turns it on; `prod.py` forces it off.
E2E_SEED_ALLOWED = env.bool("E2E_SEED_ALLOWED", default=False)

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
# The region a phone number written without a country code belongs to (ISO 3166-1
# alpha-2), for `core.contacts.phones.normalize_phone`. Tenants carry no country yet,
# and every school today is in Pakistan; a per-tenant country replaces this when one ships.
PHONE_DEFAULT_REGION = "PK"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "json": {"()": "core.api.logging.JSONFormatter"},
    },
    "handlers": {
        "console": {"class": "logging.StreamHandler", "formatter": "json"},
    },
    "root": {"handlers": ["console"], "level": env("LOG_LEVEL", default="INFO")},
}
