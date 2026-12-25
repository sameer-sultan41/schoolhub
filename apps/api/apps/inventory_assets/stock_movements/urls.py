"""Routes for `/stock-movements`."""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.inventory_assets.stock_movements.viewset import StockMovementViewSet

router = SimpleRouter(trailing_slash=False)
router.register("stock-movements", StockMovementViewSet, basename="stock-movements")

urlpatterns = [
    path(
        "stock-movements:transfer",
        StockMovementViewSet.as_view(
            {"post": "transfer"}, pagination_class=None, filter_backends=[]
        ),
        name="stock-movements-transfer",
    ),
    *router.urls,
]
