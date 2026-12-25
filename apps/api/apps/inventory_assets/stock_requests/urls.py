"""Routes for `/stock-requests` and `/stock-catalog`."""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.inventory_assets.stock_requests.viewset import (
    StockCatalogCampusViewSet,
    StockCatalogViewSet,
    StockRequestViewSet,
)

router = SimpleRouter(trailing_slash=False)
router.register(
    "stock-catalog/campuses", StockCatalogCampusViewSet, basename="stock-catalog-campuses"
)
router.register("stock-catalog", StockCatalogViewSet, basename="stock-catalog")
router.register("stock-requests", StockRequestViewSet, basename="stock-requests")

urlpatterns = [
    path(
        "stock-requests/<uuid:pk>:approve",
        StockRequestViewSet.as_view({"post": "approve"}),
        name="stock-requests-approve",
    ),
    path(
        "stock-requests/<uuid:pk>:reject",
        StockRequestViewSet.as_view({"post": "reject"}),
        name="stock-requests-reject",
    ),
    path(
        "stock-requests/<uuid:pk>:issue",
        StockRequestViewSet.as_view({"post": "issue"}),
        name="stock-requests-issue",
    ),
    path(
        "stock-requests/<uuid:pk>:cancel",
        StockRequestViewSet.as_view({"post": "cancel"}),
        name="stock-requests-cancel",
    ),
    *router.urls,
]
