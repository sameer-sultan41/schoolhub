"""Routes for `/stock-items`."""

from __future__ import annotations

from django.urls import path
from rest_framework.parsers import MultiPartParser
from rest_framework.routers import SimpleRouter

from apps.inventory_assets.stock_items.viewset import PurchaseHistoryViewSet, StockItemViewSet

router = SimpleRouter(trailing_slash=False)
router.register("stock-items", StockItemViewSet, basename="stock-items")

urlpatterns = [
    path(
        "stock-items:import",
        StockItemViewSet.as_view(
            {"post": "import_stock_items"},
            parser_classes=[MultiPartParser],
            pagination_class=None,
            filter_backends=[],
        ),
        name="stock-items-import",
    ),
    path(
        "stock-items/<uuid:pk>:correct-opening-cost",
        StockItemViewSet.as_view({"post": "correct_opening_cost"}),
        name="stock-items-correct-opening-cost",
    ),
    path(
        "stock-items/<uuid:pk>/purchase-history",
        PurchaseHistoryViewSet.as_view({"get": "list"}),
        name="stock-items-purchase-history",
    ),
    *router.urls,
]
