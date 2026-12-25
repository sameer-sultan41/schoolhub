from django.urls import path

from apps.inventory_assets.settings.viewset import ApproverRoleViewSet, InventorySettingsView

urlpatterns = [
    path("inventory/settings", InventorySettingsView.as_view(), name="inventory-settings"),
    path(
        "inventory/approver-roles",
        ApproverRoleViewSet.as_view({"get": "list"}),
        name="inventory-approver-roles",
    ),
]
