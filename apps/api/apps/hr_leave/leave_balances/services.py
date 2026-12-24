"""Leave balances: open, recompute, adjust (hr-leave.md §7, decisions 6 and 7).

One balance per staff member, leave type and leave year. `leave_policy` is the policy
governing it now, so a policy-version change or a transfer re-points the row and recomputes
`entitled_days` on it: usage (`used_days`, `pending_days`) carries over and the entitlement is
never doubled. Every function here runs inside the caller's transaction, after
`staff_leave_lock(staff_id)`; the row itself is locked with `select_for_update`.
"""

from __future__ import annotations

import datetime
import logging
import uuid
from decimal import Decimal

from django.db import transaction
from django.db.models import F
from django.utils import timezone

from apps.attendance.models import LeaveAppliesTo, LeaveBalance, LeavePolicy, LeaveType
from apps.hr_leave.leave_balances.accrual import STEP, accrued_days
from apps.hr_leave.leave_policies.services import resolve_policy
from apps.hr_leave.leave_year import LeaveYear, leave_year_for
from apps.hr_leave.locks import staff_leave_lock
from apps.staff_management.models import EXITED_EMPLOYMENT_STATUSES, Staff
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_atomic
from core.tenancy.dates import local_date_for

# The widest signed adjustment that still fits NUMERIC(5,1) once the accrued days are added.
MAX_ADJUSTMENT_DAYS = Decimal("999.9")

logger = logging.getLogger(__name__)


def lock_balance(balance_id: uuid.UUID) -> LeaveBalance:
    """The balance row, locked. `of=("self",)` keeps the joined `leave_types` row unlocked:
    it is school-wide, and locking it would serialise every staff member's balance."""
    return (
        LeaveBalance.objects.select_for_update(of=("self",))
        .select_related("leave_type")
        .get(pk=balance_id)
    )


def available_days(balance: LeaveBalance) -> Decimal:
    """What the person may still book: entitlement and carry, less used and held days."""
    return (
        balance.entitled_days
        + balance.carried_forward_days
        - balance.used_days
        - balance.pending_days
    )


def accrual_date(year: LeaveYear, today: datetime.date) -> datetime.date:
    """The day a year's entitlement is computed for: today, held inside the year.

    A year that has not started accrues as of its first day; one that has ended, as of its
    last, so the policy and the months counted are those of the year itself.
    """
    return min(max(today, year.start), year.end)


def recompute_entitlement(
    balance: LeaveBalance,
    *,
    staff: Staff,
    as_of: datetime.date,
    actor_id: uuid.UUID | None,
    keep_policy_if_none: bool = False,
    policy: LeavePolicy | None = None,
) -> LeaveBalance:
    """Re-point `leave_policy` to the policy governing at ``as_of`` and set `entitled_days`.

    The caller holds the staff member's lock and has the row locked, so `adjustment_days`
    read here is the committed value. ``keep_policy_if_none`` keeps the current policy when
    none governs any more (an adjustment must not fail because a policy was end-dated).
    ``policy`` is the one already resolved for ``as_of``, to skip resolving it again.
    """
    year = LeaveYear(balance.period_start, balance.period_end)
    if policy is None:
        try:
            policy = resolve_policy(staff=staff, leave_type=balance.leave_type, on=as_of)
        except DomainRuleViolation:
            if not keep_policy_if_none:
                raise
            policy = balance.leave_policy
    entitled = (
        accrued_days(policy=policy, staff=staff, year=year, as_of=as_of) + balance.adjustment_days
    )
    if balance.leave_policy_id != policy.pk or balance.entitled_days != entitled:
        balance.leave_policy = policy
        balance.entitled_days = entitled
        balance.updated_by = actor_id
        balance.save(update_fields=["leave_policy", "entitled_days", "updated_by", "updated_at"])
    return balance


def get_or_open_balance(
    *,
    staff: Staff,
    leave_type: LeaveType,
    year: LeaveYear,
    actor_id: uuid.UUID | None,
    as_of: datetime.date | None = None,
) -> LeaveBalance:
    """The balance for (staff, type, year), opened if absent and recomputed either way.

    Call inside `staff_leave_lock`. Raises `DomainRuleViolation` when no policy covers the
    person for the type (the type has nothing to open a balance against).
    """
    on = accrual_date(year, as_of or local_date_for(staff.tenant_id))
    policy = resolve_policy(staff=staff, leave_type=leave_type, on=on)
    balance, _ = LeaveBalance.objects.alive().get_or_create(
        staff=staff,
        leave_type=leave_type,
        period_start=year.start,
        defaults={
            "tenant_id": staff.tenant_id,
            "leave_policy": policy,
            "period_end": year.end,
            "entitled_days": Decimal(0),
            "created_by": actor_id,
            "updated_by": actor_id,
        },
    )
    locked = lock_balance(balance.pk)
    return recompute_entitlement(locked, staff=staff, as_of=on, actor_id=actor_id, policy=policy)


