from django.apps import AppConfig


class AcademicsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.academics"
    label = "academics"
    verbose_name = "Academics"

    def ready(self) -> None:
        from apps.academics.promotions.readiness import unfinished_promotions
        from apps.school_organization.session_readiness import register_close_check

        # Closing a session asks through the registry; it never imports this app (ADR-0013).
        register_close_check(unfinished_promotions)
