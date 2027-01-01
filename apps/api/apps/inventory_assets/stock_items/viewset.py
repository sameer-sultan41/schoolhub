"""Request handling for `/stock-items`."""

from __future__ import annotations

from typing import Any

from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework import mixins, viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.models import PurchaseReceiptItem, StockItem, StockMovement
from apps.inventory_assets.references import assert_parent_reachable
from apps.inventory_assets.spreadsheet_imports import ImportFileSerializer, queue_import
from apps.inventory_assets.stock_items import services
from apps.inventory_assets.stock_items.filters import StockItemFilterSet
from apps.inventory_assets.stock_items.import_stock_items import IMPORT_JOB, IMPORT_KEY
from apps.inventory_assets.stock_items.serializers import (
    OpeningCostSerializer,
    PurchaseHistorySerializer,
    StockItemSerializer,
)
from apps.inventory_assets.stock_movements.serializers import StockMovementSerializer
from apps.inventory_assets.tasks import import_stock_items_task
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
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
        "correct_opening_cost": services.UPDATE_KEY,
        "import_stock_items": IMPORT_KEY,
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def locked_object(self) -> StockItem:
        """`get_object`, but locked, so no movement is posted before the change is saved."""
        items = self.get_queryset().order_by("id").select_for_update(no_key=True)
        return get_object_or_404(items, pk=self.kwargs["pk"])

    def perform_create(self, serializer):
        item, opening = services.create_stock_item(
            serializer,
            tenant_id=self.request.tenant.pk,
            user=self.request.user,
            permission=services.CREATE_KEY,
        )
        self._audit_movements(opening)
        record_audit(self.request, "create", item, after=serializer.data)

    def perform_update(self, serializer):
        # Locked, because a save writes every field: a stale balance would undo a movement.
        item = self.locked_object()
        services.assert_can_update(item, serializer.validated_data)
        serializer.instance = item
        with services.refuse_duplicate_sku():
            super().perform_update(serializer)

    def _audit_movements(self, *movements: StockMovement | None) -> None:
        for movement in movements:
            if movement is not None:
                data = StockMovementSerializer(movement).data
                record_audit(self.request, "create", movement, after=data)

    @extend_schema(
        summary="Correct a wrong opening cost",
        request=OpeningCostSerializer,
        responses={
            200: StockItemSerializer,
            422: OpenApiResponse(
                description="No opening stock, other stock has moved, or the cost is the same."
            ),
        },
    )
    def correct_opening_cost(self, request: Request, pk: str | None = None) -> Response:
        """`POST /stock-items/{id}:correct-opening-cost` — only until other stock moves."""
        item = self.locked_object()
        serializer = OpeningCostSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        before = self.get_serializer(item).data
        movements = services.correct_opening_cost(
            item, unit_cost=serializer.validated_data["unit_cost"], actor_id=request.user.pk
        )
        data = self.get_serializer(item).data
        self._audit_movements(*movements)
        record_audit(request, "correct_opening_cost", item, before=before, after=data)
        return ActionResponse.ok(data, message="Opening cost corrected.")

    @extend_schema(
        summary="Import stock items from a CSV or .xlsx file",
        request=ImportFileSerializer,
        responses={
            202: OpenApiResponse(description="{'data': {'job_id': str, 'status': 'queued'}}"),
            422: OpenApiResponse(description="The file is too large or has too many rows."),
        },
    )
    def import_stock_items(self, request: Request) -> Response:
        """`POST /stock-items:import` — the job's result lists the rows that were refused."""
        return queue_import(request, job_type=IMPORT_JOB, task=import_stock_items_task)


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
