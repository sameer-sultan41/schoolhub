"""Routes for `/purchase-orders`."""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.inventory_assets.purchase_orders.viewset import (
    PurchaseOrderViewSet,
    PurchaseReceiptViewSet,
)

router = SimpleRouter(trailing_slash=False)
router.register("purchase-orders", PurchaseOrderViewSet, basename="purchase-orders")

urlpatterns = [
    *(
        path(
            f"purchase-orders/<uuid:pk>:{action}",
            PurchaseOrderViewSet.as_view({"post": action}),
            name=f"purchase-orders-{action}",
        )
        for action in ("submit", "approve", "reject", "order", "receive", "close", "cancel")
    ),
    path(
        "purchase-orders/<uuid:pk>/receipts",
        PurchaseReceiptViewSet.as_view({"get": "list"}),
        name="purchase-orders-receipts",
    ),
    *router.urls,
]
