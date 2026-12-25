"""Routes for `/inventory-stock-audits`."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.inventory_assets.stock_audits.viewset import StockAuditItemViewSet, StockAuditViewSet

router = SimpleRouter(trailing_slash=False)
router.register("inventory-stock-audits", StockAuditViewSet, basename="inventory-stock-audits")

urlpatterns = [
    path(
        "inventory-stock-audits/<uuid:pk>:close",
        StockAuditViewSet.as_view({"post": "close"}),
        name="inventory-stock-audits-close",
    ),
    path(
        "inventory-stock-audits/<uuid:pk>:cancel",
        StockAuditViewSet.as_view({"post": "cancel"}),
        name="inventory-stock-audits-cancel",
    ),
    path(
        "inventory-stock-audits/<uuid:pk>/items",
        StockAuditItemViewSet.as_view({"get": "list", "patch": "count"}),
        name="inventory-stock-audits-items",
    ),
    *router.urls,
]
