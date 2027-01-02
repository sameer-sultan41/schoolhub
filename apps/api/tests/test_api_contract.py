"""Pins the wire contract the TypeScript client is generated against.

These exist because the contract silently diverged once already: the backend
returned `next`/`previous` holding absolute URLs while the client read
`next_cursor`/`previous_cursor` expecting bare tokens. Nothing failed — pagination
simply stopped after the first page, in every list in the product.

Serializer-level tests cannot catch that; only the rendered envelope can.
"""

from rest_framework import status
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import AccessToken

from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    TenantFactory,
    UserFactory,
    grant,
)
from core.api.exceptions import _CODE_BY_STATUS
from core.tenancy.context import tenant_context

# Kept in step with packages/types/src/api.ts by the assertion below.
CLIENT_KNOWN_SERVER_CODES = {
    "validation_error",
    "unauthenticated",
    "permission_denied",
    "not_found",
    "method_not_allowed",
    "conflict",
    "unprocessable",
    "domain_rule_violation",
    "rate_limited",
    "module_disabled",
    "invalid_link",
    "tenant_not_found",
    "tenant_suspended",
    "marks_outstanding",
    "ai_quota_exceeded",
    "ai_unavailable",
    "mfa_required",
    "invalid_mfa_code",
    "mfa_not_enabled",
    "own_mfa_reset",
    "mfa_challenge_invalid",
    "mfa_already_enabled",
    "mfa_locked",
    "invalid_transition",
    "retention_expired",
    "no_live_subscription",
    "export_required",
    "grace_expired",
    "plan_in_use",
    "subscription_exists",
    "toggle_refused",
    "limit_below_usage",
    "quota_exceeded",
    "impersonation_ended",
    "impersonation_forbidden",
    "captcha_failed",
    "idempotency_key_required",
    "seat_target_exceeded",
    "offer_not_confirmed",
    "duplicate_student",
    "already_enrolled",
    "document_unavailable",
    "offer_expired",
    "offer_already_confirmed",
    "upload_limit_reached",
    "upload_missing",
    "finance_disabled",
    "no_matching_term",
    "too_many_exports",
    "schedule_limit_reached",
    "report_access_changed",
    "role_already_assigned",
    "own_last_role",
    "last_school_owner",
}


class CursorEnvelopeTests(APITestCase):
    """The cursor envelope, on an endpoint that still uses one.

    Most admin lists moved to page numbers (api-architecture.md §2.4); cursor pagination
    stays the default for everything else, so it still needs pinning. Academic sessions
    are one of the lists that kept it.
    """

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {AccessToken.for_user(self.user)}")
        grant(self.user, "school.academic-session.view")
        with tenant_context(self.tenant.id):
            for _ in range(3):
                AcademicSessionFactory(tenant=self.tenant)

    def test_cursor_page_exposes_the_documented_keys(self):
        response = self.client.get("/api/v1/academic-sessions?page_size=2")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        pagination = response.json()["meta"]["pagination"]
        self.assertEqual(set(pagination), {"next_cursor", "previous_cursor", "page_size"})

    def test_an_uncounted_endpoint_omits_total_count_rather_than_nulling_it(self):
        """Absent and null mean different things to the client.

        `packages/types` declares `total_count` optional — "only present on endpoints
        cheap enough to count". A null would collapse "this endpoint does not report a
        total" into "the total is unknown", and the dashboard renders those differently.
        """
        pagination = self.client.get("/api/v1/academic-sessions?page_size=2").json()["meta"][
            "pagination"
        ]

        self.assertNotIn("total_count", pagination)

    def test_next_cursor_is_a_token_the_client_can_send_back(self):
        """A URL here would be unusable: the contract is `?cursor=<token>`."""
        first = self.client.get("/api/v1/academic-sessions?page_size=2").json()
        token = first["meta"]["pagination"]["next_cursor"]

        self.assertIsNotNone(token, "three sessions at page_size=2 must paginate")
        self.assertNotIn("://", token, "the cursor must be a token, not a URL")

        second = self.client.get(f"/api/v1/academic-sessions?page_size=2&cursor={token}")

        self.assertEqual(second.status_code, status.HTTP_200_OK)
        self.assertEqual(len(second.json()["data"]), 1)
        first_ids = {row["id"] for row in first["data"]}
        second_ids = {row["id"] for row in second.json()["data"]}
        self.assertEqual(first_ids & second_ids, set(), "pages must not overlap")


