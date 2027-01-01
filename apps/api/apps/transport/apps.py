from django.apps import AppConfig


class TransportConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.transport"
    label = "transport"
    verbose_name = "Transport"

    def ready(self) -> None:
        from apps.fees_finance.charge_sources import SourceNotes, register_charge_source
        from apps.student_management import exit_hooks
        from apps.transport.assignments.exit import end_on_exit
        from apps.transport.charges import (
            SOURCE_MODULE,
            billing_notes,
            bills_riders,
            raise_transport_charges,
        )

        # Student-management asks through its registry and never imports this app (ADR-0013).
        # No clearance check: a rider owes nothing back, and unpaid fees are finance's blocker.
        exit_hooks.register_exit_handler(end_on_exit)
        # Finance asks for riders' charges on every invoice run, and for what it should warn about
        # (ADR-0052).
        register_charge_source(
            raise_transport_charges,
            applies=bills_riders,
            notes=SourceNotes(SOURCE_MODULE, billing_notes),
        )
