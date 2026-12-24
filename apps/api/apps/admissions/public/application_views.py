"""The applicant's own routes under `/api/v1/public/admissions/` (module doc §16; D3, D5).

`POST applications` needs a live site, like the rest of the apply form. Every route after it
is a token route, bound with `require_live=False`, so a school that takes its site offline
does not cut applicants off from tracking, editing a draft or confirming an offer.

The session token is shown twice only: in the `POST applications` response, minted after
`replay_or_execute` returns so the stored response never holds it (a replay rotates it), and
in the `:exchange-link` response. Both carry `Cache-Control: no-store`, as does every
response showing the application. The writes store only `{application_no, status}` for a
replay, then answer with the application as it stands now.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager

from django.db import transaction
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework.exceptions import NotFound
from rest_framework.permissions import SAFE_METHODS
from rest_framework.request import Request
from rest_framework.response import Response

from apps.admissions.applications.services import (
    exchange_tracking_link,
    guardian_email_digest,
    issue_public_token,
)
from apps.admissions.constants import PUBLIC_BODY_MAX_BYTES
from apps.admissions.models import Application
from apps.admissions.public import services
from apps.admissions.public.serializers import (
    PublicApplicationCreateSerializer,
    PublicApplicationIssuedSerializer,
    PublicApplicationStatusSerializer,
    PublicApplicationWriteSerializer,
    PublicExchangeLinkSerializer,
    PublicReceivedSerializer,
    PublicRequestLinkSerializer,
    PublicSessionTokenSerializer,
    PublicWithdrawSerializer,
)
from apps.admissions.public.token import TOKEN_HEADER, application_from_request, with_token
from apps.admissions.public.views import (
    CAPTCHA_PARAMETER,
    IDEMPOTENCY_PARAMETER,
    NOT_FOUND,
    RECEIVED,
    TENANT_SLUG_PARAMETER,
    PublicAdmissionsView,
)
from apps.admissions.tasks import send_tracking_link
from apps.website_cms.public.request import HONEYPOT_FIELD, json_body, tenant_for_request
from core.api.throttling import (
    PublicApplicationTokenThrottle,
    PublicFormThrottle,
    PublicReadThrottle,
)
from core.idempotency.services import (
    IDEMPOTENCY_HEADER,
    replay_or_execute,
    require_idempotency_key,
)
from core.tenancy.models import Tenant

APPLY_ACTION = "admissions-apply"
SUBMIT_ACTION = "admissions-submit"
REQUEST_LINK_ACTION = "admissions-request-link"

TOKEN_PARAMETER = OpenApiParameter(
    TOKEN_HEADER,
    str,
    location=OpenApiParameter.HEADER,
    required=True,
    description="The session token from `POST applications` or `:exchange-link` (D5).",
)
TOKEN_NOT_FOUND = OpenApiResponse(
    description="No application for this token at this school (the same for every refusal)."
)
TOO_MANY = OpenApiResponse(description="Too many requests.")


def no_store(response: Response) -> Response:
    """The application's details and tokens are never cached by a browser or a proxy."""
    response["Cache-Control"] = "no-store"
    return response


def _receipt(application: Application) -> Response:
    """What a write stores for its replay: the number and status, no token and no details."""
    return Response({"application_no": application.application_no, "status": application.status})


def _current(application: Application) -> Response:
    fresh = Application.objects.select_related("admission_campaign", "school_class").get(
        pk=application.pk
    )
    data = PublicApplicationStatusSerializer(services.application_status(fresh)).data
    return no_store(Response(data))


