"""Routes for `/assets`."""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.inventory_assets.assets.viewset import AssetViewSet

router = SimpleRouter(trailing_slash=False)
router.register("assets", AssetViewSet, basename="assets")

urlpatterns = [
    path("assets/<uuid:pk>/photo", AssetViewSet.as_view({"get": "photo"}), name="assets-photo"),
    *router.urls,
]
