"""Add `notices.submitted_by` and compare the approver with it, not `created_by` (L57).

`:submit` re-stamps `submitted_by` on every submit; `created_by` names only the
drafter, so after a return to draft and a resubmit by someone else the old CHECK
let the resubmitter approve their own submission.

Backfill of non-draft rows:
- `pending_approval`: the actor of the notice's latest `submit` audit row
  (`audit_logs` has no RLS), so a notice returned and resubmitted before this
  deploy is guarded against its real submitter. A row with no such audit entry
  (submitted outside the API, e.g. a seed) or whose actor was deleted falls back
  to `created_by`.
- `published`/`archived`: `created_by`, the only submitter the old rule knew. Its
  approver already differs from it, so the new CHECK holds. A resubmitter who
  approved their own submission before this deploy is not rewritten; that row is
  history and only the audit log records it.

Nullable with no database default: a draft has no submitter, and the previous
release's inserts leave it NULL, which the CHECK accepts.

Reversible only while no notice has been approved by its drafter: the reverse
re-adds `approved_by <> created_by`, which such a row (drafted by A, resubmitted
by B, approved by A) violates. The reverse refuses with a message naming the
count rather than failing inside the constraint.
"""

from django.db import migrations, models
from django.db.models import F

from core.tenancy.context import TENANT_GUC

NOTICE_RESOURCE_TYPE = "communication.notice"


def _each_tenant(apps, schema_editor):
    """Yield each tenant id with it bound transaction-locally (`notices` has FORCE RLS).

    The caller's binding is restored afterwards, as examinations 0012 does.
    """
    from django.db import connection as default_connection

    connection = schema_editor.connection if schema_editor is not None else default_connection
    tenant_model = apps.get_model("tenancy", "Tenant")
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_setting(%s, true)", [TENANT_GUC])
        previous = cursor.fetchone()[0] or ""
        for tenant_id in tenant_model.objects.values_list("pk", flat=True):
            cursor.execute("SELECT set_config(%s, %s, true)", [TENANT_GUC, str(tenant_id)])
            yield tenant_id
        cursor.execute("SELECT set_config(%s, %s, true)", [TENANT_GUC, previous])


def backfill_submitted_by(apps, schema_editor) -> None:
    notice_model = apps.get_model("communication", "Notice")
    audit_model = apps.get_model("audit", "AuditLog")
    for tenant_id in _each_tenant(apps, schema_editor):
        unstamped = notice_model._base_manager.filter(
            tenant_id=tenant_id, submitted_by__isnull=True
        )
        pending = list(unstamped.filter(status="pending_approval").values_list("pk", "created_by"))
        latest_submitter: dict = {}
        submits = (
            audit_model.objects.filter(
                tenant_id=tenant_id,
                resource_type=NOTICE_RESOURCE_TYPE,
                action="submit",
                resource_id__in=[pk for pk, _ in pending],
                actor_id__isnull=False,
            )
            .order_by("resource_id", "-created_at")
            .values_list("resource_id", "actor_id")
        )
        for resource_id, actor_id in submits:
            latest_submitter.setdefault(resource_id, actor_id)
        for pk, created_by in pending:
            unstamped.filter(pk=pk).update(submitted_by=latest_submitter.get(pk, created_by))
        unstamped.exclude(status="draft").update(submitted_by=F("created_by"))


def refuse_reverse_if_drafter_approved(apps, schema_editor) -> None:
    """The old CHECK cannot return while a drafter approved a notice someone else resubmitted."""
    notice_model = apps.get_model("communication", "Notice")
    blocking = 0
    for tenant_id in _each_tenant(apps, schema_editor):
        blocking += notice_model._base_manager.filter(
            tenant_id=tenant_id, approved_by=F("created_by")
        ).count()
    if blocking:
        raise RuntimeError(
            f"Cannot reverse communication 0008: {blocking} notice(s) were approved by their "
            "drafter after someone else resubmitted them, which the old "
            "notices_approver_not_drafter CHECK forbids. Resolve those rows first."
        )


class Migration(migrations.Migration):
    dependencies = [
        ("audit", "0003_audit_immutable"),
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
        # Last forward, so first in reverse: it refuses before the old CHECK is re-added.
        migrations.RunPython(backfill_submitted_by, refuse_reverse_if_drafter_approved),
    ]
