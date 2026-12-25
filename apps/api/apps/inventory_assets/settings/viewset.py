"""`GET/PATCH /api/v1/inventory/settings`: the keys of `tenant_settings.inventory`, typed."""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework.parsers import JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.inventory_assets.settings import services
from apps.inventory_assets.settings.serializers import (
    InventorySettingsSerializer,
    InventorySettingsUpdateSerializer,
)
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit

if TYPE_CHECKING:
    from rest_framework.request import Request


class InventorySettingsView(TenantScopedViewSetMixin, APIView):
    """The school's inventory settings, one set for the whole school."""

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = "inventory.setting.view"
    required_permission_map = {"patch": "inventory.setting.update"}
    serializer_class = InventorySettingsSerializer
    # A form body cannot carry the nested tiers.
    parser_classes = [JSONParser]

    @extend_schema(
        summary="Read the inventory settings", responses={200: InventorySettingsSerializer}
    )
    def get(self, request: Request) -> Response:
        return ActionResponse.ok(services.settings_state(services.inventory_settings()))

    @extend_schema(
        summary="Change the inventory settings",
        request=InventorySettingsUpdateSerializer,
        responses={200: InventorySettingsSerializer},
    )
    def patch(self, request: Request) -> Response:
        body = InventorySettingsUpdateSerializer(data=request.data)
        body.is_valid(raise_exception=True)

        with transaction.atomic():
            row, before, after = services.update_inventory_settings(
                tenant_id=request.tenant.pk,
                changes=body.validated_data,
                actor_id=request.user.pk,
            )
            state = services.settings_state(after)
            record_audit(
                request, "update", row, before=services.settings_state(before), after=state
            )
        return ActionResponse.ok(state, message="Inventory settings updated.")