class PublicApplicationCreateView(PublicAdmissionsView):
    """`POST applications`: a draft, or a submitted application, and its session token."""

    @extend_schema(
        operation_id="public_admissions_applications_create",
        request=PublicApplicationCreateSerializer,
        parameters=[TENANT_SLUG_PARAMETER, CAPTCHA_PARAMETER, IDEMPOTENCY_PARAMETER],
        responses={
            201: PublicApplicationIssuedSerializer,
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
        tenant = tenant_for_request(request)
        key = require_idempotency_key(request)
        body = json_body(request, max_bytes=PUBLIC_BODY_MAX_BYTES)
        serializer = PublicApplicationCreateSerializer(data=body)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        submit = data.pop("submit")
        with self.bound(tenant):
            if data.pop(HONEYPOT_FIELD, ""):
                # A bot filled the hidden field; look like success, store nothing.
                fake, token = services.decoy_receipt(tenant, submit=submit)
                return with_token(Response(fake, status=201), token)

            def execute() -> Response:
                self.verify_captcha(
                    request, tenant, action=APPLY_ACTION, key=key, request_data=body
                )
                application = services.create_public_application(
                    tenant=tenant, data=data, submit=submit
                )
                # After the insert, so a refused request never spends the school's budget.
                self.spend_tenant_budget(request)
                response = _receipt(application)
                response.status_code = 201
                return response

            response = replay_or_execute(
                tenant_id=tenant.pk,
                key=key,
                endpoint="public-admissions-applications:create",
                request_data=body,
                execute=execute,
            )
            # Minted after the idempotency layer (D5): the stored response has no token, and a
            # replay issues a fresh one, so the token a lost response carried stops working.
            application = (
                Application.objects.alive()
                .filter(application_no=response.data["application_no"])
                .first()
            )
            if application is None:
                raise NotFound
            return with_token(response, issue_public_token(application))


class PublicApplicationTokenView(PublicAdmissionsView):
    """Base of the token routes: per-IP and per-token throttles, the site may be offline.

    PATCH, `:submit` and `:withdraw` spend the form's per-IP bucket (`public_form`); reads and
    the document routes (many calls per family) use the browse rate.
    """

    throttle_classes = [PublicFormThrottle, PublicApplicationTokenThrottle]
    read_throttle_classes = [PublicReadThrottle, PublicApplicationTokenThrottle]

    def get_throttles(self):
        classes = (
            self.read_throttle_classes
            if self.request.method in SAFE_METHODS
            else self.throttle_classes
        )
        return [throttle() for throttle in classes]

    @contextmanager
    def applicant(self, request: Request) -> Iterator[tuple[Tenant, Application]]:
        """The school and the application the token opens, bound; 404 for any refusal."""
        tenant = tenant_for_request(request)
        with self.bound(tenant, require_live=False):
            yield tenant, application_from_request(request, tenant)

    def idempotent(
        self,
        request: Request,
        *,
        name: str,
        execute: Callable[[Tenant, Application, dict, dict], Application],
        with_body: Callable[[dict], dict] | None = None,
    ) -> Response:
        """Run ``execute`` once per `Idempotency-Key`, then answer with the application now.

        ``execute`` gets the validated values and the body the key is bound to.
        Header checks come first, then the body (``with_body`` validates it), then the token.
        The endpoint names the application, so one key never replays another's receipt.
        """
        tenant = tenant_for_request(request)
        key = require_idempotency_key(request)
        body: dict = {}
        values: dict = {}
        if with_body is not None:
            body = json_body(request, max_bytes=PUBLIC_BODY_MAX_BYTES)
            values = with_body(body)
        with self.bound(tenant, require_live=False):
            application = application_from_request(request, tenant)
            replay_or_execute(
                tenant_id=tenant.pk,
                key=key,
                endpoint=f"public-admissions-application:{name}:{application.pk}",
                request_data=body,
                execute=lambda: _receipt(execute(tenant, application, values, body)),
            )
            return _current(application)


class PublicApplicationView(PublicApplicationTokenView):
    """`GET application` (track it) and `PATCH application` (edit a draft)."""

    @extend_schema(
        operation_id="public_admissions_application_retrieve",
        parameters=[TENANT_SLUG_PARAMETER, TOKEN_PARAMETER],
        responses={200: PublicApplicationStatusSerializer, 404: TOKEN_NOT_FOUND, 429: TOO_MANY},
        auth=[],
    )
    def get(self, request: Request) -> Response:
        with self.applicant(request) as (_, application):
            return _current(application)

    @extend_schema(
        operation_id="public_admissions_application_partial_update",
        request=PublicApplicationWriteSerializer,
        parameters=[TENANT_SLUG_PARAMETER, TOKEN_PARAMETER],
        responses={
            200: PublicApplicationStatusSerializer,
            400: OpenApiResponse(description="A field is invalid."),
            404: TOKEN_NOT_FOUND,
            409: OpenApiResponse(description="The application is no longer a draft."),
            413: OpenApiResponse(
                description=f"The body is over {PUBLIC_BODY_MAX_BYTES // 1024} KB."
            ),
            429: TOO_MANY,
        },
        auth=[],
    )
    def patch(self, request: Request) -> Response:
        with self.applicant(request) as (_, application):
            body = json_body(request, max_bytes=PUBLIC_BODY_MAX_BYTES)
            serializer = PublicApplicationWriteSerializer(data=body, partial=True)
            serializer.is_valid(raise_exception=True)
            application = services.update_public_application(
                application=application, data=dict(serializer.validated_data)
            )
            return _current(application)


class PublicApplicationSubmitView(PublicApplicationTokenView):
    """`POST application:submit`: `draft → submitted`."""

    @extend_schema(
        operation_id="public_admissions_application_submit",
        request=None,
        parameters=[
            TENANT_SLUG_PARAMETER,
            TOKEN_PARAMETER,
            CAPTCHA_PARAMETER,
            IDEMPOTENCY_PARAMETER,
        ],
        responses={
            200: PublicApplicationStatusSerializer,
            400: OpenApiResponse(
                description="An answer is missing, or `captcha_failed`, or "
                "`idempotency_key_required`."
            ),
            404: TOKEN_NOT_FOUND,
            409: OpenApiResponse(description="`invalid_transition`: not a draft."),
            429: TOO_MANY,
        },
        auth=[],
    )
    def post(self, request: Request) -> Response:
        def submit(tenant: Tenant, application: Application, _: dict, body: dict) -> Application:
            key = request.headers.get(IDEMPOTENCY_HEADER, "")
            # `:submit` sends no body, so the application is what tells two requests apart.
            self.verify_captcha(
                request,
                tenant,
                action=SUBMIT_ACTION,
                key=f"{application.pk}:{key}",
                request_data=body,
            )
            return services.submit_public_application(application)

        return self.idempotent(request, name="submit", execute=submit)


class PublicApplicationConfirmOfferView(PublicApplicationTokenView):
    """`POST application:confirm-offer`: accept the approved offer before it expires."""

    @extend_schema(
        operation_id="public_admissions_application_confirm_offer",
        request=None,
        parameters=[TENANT_SLUG_PARAMETER, TOKEN_PARAMETER, IDEMPOTENCY_PARAMETER],
        responses={
            200: PublicApplicationStatusSerializer,
            400: OpenApiResponse(description="`idempotency_key_required`."),
            404: TOKEN_NOT_FOUND,
            409: OpenApiResponse(
                description="`offer_expired`, or no offer to confirm. Already confirmed is 200."
            ),
            429: TOO_MANY,
        },
        auth=[],
    )
    def post(self, request: Request) -> Response:
        def confirm(_: Tenant, application: Application, __: dict, ___: dict) -> Application:
            services.confirm_public_offer(application)
            return application

        return self.idempotent(request, name="confirm-offer", execute=confirm)


class PublicApplicationWithdrawView(PublicApplicationTokenView):
    """`POST application:withdraw`: any state up to `accepted`, with a reason."""

    @extend_schema(
        operation_id="public_admissions_application_withdraw",
        request=PublicWithdrawSerializer,
        parameters=[TENANT_SLUG_PARAMETER, TOKEN_PARAMETER, IDEMPOTENCY_PARAMETER],
        responses={
            200: PublicApplicationStatusSerializer,
            400: OpenApiResponse(description="No reason, or `idempotency_key_required`."),
            404: TOKEN_NOT_FOUND,
            409: OpenApiResponse(description="`invalid_transition`: already closed."),
            429: TOO_MANY,
        },
        auth=[],
    )
    def post(self, request: Request) -> Response:
        def validate(body: dict) -> dict:
            serializer = PublicWithdrawSerializer(data=body)
            serializer.is_valid(raise_exception=True)
            return dict(serializer.validated_data)

        def withdraw(_: Tenant, application: Application, values: dict, __: dict) -> Application:
            return services.withdraw_public_application(
                application=application, reason=values["reason"]
            )

        return self.idempotent(request, name="withdraw", execute=withdraw, with_body=validate)


class PublicRequestLinkView(PublicAdmissionsView):
    """`POST application:request-link`: email a single-use tracking link; always 202.

    The match is made by `tasks.send_tracking_link`, which every request queues, so neither
    the answer nor its timing says whether the application or the address exists.
    """

    @extend_schema(
        operation_id="public_admissions_application_request_link",
        request=PublicRequestLinkSerializer,
        parameters=[TENANT_SLUG_PARAMETER, CAPTCHA_PARAMETER],
        responses={
            202: PublicReceivedSerializer,
            400: OpenApiResponse(description="A field is invalid, or `captcha_failed`."),
            404: NOT_FOUND,
            429: TOO_MANY,
        },
        auth=[],
    )
    def post(self, request: Request) -> Response:
        tenant = tenant_for_request(request)
        body = json_body(request, max_bytes=PUBLIC_BODY_MAX_BYTES)
        serializer = PublicRequestLinkSerializer(data=body)
        serializer.is_valid(raise_exception=True)
        values = serializer.validated_data
        with self.bound(tenant, require_live=False):
            # No Idempotency-Key here: each request is its own siteverify call.
            self.verify_captcha(
                request,
                tenant,
                action=REQUEST_LINK_ACTION,
                key=str(uuid.uuid4()),
                request_data=body,
            )
            tenant_id = str(tenant.pk)
            application_no = values["application_no"].strip()
            email_digest = guardian_email_digest(values["guardian_email"])
            transaction.on_commit(
                lambda: send_tracking_link.delay(
                    tenant_id=tenant_id, application_no=application_no, email_digest=email_digest
                )
            )
        return Response(RECEIVED, status=202)


class PublicExchangeLinkView(PublicAdmissionsView):
    """`POST application:exchange-link`: spend an emailed link for a fresh session token."""

    @extend_schema(
        operation_id="public_admissions_application_exchange_link",
        request=PublicExchangeLinkSerializer,
        parameters=[TENANT_SLUG_PARAMETER],
        responses={
            200: PublicSessionTokenSerializer,
            404: OpenApiResponse(description="The link is unknown, used or expired."),
            429: TOO_MANY,
        },
        auth=[],
    )
    def post(self, request: Request) -> Response:
        tenant = tenant_for_request(request)
        body = json_body(request, max_bytes=PUBLIC_BODY_MAX_BYTES)
        serializer = PublicExchangeLinkSerializer(data=body)
        serializer.is_valid(raise_exception=True)
        with self.bound(tenant, require_live=False):
            _, token = exchange_tracking_link(
                tenant=tenant, raw_link=serializer.validated_data["link_token"]
            )
        return no_store(Response({"token": token}))
