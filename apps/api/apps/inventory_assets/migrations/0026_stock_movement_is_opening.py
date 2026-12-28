"""Add `stock_movements.is_opening`, and mark the opening balances recorded before it existed."""

from django.db import migrations, models
from django.db.models import F

from core.tenancy.context import TENANT_GUC

OPENING_REASON = "Opening balance"


def mark_opening_balances(apps, schema_editor) -> None:
    """Mark what only creating an item wrote: its first movement, with that reason, by no request.

    `stock_movements` has FORCE ROW LEVEL SECURITY, so each tenant is bound in turn and the
    caller's binding is restored. The table is append-only for `schoolhub_app`, which is also the
    owner in CI, so the one column is granted for this step only.
    """
    from django.db import connection as default_connection

    connection = schema_editor.connection if schema_editor is not None else default_connection
    tenant_model = apps.get_model("tenancy", "Tenant")
    movement_model = apps.get_model("inventory_assets", "StockMovement")
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_setting(%s, true)", [TENANT_GUC])
        previous = cursor.fetchone()[0] or ""
        cursor.execute("GRANT UPDATE (is_opening) ON stock_movements TO CURRENT_USER")
        for tenant_id in tenant_model.objects.values_list("pk", flat=True):
            cursor.execute("SELECT set_config(%s, %s, true)", [TENANT_GUC, str(tenant_id)])
            movement_model._base_manager.filter(
                tenant_id=tenant_id,
                movement_type="adjustment",
                reason=OPENING_REASON,
                reference="",
                request_key="",
                quantity_delta__gt=0,
                balance_after=F("quantity_delta"),
            ).update(is_opening=True)
        cursor.execute("REVOKE UPDATE (is_opening) ON stock_movements FROM CURRENT_USER")
        cursor.execute("SELECT set_config(%s, %s, true)", [TENANT_GUC, previous])


class Migration(migrations.Migration):
    dependencies = [
        ("inventory_assets", "0025_purchase_order_item_copies"),
        ("staff_management", "0005_show_on_website"),
        ("tenancy", "0015_tenantsettings_transport"),
    ]

    operations = [
        migrations.AddField(
            model_name="stockmovement",
            name="is_opening",
            field=models.BooleanField(
                db_default=False,
                default=False,
                help_text="The opening balance, or a correction of its cost.",
            ),
        ),
        migrations.AddConstraint(
            model_name="stockmovement",
            constraint=models.CheckConstraint(
                condition=models.Q(
                    ("is_opening", False), ("movement_type", "adjustment"), _connector="OR"
                ),
                name="stock_movements_opening_type",
            ),
        ),
        # Reversing drops the column, so the data step has nothing to undo.
        migrations.RunPython(mark_opening_balances, migrations.RunPython.noop),
    ]
