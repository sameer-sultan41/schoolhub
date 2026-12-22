"""The applicant's document uploads under `/api/v1/public/admissions/` (D6, ADR-0043).

Two calls around a browser POST straight to S3, so the bytes never pass the WAF or Django:
`POST application/documents` hands out a slot and its POST policy, pinned to the exact
declared size; `POST application/documents/{upload_id}:confirm` HEADs the object and turns
the slot into a `pending` document for staff to verify. Both are token routes, bound with
`require_live=False` and throttled per IP and per token, like the rest.
"""

from __future__ import annotations

import uuid

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework.exceptions import Throttled
from rest_framework.request import Request
from rest_framework.response import Response

from apps.admissions.constants import (
    MAX_UPLOADS_PER_APPLICATION,
    MAX_UPLOADS_PER_TYPE,
    PUBLIC_BODY_MAX_BYTES,
)
from apps.admissions.models import Application
from apps.admissions.public import services
from apps.admissions.public.application_views import (
    TOKEN_NOT_FOUND,
    TOKEN_PARAMETER,
    TOO_MANY,
    PublicApplicationTokenView,
    no_store,
)
from apps.admissions.public.serializers import (
    PublicDocumentConfirmedSerializer,
    PublicDocumentUploadRequestSerializer,
    PublicDocumentUploadSerializer,
)
from apps.admissions.public.views import TENANT_SLUG_PARAMETER
from apps.website_cms.public.request import json_body
from core.api.exceptions import refusal_response
from core.api.throttling import PublicApplicationUploadThrottle


class PublicDocumentUploadView(PublicApplicationTokenView):
    """`POST application/documents`: a slot and the S3 POST policy for one file."""

    # A family makes many of these calls: the browse rate, not the form's 5 a minute.
    throttle_classes = PublicApplicationTokenView.read_throttle_classes

    def spend_upload_budget(self, request: Request, application: Application) -> None:
        """Count one reserved slot against the application's bucket; 429 when it is spent."""
        throttle = PublicApplicationUploadThrottle(application.pk)
        if not throttle.allow_request(request, self):
            raise Throttled(wait=throttle.wait())

    @extend_schema(
        operation_id="public_admissions_application_documents_create",
        request=PublicDocumentUploadRequestSerializer,
        parameters=[TENANT_SLUG_PARAMETER, TOKEN_PARAMETER],
        responses={
            201: PublicDocumentUploadSerializer,
            400: OpenApiResponse(
                description="A field is invalid, the campaign does not ask for that document "
                "type, or an `other` document has no title."
            ),
            404: TOKEN_NOT_FOUND,
            409: OpenApiResponse(
                description="`upload_limit_reached` (at most "
                f"{MAX_UPLOADS_PER_TYPE} per type, not counting rejected ones, and "
                f"{MAX_UPLOADS_PER_APPLICATION} per application, counting unconfirmed "
                "uploads), `public_upload_budget_exhausted` (the school's anonymous "
                "uploads waiting to finish hold the most bytes they may), or the application "
                "no longer takes uploads."
            ),
            413: OpenApiResponse(
                description=f"The body is over {PUBLIC_BODY_MAX_BYTES // 1024} KB."
            ),
            422: OpenApiResponse(
                description="The file type or size is not allowed, or the school's storage is full."
            ),
            429: TOO_MANY,
        },
        auth=[],
    )
    def post(self, request: Request) -> Response:
        with self.applicant(request) as (_, application):
            body = json_body(request, max_bytes=PUBLIC_BODY_MAX_BYTES)
            serializer = PublicDocumentUploadRequestSerializer(data=body)
            serializer.is_valid(raise_exception=True)
            slot, upload = services.start_document_upload(
                application=application, **serializer.validated_data
            )
            # Only a presign that reserved storage spends the application's bucket; a 429 here
            # rolls the slot back with the request's transaction.
            self.spend_upload_budget(request, application)
        data = {
            "upload_id": slot.pk,
            "upload": {
                "url": upload["upload_url"],
                "fields": upload["fields"],
                "expires_at": upload["expires_at"],
            },
        }
        return no_store(Response(PublicDocumentUploadSerializer(data).data, status=201))


class PublicDocumentConfirmView(PublicApplicationTokenView):
    """`POST application/documents/{upload_id}:confirm`: the file arrived; attach it."""

    # A family makes many of these calls: the browse rate, not the form's 5 a minute.
    throttle_classes = PublicApplicationTokenView.read_throttle_classes

    @extend_schema(
        operation_id="public_admissions_application_documents_confirm",
        request=None,
        parameters=[TENANT_SLUG_PARAMETER, TOKEN_PARAMETER],
        responses={
            200: PublicDocumentConfirmedSerializer,
            404: OpenApiResponse(
                description="No application for this token, or the upload is not this "
                "application's (the same for every refusal)."
            ),
            409: OpenApiResponse(
                description="`upload_missing`: nothing at the upload's key, so the upload is "
                "released; request a new one. Or the upload expired, or the application no "
                "longer takes uploads."
            ),
            429: TOO_MANY,
        },
        auth=[],
    )
    def post(self, request: Request, upload_id: uuid.UUID) -> Response:
        with self.applicant(request) as (_, application):
            try:
                document = services.confirm_document_upload(
                    application=application, upload_id=upload_id
                )
            except services.UploadMissing as missing:
                # Returned, not raised, so the release commits under ATOMIC_REQUESTS.
                services.release_document_upload(application=application, upload_id=upload_id)
                return no_store(refusal_response(request, missing))
            data = PublicDocumentConfirmedSerializer(
                {
                    "document_id": document.pk,
                    "document_type": document.document_type,
                    "title": document.title,
                    "verification_status": document.verification_status,
                }
            ).data
        return no_store(Response(data))
