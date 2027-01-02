"""`/inventory-stock-audits`: start a count of the stock, enter the counts, close or cancel it."""

from __future__ import annotations

import uuid
from typing import Any

from django.http import Http404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.models import StockAudit, StockAuditItem
from apps.inventory_assets.stock_audits import services
from apps.inventory_assets.stock_audits.filters import (
    StockAuditFilterSet,
    StockAuditItemFilterSet,
)
from apps.inventory_assets.stock_audits.serializers import (
    StockAuditCountSerializer,
    StockAuditCreateSerializer,
    StockAuditItemSerializer,
    StockAuditSerializer,
)
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit

AUDIT_ID = OpenApiParameter(
    "id", OpenApiTypes.UUID, OpenApiParameter.PATH, description="The stock audit."
)


def audit_data(audit_id: uuid.UUID) -> dict[str, Any]:
    """An audit the caller was already allowed to reach, with its counts as stored now."""
    row = services.with_progress(StockAudit.objects.filter(pk=audit_id)).get()
    return StockAuditSerializer(row).data


class StockAuditViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """Stock audits of the campuses in reach, each with how far its count is."""

    permission_classes = STAFF_PERMISSIONS
    queryset = StockAudit.objects
    serializer_class = StockAuditSerializer
    filterset_class = StockAuditFilterSet
    pagination_class = PageNumberPagination
    ordering_fields = ["started_at", "closed_at"]
    ordering = ["-started_at", "id"]
    scope_campus_field = "campus_id"
    required_feature = FEATURE
    required_permission = services.VIEW_KEY
    required_permission_map = {
        "create": services.CREATE_KEY,
        "close": services.UPDATE_KEY,
        "cancel": services.UPDATE_KEY,
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        rows = super().get_queryset()
        # PostgreSQL cannot lock rows of a grouped query, and these two lock.
        return rows if self.action in ("close", "cancel") else services.with_progress(rows)

    @extend_schema(
        summary="Start a stock audit",
        request=StockAuditCreateSerializer,
        responses={
            201: StockAuditSerializer,
            422: OpenApiResponse(
                description=(
                    "A campus or category that cannot be used, nothing to count, or an open "
                    "audit that already covers the items."
                )
            ),
        },
    )
    def create(self, request: Request) -> Response:
        serializer = StockAuditCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        audit = services.start_audit(
            user=request.user, tenant_id=request.tenant.pk, **serializer.validated_data
        )
        data = audit_data(audit.pk)
        record_audit(request, "create", audit, after=data)
        return ActionResponse.ok(
            data, message="Stock audit started.", status=status.HTTP_201_CREATED
        )

    @extend_schema(
        summary="Close a stock audit and request an adjustment per difference",
        request=None,
        responses={
            200: StockAuditSerializer,
            422: OpenApiResponse(
                description=(
                    "The audit is not open, nothing was counted, or there are differences and "
                    "nobody else who can approve them."
                )
            ),
        },
    )
    def close(self, request: Request, pk: str | None = None) -> Response:
        audit = services.lock_audit(self.get_queryset(), self.kwargs["pk"])
        before = audit_data(audit.pk)
        requested = services.close_audit(audit, actor_id=request.user.pk)
        after = audit_data(audit.pk)
        record_audit(
            request, "close", audit, before=before, after={**after, "adjustment_count": requested}
        )
        return ActionResponse.ok(after, message="Stock audit closed.")

    @extend_schema(
        summary="Cancel a stock audit",
        request=None,
        responses={
            200: StockAuditSerializer,
            422: OpenApiResponse(description="The audit is not open."),
        },
    )
    def cancel(self, request: Request, pk: str | None = None) -> Response:
        audit = services.lock_audit(self.get_queryset(), self.kwargs["pk"])
        before = audit_data(audit.pk)
        services.cancel_audit(audit, actor_id=request.user.pk)
        after = audit_data(audit.pk)
        record_audit(request, "cancel", audit, before=before, after=after)
        return ActionResponse.ok(after, message="Stock audit canceled.")


class StockAuditItemViewSet(
    TenantScopedViewSetMixin, mixins.ListModelMixin, viewsets.GenericViewSet
):
    """The count sheet of the audit in the URL."""

    permission_classes = STAFF_PERMISSIONS
    queryset = StockAuditItem.objects
    serializer_class = StockAuditItemSerializer
    filterset_class = StockAuditItemFilterSet
    pagination_class = PageNumberPagination
    ordering_fields = ["counted_at"]
    ordering = ["stock_item__name", "stock_item_id"]
    scope_campus_field = "stock_audit__campus_id"
    required_feature = FEATURE
    required_permission = services.VIEW_KEY
    required_permission_map = {"count": services.UPDATE_KEY}
    http_method_names = ["get", "patch", "head", "options"]

    def get_queryset(self):
        rows = super().get_queryset().select_related("stock_item")
        return rows.filter(stock_audit_id=self.kwargs["pk"])

    @extend_schema(
        summary="List the items of a stock audit",
        parameters=[AUDIT_ID],
        responses={200: StockAuditItemSerializer(many=True)},
    )
    def list(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        # An audit always has items, so none in reach means no such audit in reach.
        if not self.get_queryset().exists():
            raise Http404
        return super().list(request, *args, **kwargs)

    @extend_schema(
        summary="Enter counts",
        parameters=[AUDIT_ID],
        request=StockAuditCountSerializer,
        responses={
            200: StockAuditSerializer,
            422: OpenApiResponse(
                description=(
                    "The audit is not open, or a line names an item that is not on it, is listed "
                    "twice or has a pending adjustment. No line is saved."
                )
            ),
        },
    )
    def count(self, request: Request, pk: str | None = None) -> Response:
        serializer = StockAuditCountSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        in_reach = StockAudit.objects.filter(pk__in=self.get_queryset().values("stock_audit_id"))
        audit = services.lock_audit(in_reach, self.kwargs["pk"])
        lines = [services.CountLine(**line) for line in serializer.validated_data["items"]]
        changes = services.enter_counts(audit, lines=lines, actor_id=request.user.pk)
        if changes.after:
            record_audit(
                request,
                "count",
                audit,
                before={"items": changes.before},
                after={"items": changes.after},
            )
        return ActionResponse.ok(audit_data(audit.pk), message="Counts saved.")
