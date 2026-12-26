"""`GET /public/certificates:verify?code=`: anyone checks a printed certificate (ADR-0050).

The code alone finds the school, through a route table that has no RLS policy. No token, header or
host is read, and only the route's school is bound. It answers for a suspended school and for one
that turned the module off, because the paper outlives both.
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING

from django.utils import timezone
from django.utils.cache import patch_cache_control
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework.exceptions import NotFound
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.certificates_documents.models import (
    VERIFICATION_CODE_LENGTH,
    CertificateStatus,
    CertificateVerificationRoute,
    IssuedCertificate,
)
from apps.certificates_documents.public.serializers import (
    PublicCertificateSerializer,
    PublicStatus,
)
from core.api.throttling import CertificateVerifyThrottle
from core.tenancy.context import tenant_atomic

if TYPE_CHECKING:
    from rest_framework.request import Request

CODE = re.compile(rf"[A-Za-z0-9_-]{{{VERIFICATION_CODE_LENGTH}}}")


class PublicCertificateVerifyView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]
    throttle_classes = [CertificateVerifyThrottle]

    @extend_schema(
        summary="Check a certificate by the code printed on it",
        auth=[],
        parameters=[OpenApiParameter("code", str, required=True)],
        responses={
            200: PublicCertificateSerializer,
            404: OpenApiResponse(description="No certificate has this code, or it is malformed."),
        },
    )
    def get(self, request: Request) -> Response:
        code = request.query_params.get("code", "")
        # Also keeps a NUL byte from PostgreSQL, which refuses it with an error.
        if not CODE.fullmatch(code):
            raise NotFound
        route = CertificateVerificationRoute.objects.filter(code=code).first()
        if route is None:
            raise NotFound
        with tenant_atomic(route.tenant_id):
            certificate = IssuedCertificate.objects.select_related("tenant").get(
                pk=route.certificate_id
            )
        school = certificate.tenant
        shown = PublicCertificateSerializer(
            {
                "certificate_type": certificate.certificate_type,
                "holder_name": certificate.holder_name,
                "issued_on": timezone.localdate(certificate.issued_at, school.zone),
                "status": _status_of(certificate),
                "school_name": school.name,
            }
        )
        return Response({"data": shown.data})

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        # A stored copy could call a revoked certificate valid.
        patch_cache_control(response, no_store=True)
        return response


def _status_of(certificate: IssuedCertificate) -> PublicStatus:
    if certificate.status == CertificateStatus.REVOKED:
        return PublicStatus.REVOKED
    if certificate.expires_at is not None and certificate.expires_at <= timezone.now():
        return PublicStatus.EXPIRED
    return PublicStatus.VALID
