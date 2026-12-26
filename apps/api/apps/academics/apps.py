from django.apps import AppConfig


class AcademicsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.academics"
    label = "academics"
    verbose_name = "Academics"

    def ready(self) -> None:
        from apps.academics.clearance import staff_clearance
        from apps.staff_management import exit_hooks

        # Staff management asks through the registry; it never imports this app (ADR-0013).
        exit_hooks.register_clearance_check(staff_clearance)
