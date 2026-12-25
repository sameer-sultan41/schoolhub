"""Routes for `/asset-categories`."""

from __future__ import annotations

from rest_framework.routers import SimpleRouter

from apps.inventory_assets.asset_categories.viewset import AssetCategoryViewSet

router = SimpleRouter(trailing_slash=False)
router.register("asset-categories", AssetCategoryViewSet, basename="asset-categories")

urlpatterns = [
    *router.urls,
]
