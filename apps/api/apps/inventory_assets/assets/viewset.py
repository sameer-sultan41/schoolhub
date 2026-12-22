"""Request handling for `/assets`."""

from __future__ import annotations

from contextlib import AbstractContextManager

from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import viewsets
from rest_framework.exceptions import NotFound
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.assets import services
from apps.inventory_assets.assets.filters import AssetFilterSet
from apps.inventory_assets.assets.serializers import AssetSerializer
from apps.inventory_assets.constraints import refuse_duplicate
from apps.inventory_assets.models import Asset
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.files.serializers import AttachmentDownloadSerializer
from core.files.services import get_download_url, servable_file

CREATE_KEY = "inventory.asset.create"
UPDATE_KEY = "inventory.asset.update"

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
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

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
