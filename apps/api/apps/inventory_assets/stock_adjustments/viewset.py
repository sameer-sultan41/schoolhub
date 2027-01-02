"""Request handling for `/stock-adjustments`."""

from __future__ import annotations

from collections.abc import Callable

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.models import StockAdjustment
from apps.inventory_assets.stock_adjustments import services
from apps.inventory_assets.stock_adjustments.filters import StockAdjustmentFilterSet
from apps.inventory_assets.stock_adjustments.serializers import (
    StockAdjustmentCreateSerializer,
    StockAdjustmentRejectSerializer,
    StockAdjustmentSerializer,
)
from apps.inventory_assets.stock_movements.services import assert_item_reachable
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit


class StockAdjustmentViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """Changes of a stock balance that need a second user's approval."""

    permission_classes = STAFF_PERMISSIONS
    queryset = StockAdjustment.objects
    serializer_class = StockAdjustmentSerializer
    filterset_class = StockAdjustmentFilterSet
    search_fields = ["stock_item__name", "stock_item__sku"]
    pagination_class = PageNumberPagination
    ordering_fields = ["created_at", "decided_at"]
    ordering = ["-created_at", "id"]
    scope_campus_field = "stock_item__campus_id"
    required_feature = FEATURE
    required_permission = services.VIEW_KEY
    required_permission_map = {
        "create": services.REQUEST_KEY,
        "approve": services.DECIDE_KEY,
        "reject": services.DECIDE_KEY,
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("stock_item")

    @extend_schema(
        summary="Request a stock adjustment or write-off",
        request=StockAdjustmentCreateSerializer,
        responses={
            201: StockAdjustmentSerializer,
            422: OpenApiResponse(
                description=(
                    "No such item, a change of zero, a write-off that adds stock, or nobody else "
                    "who can approve it."
                )
            ),
        },
    )
    def create(self, request: Request) -> Response:
        """`POST /stock-adjustments` — moves nothing until another user approves it."""
        serializer = StockAdjustmentCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        fields = serializer.validated_data
        item_id = fields.pop("stock_item_id")
        assert_item_reachable(
            item_id,
            field="stock_item_id",
            user=request.user,
            permissions=(services.VIEW_KEY, services.REQUEST_KEY),
        )
        adjustment = services.request_adjustment(
            tenant_id=request.tenant.pk, item_id=item_id, requested_by=request.user.pk, **fields
        )
        data = self.get_serializer(adjustment).data
        record_audit(request, "create", adjustment, after=data)
        return ActionResponse.ok(
            data, message="Stock adjustment requested.", status=status.HTTP_201_CREATED
        )

    @extend_schema(
        summary="Approve a stock adjustment",
        request=None,
        responses={
            200: StockAdjustmentSerializer,
            422: OpenApiResponse(
                description="Already decided, requested by the caller, or not enough stock."
            ),
        },
    )
    def approve(self, request: Request, pk: str | None = None) -> Response:
        """`POST /stock-adjustments/{id}:approve` — posts the movement."""
        return self._decide(
            "approve",
            "Stock adjustment approved.",
            lambda row: services.approve_adjustment(row, actor_id=request.user.pk),
        )

    @extend_schema(
        summary="Reject a stock adjustment",
        request=StockAdjustmentRejectSerializer,
        responses={
            200: StockAdjustmentSerializer,
            422: OpenApiResponse(description="Already decided, or requested by the caller."),
        },
    )
    def reject(self, request: Request, pk: str | None = None) -> Response:
        """`POST /stock-adjustments/{id}:reject` — moves nothing."""

        def change(row: StockAdjustment) -> StockAdjustment:
            serializer = StockAdjustmentRejectSerializer(data=request.data)
            serializer.is_valid(raise_exception=True)
            note = serializer.validated_data["decision_note"]
            return services.reject_adjustment(row, actor_id=request.user.pk, note=note)

        return self._decide("reject", "Stock adjustment rejected.", change)

    def _decide(
        self, action: str, message: str, change: Callable[[StockAdjustment], StockAdjustment]
    ) -> Response:
        adjustment = services.lock_adjustment(self.get_queryset(), self.kwargs["pk"])
        before = dict(self.get_serializer(adjustment).data)
        # Read before the item is locked, so it may be stale; the movement holds the true balance.
        del before["current_quantity"]
        after = self.get_serializer(change(adjustment)).data
        # The entry covers the movement too: it carries `movement_id`.
        record_audit(self.request, action, adjustment, before=before, after=after)
        return ActionResponse.ok(after, message=message)
