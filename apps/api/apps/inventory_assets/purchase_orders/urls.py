"""Routes for `/purchase-orders`."""

from __future__ import annotations

from rest_framework.routers import SimpleRouter

from apps.inventory_assets.purchase_orders.viewset import PurchaseOrderViewSet

router = SimpleRouter(trailing_slash=False)
router.register("purchase-orders", PurchaseOrderViewSet, basename="purchase-orders")

urlpatterns = router.urls
