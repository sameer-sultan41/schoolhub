"""Request handling for `/stock-items`."""

from __future__ import annotations

from typing import Any

from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import mixins, viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.models import PurchaseReceiptItem, StockItem
from apps.inventory_assets.references import assert_parent_reachable
from apps.inventory_assets.stock_items import services
from apps.inventory_assets.stock_items.filters import StockItemFilterSet
from apps.inventory_assets.stock_items.serializers import (
    PurchaseHistorySerializer,
    StockItemSerializer,
)
from apps.inventory_assets.stock_movements.serializers import StockMovementSerializer
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.permissions import route_permission, scope_queryset

VIEW_KEY = "inventory.stock-item.view"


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
    required_permission = VIEW_KEY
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


class PurchaseHistoryViewSet(
    TenantScopedViewSetMixin, mixins.ListModelMixin, viewsets.GenericViewSet
):
    """What was received of the item in the URL, from whom and at which price, newest first."""

    permission_classes = STAFF_PERMISSIONS
    queryset = PurchaseReceiptItem.objects
    serializer_class = PurchaseHistorySerializer
    pagination_class = PageNumberPagination
    ordering_fields = ["created_at"]
    ordering = ["-purchase_receipt__received_on", "-purchase_receipt__created_at", "id"]
    scope_campus_field = "purchase_order_item__stock_item__campus_id"
    required_feature = FEATURE
    required_permission = VIEW_KEY
    http_method_names = ["get", "head", "options"]

    def get_queryset(self):
        # Not the mixin's: an append-only table has no soft delete, so there is no `alive()`.
        rows = scope_queryset(
            PurchaseReceiptItem.objects.filter(
                tenant_id=self.request.tenant.pk,
                purchase_order_item__stock_item_id=self.kwargs["pk"],
            ),
            self.request.user,
            permission=route_permission(self.request, self),
            **self.scope_kwargs(),
        )
        return rows.select_related(
            "purchase_order_item", "purchase_receipt__purchase_order__supplier"
        )

    @extend_schema(
        summary="List the purchases of a stock item",
        parameters=[
            OpenApiParameter(
                "id", OpenApiTypes.UUID, OpenApiParameter.PATH, description="The stock item."
            )
        ],
        responses={200: PurchaseHistorySerializer(many=True)},
    )
    def list(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        assert_parent_reachable(
            StockItem, self.kwargs["pk"], user=request.user, permission=VIEW_KEY
        )
        return super().list(request, *args, **kwargs)