def adjust_balance(
    *,
    balance: LeaveBalance,
    delta: Decimal,
    reason: str,
    actor,
    today: datetime.date | None = None,
) -> LeaveBalance:
    """Add ``delta`` days (signed) to the balance's manual adjustment, with a reason.

    Refuses HR's own balance. `adjustment_days` is written as an `F()` expression under the
    staff lock and the row lock, then the entitlement is recomputed from it. The caller
    records the audit entry (before and after) and holds the transaction. ``today`` is the
    school's date (`Tenant.local_date`).
    """
    if not reason or not reason.strip():
        raise DomainRuleViolation({"reason": "A reason is required."})
    if delta == 0 or delta % STEP:
        raise DomainRuleViolation({"delta": "Use a non-zero number of whole or half days."})
    staff = balance.staff
    if staff.user_id is not None and staff.user_id == actor.pk:
        raise DomainRuleViolation({"delta": "You cannot adjust your own leave balance."})

    with transaction.atomic():
        staff_leave_lock(staff.pk)
        locked = lock_balance(balance.pk)
        if abs(locked.adjustment_days + delta) > MAX_ADJUSTMENT_DAYS:
            raise DomainRuleViolation(
                {"delta": f"A balance's adjustment cannot exceed {MAX_ADJUSTMENT_DAYS} days."}
            )
        LeaveBalance.objects.filter(pk=locked.pk).update(
            adjustment_days=F("adjustment_days") + delta,
            updated_by=actor.pk,
            updated_at=timezone.now(),
        )
        locked.refresh_from_db()
        as_of = accrual_date(
            LeaveYear(locked.period_start, locked.period_end),
            today or local_date_for(locked.tenant_id),
        )
        return recompute_entitlement(
            locked, staff=staff, as_of=as_of, actor_id=actor.pk, keep_policy_if_none=True
        )


def accrue_tenant_balances(*, tenant_id: uuid.UUID, today: datetime.date | None = None) -> int:
    """Open and recompute this year's balances for every serving staff member of a school.

    One transaction per staff member, each taking that person's leave lock, in `staff_id`
    order; a failure on one is logged and the rest still run, and re-running changes nothing
    (the entitlement is computed, never incremented). A type no policy covers the person for
    is skipped. Returns the number of balances touched. The caller binds no tenant and opens
    no transaction.
    """
    today = today or local_date_for(tenant_id)
    with tenant_atomic(tenant_id):
        try:
            year = leave_year_for(today)
        except DomainRuleViolation:
            # No session covers today: nothing to open until HR creates one.
            return 0
        leave_types = list(
            LeaveType.objects.alive().filter(
                is_active=True, applies_to__in=(LeaveAppliesTo.STAFF, LeaveAppliesTo.BOTH)
            )
        )
        staff_ids = list(
            Staff.objects.alive()
            .exclude(employment_status__in=EXITED_EMPLOYMENT_STATUSES)
            .filter(joining_date__lte=year.end)
            .order_by("pk")
            .values_list("pk", flat=True)
        )

    touched = 0
    for staff_id in staff_ids:
        try:
            with tenant_atomic(tenant_id):
                staff_leave_lock(staff_id)
                staff = Staff.objects.alive().filter(pk=staff_id).first()
                if staff is not None:
                    touched += _accrue_staff(staff, leave_types, year, today)
        except Exception:
            logger.exception("leave accrual failed for staff %s in tenant %s", staff_id, tenant_id)
    return touched


def _accrue_staff(
    staff: Staff, leave_types: list[LeaveType], year: LeaveYear, today: datetime.date
) -> int:
    touched = 0
    for leave_type in leave_types:
        try:
            get_or_open_balance(
                staff=staff, leave_type=leave_type, year=year, actor_id=None, as_of=today
            )
        except DomainRuleViolation:
            continue
        touched += 1
    return touched
