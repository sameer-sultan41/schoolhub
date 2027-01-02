"""Record on the student that they graduated, for those who did before promotion wrote it.

Graduation used to close the enrollment only, so graduates stayed `active`. Reverting it left
the enrollment closed, so a reverted graduation is told apart by its promotion row.
"""

from django.db import migrations
from django.db.models import Exists, OuterRef, Subquery

from core.tenancy.context import TENANT_GUC


def _for_each_school(apps, schema_editor, step) -> None:
    """Run ``step(tenant_id)`` with each tenant bound in turn: `students` has FORCE RLS."""
    from django.db import connection as default_connection

    connection = schema_editor.connection if schema_editor is not None else default_connection
    tenant_model = apps.get_model("tenancy", "Tenant")
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_setting(%s, true)", [TENANT_GUC])
        previous = cursor.fetchone()[0] or ""
        for tenant_id in tenant_model.objects.values_list("pk", flat=True):
            cursor.execute("SELECT set_config(%s, %s, true)", [TENANT_GUC, str(tenant_id)])
            step(tenant_id)
        cursor.execute("SELECT set_config(%s, %s, true)", [TENANT_GUC, previous])


def mark_graduates(apps, schema_editor) -> None:
    """An active student who graduated from their latest enrollment and has none active."""
    student_model = apps.get_model("student_management", "Student")
    enrollment_model = apps.get_model("student_management", "StudentEnrollment")
    enrollments = enrollment_model._base_manager.filter(
        student_id=OuterRef("pk"), deleted_at__isnull=True
    )
    promotion_model = apps.get_model("academics", "StudentPromotion")
    latest = enrollments.order_by("-academic_session__start_date", "-enrollment_date", "-pk")

    # `executed_at`: reverting a batch that never ran undid no graduation.
    undone = promotion_model._base_manager.filter(
        from_enrollment_id=OuterRef("latest_id"),
        decision="graduated",
        status="reverted",
        executed_at__isnull=False,
        deleted_at__isnull=True,
    )

    def step(tenant_id) -> None:
        student_model._base_manager.annotate(
            latest_id=Subquery(latest.values("pk")[:1]),
            latest_status=Subquery(latest.values("status")[:1]),
        ).filter(
            ~Exists(undone),
            ~Exists(enrollments.filter(status="active")),
            tenant_id=tenant_id,
            deleted_at__isnull=True,
            status="active",
            latest_status="graduated",
        ).update(status="graduated")

    _for_each_school(apps, schema_editor, step)


def unmark_graduates(apps, schema_editor) -> None:
    """Every graduate back to `active`, the only status a graduate had before this."""
    student_model = apps.get_model("student_management", "Student")

    def step(tenant_id) -> None:
        student_model._base_manager.filter(tenant_id=tenant_id, status="graduated").update(
            status="active"
        )

    _for_each_school(apps, schema_editor, step)


class Migration(migrations.Migration):
    dependencies = [
        ("academics", "0003_promotion_undecided"),
        ("student_management", "0008_user_id_read_only_help_text"),
        ("tenancy", "0001_initial"),
    ]

    operations = [migrations.RunPython(mark_graduates, unmark_graduates)]
