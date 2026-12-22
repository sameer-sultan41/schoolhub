from django.apps import AppConfig


class LibraryConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.library"
    label = "library"
    verbose_name = "Library"

    def ready(self) -> None:
        from apps.library.clearance import staff_clearance, student_clearance
        from apps.library.members.services import (
            suspend_member_for_student,
            suspend_member_for_user,
        )
        from apps.staff_management import exit_hooks as staff_exit
        from apps.student_management import exit_hooks as student_exit

        # People's modules ask through the registries; they never import this app (ADR-0013).
        student_exit.register_clearance_check(student_clearance)
        student_exit.register_exit_handler(suspend_member_for_student)
        staff_exit.register_clearance_check(staff_clearance)
        staff_exit.register_exit_handler(suspend_member_for_user)
