"""Routes for `/suppliers`."""

from __future__ import annotations

from rest_framework.routers import SimpleRouter

from apps.inventory_assets.suppliers.viewset import SupplierViewSet

router = SimpleRouter(trailing_slash=False)
router.register("suppliers", SupplierViewSet, basename="suppliers")

urlpatterns = [
    *router.urls,
]
