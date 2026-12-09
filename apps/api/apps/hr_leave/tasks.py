"""Background work for hr_leave.

`accrue_leave_balances` is the daily beat sweep: tenant by tenant through `for_each_tenant`
(an unbound query under RLS matches nothing, so the sweep shape is what makes it work), each
tenant committing per staff member. `accrue_leave_balances_task` is the same work for one
school, for a caller that already knows which.
"""

from __future__ import annotations

import uuid

from celery import shared_task

from apps.hr_leave.leave_balances.services import accrue_tenant_balances
from core.tenancy.maintenance import for_each_tenant
from core.tenancy.tasks import TenantAwareTask


@shared_task
def accrue_leave_balances() -> dict[str, int]:
    """Daily: open and recompute the current leave year's balances in every school."""
    return for_each_tenant(
        lambda tenant_id: accrue_tenant_balances(tenant_id=tenant_id),
        job="hr-leave-accrue-balances",
        atomic=False,
    )


@shared_task(base=TenantAwareTask)
def accrue_leave_balances_task(*, tenant_id: str) -> int:
    """One school's accrual, the unit the sweep repeats."""
    return accrue_tenant_balances(tenant_id=uuid.UUID(tenant_id))
