"""Request handling for `/stock-requests` and `/stock-catalog`."""

from __future__ import annotations

from collections.abc import Callable

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.idempotency import IDEMPOTENCY_KEY, request_key
from apps.inventory_assets.models import StockItem, StockItemStatus, StockRequest
from apps.inventory_assets.stock_requests import services
from apps.inventory_assets.stock_requests.filters import (
    StockCatalogFilterSet,
    StockRequestFilterSet,
)
from apps.inventory_assets.stock_requests.serializers import (
    StockCatalogCampusSerializer,
    StockCatalogItemSerializer,
    StockRequestCreateSerializer,
    StockRequestIssueSerializer,
    StockRequestRejectSerializer,
    StockRequestSerializer,
)
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from apps.school_organization.models import Campus
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.permissions import (
    AnyOf,
    own_or_wider_scope,
    route_permission,
    scope_queryset,
)


class StockCatalogViewSet(TenantScopedViewSetMixin, mixins.ListModelMixin, viewsets.GenericViewSet):
    """The stock items a staff member can request."""

    permission_classes = STAFF_PERMISSIONS
    queryset = StockItem.objects
    serializer_class = StockCatalogItemSerializer
    filterset_class = StockCatalogFilterSet
    # Not the SKU: a search must not reveal what the response leaves out.
    search_fields = ["name"]
    pagination_class = PageNumberPagination
    ordering_fields = ["name"]
    ordering = ["name", "id"]
    required_feature = FEATURE
    required_permission = services.VIEW_KEY
    http_method_names = ["get", "head", "options"]

    def get_queryset(self):
        """The mixin's scope replaced: everyone reaches their own staff campus as well."""
        campuses = services.request_campuses(self.request.user, permission=services.VIEW_KEY)
        return StockItem.objects.alive().filter(
            status=StockItemStatus.ACTIVE,
            campus_id__in=campuses.filter(is_active=True).values("pk"),
        )


class StockCatalogCampusViewSet(
    TenantScopedViewSetMixin, mixins.ListModelMixin, viewsets.GenericViewSet
):
    """The active campuses the caller can request stock at, by name."""

    permission_classes = STAFF_PERMISSIONS
    queryset = Campus.objects
    serializer_class = StockCatalogCampusSerializer
    # Unpaginated: a school has a handful of campuses, and the form's select needs them all.
    pagination_class = None
    ordering_fields = ["name"]
    ordering = ["name", "id"]
    scope_campus_field = "id"
    required_feature = FEATURE
    required_permission = services.VIEW_KEY
    http_method_names = ["get", "head", "options"]

    def get_queryset(self):
        """The mixin's scope replaced: the create key's campuses, as `submit_request` accepts."""
        campuses = services.request_campuses(self.request.user, permission=services.CREATE_KEY)
        return campuses.filter(is_active=True)


class StockRequestViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """Requests for consumables: staff read their own, the store and approvers a campus's."""

    permission_classes = STAFF_PERMISSIONS
    queryset = StockRequest.objects
    serializer_class = StockRequestSerializer
    filterset_class = StockRequestFilterSet
    pagination_class = PageNumberPagination
    ordering_fields = ["created_at", "needed_by"]
    ordering = ["-created_at", "id"]
    scope_campus_field = "campus_id"
    required_feature = FEATURE
    required_permission = services.VIEW_KEY
    required_permission_map = {
        "create": services.CREATE_KEY,
        "approve": services.APPROVE_KEY,
        "reject": services.APPROVE_KEY,
        "issue": services.FULFIL_KEY,
        "cancel": services.CREATE_KEY,
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        """The mixin's scope replaced: the view key alone shows nobody else's requests."""
        user = self.request.user
        rows = (
            StockRequest.objects.alive()
            .select_related("requested_by_staff", "campus")
            .prefetch_related(services.request_lines())
        )
        own = services.own_requests(user)
        if self.action == "cancel":
            return rows.filter(own)
        if self.action in ("approve", "reject", "issue"):
            key = route_permission(self.request, self)
            return scope_queryset(rows, user, permission=key, **self.scope_kwargs())
        wider = AnyOf(services.FULFIL_KEY, services.APPROVE_KEY)
        return own_or_wider_scope(rows, user, own=own, wider=wider, **self.scope_kwargs())

    @extend_schema(
        summary="Request stock",
        request=StockRequestCreateSerializer,
        responses={
            201: StockRequestSerializer,
            422: OpenApiResponse(
                description=(
                    "The caller has no staff record, or a campus or item that cannot be used."
                )
            ),
        },
    )
    def create(self, request: Request) -> Response:
        """`POST /stock-requests` — for the caller's own staff record; reserves no stock."""
        serializer = StockRequestCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        fields = serializer.validated_data
        lines = [services.Line(**line) for line in fields.pop("items")]
        stock_request = services.submit_request(user=request.user, lines=lines, **fields)
        data = self.get_serializer(stock_request).data
        record_audit(request, "create", stock_request, after=data)
        return ActionResponse.ok(
            data, message="Stock request submitted.", status=status.HTTP_201_CREATED
        )

    @extend_schema(
        summary="Approve a stock request",
        request=None,
        responses={
            200: StockRequestSerializer,
            422: OpenApiResponse(description="Not waiting for a decision, or the caller's own."),
        },
    )
    def approve(self, request: Request, pk: str | None = None) -> Response:
        """`POST /stock-requests/{id}:approve` — lets the store issue it."""
        return self._change(
            "approve",
            "Stock request approved.",
            lambda row: services.approve_request(row, actor_id=request.user.pk),
        )

    @extend_schema(
        summary="Reject a stock request",
        request=StockRequestRejectSerializer,
        responses={
            200: StockRequestSerializer,
            422: OpenApiResponse(description="Not waiting for a decision, or the caller's own."),
        },
    )
    def reject(self, request: Request, pk: str | None = None) -> Response:
        """`POST /stock-requests/{id}:reject` — closes it with a reason."""

        def change(row: StockRequest) -> StockRequest:
            serializer = StockRequestRejectSerializer(data=request.data)
            serializer.is_valid(raise_exception=True)
            note = serializer.validated_data["decision_note"]
            return services.reject_request(row, actor_id=request.user.pk, note=note)

        return self._change("reject", "Stock request rejected.", change)

    @extend_schema(
        summary="Cancel your own stock request",
        request=None,
        responses={
            200: StockRequestSerializer,
            422: OpenApiResponse(description="Already issued in part, or closed."),
        },
    )
    def cancel(self, request: Request, pk: str | None = None) -> Response:
        """`POST /stock-requests/{id}:cancel` — by the requester, before the first issue."""
        return self._change(
            "cancel",
            "Stock request canceled.",
            lambda row: services.cancel_request(row, actor_id=request.user.pk),
        )

    @extend_schema(
        summary="Issue items of a stock request",
        parameters=[IDEMPOTENCY_KEY],
        request=StockRequestIssueSerializer,
        responses={
            200: StockRequestSerializer,
            409: OpenApiResponse(description="The request changed since the user opened it."),
            422: OpenApiResponse(
                description=(
                    "Not ready to issue, more than remains or is in stock, or a key already "
                    "used for another issue."
                )
            ),
        },
    )
    def issue(self, request: Request, pk: str | None = None) -> Response:
        """`POST /stock-requests/{id}:issue` — hands over every listed line, or none."""
        row = services.lock_request_to_issue(self.get_queryset(), self.kwargs["pk"])
        key = request_key(request)
        serializer = StockRequestIssueSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        lines = [services.Line(**line) for line in serializer.validated_data["items"]]
        before = self.get_serializer(row).data
        movements = services.issue_request(
            row,
            lines=lines,
            seen=serializer.validated_data["updated_at"],
            actor_id=request.user.pk,
            request_key=key,
        )
        data = self.get_serializer(row).data
        if movements:
            movement_ids = [str(movement.pk) for movement in movements]
            after = data | {"movement_ids": movement_ids}
            record_audit(request, "issue", row, before=before, after=after)
        return ActionResponse.ok(data, message="Stock issued.")

    def _change(
        self, action: str, message: str, change: Callable[[StockRequest], StockRequest]
    ) -> Response:
        row = services.lock_request(self.get_queryset(), self.kwargs["pk"])
        before = self.get_serializer(row).data
        after = self.get_serializer(change(row)).data
        record_audit(self.request, action, row, before=before, after=after)
        return ActionResponse.ok(after, message=message)
