from django.apps import AppConfig


class InventoryAssetsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.inventory_assets"
    label = "inventory_assets"
    verbose_name = "Inventory and Assets"

    def ready(self) -> None:
        from apps.inventory_assets.clearance import staff_clearance
        from apps.staff_management import exit_hooks

        # Staff management asks through the registry; it never imports this app (ADR-0013).
        exit_hooks.register_clearance_check(staff_clearance)
