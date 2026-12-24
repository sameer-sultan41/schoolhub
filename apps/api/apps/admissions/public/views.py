"""The anonymous admissions API under `/api/v1/public/admissions/` (module doc §16, D2, D2b).

The school is the one `X-Tenant-Slug` names, cross-checked against `Origin`
(`website_cms.public.request`), and its site must be live with `module.admissions` on. Every
refusal of the school is the same 404. Writes need a Turnstile token in the
`CF-Turnstile-Response` header and an `Idempotency-Key`; the token stays out of the body, so
a retry with a fresh token replays rather than reading as a different request (ADR-0041).
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager

from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework.exceptions import NotFound, Throttled
from rest_framework.parsers import JSONParser
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.throttling import BaseThrottle
from rest_framework.views import APIView

from apps.admissions.constants import PUBLIC_BODY_MAX_BYTES
from apps.admissions.public import services
from apps.admissions.public.serializers import (
    PublicAdmissionCampaignSerializer,
    PublicEnquirySerializer,
    PublicReceivedSerializer,
)
from apps.admissions.views import FEATURE
from apps.website_cms.public.request import (
    HONEYPOT_FIELD,
    TENANT_SLUG_HEADER,
    bound_website_tenant,
    json_body,
    tenant_for_request,
)
from apps.website_cms.urls_builder import platform_site_host
from core.api.client_ip import client_ip
from core.api.throttling import (
    PublicAdmissionsTenantThrottle,
    PublicFormThrottle,
    PublicReadThrottle,
)
from core.idempotency.services import (
    IDEMPOTENCY_HEADER,
    replay_or_execute,
    request_fingerprint,
    require_idempotency_key,
)
from core.integrations.captcha.registry import captcha_idempotency_key, require_captcha
from core.tenancy.features import is_feature_enabled
from core.tenancy.models import Tenant

CAPTCHA_HEADER = "CF-Turnstile-Response"
ENQUIRY_ACTION = "admissions-enquiry"
RECEIVED = {"status": "received"}

TENANT_SLUG_PARAMETER = OpenApiParameter(
    TENANT_SLUG_HEADER,
    str,
    location=OpenApiParameter.HEADER,
    required=True,
    description="The school's slug; an `Origin` of another school is refused.",
)
CAPTCHA_PARAMETER = OpenApiParameter(
    CAPTCHA_HEADER,
    str,
    location=OpenApiParameter.HEADER,
    required=True,
    description="The Turnstile token, solved on `<slug>.<PLATFORM_DOMAIN>` (D2b).",
)
IDEMPOTENCY_PARAMETER = OpenApiParameter(
    IDEMPOTENCY_HEADER,
    str,
    location=OpenApiParameter.HEADER,
    required=True,
    description="Random per form fill; a retry with the same key and body replays the answer.",
)
NOT_FOUND = OpenApiResponse(
    description="No live site with admissions for this school (the same for every refusal)."
)


def captcha_hosts(tenant: Tenant) -> set[str]:
    """Where a genuine token was solved: always the platform subdomain, even for a school on a
    custom domain, whose apply form links there (D2b, ADR-0041)."""
    return {platform_site_host(tenant)}


class PublicAdmissionsView(APIView):
    """Base of the anonymous admissions routes: no authentication, per-IP throttle, JSON only.

    The per-school bucket (`PublicAdmissionsTenantThrottle`) is not a `throttle_classes`
    entry: a write spends it only once it would store something (see
    `PublicFormTenantThrottle`).
    """

    authentication_classes: list = []
    permission_classes = [AllowAny]
    parser_classes = [JSONParser]
    throttle_classes: list[type[BaseThrottle]] = [PublicFormThrottle]

    @contextmanager
    def bound(self, tenant: Tenant, *, require_live: bool = True) -> Iterator[Tenant]:
        """`bound_website_tenant`, and also 404 while `module.admissions` is off."""
        with bound_website_tenant(tenant, require_live=require_live):
            if not is_feature_enabled(FEATURE, tenant_id=tenant.pk):
                raise NotFound
            yield tenant

    def spend_tenant_budget(self, request: Request) -> None:
        """Count one stored submission against the school's bucket; 429 when it is spent.

        Admissions' own bucket, not the contact form's, so neither form can starve the other.
        """
        throttle = PublicAdmissionsTenantThrottle()
        if not throttle.allow_request(request, self):
            raise Throttled(wait=throttle.wait())

    @staticmethod
    def verify_captcha(
        request: Request, tenant: Tenant, *, action: str, key: str, request_data: object
    ) -> None:
        """`require_captcha` for ``action``; call it inside `execute()`, so a replay skips it.

        ``request_data`` is what `replay_or_execute` binds the key to.
        """
        require_captcha(
            token=request.headers.get(CAPTCHA_HEADER),
            remote_ip=client_ip(request),
            expected_hosts=captcha_hosts(tenant),
            expected_action=action,
            idempotency_key=captcha_idempotency_key(
                tenant_id=tenant.pk,
                client_key=key,
                fingerprint=request_fingerprint(request_data),
            ),
        )


class PublicCampaignListView(PublicAdmissionsView):
    """`GET campaigns`: the campaigns open on the website today, public fields only."""

    # Browsing the admissions page must not spend the write bucket its form needs.
    throttle_classes = [PublicReadThrottle]

    @extend_schema(
        operation_id="public_admissions_campaigns_list",
        parameters=[TENANT_SLUG_PARAMETER],
        responses={
            200: PublicAdmissionCampaignSerializer(many=True),
            404: NOT_FOUND,
            429: OpenApiResponse(description="Too many requests."),
        },
        auth=[],
    )
    def get(self, request: Request) -> Response:
        tenant = tenant_for_request(request)
        with self.bound(tenant):
            rows = services.open_campaigns(today=tenant.local_date())
        return Response(PublicAdmissionCampaignSerializer(rows, many=True).data)


class PublicEnquiryCreateView(PublicAdmissionsView):
    """`POST enquiries`: a `website` enquiry, which staff are told about."""

    @extend_schema(
        operation_id="public_admissions_enquiries_create",
        request=PublicEnquirySerializer,
        parameters=[TENANT_SLUG_PARAMETER, CAPTCHA_PARAMETER, IDEMPOTENCY_PARAMETER],
        responses={
            201: PublicReceivedSerializer,
            400: OpenApiResponse(
                description="A field is invalid, or `captcha_failed`, or "
                "`idempotency_key_required`."
            ),
            404: NOT_FOUND,
            413: OpenApiResponse(
                description=f"The body is over {PUBLIC_BODY_MAX_BYTES // 1024} KB."
            ),
            415: OpenApiResponse(description="The body is not JSON."),
            422: OpenApiResponse(description="The key was used with another body."),
            429: OpenApiResponse(description="Too many submissions."),
        },
        auth=[],
    )
    def post(self, request: Request) -> Response:
        # Header-only checks first: a bad slug, Origin or key is refused without reading a body.
        tenant = tenant_for_request(request)
        key = require_idempotency_key(request)
        body = json_body(request, max_bytes=PUBLIC_BODY_MAX_BYTES)
        serializer = PublicEnquirySerializer(data=body)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        with self.bound(tenant):
            if data.pop(HONEYPOT_FIELD, ""):
                # A bot filled the hidden field; look like success, store nothing.
                return Response(RECEIVED, status=201)

            def execute() -> Response:
                self.verify_captcha(
                    request, tenant, action=ENQUIRY_ACTION, key=key, request_data=body
                )
                services.create_public_enquiry(tenant=tenant, data=data)
                # After the insert, so a refused request never spends the school's budget.
                self.spend_tenant_budget(request)
                return Response(RECEIVED, status=201)

            return replay_or_execute(
                tenant_id=tenant.pk,
                key=key,
                endpoint="public-admissions-enquiries:create",
                request_data=body,
                execute=execute,
            )
