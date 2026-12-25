"""Request handling for `/my-assets`."""

from __future__ import annotations

import uuid

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.asset_maintenance.serializers import AssetMaintenanceSerializer
from apps.inventory_assets.assets.services import asset_state
from apps.inventory_assets.models import AssetAssignment
from apps.inventory_assets.my_assets import services
from apps.inventory_assets.my_assets.serializers import FaultReportSerializer, MyAssetSerializer
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit


class MyAssetViewSet(TenantScopedViewSetMixin, mixins.ListModelMixin, viewsets.GenericViewSet):
    """The school assets the caller holds, one row per active assignment."""

    permission_classes = STAFF_PERMISSIONS
    queryset = AssetAssignment.objects
    serializer_class = MyAssetSerializer
    pagination_class = PageNumberPagination
    ordering_fields = ["assigned_on", "due_back_on"]
    ordering = ["-assigned_on", "id"]
    required_feature = FEATURE
    required_permission = "inventory.custody.view"
    required_permission_map = {"report_fault": "inventory.custody.report-fault"}
    scope_campus_field = None
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        # Not the role scope: `all` would add other people's items, and `assigned`, which
        # teachers have, would hide the caller's own.
        return services.held_by(self.request.user.pk).select_related("asset__asset_category")

    @extend_schema(
        summary="Report a fault on an asset you hold",
        request=FaultReportSerializer,
        responses={
            201: MyAssetSerializer,
            422: OpenApiResponse(description="A fault is already reported or being repaired."),
        },
    )
    def report_fault(self, request: Request, asset_id: uuid.UUID) -> Response:
        """`POST /my-assets/{asset_id}:report-fault` — the asset leaves service at once."""
        asset = services.lock_held(self.get_queryset(), asset_id).asset
        serializer = FaultReportSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        before = asset_state(asset)
        record = services.report_fault(
            asset, reporter_id=request.user.pk, **serializer.validated_data
        )
        record_audit(request, "report_fault", record, after=AssetMaintenanceSerializer(record).data)
        # The asset's own history shows it too.
        record_audit(request, "report_fault", asset, before=before, after=asset_state(asset))
        row = self.get_queryset().get(asset_id=asset_id)
        return ActionResponse.ok(
            self.get_serializer(row).data,
            message="Fault reported.",
            status=status.HTTP_201_CREATED,
        )
