from django.urls import path

from apps.inventory_assets.settings.viewset import InventorySettingsView

urlpatterns = [
    path("inventory/settings", InventorySettingsView.as_view(), name="inventory-settings"),
]
