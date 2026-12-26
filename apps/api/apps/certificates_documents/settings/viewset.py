"""`GET/PATCH /api/v1/certificate-settings`: the `tenant_settings.certificates` keys, typed."""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework.parsers import JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.certificates_documents.settings import services
from apps.certificates_documents.settings.serializers import (
    CertificateSettingsSerializer,
    CertificateSettingsUpdateSerializer,
)
from apps.certificates_documents.views import FEATURE, STAFF_PERMISSIONS
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit

if TYPE_CHECKING:
    from rest_framework.request import Request


class CertificateSettingsView(TenantScopedViewSetMixin, APIView):
    """The school's default approval chain and transfer certificate rule."""

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = "school.settings.view"
    required_permission_map = {"patch": "school.settings.update"}
    serializer_class = CertificateSettingsSerializer
    parser_classes = [JSONParser]

    @extend_schema(
        summary="Read the certificate settings", responses={200: CertificateSettingsSerializer}
    )
    def get(self, request: Request) -> Response:
        return ActionResponse.ok(services.settings_state(services.certificate_settings()))

    @extend_schema(
        summary="Change the certificate settings",
        request=CertificateSettingsUpdateSerializer,
        responses={200: CertificateSettingsSerializer},
    )
    def patch(self, request: Request) -> Response:
        body = CertificateSettingsUpdateSerializer(data=request.data)
        body.is_valid(raise_exception=True)

        with transaction.atomic():
            row, before, after = services.update_certificate_settings(
                tenant_id=request.tenant.pk,
                changes=body.validated_data,
                actor_id=request.user.pk,
            )

        state = services.settings_state(after)
        record_audit(request, "update", row, before=services.settings_state(before), after=state)
        return ActionResponse.ok(state, message="Certificate settings updated.")
