"""Request handling for `/purchase-orders`."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from django.db.models import Count
from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.idempotency import IDEMPOTENCY_KEY, request_key
from apps.inventory_assets.models import (
    APPROVED_STATUSES,
    MAX_RECEIPT_ASSETS,
    PurchaseOrder,
    PurchaseReceipt,
)
from apps.inventory_assets.purchase_orders.document import order_filename, render_order_pdf
from apps.inventory_assets.purchase_orders.filters import PurchaseOrderFilterSet
from apps.inventory_assets.purchase_orders.serializers import (
    OrderMatchSerializer,
    PurchaseOrderCancelSerializer,
    PurchaseOrderCloseSerializer,
    PurchaseOrderCreateSerializer,
    PurchaseOrderListSerializer,
    PurchaseOrderPlaceSerializer,
    PurchaseOrderRejectSerializer,
    PurchaseOrderSerializer,
    PurchaseOrderUpdateSerializer,
    PurchaseOrderVersionSerializer,
    PurchaseReceiptSerializer,
    PurchaseReceiveSerializer,
)
from apps.inventory_assets.purchase_orders.services import approval, billing, drafts, receiving
from apps.inventory_assets.references import assert_parent_reachable
from apps.inventory_assets.settings.services import PO_APPROVE_KEY
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit, record_audits
from core.rbac.permissions import route_permission, scope_queryset

NOT_PRINTABLE = "Only an approved order can be printed."

STALE = OpenApiResponse(description="The order changed since the version sent. Nothing is written.")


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
        "submit": drafts.UPDATE_KEY,
        "approve": PO_APPROVE_KEY,
        "reject": PO_APPROVE_KEY,
        "order": drafts.UPDATE_KEY,
        "receive": receiving.RECEIVE_KEY,
        "close": drafts.UPDATE_KEY,
        "cancel": drafts.UPDATE_KEY,
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        orders = super().get_queryset().select_related("supplier", "campus")
        if self.action == "list":
            return orders.annotate(line_count=Count("lines"))
        if self.action in {"retrieve", "pdf"}:
            return orders.prefetch_related(drafts.order_lines())
        return orders

    def get_serializer_class(self):
        if self.action == "list":
            return PurchaseOrderListSerializer
        return super().get_serializer_class()

    @extend_schema(
        summary="Compare what was ordered, received and billed",
        responses={200: OrderMatchSerializer},
    )
    @action(detail=True, methods=["get"])
    def match(self, request: Request, pk: str | None = None) -> Response:
        """`GET /purchase-orders/{id}/match` — quantities by line, billing as a total."""
        return ActionResponse.ok(OrderMatchSerializer(billing.match_order(self.get_object())).data)

    @extend_schema(
        summary="Print a purchase order for the supplier",
        responses={
            (200, "application/pdf"): OpenApiTypes.BINARY,
            422: OpenApiResponse(description="Not approved, or canceled."),
        },
    )
    @action(detail=True, methods=["get"])
    def pdf(self, request: Request, pk: str | None = None) -> HttpResponse:
        """`GET /purchase-orders/{id}/pdf` — only an approved order prints."""
        order = self.get_object()
        drafts.assert_status(order, *APPROVED_STATUSES, refusal=NOT_PRINTABLE)
        data = render_order_pdf(
            order, school_name=request.tenant.name, currency=request.tenant.currency
        )
        response = HttpResponse(data, content_type="application/pdf")
        response["Content-Disposition"] = f'inline; filename="{order_filename(order)}"'
        return response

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

    @extend_schema(
        summary="Submit a draft purchase order",
        request=PurchaseOrderVersionSerializer,
        responses={
            200: PurchaseOrderSerializer,
            409: STALE,
            422: OpenApiResponse(
                description=(
                    "Not a draft, no lines, a supplier, campus, category or line that can no "
                    "longer be used, approval tiers that cannot be used, or nobody else who can "
                    "approve it."
                )
            ),
        },
    )
    def submit(self, request: Request, pk: str | None = None) -> Response:
        """`POST /purchase-orders/{id}:submit` — approved at once within the auto-approve limit."""
        serializer = PurchaseOrderVersionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        seen = serializer.validated_data["updated_at"]
        return self._act(approval.submit_order, "Purchase order submitted.", seen=seen)

    @extend_schema(
        summary="Approve a submitted purchase order",
        request=PurchaseOrderVersionSerializer,
        responses={
            200: PurchaseOrderSerializer,
            409: STALE,
            422: OpenApiResponse(
                description=(
                    "Not pending approval, an approval tier that cannot be used, or a caller who "
                    "created or submitted the order or whose role may not approve it."
                )
            ),
        },
    )
    def approve(self, request: Request, pk: str | None = None) -> Response:
        """`POST /purchase-orders/{id}:approve` — needs a role of the order's tier."""
        serializer = PurchaseOrderVersionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        seen = serializer.validated_data["updated_at"]
        return self._act(approval.approve_order, "Purchase order approved.", seen=seen)

    @extend_schema(
        summary="Reject a submitted purchase order",
        request=PurchaseOrderRejectSerializer,
        responses={
            200: PurchaseOrderSerializer,
            409: STALE,
            422: OpenApiResponse(
                description="Not pending approval, or a caller who created or submitted the order."
            ),
        },
    )
    def reject(self, request: Request, pk: str | None = None) -> Response:
        """`POST /purchase-orders/{id}:reject` — back to draft, with the note."""
        serializer = PurchaseOrderRejectSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        fields = serializer.validated_data
        return self._act(
            approval.reject_order,
            "Purchase order returned to draft.",
            seen=fields["updated_at"],
            note=fields["decision_note"],
        )

    @extend_schema(
        summary="Place an approved purchase order",
        request=PurchaseOrderPlaceSerializer,
        responses={
            200: PurchaseOrderSerializer,
            422: OpenApiResponse(
                description=(
                    "Not approved, a date in the future, or the supplier is no longer active."
                )
            ),
        },
    )
    def order(self, request: Request, pk: str | None = None) -> Response:
        """`POST /purchase-orders/{id}:order` — sent to the supplier, today unless dated."""
        serializer = PurchaseOrderPlaceSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return self._act(
            approval.place_order, "Purchase order placed.", **serializer.validated_data
        )

    @extend_schema(
        summary="Receive goods on a purchase order",
        parameters=[IDEMPOTENCY_KEY],
        request=PurchaseReceiveSerializer,
        responses={
            200: PurchaseReceiptSerializer,
            409: STALE,
            422: OpenApiResponse(
                description=(
                    "Not placed or no longer open, a date before the order or in the future, a "
                    "line that is not on the order, is listed twice or exceeds what is left, a "
                    f"stock item that is no longer active, more than {MAX_RECEIPT_ASSETS} assets, "
                    "or a key used for something else. Nothing is received."
                )
            ),
        },
    )
    def receive(self, request: Request, pk: str | None = None) -> Response:
        """`POST /purchase-orders/{id}:receive` — posts the stock and registers the assets."""
        key = request_key(request)
        serializer = PurchaseReceiveSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        fields = serializer.validated_data
        seen = fields.pop("updated_at")
        lines = [receiving.ReceivedLine(**line) for line in fields.pop("lines")]
        receipt, update, assets = receiving.receive_order(
            self.get_queryset(),
            self.kwargs["pk"],
            seen=seen,
            lines=lines,
            request_key=key,
            user=request.user,
            **fields,
        )
        # None on a retry, which changed nothing.
        if update is not None:
            record_audit(request, "receive", update.order, before=update.before, after=update.after)
            created = [(asset, receiving.received_asset_state(asset)) for asset in assets]
            record_audits(request, "create", created)
        return ActionResponse.ok(
            PurchaseReceiptSerializer(receipt).data, message="Purchase order received."
        )

    @extend_schema(
        summary="Close a partially received purchase order",
        request=PurchaseOrderCloseSerializer,
        responses={
            200: PurchaseOrderSerializer,
            422: OpenApiResponse(description="Nothing was received yet, or the order is over."),
        },
    )
    def close(self, request: Request, pk: str | None = None) -> Response:
        """`POST /purchase-orders/{id}:close` — the rest will not arrive."""
        serializer = PurchaseOrderCloseSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        reason = serializer.validated_data["closed_short_reason"]
        return self._act(receiving.close_order, "Purchase order closed.", reason=reason)

    @extend_schema(
        summary="Cancel a purchase order",
        request=PurchaseOrderCancelSerializer,
        responses={
            200: PurchaseOrderSerializer,
            422: OpenApiResponse(
                description="Something was already received, or the order is closed or canceled."
            ),
        },
    )
    def cancel(self, request: Request, pk: str | None = None) -> Response:
        """`POST /purchase-orders/{id}:cancel` — until the first receipt."""
        serializer = PurchaseOrderCancelSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        reason = serializer.validated_data["cancel_reason"]
        return self._act(approval.cancel_order, "Purchase order canceled.", reason=reason)

    def _act(
        self, change: Callable[..., drafts.OrderUpdate], message: str, **details: Any
    ) -> Response:
        """Run a status change on the order the action's own key reaches, and record it."""
        order, before, after = change(
            self.get_queryset(), self.kwargs["pk"], user=self.request.user, **details
        )
        record_audit(self.request, self.action, order, before=before, after=after)
        return ActionResponse.ok(self.get_serializer(order).data, message=message)


