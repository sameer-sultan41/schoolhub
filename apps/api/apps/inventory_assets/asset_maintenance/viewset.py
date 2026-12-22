"""Request handling for `/asset-maintenance`."""

from __future__ import annotations

from collections.abc import Callable

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.asset_maintenance import services
from apps.inventory_assets.asset_maintenance.filters import AssetMaintenanceFilterSet
from apps.inventory_assets.asset_maintenance.serializers import (
    AssetMaintenanceCompleteSerializer,
    AssetMaintenanceSerializer,
)
from apps.inventory_assets.assets.services import asset_state
from apps.inventory_assets.models import Asset, AssetMaintenance
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.permissions import scope_queryset

CREATE_KEY, UPDATE_KEY = "inventory.maintenance.create", "inventory.maintenance.update"


class AssetMaintenanceViewSet(
    TenantScopedViewSetMixin,
    mixins.CreateModelMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    """Repairs and services of tagged assets, from scheduling to the expense in finance."""

    permission_classes = STAFF_PERMISSIONS
    queryset = AssetMaintenance.objects
    serializer_class = AssetMaintenanceSerializer
    filterset_class = AssetMaintenanceFilterSet
    search_fields = ["asset__asset_tag", "asset__name"]
    pagination_class = PageNumberPagination
    ordering_fields = ["scheduled_on", "performed_on", "next_due_on", "created_at"]
    ordering = ["-created_at", "id"]
    required_feature = FEATURE
    required_permission = "inventory.maintenance.view"
    required_permission_map = {
        "create": CREATE_KEY,
        "update": UPDATE_KEY,
        "partial_update": UPDATE_KEY,
        "start": UPDATE_KEY,
        "complete": UPDATE_KEY,
        "cancel": UPDATE_KEY,
        "post_expense": UPDATE_KEY,
    }
    scope_campus_field = "asset__campus_id"
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("asset", "supplier", "expense")

    def perform_create(self, serializer):
        assets = scope_queryset(
            Asset.objects.alive(),
            self.request.user,
            permission=CREATE_KEY,
            campus_field="campus_id",
        )
        services.assert_can_schedule(
            serializer.validated_data, assets=assets, tenant_id=self.request.tenant.id
        )
        super().perform_create(serializer)

    def perform_update(self, serializer):
        record = services.lock_maintenance(self.get_queryset(), serializer.instance.pk)
        services.assert_can_edit(record, serializer.validated_data)
        serializer.instance = record
        super().perform_update(serializer)

    @extend_schema(
        summary="Start maintenance",
        request=None,
        responses={
            200: AssetMaintenanceSerializer,
            422: OpenApiResponse(description="Not scheduled, or the asset is disposed or lost."),
        },
    )
    def start(self, request: Request, pk: str | None = None) -> Response:
        """`POST /asset-maintenance/{id}:start` — the asset goes out of service."""
        return self._act(
            "start",
            "Maintenance started.",
            lambda record: services.start_maintenance(record, actor_id=request.user.pk),
        )

    @extend_schema(
        summary="Complete maintenance",
        request=AssetMaintenanceCompleteSerializer,
        responses={
            200: AssetMaintenanceSerializer,
            422: OpenApiResponse(
                description="Not in progress, an impossible date, or an expense finance refuses."
            ),
        },
    )
    def complete(self, request: Request, pk: str | None = None) -> Response:
        """`POST /asset-maintenance/{id}:complete` — a cost becomes a submitted expense."""

        def change(record: AssetMaintenance) -> AssetMaintenance:
            serializer = AssetMaintenanceCompleteSerializer(data=request.data)
            serializer.is_valid(raise_exception=True)
            return services.complete_maintenance(
                record, changes=serializer.validated_data, actor_id=request.user.pk
            )

        return self._act("complete", "Maintenance completed.", change)

    @extend_schema(
        summary="Cancel maintenance",
        request=None,
        responses={
            200: AssetMaintenanceSerializer,
            422: OpenApiResponse(description="Already completed or canceled."),
        },
    )
    def cancel(self, request: Request, pk: str | None = None) -> Response:
        """`POST /asset-maintenance/{id}:cancel` — before the work is completed."""
        return self._act(
            "cancel",
            "Maintenance canceled.",
            lambda record: services.cancel_maintenance(record, actor_id=request.user.pk),
        )

    @extend_schema(
        summary="Record the cost in finance",
        request=None,
        responses={
            200: AssetMaintenanceSerializer,
            422: OpenApiResponse(
                description="Not completed, no cost, finance is off, or finance refuses it."
            ),
        },
    )
    def post_expense(self, request: Request, pk: str | None = None) -> Response:
        """`POST /asset-maintenance/{id}:post-expense` — safe to repeat."""
        return self._act(
            "post_expense",
            "Expense recorded.",
            lambda record: services.post_expense(record, actor_id=request.user.pk),
        )

    def _act(
        self, action: str, message: str, change: Callable[[AssetMaintenance], AssetMaintenance]
    ) -> Response:
        """Apply ``change`` to the locked record, and audit it and its asset if they changed."""
        record = services.lock_maintenance(self.get_queryset(), self.kwargs["pk"])
        before, asset_before = self.get_serializer(record).data, asset_state(record.asset)
        record = change(record)
        after, asset_after = self.get_serializer(record).data, asset_state(record.asset)
        if after != before:
            record_audit(self.request, action, record, before=before, after=after)
        # The asset's own history shows it too.
        if asset_after != asset_before:
            record_audit(self.request, action, record.asset, before=asset_before, after=asset_after)
        return ActionResponse.ok(after, message=message)
