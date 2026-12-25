"""Request handling for `/stock-items`."""

from __future__ import annotations

from django.shortcuts import get_object_or_404
from rest_framework import viewsets

from apps.inventory_assets.models import StockItem
from apps.inventory_assets.stock_items import services
from apps.inventory_assets.stock_items.filters import StockItemFilterSet
from apps.inventory_assets.stock_items.serializers import StockItemSerializer
from apps.inventory_assets.stock_movements.serializers import StockMovementSerializer
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import TenantScopedViewSetMixin
from core.audit.services import record_audit


class StockItemViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    """The consumables of each campus. One is deactivated through `status`, never deleted."""

    permission_classes = STAFF_PERMISSIONS
    queryset = StockItem.objects
    serializer_class = StockItemSerializer
    filterset_class = StockItemFilterSet
    search_fields = ["name", "sku"]
    pagination_class = PageNumberPagination
    ordering_fields = ["name", "sku", "current_quantity", "status", "created_at"]
    ordering = ["name", "id"]
    required_feature = FEATURE
    required_permission = "inventory.stock-item.view"
    required_permission_map = {
        "create": services.CREATE_KEY,
        "update": services.UPDATE_KEY,
        "partial_update": services.UPDATE_KEY,
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def perform_create(self, serializer):
        fields = serializer.validated_data
        user = self.request.user
        services.assert_can_create(fields, user=user)
        opening_quantity = fields.pop("opening_quantity", None)
        opening_unit_cost = fields.pop("opening_unit_cost", None)
        with services.refuse_duplicate_sku():
            item = serializer.save(
                tenant=self.request.tenant, created_by=user.pk, updated_by=user.pk
            )
        if opening_quantity:
            movement = services.post_opening_balance(
                item, quantity=opening_quantity, unit_cost=opening_unit_cost, actor_id=user.pk
            )
            record_audit(
                self.request, "create", movement, after=StockMovementSerializer(movement).data
            )
            item.refresh_from_db()
        record_audit(self.request, "create", item, after=serializer.data)

    def perform_update(self, serializer):
        # Locked, because a save writes every field: a stale balance would undo a movement.
        item = get_object_or_404(
            self.get_queryset().order_by("id").select_for_update(no_key=True),
            pk=self.kwargs["pk"],
        )
        services.assert_can_update(item, serializer.validated_data)
        serializer.instance = item
        with services.refuse_duplicate_sku():
            super().perform_update(serializer)