class PurchaseReceiptViewSet(
    TenantScopedViewSetMixin, mixins.ListModelMixin, viewsets.GenericViewSet
):
    """The deliveries of the order in the URL, newest first."""

    permission_classes = STAFF_PERMISSIONS
    queryset = PurchaseReceipt.objects
    serializer_class = PurchaseReceiptSerializer
    pagination_class = PageNumberPagination
    ordering_fields = ["received_on"]
    ordering = ["-received_on", "-created_at", "id"]
    scope_campus_field = "purchase_order__campus_id"
    required_feature = FEATURE
    required_permission = drafts.VIEW_KEY
    http_method_names = ["get", "head", "options"]

    def get_queryset(self):
        # Not the mixin's: an append-only table has no soft delete, so there is no `alive()`.
        receipts = scope_queryset(
            PurchaseReceipt.objects.filter(
                tenant_id=self.request.tenant.pk, purchase_order_id=self.kwargs["pk"]
            ),
            self.request.user,
            permission=route_permission(self.request, self),
            **self.scope_kwargs(),
        )
        return receiving.with_lines(receipts)

    @extend_schema(
        summary="List the receipts of a purchase order",
        parameters=[
            OpenApiParameter(
                "id", OpenApiTypes.UUID, OpenApiParameter.PATH, description="The purchase order."
            )
        ],
        responses={200: PurchaseReceiptSerializer(many=True)},
    )
    def list(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        assert_parent_reachable(
            PurchaseOrder, self.kwargs["pk"], user=request.user, permission=drafts.VIEW_KEY
        )
        return super().list(request, *args, **kwargs)
