import uuid

from django.db import connection

from core.ai.features import GATEWAY_FLAG
from core.tenancy.context import TENANT_GUC, tenant_atomic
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
    # `tenant_atomic` leaves its transaction-scoped GUC set after it exits, so the caller's own
    # binding is saved and restored, as migration 0008's backfill does.
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_setting(%s, true)", [TENANT_GUC])
        previous = cursor.fetchone()[0] or ""
        with tenant_atomic(tenant_id):
            hr_on = is_feature_enabled(HR_FEATURE, tenant_id=tenant_id)
        cursor.execute("SELECT set_config(%s, %s, true)", [TENANT_GUC, previous])
    return ATTENDANCE_NEEDED if hr_on else None


# AI-HRL-01 and AI-HRL-02 (`analytics/`): deterministic detectors, no model call (ADR-0044).
# Off until a school opts in; the gateway's `ai.gateway` kill switch sits above both.
ANOMALIES_FEATURE = registry.register(
    "ai.hr-anomalies",
    "Staff leave and lateness anomalies for HR review (AI-HRL-01, statistical, advisory).",
    default_enabled=False,
).key
COVERAGE_RISK_FEATURE = registry.register(
    "ai.hr-coverage-risk",
    "A department coverage warning on a staff leave request for its approvers (AI-HRL-02, "
    "statistical, advisory).",
    default_enabled=False,
).key


def detector_enabled(key: str, *, tenant_id: uuid.UUID) -> bool:
    """Whether an hr AI feature flag is on: its own flag and the AI kill switch.

    The one place this rule lives. The detectors make no model call, but a school that turns
    AI off expects every AI feature off (ai-governance.md §1.7).
    """
    return is_feature_enabled(GATEWAY_FLAG, tenant_id=tenant_id) and is_feature_enabled(
        key, tenant_id=tenant_id
    )


# AI-HRL-03 (`ai.py`): a model-written summary of one §13 report, gated by `ai.gateway` too.
SUMMARY_FEATURE = registry.register(
    "ai.hr-report-summary",
    "A plain-language summary of an HR report for HR staff (AI-HRL-03, AI-generated, advisory).",
    default_enabled=False,
).key
