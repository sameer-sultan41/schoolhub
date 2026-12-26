"""Narrow every student and guardian role assignment from `all` to `own`.

Portal invites created the assignment without a scope, so it took the column default, `all`,
and the account could read the whole school's records through the API.
"""

from django.db import migrations


def narrow_portal_assignments(apps, schema_editor) -> None:
    # `user_roles` carries no RLS policy, so one statement reaches every school.
    user_role = apps.get_model("rbac", "UserRole")
    user_role._base_manager.filter(role__is_restricted_principal=True, scope="all").update(
        scope="own", scope_ref=None
    )


class Migration(migrations.Migration):
    dependencies = [("rbac", "0006_mfa_lockout")]

    # Not undone on reverse: widening the accounts again would reopen the leak.
    operations = [migrations.RunPython(narrow_portal_assignments, migrations.RunPython.noop)]
