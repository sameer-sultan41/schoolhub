"""Routes for `/stock-items`."""

from __future__ import annotations

from rest_framework.routers import SimpleRouter

from apps.inventory_assets.stock_items.viewset import StockItemViewSet

router = SimpleRouter(trailing_slash=False)
router.register("stock-items", StockItemViewSet, basename="stock-items")

urlpatterns = [
    *router.urls,
]
