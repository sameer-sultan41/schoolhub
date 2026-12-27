from django.apps import AppConfig


class ExaminationsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.examinations"
    label = "examinations"
    verbose_name = "Examinations"

    def ready(self) -> None:
        from apps.examinations.services import unpublished_results
        from apps.school_organization.session_readiness import register_close_check

        # Closing a session asks through the registry; it never imports this app (ADR-0013).
        register_close_check(unpublished_results)
