"""Take two read keys off the shared default roles whose work needs neither (ADR-0074).

The role sync only adds keys, so taking a role out of the registry leaves the grant on its live row.
"""

from django.db import migrations

from core.rbac.cache import evict_rbac_caches

WITHDRAWN = {
    "students.student.view": ("transport_staff", "store_keeper"),
    "exams.result.view": (
        "accountant",
        "finance_staff",
        "hr_staff",
        "reception",
        "admission_staff",
        "librarian",
        "transport_manager",
        "transport_staff",
        "store_keeper",
        "it_admin",
    ),
}


def withdraw_grants(apps, schema_editor) -> None:
    role_permission = apps.get_model("rbac", "RolePermission")
    user_role = apps.get_model("rbac", "UserRole")
    role_ids = set()
    for key, slugs in WITHDRAWN.items():
        # Shared roles only: what a school's own role holds is the school's choice.
        grants = role_permission._base_manager.filter(
            role__tenant__isnull=True,
            role__is_default=True,
            role__slug__in=slugs,
            permission__key=key,
        )
        role_ids.update(grants.values_list("role_id", flat=True))
        grants.delete()
    # Historical models send no signals, so nothing else drops the holders' cached keys.
    holders = user_role._base_manager.filter(role_id__in=role_ids)
    evict_rbac_caches(holders.values_list("user_id", flat=True))


class Migration(migrations.Migration):
    dependencies = [("rbac", "0007_portal_roles_own_scope")]

    # Not undone on reverse: that would open the records again.
    operations = [migrations.RunPython(withdraw_grants, migrations.RunPython.noop)]
