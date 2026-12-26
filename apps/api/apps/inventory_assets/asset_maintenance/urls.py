"""Routes for `/asset-maintenance`."""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.inventory_assets.asset_maintenance.viewset import AssetMaintenanceViewSet

router = SimpleRouter(trailing_slash=False)
router.register("asset-maintenance", AssetMaintenanceViewSet, basename="asset-maintenance")

urlpatterns = [
    path(
        "asset-maintenance/<uuid:pk>:start",
        AssetMaintenanceViewSet.as_view({"post": "start"}),
        name="asset-maintenance-start",
    ),
    path(
        "asset-maintenance/<uuid:pk>:complete",
        AssetMaintenanceViewSet.as_view({"post": "complete"}),
        name="asset-maintenance-complete",
    ),
    path(
        "asset-maintenance/<uuid:pk>:cancel",
        AssetMaintenanceViewSet.as_view({"post": "cancel"}),
        name="asset-maintenance-cancel",
    ),
    path(
        "asset-maintenance/<uuid:pk>:post-expense",
        AssetMaintenanceViewSet.as_view({"post": "post_expense"}),
        name="asset-maintenance-post-expense",
    ),
    *router.urls,
]
