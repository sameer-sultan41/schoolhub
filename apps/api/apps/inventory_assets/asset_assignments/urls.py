"""Routes for `/asset-assignments`."""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.inventory_assets.asset_assignments.viewset import AssetAssignmentViewSet

router = SimpleRouter(trailing_slash=False)
router.register("asset-assignments", AssetAssignmentViewSet, basename="asset-assignments")

urlpatterns = [
    path(
        "asset-assignments/<uuid:pk>:return",
        AssetAssignmentViewSet.as_view({"post": "return_"}),
        name="asset-assignments-return",
    ),
    *router.urls,
]
