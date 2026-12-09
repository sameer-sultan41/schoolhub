"""Columns `hr_leave` needs on the leave tables (hr-leave.md §15, ADR-0041).

No new table, so no new RLS. Four changes:

- `leave_policies.approval_chain`, the staff approval steps (null = the school's default).
- `leave_balances` becomes one row per staff member, **leave type** and year: it gains
  `leave_type` (backfilled from the policy; nothing wrote the table before this) and
  `adjustment_days`, its unique key moves from the policy to the type, and the hold and
  usage counters get CHECKs so a concurrency bug cannot drive them negative.
- `leave_requests.leave_balance`, the row a staff request's hold and usage move against.
- `leave_approvals` carries the step definition (`step_kind`, `assignee_role_id`) and the
  person it resolved to (`assignee_user_id`), plus an index for an approver's queue.

`staff_attendance.source` gains `system`, for the rows approved leave writes.
"""

import django.db.models.deletion
from django.db import migrations, models
from django.db.models import OuterRef, Subquery

from core.tenancy.context import TENANT_GUC


def backfill_balance_leave_type(apps, schema_editor) -> None:
    """Set `leave_balances.leave_type_id` from the balance's policy, one tenant at a time.

    `leave_balances` has FORCE ROW LEVEL SECURITY, so even the table owner sees no rows
    without a tenant bound; each tenant is bound transaction-locally in turn and the
    caller's binding is restored afterwards.
    """
    from django.db import connection as default_connection

    connection = schema_editor.connection if schema_editor is not None else default_connection
    tenant_model = apps.get_model("tenancy", "Tenant")
    balance_model = apps.get_model("attendance", "LeaveBalance")
    policy_model = apps.get_model("attendance", "LeavePolicy")
    policy_type = policy_model._base_manager.filter(pk=OuterRef("leave_policy_id")).values(
        "leave_type_id"
    )[:1]
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_setting(%s, true)", [TENANT_GUC])
        previous = cursor.fetchone()[0] or ""
        for tenant_id in tenant_model.objects.values_list("pk", flat=True):
            cursor.execute("SELECT set_config(%s, %s, true)", [TENANT_GUC, str(tenant_id)])
            balance_model._base_manager.filter(tenant_id=tenant_id, leave_type__isnull=True).update(
                leave_type_id=Subquery(policy_type)
            )
        cursor.execute("SELECT set_config(%s, %s, true)", [TENANT_GUC, previous])
        # The foreign key is deferred, so the rows just written hold pending trigger events and
        # the NOT NULL below would fail with "pending trigger events". Fire them now.
        cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")


class Migration(migrations.Migration):
    dependencies = [
        ("attendance", "0007_rls_policies"),
        ("staff_management", "0005_show_on_website"),
        ("tenancy", "0011_tenantsettings_onboarding"),
    ]

    operations = [
        migrations.AddField(
            model_name="leavepolicy",
            name="approval_chain",
            field=models.JSONField(
                blank=True,
                help_text="1-5 approval steps for staff leave; null = the school's default chain.",
                null=True,
            ),
        ),
        migrations.AddField(
            model_name="leavebalance",
            name="adjustment_days",
            field=models.DecimalField(
                decimal_places=1,
                default=0,
                help_text="HR's manual correction, signed; entitlement is computed plus this.",
                max_digits=5,
            ),
        ),
        # Nullable while the backfill runs, NOT NULL after it.
        migrations.AddField(
            model_name="leavebalance",
            name="leave_type",
            field=models.ForeignKey(
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="balances",
                to="attendance.leavetype",
            ),
        ),
        migrations.RunPython(backfill_balance_leave_type, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="leavebalance",
            name="leave_type",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.PROTECT,
                related_name="balances",
                to="attendance.leavetype",
            ),
        ),
        migrations.RemoveConstraint(model_name="leavebalance", name="leave_balances_unique_cycle"),
        migrations.AddConstraint(
            model_name="leavebalance",
            constraint=models.UniqueConstraint(
                condition=models.Q(("deleted_at__isnull", True)),
                fields=("tenant", "staff", "leave_type", "period_start"),
                name="leave_balances_unique_cycle",
            ),
        ),
        migrations.AddConstraint(
            model_name="leavebalance",
            constraint=models.CheckConstraint(
                condition=models.Q(("pending_days__gte", 0)),
                name="leave_balances_pending_not_negative",
            ),
        ),
        migrations.AddConstraint(
            model_name="leavebalance",
            constraint=models.CheckConstraint(
                condition=models.Q(("used_days__gte", 0)), name="leave_balances_used_not_negative"
            ),
        ),
        migrations.AddField(
            model_name="leaverequest",
            name="leave_balance",
            field=models.ForeignKey(
                blank=True,
                help_text="Staff only: the balance this request's hold and usage move against.",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="requests",
                to="attendance.leavebalance",
            ),
        ),
        migrations.AddField(
            model_name="leaveapproval",
            name="step_kind",
            field=models.CharField(
                blank=True,
                help_text="Staff leave: reports_to, role or any. Null on a student step.",
                max_length=20,
                null=True,
            ),
        ),
        migrations.AddField(
            model_name="leaveapproval",
            name="assignee_role_id",
            field=models.UUIDField(
                blank=True,
                help_text="roles(id) for a `role` step; copied from the chain.",
                null=True,
            ),
        ),
        migrations.AddField(
            model_name="leaveapproval",
            name="assignee_user_id",
            field=models.UUIDField(
                blank=True,
                help_text="users(id); filled when the step becomes current.",
                null=True,
            ),
        ),
        migrations.AddIndex(
            model_name="leaveapproval",
            index=models.Index(
                fields=["tenant", "assignee_user_id", "decision"], name="leave_step_assignee_idx"
            ),
        ),
        migrations.AlterField(
            model_name="staffattendance",
            name="source",
            field=models.CharField(
                choices=[
                    ("manual", "Manual"),
                    ("self", "Self check-in"),
                    ("import", "Import"),
                    ("device", "Device"),
                    ("system", "System"),
                ],
                default="manual",
                max_length=20,
            ),
        ),
    ]
