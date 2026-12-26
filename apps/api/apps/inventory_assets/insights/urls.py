"""Routes for `/inventory/insights`."""

from __future__ import annotations

from django.urls import path

from apps.inventory_assets.insights.views import (
    MaintenanceInsightViewSet,
    ReorderInsightViewSet,
)

urlpatterns = [
    path(
        "inventory/insights/reorder",
        ReorderInsightViewSet.as_view({"get": "list"}),
        name="inventory-insights-reorder",
    ),
    path(
        "inventory/insights/maintenance",
        MaintenanceInsightViewSet.as_view({"get": "list"}),
        name="inventory-insights-maintenance",
    ),
]