class OffsetEnvelopeTests(APITestCase):
    """The page-number envelope, which the generated client had wrong until now.

    `PageNumberPagination` overrode `get_paginated_response` but not
    `get_paginated_response_schema`, so openapi.yaml documented DRF's stock
    `{count, next, previous, results}` while the API sent `{data, meta.pagination}`.
    `packages/api-client` is generated from that file, so its type for every
    page-numbered endpoint was wrong. This is the assertion that keeps them in step.
    """

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {AccessToken.for_user(self.user)}")
        grant(self.user, "school.campus.view")
        with tenant_context(self.tenant.id):
            for _ in range(3):
                CampusFactory(tenant=self.tenant)

    def test_offset_page_exposes_the_documented_keys(self):
        response = self.client.get("/api/v1/campuses?page_size=2")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        pagination = response.json()["meta"]["pagination"]
        self.assertEqual(set(pagination), {"page", "page_size", "total_count", "total_pages"})

    def test_the_total_is_the_whole_set_not_the_page(self):
        pagination = self.client.get("/api/v1/campuses?page_size=2").json()["meta"]["pagination"]

        self.assertEqual(pagination["page"], 1)
        self.assertEqual(pagination["total_count"], 3)
        self.assertEqual(pagination["total_pages"], 2)

    def test_a_page_number_addresses_a_page_directly(self):
        """The reason this pagination exists: a cursor cannot be asked for page 2."""
        second = self.client.get("/api/v1/campuses?page_size=2&page=2")

        self.assertEqual(second.status_code, status.HTTP_200_OK)
        self.assertEqual(len(second.json()["data"]), 1)
        self.assertEqual(second.json()["meta"]["pagination"]["page"], 2)


class ErrorCodeContractTests(APITestCase):
    def test_the_client_knows_every_code_the_server_can_emit(self):
        from apps.admissions.admission_decisions.services import (
            AlreadyEnrolled,
            DocumentUnavailable,
            DuplicateStudent,
            OfferAlreadyConfirmed,
            OfferExpired,
            OfferNotConfirmed,
            SeatTargetExceeded,
        )
        from apps.admissions.application_documents.services import UploadLimitReached
        from apps.admissions.public.services import UploadMissing
        from apps.examinations.processing import MarksOutstanding
        from apps.fees_finance.services import FinanceDisabled
        from apps.platform_admin.flags.services import ToggleRefused
        from apps.platform_admin.plans.services import PlanInUse
        from apps.platform_admin.subscriptions.services import SubscriptionExists
        from apps.platform_admin.tenants.lifecycle import InvalidTransition, RetentionExpired
        from apps.platform_admin.tenants.services import (
            ExportRequired,
            GraceExpired,
            NoLiveSubscription,
        )
        from apps.platform_admin.usage.limits import LimitBelowUsage
        from apps.reporting_analytics.catalog.periods import NoMatchingTerm
        from apps.reporting_analytics.deliveries.access import ReportAccessChanged
        from apps.reporting_analytics.exports.services import TooManyExports
        from apps.reporting_analytics.schedules.services import ScheduleLimitReached
        from apps.staff_management.staff.services.reset_mfa import OwnMfaReset
        from core.ai.exceptions import AIQuotaExceeded, AIUnavailable
        from core.api.exceptions import (
            Conflict,
            DomainRuleViolation,
            InvalidLink,
            ModuleDisabled,
            TenantNotFound,
            TenantSuspended,
        )
        from core.idempotency.services import IdempotencyKeyRequired
        from core.integrations.captcha.base import CaptchaFailed
        from core.rbac.impersonation import ImpersonationEnded, ImpersonationForbidden
        from core.rbac.mfa import (
            InvalidMfaCode,
            MfaAlreadyEnabled,
            MfaChallengeInvalid,
            MfaLockedOut,
            MfaNotEnabled,
        )
        from core.rbac.permissions import MfaRequired
        from core.rbac.role_assignments import (
            LastSchoolOwner,
            OwnLastRole,
            RoleAlreadyAssigned,
        )
        from core.tenancy.quotas import QuotaExceeded

        emitted = set(_CODE_BY_STATUS.values()) | {
            DomainRuleViolation.default_code,
            Conflict.default_code,
            InvalidLink.default_code,
            ModuleDisabled.default_code,
            TenantNotFound.default_code,
            TenantSuspended.default_code,
            # A `Conflict` subclass with a domain code of its own.
            MarksOutstanding.default_code,
            # The AI gateway's `CodedAPIException`s.
            AIQuotaExceeded.default_code,
            AIUnavailable.default_code,
            # The platform console's second-factor gate.
            MfaRequired.default_code,
            # TOTP sign-in and enrolment.
            InvalidMfaCode.default_code,
            MfaChallengeInvalid.default_code,
            MfaAlreadyEnabled.default_code,
            MfaLockedOut.default_code,
            # Turning off, or resetting, a second factor (ADR-0085).
            MfaNotEnabled.default_code,
            OwnMfaReset.default_code,
            # The tenant lifecycle (platform console).
            InvalidTransition.default_code,
            RetentionExpired.default_code,
            NoLiveSubscription.default_code,
            ExportRequired.default_code,
            GraceExpired.default_code,
            # Plans and subscriptions (platform console).
            PlanInUse.default_code,
            SubscriptionExists.default_code,
            # The feature-flag console: a refused disable or kill-switch override.
            ToggleRefused.default_code,
            # A limit lowered below a school's usage snapshot, unacknowledged.
            LimitBelowUsage.default_code,
            # A create past a plan's students, staff or storage limit.
            QuotaExceeded.default_code,
            # Impersonation (ADR-0037): a session whose grant ended, and an account change
            # refused under impersonation.
            ImpersonationEnded.default_code,
            ImpersonationForbidden.default_code,
            # A public form's missing or refused CAPTCHA token (ADR-0041).
            CaptchaFailed.default_code,
            # A retry-safe public write sent without an `Idempotency-Key`.
            IdempotencyKeyRequired.default_code,
            # An accept past an admission campaign's seat target, with no override reason.
            SeatTargetExceeded.default_code,
            # The enrollment handoff (D11).
            OfferNotConfirmed.default_code,
            DuplicateStudent.default_code,
            AlreadyEnrolled.default_code,
            DocumentUnavailable.default_code,
            # The offer after approval (D9).
            OfferExpired.default_code,
            OfferAlreadyConfirmed.default_code,
            # Applicant uploads (D6): the caps, and a confirm with nothing at the key.
            UploadLimitReached.default_code,
            UploadMissing.default_code,
            # Another module's expense, for a school with finance switched off.
            FinanceDisabled.default_code,
            # A report over a term or session the school's calendar does not have.
            NoMatchingTerm.default_code,
            # A report export past the limit of unfinished ones.
            TooManyExports.default_code,
            # A report schedule made or resumed past the school's limit of active ones.
            ScheduleLimitReached.default_code,
            # A sent file whose recipient's access has changed since it was made.
            ReportAccessChanged.default_code,
            # A staff member's roles (ADR-0061).
            RoleAlreadyAssigned.default_code,
            OwnLastRole.default_code,
            LastSchoolOwner.default_code,
        }
        self.assertEqual(
            emitted - CLIENT_KNOWN_SERVER_CODES,
            set(),
            "codes the server emits that packages/types/src/api.ts does not list",
        )
        self.assertEqual(
            CLIENT_KNOWN_SERVER_CODES - emitted,
            set(),
            "codes the client expects that the server never emits",
        )


