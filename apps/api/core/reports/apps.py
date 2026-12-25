from django.apps import AppConfig


class ReportsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "core.reports"
    label = "reports"
    verbose_name = "Report registry"

    def ready(self) -> None:
        from core.reports.registry import load_module_reports

        load_module_reports()
