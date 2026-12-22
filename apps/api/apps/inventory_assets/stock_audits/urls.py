"""Routes for `/stock-audits`."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.inventory_assets.stock_audits.viewset import StockAuditItemViewSet, StockAuditViewSet

router = SimpleRouter(trailing_slash=False)
router.register("stock-audits", StockAuditViewSet, basename="stock-audits")

urlpatterns = [
    path(
        "stock-audits/<uuid:pk>:close",
        StockAuditViewSet.as_view({"post": "close"}),
        name="stock-audits-close",
    ),
    path(
        "stock-audits/<uuid:pk>:cancel",
        StockAuditViewSet.as_view({"post": "cancel"}),
        name="stock-audits-cancel",
    ),
    path(
        "stock-audits/<uuid:pk>/items",
        StockAuditItemViewSet.as_view({"get": "list", "patch": "count"}),
        name="stock-audits-items",
    ),
    *router.urls,
]