class ErrorMetaEnvelopeTests(APITestCase):
    """`error.meta` — structured context that must survive the handler intact.

    `_flatten_details` walks any nested value in `detail` into a flat
    `[{field, issue}]` list. That is right for field errors and destructive for
    anything with shape: a list of objects arrives as one string per leaf, and a
    client keeping the first issue per field name silently drops the rest. The
    timetable publish refusal is the case that surfaced it — it hands back every
    clashing cell so the grid can highlight both sides of a double booking, and
    flattening reduced that to one.

    These pin the envelope itself rather than any one endpoint, because the next
    module to need it (attendance's per-row bulk-mark failures) will reach for
    the same key.
    """

    def render(self, exc):
        from rest_framework.test import APIRequestFactory

        from core.api.exceptions import envelope_exception_handler

        request = APIRequestFactory().post("/api/v1/anything")
        return envelope_exception_handler(exc, {"request": request})

    def test_structured_meta_passes_through_as_json(self):
        from core.api.exceptions import DomainRuleViolation

        payload = {"conflicts": [{"type": "teacher_double_booked", "slot_ids": ["a", "b"]}]}

        response = self.render(DomainRuleViolation({"non_field": "Nope."}, meta=payload))

        self.assertEqual(response.data["error"]["meta"], payload)

    def test_meta_is_absent_when_the_raiser_supplied_none(self):
        """The common envelope is unchanged — this is an optional fifth key, not
        a new required one."""
        from core.api.exceptions import DomainRuleViolation

        response = self.render(DomainRuleViolation({"email": "Already taken."}))

        self.assertNotIn("meta", response.data["error"])

    def test_details_still_flattens_the_human_readable_half(self):
        """`meta` does not replace `details`; a caller with no special handling
        still gets a sentence to show."""
        from core.api.exceptions import DomainRuleViolation

        response = self.render(DomainRuleViolation({"non_field": "Nope."}, meta={"conflicts": []}))

        self.assertEqual(
            response.data["error"]["details"], [{"field": "non_field", "issue": "Nope."}]
        )

    def test_a_plain_drf_error_is_unaffected(self):
        from rest_framework import exceptions

        response = self.render(exceptions.NotFound())

        self.assertNotIn("meta", response.data["error"])
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
