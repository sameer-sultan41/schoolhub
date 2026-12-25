"""`GET/PATCH /api/v1/library-settings`: the library policy in `tenant_settings.library`."""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework.parsers import JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.library.settings import services
from apps.library.settings.serializers import (
    LibrarySettingsSerializer,
    LibrarySettingsUpdateSerializer,
)
from apps.library.views import FEATURE, STAFF_PERMISSIONS
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit

if TYPE_CHECKING:
    from rest_framework.request import Request


class LibrarySettingsView(TenantScopedViewSetMixin, APIView):
    """The school's library policy: loan limits, fine rules, reminders and number patterns."""

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = "library.settings.view"
    required_permission_map = {"patch": "library.settings.update"}
    # One policy per school, whatever campus the caller is scoped to.
    scope_campus_field = None
    serializer_class = LibrarySettingsSerializer
    parser_classes = [JSONParser]

    @extend_schema(summary="Read the library settings", responses={200: LibrarySettingsSerializer})
    def get(self, request: Request) -> Response:
        return ActionResponse.ok(services.settings_payload(services.library_settings()))

    @extend_schema(
        summary="Change the library settings",
        request=LibrarySettingsUpdateSerializer,
        responses={200: LibrarySettingsSerializer},
    )
    def patch(self, request: Request) -> Response:
        body = LibrarySettingsUpdateSerializer(data=request.data)
        body.is_valid(raise_exception=True)

        with transaction.atomic():
            row, before, after = services.update_library_settings(
                tenant_id=request.tenant.pk,
                changes=body.validated_data,
                actor_id=request.user.pk,
            )

        record_audit(
            request,
            "update",
            row,
            before=services.settings_state(before),
            after=services.settings_state(after),
        )
        return ActionResponse.ok(
            services.settings_payload(after), message="Library settings updated."
        )
