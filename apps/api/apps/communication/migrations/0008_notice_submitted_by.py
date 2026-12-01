"""Add `notices.submitted_by` and compare the approver with it, not `created_by` (L57).

`:submit` re-stamps `submitted_by` on every submit; `created_by` names only the
drafter, so after a return to draft and a resubmit by someone else the old CHECK
let the resubmitter approve their own submission. `created_by` is the only
submitter stamp existing rows carry, so non-draft rows are backfilled from it: a
published row's approver already differs from it, so the new CHECK holds.

Nullable with no database default: a draft has no submitter, and the previous
release's inserts leave it NULL, which the CHECK accepts.
"""

from django.db import migrations, models
from django.db.models import F

from core.tenancy.context import TENANT_GUC


def backfill_submitted_by(apps, schema_editor) -> None:
    """Copy `created_by` into a null `submitted_by` on non-draft rows, one tenant at a time.

    `notices` has FORCE ROW LEVEL SECURITY, so even the table owner sees no rows
    without a tenant bound (examinations 0012 does the same).
    """
    from django.db import connection as default_connection

    connection = schema_editor.connection if schema_editor is not None else default_connection
    tenant_model = apps.get_model("tenancy", "Tenant")
    notice_model = apps.get_model("communication", "Notice")
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_setting(%s, true)", [TENANT_GUC])
        previous = cursor.fetchone()[0] or ""
        for tenant_id in tenant_model.objects.values_list("pk", flat=True):
            cursor.execute("SELECT set_config(%s, %s, true)", [TENANT_GUC, str(tenant_id)])
            notice_model._base_manager.filter(
                tenant_id=tenant_id, submitted_by__isnull=True
            ).exclude(status="draft").update(submitted_by=F("created_by"))
        cursor.execute("SELECT set_config(%s, %s, true)", [TENANT_GUC, previous])


class Migration(migrations.Migration):
    dependencies = [
        ("communication", "0007_rls_and_grants"),
        ("tenancy", "0007_tenantsettings_communication"),
    ]

    operations = [
        migrations.AddField(
            model_name="notice",
            name="submitted_by",
            field=models.UUIDField(
                blank=True, help_text="users(id); who last sent it for approval.", null=True
            ),
        ),
        migrations.AlterField(
            model_name="notice",
            name="approved_by",
            field=models.UUIDField(
                blank=True, help_text="users(id); must differ from submitted_by.", null=True
            ),
        ),
        migrations.RemoveConstraint(
            model_name="notice",
            name="notices_approver_not_drafter",
        ),
        # Added before the backfill: every row has a NULL `submitted_by` here, so it
        # validates, and the backfill's UPDATE is then checked row by row.
        migrations.AddConstraint(
            model_name="notice",
            constraint=models.CheckConstraint(
                condition=models.Q(
                    ("approved_by__isnull", True),
                    models.Q(("approved_by", models.F("submitted_by")), _negated=True),
                    _connector="OR",
                ),
                name="notices_approver_not_submitter",
            ),
        ),
        # Reversing drops the column, so the data step has nothing to undo.
        migrations.RunPython(backfill_submitted_by, migrations.RunPython.noop),
    ]
