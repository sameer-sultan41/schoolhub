"""Routes for `/stock-adjustments`."""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.inventory_assets.stock_adjustments.viewset import StockAdjustmentViewSet

router = SimpleRouter(trailing_slash=False)
router.register("stock-adjustments", StockAdjustmentViewSet, basename="stock-adjustments")

urlpatterns = [
    path(
        "stock-adjustments/<uuid:pk>:approve",
        StockAdjustmentViewSet.as_view({"post": "approve"}),
        name="stock-adjustments-approve",
    ),
    path(
        "stock-adjustments/<uuid:pk>:reject",
        StockAdjustmentViewSet.as_view({"post": "reject"}),
        name="stock-adjustments-reject",
    ),
    *router.urls,
]
