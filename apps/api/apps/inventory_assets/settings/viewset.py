"""Request handling for `/inventory/settings` and `/inventory/approver-roles`."""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, viewsets
from rest_framework.parsers import JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.inventory_assets.settings import services
from apps.inventory_assets.settings.serializers import (
    InventorySettingsSerializer,
    InventorySettingsUpdateSerializer,
    PurchaseApproverRoleSerializer,
)
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.models import Role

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


class ApproverRoleViewSet(TenantScopedViewSetMixin, mixins.ListModelMixin, viewsets.GenericViewSet):
    """The roles an approval tier may name."""

    permission_classes = STAFF_PERMISSIONS
    queryset = Role.objects
    serializer_class = PurchaseApproverRoleSerializer
    pagination_class = PageNumberPagination
    ordering_fields = ["name"]
    ordering = ["name", "id"]
    scope_campus_field = None
    required_feature = FEATURE
    required_permission = "inventory.setting.view"
    http_method_names = ["get", "head", "options"]

    def get_queryset(self):
        """The mixin's queryset replaced: `roles` has no RLS, so the service filters by school."""
        return services.approver_roles(self.request.tenant.pk)
