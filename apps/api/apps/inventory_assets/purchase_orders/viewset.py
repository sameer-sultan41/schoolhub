"""Request handling for `/purchase-orders`."""

from __future__ import annotations

from django.db.models import Count
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.models import PurchaseOrder
from apps.inventory_assets.purchase_orders.filters import PurchaseOrderFilterSet
from apps.inventory_assets.purchase_orders.serializers import (
    PurchaseOrderCreateSerializer,
    PurchaseOrderListSerializer,
    PurchaseOrderSerializer,
    PurchaseOrderUpdateSerializer,
)
from apps.inventory_assets.purchase_orders.services import drafts
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit


class PurchaseOrderViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """Orders to suppliers for stock items and new assets."""

    permission_classes = STAFF_PERMISSIONS
    queryset = PurchaseOrder.objects
    serializer_class = PurchaseOrderSerializer
    filterset_class = PurchaseOrderFilterSet
    search_fields = ["po_no", "supplier__name"]
    pagination_class = PageNumberPagination
    ordering_fields = ["created_at", "expected_date", "total_amount", "po_no"]
    ordering = ["-created_at", "id"]
    scope_campus_field = "campus_id"
    required_feature = FEATURE
    required_permission = drafts.VIEW_KEY
    required_permission_map = {
        "create": drafts.CREATE_KEY,
        "partial_update": drafts.UPDATE_KEY,
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        orders = super().get_queryset().select_related("supplier", "campus")
        if self.action == "list":
            return orders.annotate(line_count=Count("lines"))
        if self.action == "retrieve":
            return orders.prefetch_related(drafts.order_lines())
        return orders

    def get_serializer_class(self):
        if self.action == "list":
            return PurchaseOrderListSerializer
        return super().get_serializer_class()

    @extend_schema(
        summary="Draft a purchase order",
        request=PurchaseOrderCreateSerializer,
        responses={
            201: PurchaseOrderSerializer,
            422: OpenApiResponse(
                description=(
                    "A supplier, campus, category or line that cannot be used, or a total that "
                    "is too large."
                )
            ),
        },
    )
    def create(self, request: Request) -> Response:
        """`POST /purchase-orders` — the number and the totals are the server's."""
        serializer = PurchaseOrderCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        fields = serializer.validated_data
        lines = [drafts.Line(**line) for line in fields.pop("lines", [])]
        order = drafts.create_draft(
            fields, lines=lines, tenant_id=request.tenant.pk, user=request.user
        )
        data = self.get_serializer(order).data
        record_audit(request, "create", order, after=data)
        return ActionResponse.ok(
            data, message="Purchase order drafted.", status=status.HTTP_201_CREATED
        )

    @extend_schema(
        summary="Edit a draft purchase order",
        request=PurchaseOrderUpdateSerializer,
        responses={
            200: PurchaseOrderSerializer,
            422: OpenApiResponse(
                description=(
                    "No longer a draft, a supplier, campus, category or line that cannot be "
                    "used, or a total that is too large."
                )
            ),
        },
    )
    def partial_update(self, request: Request, pk: str | None = None) -> Response:
        """`PATCH /purchase-orders/{id}` — `lines`, when sent, replaces every line."""
        serializer = PurchaseOrderUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        changes = serializer.validated_data
        entered = changes.pop("lines", None)
        order, before, after = drafts.update_draft(
            self.get_queryset(),
            self.kwargs["pk"],
            changes=changes,
            lines=None if entered is None else [drafts.Line(**line) for line in entered],
            user=request.user,
        )
        if after:
            record_audit(request, "update", order, before=before, after=after)
        return ActionResponse.ok(self.get_serializer(order).data, message="Purchase order updated.")
