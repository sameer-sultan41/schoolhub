"""Request handling for `/asset-categories`."""

from __future__ import annotations

from contextlib import AbstractContextManager

from rest_framework import viewsets

from apps.inventory_assets.asset_categories import services
from apps.inventory_assets.asset_categories.serializers import AssetCategorySerializer
from apps.inventory_assets.constraints import refuse_duplicate
from apps.inventory_assets.models import AssetCategory
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import TenantScopedViewSetMixin


def _refuse_duplicate_name() -> AbstractContextManager[None]:
    return refuse_duplicate(
        "asset_categories_name_unique",
        field="name",
        message="A category with this name already exists at this level.",
    )


class AssetCategoryViewSet(TenantScopedViewSetMixin, viewsets.ModelViewSet):
    """The tree of asset categories, listed flat; `parent_id` links each to its parent."""

    permission_classes = STAFF_PERMISSIONS
    queryset = AssetCategory.objects
    serializer_class = AssetCategorySerializer
    search_fields = ["name"]
    pagination_class = PageNumberPagination
    ordering_fields = ["name", "depreciation_rate", "created_at"]
    ordering = ["name", "id"]
    scope_campus_field = None
    required_feature = FEATURE
    required_permission = "inventory.asset-category.view"
    required_permission_map = {
        "create": "inventory.asset-category.create",
        "update": "inventory.asset-category.update",
        "partial_update": "inventory.asset-category.update",
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def perform_create(self, serializer):
        parent_id = serializer.validated_data.get("parent_id")
        if parent_id is not None:
            services.assert_parent_usable(parent_id)
        with _refuse_duplicate_name():
            super().perform_create(serializer)

    def perform_update(self, serializer):
        # The locked row, so the save and the audit entry start from committed values.
        serializer.instance = services.lock_for_update(
            serializer.instance.pk, serializer.validated_data
        )
        with _refuse_duplicate_name():
            super().perform_update(serializer)
