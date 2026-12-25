"""Routes for `/stock-items`."""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.inventory_assets.stock_items.viewset import PurchaseHistoryViewSet, StockItemViewSet

router = SimpleRouter(trailing_slash=False)
router.register("stock-items", StockItemViewSet, basename="stock-items")

urlpatterns = [
    path(
        "stock-items/<uuid:pk>/purchase-history",
        PurchaseHistoryViewSet.as_view({"get": "list"}),
        name="stock-items-purchase-history",
    ),
    *router.urls,
]
