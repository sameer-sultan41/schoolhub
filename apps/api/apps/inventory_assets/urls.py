"""Routes for the inventory-assets module: each resource declares its own in its package."""

from django.urls import include, path

urlpatterns = [
    path("", include("apps.inventory_assets.settings.urls")),
    path("", include("apps.inventory_assets.suppliers.urls")),
    path("", include("apps.inventory_assets.asset_categories.urls")),
    path("", include("apps.inventory_assets.assets.urls")),
    path("", include("apps.inventory_assets.asset_assignments.urls")),
    path("", include("apps.inventory_assets.asset_maintenance.urls")),
    path("", include("apps.inventory_assets.my_assets.urls")),
    path("", include("apps.inventory_assets.stock_items.urls")),
    path("", include("apps.inventory_assets.stock_movements.urls")),
    path("", include("apps.inventory_assets.stock_adjustments.urls")),
    path("", include("apps.inventory_assets.stock_requests.urls")),
    path("", include("apps.inventory_assets.stock_audits.urls")),
    path("", include("apps.inventory_assets.purchase_orders.urls")),
    path("", include("apps.inventory_assets.purchase_invoices.urls")),
    path("", include("apps.inventory_assets.reports.urls")),
    path("", include("apps.inventory_assets.insights.urls")),
]
