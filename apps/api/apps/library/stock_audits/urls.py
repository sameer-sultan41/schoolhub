from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.library.stock_audits.pagination import DifferencePagination
from apps.library.stock_audits.viewset import StockAuditViewSet

router = SimpleRouter(trailing_slash=False)
router.register("stock-audits", StockAuditViewSet, basename="stock-audits")

# Colon actions come first: the router's detail pattern also matches a colon.
urlpatterns = [
    path(
        "stock-audits/<uuid:pk>:scan",
        StockAuditViewSet.as_view({"post": "scan"}),
        name="stock-audits-scan",
    ),
    path(
        "stock-audits/<uuid:pk>:close",
        StockAuditViewSet.as_view({"post": "close"}),
        name="stock-audits-close",
    ),
    path(
        "stock-audits/<uuid:pk>/differences",
        StockAuditViewSet.as_view(
            {"get": "differences"}, pagination_class=DifferencePagination, filter_backends=[]
        ),
        name="stock-audits-differences",
    ),
    *router.urls,
]
