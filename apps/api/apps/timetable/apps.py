from django.apps import AppConfig


class TimetableConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.timetable"
    label = "timetable"
    verbose_name = "Timetable"

    def ready(self) -> None:
        from apps.staff_management import exit_hooks
        from apps.timetable.clearance import staff_clearance

        # Staff management asks through the registry; it never imports this app (ADR-0013).
        exit_hooks.register_clearance_check(staff_clearance)
