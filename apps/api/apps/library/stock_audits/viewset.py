"""No PATCH or DELETE on `/stock-audits`: an audit changes only by a scan and by closing it."""

from __future__ import annotations

from typing import Any, cast
from uuid import UUID

from django.db.models import QuerySet
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, viewsets
from rest_framework.exceptions import PermissionDenied
from rest_framework.request import Request
from rest_framework.response import Response

from apps.library.models import BookCopy, StockAudit
from apps.library.scoping import COPY_SCOPE, reaches_whole_school, readable_under
from apps.library.stock_audits import services
from apps.library.stock_audits.filters import StockAuditFilterSet
from apps.library.stock_audits.pagination import DifferencePagination
from apps.library.stock_audits.serializers import (
    CloseStockAuditSerializer,
    DifferenceQuerySerializer,
    ScanCopySerializer,
    StockAuditCopySerializer,
    StockAuditScanSerializer,
    StockAuditSerializer,
)
from apps.library.views import (
    FEATURE,
    STAFF_PERMISSIONS,
    STOCK_AUDIT_CREATE,
    STOCK_AUDIT_UPDATE,
    STOCK_AUDIT_VIEW,
)
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit

WHOLE_SCHOOL_ONLY = "Only someone with access to every campus can change a whole-school audit."


class StockAuditViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """`/stock-audits`: checks of what is on the shelves against the catalogue."""

    permission_classes = STAFF_PERMISSIONS
    queryset = StockAudit.objects
    serializer_class = StockAuditSerializer
    filterset_class = StockAuditFilterSet
    pagination_class = PageNumberPagination
    ordering_fields = ["started_at", "closed_at", "status"]
    ordering = ["-started_at", "id"]
    scope_campus_field = "campus_id"
    # A NULL campus is a whole-school audit; `_assert_may_change` keeps it read-only.
    scope_campus_allows_null = True
    required_feature = FEATURE
    required_permission = STOCK_AUDIT_VIEW
    required_permission_map = {
        "create": STOCK_AUDIT_CREATE,
        "scan": STOCK_AUDIT_UPDATE,
        "close": STOCK_AUDIT_UPDATE,
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        audits = super().get_queryset().select_related("campus", "book_category")
        # Thousands of ids on a large audit, and only the differences read them.
        return audits if self.action == "differences" else audits.defer("findings")

    def _assert_may_change(self, audit: StockAudit) -> None:
        if audit.campus_id is None and not reaches_whole_school(
            self.request.user, STOCK_AUDIT_VIEW, STOCK_AUDIT_UPDATE
        ):
            raise PermissionDenied(WHOLE_SCHOOL_ONLY)

    def _copies(self, *keys: str) -> QuerySet[Any]:
        """The copies all of `keys` let the caller reach, whatever the audit covers."""
        return readable_under(BookCopy.objects.alive(), self.request.user, *keys, scope=COPY_SCOPE)

    @extend_schema(
        request=ScanCopySerializer,
        responses={200: StockAuditScanSerializer, 201: StockAuditScanSerializer},
    )
    def scan(self, request: Request, pk: UUID | None = None) -> Response:
        """Record a copy found on the shelf. Scanning it again answers 200 and counts once."""
        audit = self.get_object()
        self._assert_may_change(audit)
        serializer = ScanCopySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        scan, created = services.scan_copy(
            audit_id=audit.pk,
            code=serializer.validated_data["code"],
            reachable=self._copies(STOCK_AUDIT_VIEW, STOCK_AUDIT_UPDATE),
            actor_id=request.user.pk,
        )
        body = StockAuditScanSerializer(scan).data
        if not created:
            return ActionResponse.ok(body, message="Already scanned.")
        record_audit(request, "scan", audit, after=body)
        return ActionResponse.ok(body, message="Copy scanned.", status=201)

    @extend_schema(request=CloseStockAuditSerializer, responses={200: StockAuditSerializer})
    def close(self, request: Request, pk: UUID | None = None) -> Response:
        """Close the audit, and mark chosen missing copies lost or withdrawn."""
        audit = self.get_object()
        self._assert_may_change(audit)
        serializer = CloseStockAuditSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        before = self.get_serializer(audit).data
        closed = services.close_audit(
            audit_id=audit.pk, actor_id=request.user.pk, **serializer.validated_data
        )
        body = self.get_serializer(closed).data
        # The whole result, whatever part of it the caller may see.
        after = {**body, "summary": closed.summary}
        record_audit(request, "close", closed, before=before, after=after)
        return ActionResponse.ok(body, message="Stock audit closed.")

    @extend_schema(
        parameters=[DifferenceQuerySerializer],
        responses={200: StockAuditCopySerializer(many=True)},
    )
    def differences(self, request: Request, pk: UUID | None = None) -> Response:
        """One list of differences, with the size of all three. A closed audit's stay as closed."""
        audit = self.get_object()
        query = DifferenceQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        copies = self._copies(STOCK_AUDIT_VIEW)
        filters = services.difference_filters(audit)
        paginator = cast(DifferencePagination, self.paginator)
        paginator.counts = {kind: copies.filter(match).count() for kind, match in filters.items()}
        rows = (
            copies.filter(filters[query.validated_data["kind"]])
            .select_related("book_title__book_category", "campus")
            .order_by("accession_no", "id")
        )
        return self.get_paginated_response(
            StockAuditCopySerializer(self.paginate_queryset(rows), many=True).data
        )
