from django.apps import AppConfig


class HrLeaveConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.hr_leave"
    label = "hr_leave"
    verbose_name = "HR & Leave"

    def ready(self) -> None:
        from apps.hr_leave.features import attendance_disable_refusal
        from core.tenancy.features import register_disable_guard

        # Every hr route needs `module.attendance` as well (the leave tables, the register and
        # the approval engine live there), so the console may not switch it off under HR
        # (ADR-0013: core asks through the guard, it never imports this app).
        register_disable_guard("module.attendance", attendance_disable_refusal)
