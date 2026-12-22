"""Request handling for `/assets`."""

from __future__ import annotations

from contextlib import AbstractContextManager

from django.db.models import Prefetch
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import viewsets
from rest_framework.exceptions import NotFound
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.asset_assignments.serializers import (
    AssetAssignmentSerializer,
    AssetAssignSerializer,
    AssetBulkAssignSerializer,
)
from apps.inventory_assets.asset_assignments.services import assign_asset, assign_assets
from apps.inventory_assets.assets import services
from apps.inventory_assets.assets.disposal import dispose_asset, recover_asset
from apps.inventory_assets.assets.filters import AssetFilterSet
from apps.inventory_assets.assets.serializers import (
    AssetDisposeSerializer,
    AssetRecoverSerializer,
    AssetSerializer,
)
from apps.inventory_assets.constraints import refuse_duplicate
from apps.inventory_assets.models import Asset, AssetAssignment, AssignmentStatus
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.exceptions import DomainRuleViolation
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.files.serializers import AttachmentDownloadSerializer
from core.files.services import get_download_url, servable_file

CREATE_KEY = "inventory.asset.create"
UPDATE_KEY = "inventory.asset.update"
ASSIGN_KEY = "inventory.asset.assign"
DISPOSE_KEY = "inventory.asset.dispose"

TAG_EXISTS = "An asset with this tag already exists."
# The caller typed no tag, so it is not theirs to correct.
ALLOCATED_TAG_TAKEN = "The next tag was just taken by another asset. Try again."


def _refuse_duplicate_tag(message: str = TAG_EXISTS) -> AbstractContextManager[None]:
    return refuse_duplicate("assets_tag_unique", field="asset_tag", message=message)


class AssetViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    """The school's tagged assets. One leaves the register by disposal, never by deletion."""

    permission_classes = STAFF_PERMISSIONS
    queryset = Asset.objects
    serializer_class = AssetSerializer
    filterset_class = AssetFilterSet
    search_fields = ["asset_tag", "name", "serial_no"]
    pagination_class = PageNumberPagination
    ordering_fields = [
        "asset_tag",
        "name",
        "status",
        "purchase_date",
        "warranty_expiry",
        "created_at",
    ]
    ordering = ["asset_tag", "id"]
    required_feature = FEATURE
    required_permission = "inventory.asset.view"
    required_permission_map = {
        "create": CREATE_KEY,
        "update": UPDATE_KEY,
        "partial_update": UPDATE_KEY,
        "assign": ASSIGN_KEY,
        "bulk_assign": ASSIGN_KEY,
        "dispose": DISPOSE_KEY,
        "recover": DISPOSE_KEY,
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        active = AssetAssignment.objects.filter(status=AssignmentStatus.ACTIVE)
        return (
            super()
            .get_queryset()
            .prefetch_related(
                Prefetch(
                    "assignments",
                    queryset=active.select_related("staff", "room"),
                    to_attr="active_assignments",
                )
            )
        )

    def perform_create(self, serializer):
        tenant_id, fields = self.request.tenant.pk, serializer.validated_data
        services.assert_references_usable(
            fields, tenant_id=tenant_id, user=self.request.user, permission=CREATE_KEY, asset=None
        )
        message = TAG_EXISTS
        if not fields.get("asset_tag"):
            (fields["asset_tag"],) = services.allocate_asset_tags(tenant_id=tenant_id, count=1)
            message = ALLOCATED_TAG_TAKEN
        with _refuse_duplicate_tag(message):
            super().perform_create(serializer)

    def perform_update(self, serializer):
        # The locked row, still in the caller's scope: its status decides a campus move.
        asset = get_object_or_404(
            self.get_queryset().select_for_update(no_key=True), pk=serializer.instance.pk
        )
        services.assert_references_usable(
            serializer.validated_data,
            tenant_id=asset.tenant_id,
            user=self.request.user,
            permission=UPDATE_KEY,
            asset=asset,
        )
        serializer.instance = asset
        with _refuse_duplicate_tag():
            super().perform_update(serializer)

    @extend_schema(
        summary="Download an asset's photo",
        request=None,
        responses={
            200: AttachmentDownloadSerializer,
            404: OpenApiResponse(description="No such asset, or it has no photo."),
        },
    )
    def photo(self, request: Request, pk: str | None = None) -> Response:
        """`GET /assets/{id}/photo` — a short-lived link to the asset's photo."""
        file = servable_file(self.get_object().photo_file)
        if file is None:
            raise NotFound("This asset has no photo.")
        return ActionResponse.ok({"download_url": get_download_url(file)})

    @extend_schema(
        summary="Assign an asset to a staff member or a room",
        request=AssetAssignSerializer,
        responses={
            201: AssetAssignmentSerializer,
            422: OpenApiResponse(description="Not in store, or a holder or date is refused."),
        },
    )
    def assign(self, request: Request, pk: str | None = None) -> Response:
        """`POST /assets/{id}:assign` — the holder's custody starts."""
        asset = self.get_object()
        serializer = AssetAssignSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        assignment = assign_asset(
            asset=asset, actor_id=request.user.pk, **serializer.validated_data
        )
        data = AssetAssignmentSerializer(assignment).data
        record_audit(request, "assign", assignment, after=data)
        return ActionResponse.ok(data, message="Asset assigned.", status=201)

    @extend_schema(
        summary="Assign up to 100 assets to one staff member or room",
        request=AssetBulkAssignSerializer,
        responses={
            201: AssetAssignmentSerializer(many=True),
            422: OpenApiResponse(description="One asset is refused, so none was assigned."),
        },
    )
    def bulk_assign(self, request: Request) -> Response:
        """`POST /assets:bulk-assign` — every asset is assigned, or none is."""
        serializer = AssetBulkAssignSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        fields = dict(serializer.validated_data)
        asset_ids = fields.pop("asset_ids")
        assets = list(self.get_queryset().filter(pk__in=asset_ids))
        # An asset out of the caller's reach answers as one that does not exist.
        if len(assets) != len(asset_ids):
            raise DomainRuleViolation({"asset_ids": "Choose existing assets."})
        assignments = assign_assets(assets=assets, actor_id=request.user.pk, **fields)
        data = AssetAssignmentSerializer(assignments, many=True).data
        for assignment, after in zip(assignments, data, strict=True):
            record_audit(request, "assign", assignment, after=after)
        return ActionResponse.ok(data, message=f"Assets assigned: {len(data)}.", status=201)

    @extend_schema(
        summary="Dispose of an asset, or record it as lost",
        request=AssetDisposeSerializer,
        responses={
            200: AssetSerializer,
            422: OpenApiResponse(description="Its status does not allow this outcome."),
        },
    )
    def dispose(self, request: Request, pk: str | None = None) -> Response:
        """`POST /assets/{id}:dispose` — disposal is final; a lost asset can be recovered."""
        asset = self.get_object()
        serializer = AssetDisposeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        before = self.get_serializer(asset).data
        disposed = dispose_asset(asset=asset, actor_id=request.user.pk, **serializer.validated_data)
        data = self.get_serializer(disposed).data
        record_audit(request, "dispose", disposed, before=before, after=data)
        return ActionResponse.ok(data, message=f"Asset recorded as {disposed.status}.")

    @extend_schema(
        summary="Put a lost asset back in store",
        request=AssetRecoverSerializer,
        responses={
            200: AssetSerializer,
            422: OpenApiResponse(description="The asset is not lost."),
        },
    )
    def recover(self, request: Request, pk: str | None = None) -> Response:
        """`POST /assets/{id}:recover` — the audit entry keeps the reason."""
        asset = self.get_object()
        serializer = AssetRecoverSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        before = self.get_serializer(asset).data
        recovered = recover_asset(asset=asset, actor_id=request.user.pk)
        data = self.get_serializer(recovered).data
        after = {**data, "recovery_reason": serializer.validated_data["reason"]}
        record_audit(request, "recover", recovered, before=before, after=after)
        return ActionResponse.ok(data, message="Asset recovered.")
