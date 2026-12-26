from django.apps import AppConfig


class TransportConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.transport"
    label = "transport"
    verbose_name = "Transport"

    def ready(self) -> None:
        from apps.student_management import exit_hooks
        from apps.transport.assignments.exit import end_on_exit

        # Student-management asks through its registry and never imports this app (ADR-0013).
        # No clearance check: a rider owes nothing back, and unpaid fees are finance's blocker.
        exit_hooks.register_exit_handler(end_on_exit)
