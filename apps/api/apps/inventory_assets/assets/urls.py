"""Routes for `/assets`."""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.inventory_assets.assets.viewset import AssetViewSet

router = SimpleRouter(trailing_slash=False)
router.register("assets", AssetViewSet, basename="assets")

urlpatterns = [
    path("assets/<uuid:pk>/photo", AssetViewSet.as_view({"get": "photo"}), name="assets-photo"),
    path(
        "assets:bulk-assign",
        # The body is a plain array, so the page schema must not document it.
        AssetViewSet.as_view({"post": "bulk_assign"}, pagination_class=None, filter_backends=[]),
        name="assets-bulk-assign",
    ),
    path("assets/<uuid:pk>:assign", AssetViewSet.as_view({"post": "assign"}), name="assets-assign"),
    path(
        "assets/<uuid:pk>:dispose", AssetViewSet.as_view({"post": "dispose"}), name="assets-dispose"
    ),
    path(
        "assets/<uuid:pk>:recover", AssetViewSet.as_view({"post": "recover"}), name="assets-recover"
    ),
    *router.urls,
]
