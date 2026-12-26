from django.apps import AppConfig


class AcademicsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.academics"
    label = "academics"
    verbose_name = "Academics"

    def ready(self) -> None:
        from apps.academics.clearance import staff_clearance
        from apps.academics.promotions.readiness import unfinished_promotions
        from apps.school_organization.session_readiness import register_close_check
        from apps.staff_management import exit_hooks

        # Closing a session and exiting a staff member ask through their registries; neither
        # module imports this app (ADR-0013).
        register_close_check(unfinished_promotions)
        exit_hooks.register_clearance_check(staff_clearance)
