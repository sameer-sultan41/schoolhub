"""Request handling for `/asset-assignments`."""

from __future__ import annotations

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.asset_assignments import services
from apps.inventory_assets.asset_assignments.filters import AssetAssignmentFilterSet
from apps.inventory_assets.asset_assignments.serializers import (
    AssetAssignmentSerializer,
    AssetReturnSerializer,
)
from apps.inventory_assets.models import Asset, AssetAssignment
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit


def _asset_state(asset: Asset) -> dict[str, str]:
    """What a return may change on the asset, with the tag that names it."""
    return {"asset_tag": asset.asset_tag, "condition": asset.condition, "status": asset.status}


class AssetAssignmentViewSet(
    TenantScopedViewSetMixin, mixins.ListModelMixin, viewsets.GenericViewSet
):
    """Who holds, and has held, each asset. `POST /assets/{id}:assign` adds a row."""

    permission_classes = STAFF_PERMISSIONS
    queryset = AssetAssignment.objects
    serializer_class = AssetAssignmentSerializer
    filterset_class = AssetAssignmentFilterSet
    search_fields = ["asset__asset_tag", "asset__name"]
    pagination_class = PageNumberPagination
    ordering_fields = ["assigned_on", "due_back_on", "returned_on", "created_at"]
    ordering = ["-assigned_on", "id"]
    required_feature = FEATURE
    required_permission = "inventory.asset.view"
    required_permission_map = {"return_": "inventory.asset.assign"}
    scope_campus_field = "asset__campus_id"
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("asset", "staff", "room")

    @extend_schema(
        summary="Return an asset",
        request=AssetReturnSerializer,
        responses={
            200: AssetAssignmentSerializer,
            422: OpenApiResponse(description="Already returned, or a date that is not possible."),
        },
    )
    def return_(self, request: Request, pk: str | None = None) -> Response:
        """`POST /asset-assignments/{id}:return` — the item is back, in this condition."""
        assignment = services.lock_assignment(self.get_queryset(), self.kwargs["pk"])
        serializer = AssetReturnSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        before = self.get_serializer(assignment).data
        asset_before = _asset_state(assignment.asset)
        returned = services.return_asset(
            assignment=assignment, actor_id=request.user.pk, **serializer.validated_data
        )
        data = self.get_serializer(returned).data
        record_audit(request, "return", returned, before=before, after=data)
        # The return also overwrites the asset, so the asset's own history shows it.
        asset = returned.asset
        record_audit(request, "return", asset, before=asset_before, after=_asset_state(asset))
        return ActionResponse.ok(data, message="Asset returned.")
