"""Routes for `/my-assets`."""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.inventory_assets.my_assets.viewset import MyAssetViewSet

router = SimpleRouter(trailing_slash=False)
router.register("my-assets", MyAssetViewSet, basename="my-asset")

urlpatterns = [
    path(
        "my-assets/<uuid:asset_id>:report-fault",
        MyAssetViewSet.as_view({"post": "report_fault"}),
        name="my-asset-report-fault",
    ),
    *router.urls,
]
