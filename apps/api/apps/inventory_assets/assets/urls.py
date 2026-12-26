"""Routes for `/assets`."""

from __future__ import annotations

from django.urls import path
from rest_framework.parsers import MultiPartParser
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
    path(
        "assets:import",
        AssetViewSet.as_view(
            {"post": "import_assets"},
            parser_classes=[MultiPartParser],
            pagination_class=None,
            filter_backends=[],
        ),
        name="assets-import",
    ),
    path(
        "assets:print-labels",
        AssetViewSet.as_view({"post": "print_labels"}, pagination_class=None, filter_backends=[]),
        name="assets-print-labels",
    ),
    path(
        "assets/label-jobs/<uuid:job_id>/file",
        AssetViewSet.as_view({"get": "label_file"}, pagination_class=None, filter_backends=[]),
        name="assets-label-file",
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
