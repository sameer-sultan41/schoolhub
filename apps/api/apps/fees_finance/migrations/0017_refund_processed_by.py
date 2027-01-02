"""Add `refunds.processed_by`, backfilled from `updated_by` on refunds already paid out.

Paying out is the last write a refund gets, so its `updated_by` is who paid it out.
"""

from django.db import migrations, models
from django.db.models import F

from core.tenancy.context import TENANT_GUC

PROCESSED = "processed"


def backfill_processed_by(apps, schema_editor) -> None:
    """Copy `updated_by` into a processed refund's null `processed_by`, one tenant at a time.

    `refunds` has FORCE ROW LEVEL SECURITY, so even the table owner sees no rows without a
    tenant bound; the caller's binding is restored afterwards.
    """
    from django.db import connection as default_connection

    connection = schema_editor.connection if schema_editor is not None else default_connection
    tenant_model = apps.get_model("tenancy", "Tenant")
    refund_model = apps.get_model("fees_finance", "Refund")
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_setting(%s, true)", [TENANT_GUC])
        previous = cursor.fetchone()[0] or ""
        for tenant_id in tenant_model.objects.values_list("pk", flat=True):
            cursor.execute("SELECT set_config(%s, %s, true)", [TENANT_GUC, str(tenant_id)])
            refund_model._base_manager.filter(
                tenant_id=tenant_id, status=PROCESSED, processed_by__isnull=True
            ).update(processed_by=F("updated_by"))
        cursor.execute("SELECT set_config(%s, %s, true)", [TENANT_GUC, previous])


class Migration(migrations.Migration):
    dependencies = [
        ("fees_finance", "0016_student_charges_rls_and_invoice_periods"),
        ("tenancy", "0015_tenantsettings_transport"),
    ]

    operations = [
        migrations.AddField(
            model_name="refund",
            name="processed_by",
            field=models.UUIDField(
                blank=True,
                help_text="users(id) of who paid it out; it counts under them.",
                null=True,
            ),
        ),
        # Reversing drops the column, so the data step has nothing to undo.
        migrations.RunPython(backfill_processed_by, migrations.RunPython.noop),
    ]
