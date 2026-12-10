import uuid

from core.tenancy.context import tenant_atomic
from core.tenancy.features import is_feature_enabled, registry

HR_FEATURE = "module.hr"
ATTENDANCE_FEATURE = "module.attendance"

ATTENDANCE_NEEDED = (
    "HR & Leave is on for this school and runs on attendance's leave tables and register. "
    "Turn HR & Leave off before turning attendance off."
)

registry.register(
    HR_FEATURE,
    "HR & Leave (staff leave types and policies, balances, requests and approvals).",
    default_enabled=False,
)


def attendance_disable_refusal(tenant_id: uuid.UUID) -> str | None:
    """The `module.attendance` disable guard (`core.tenancy.features.register_disable_guard`).

    Core has no hook that runs when a module is turned on, so instead of enabling attendance
    behind HR's back, every hr route needs both flags (`views.HrModulesEnabled`) and the
    console refuses to switch attendance off while HR is on.
    """
    # Bound to the target school: RLS hides its override from a read bound to none or another.
    with tenant_atomic(tenant_id):
        hr_on = is_feature_enabled(HR_FEATURE, tenant_id=tenant_id)
    return ATTENDANCE_NEEDED if hr_on else None
