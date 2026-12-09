"""Year close: carry unused leave into the next leave year (hr-leave.md §7, decision 8).

For each balance of the ended year, under that staff member's leave lock:

1. the ended year's entitlement is recomputed as of its last day, so a missed accrual tick on
   that day cannot leave a monthly balance short;
2. ``carry = min(max(entitled + carried - used - pending, 0), cap)``, the cap being the
   policy's `carry_forward_max_days`. Pending days are reserved, not carried;
3. the next year's balance is opened (or found) and its `carried_forward_days` is **set** to
   the carry, never added to, so re-running changes nothing and keeps HR's adjustments.

A next-year balance already spent past its entitlement is **flagged, never clamped**: the carry
stays ``min(unused, cap)``, the balance is named in the `hr.year-close` notice, and HR fixes it
with `:adjust`.

**Closed, without a column.** A balance counts as closed when the next year's
`carried_forward_days` equals the carry the rule gives now (a missing next-year balance counts
as 0). The daily sweep (`close_tenant_ended_years`) re-runs close for every ended year with a
balance that is not closed, so a school that failed one night is caught on the next. Close is
idempotent, so a year that ended within `RECHECK_DAYS` is re-run whatever its state: a tick
missed on its last day left the stored entitlement short, and the rule above reads it.

**Late resolution.** `close_year_for_balance` re-runs the same step for one balance, for a
request decided after the year closed (its reserved days are released or used on the old year).
"""

from __future__ import annotations

import datetime
import logging
import uuid
from dataclasses import dataclass, field
from decimal import Decimal

from django.utils import timezone

from apps.attendance.models import LeaveBalance
from apps.hr_leave import notifications
from apps.hr_leave.leave_balances.services import (
    get_or_open_balance,
    lock_balance,
    recompute_entitlement,
)
from apps.hr_leave.leave_year import LeaveYear, next_leave_year
from apps.hr_leave.locks import staff_leave_lock
from apps.staff_management.models import EXITED_EMPLOYMENT_STATUSES, Staff
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_atomic

NO_NEXT_SESSION = "no_next_session"
# The sweep looks back this far for an unclosed year; an older one needs `:year-close` by hand.
CATCH_UP_WINDOW = datetime.timedelta(days=800)
# A year this recent is re-run whether or not it looks closed (see the module docstring).
RECHECK_DAYS = datetime.timedelta(days=35)
# Names listed in a notice before it says "and N more".
NOTICE_NAME_LIMIT = 10

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class OverdrawnBalance:
    balance_id: uuid.UUID
    staff_name: str
    leave_type_name: str
    shortfall: Decimal


@dataclass
class YearCloseResult:
    closed: int = 0
    carried_total: Decimal = Decimal(0)
    deferred_reason: str | None = None
    failed: int = 0
    overdrawn: list[OverdrawnBalance] = field(default_factory=list)

    def as_payload(self) -> dict:
        """The JSON a job stores as its result."""
        return {
            "closed": self.closed,
            "carried_total": str(self.carried_total),
            "deferred_reason": self.deferred_reason,
            "failed": self.failed,
            "overdrawn": [
                {
                    "balance_id": str(row.balance_id),
                    "staff_name": row.staff_name,
                    "leave_type_name": row.leave_type_name,
                    "shortfall": str(row.shortfall),
                }
                for row in self.overdrawn
            ],
        }


def carry_for(balance: LeaveBalance) -> Decimal:
    """What the balance carries forward: unused days (pending reserved), capped by its policy."""
    unused = (
        balance.entitled_days
        + balance.carried_forward_days
        - balance.used_days
        - balance.pending_days
    )
    return min(max(unused, Decimal(0)), balance.leave_policy.carry_forward_max_days)


def _close_balance(
    balance_id: uuid.UUID, *, following: LeaveYear, actor_id: uuid.UUID | None
) -> tuple[Decimal, OverdrawnBalance | None] | None:
    """Close one balance; the caller holds the staff member's lock inside a transaction.

    Returns the carry and the overdrawn flag, or None when there is nothing to close into
    (the balance or person is gone, the person has left, or no policy covers them next year).
    """
    probe = LeaveBalance.objects.alive().filter(pk=balance_id).first()
    if probe is None:
        return None
    staff = Staff.objects.alive().filter(pk=probe.staff_id).first()
    if staff is None or staff.employment_status in EXITED_EMPLOYMENT_STATUSES:
        return None

    old = recompute_entitlement(
        lock_balance(balance_id),
        staff=staff,
        as_of=probe.period_end,
        actor_id=actor_id,
        keep_policy_if_none=True,
    )
    carry = carry_for(old)
    try:
        new = get_or_open_balance(
            staff=staff,
            leave_type=old.leave_type,
            year=following,
            actor_id=actor_id,
            as_of=timezone.localdate(),
        )
    except DomainRuleViolation:
        return None
    if new.carried_forward_days != carry:
        new.carried_forward_days = carry
        new.updated_by = actor_id
        new.save(update_fields=["carried_forward_days", "updated_by", "updated_at"])

    overdrawn = None
    shortfall = new.used_days + new.pending_days - (new.entitled_days + carry)
    if shortfall > 0:
        overdrawn = OverdrawnBalance(
            balance_id=new.pk,
            staff_name=staff.full_name,
            leave_type_name=old.leave_type.name,
            shortfall=shortfall,
        )
    return carry, overdrawn


def close_year(
    *,
    tenant_id: uuid.UUID,
    year: LeaveYear,
    actor_id: uuid.UUID | None,
    routine: bool = False,
) -> YearCloseResult:
    """Close ``year`` for every balance in it, one transaction per staff member.

    ``routine`` is the daily sweep: HR is told only of a deferral or overdrawn balances, and
    only once for each. On demand, HR always gets the outcome. Locks are taken per staff
    member in `staff_id` order; one failure is logged and counted, and the rest still run.
    The caller binds no tenant and opens no transaction.
    """
    with tenant_atomic(tenant_id):
        following = next_leave_year(year)
        targets = list(
            LeaveBalance.objects.alive()
            .filter(period_start=year.start)
            .order_by("staff_id", "pk")
            .values_list("pk", "staff_id")
        )
    result = YearCloseResult()
    if following is None:
        result.deferred_reason = NO_NEXT_SESSION
        _announce(tenant_id, year, result, routine=routine)
        return result

    for balance_id, staff_id in targets:
        try:
            with tenant_atomic(tenant_id):
                staff_leave_lock(staff_id)
                outcome = _close_balance(balance_id, following=following, actor_id=actor_id)
        except Exception:
            logger.exception("year close failed for balance %s in tenant %s", balance_id, tenant_id)
            result.failed += 1
            continue
        if outcome is None:
            continue
        carry, overdrawn = outcome
        result.closed += 1
        result.carried_total += carry
        if overdrawn is not None:
            result.overdrawn.append(overdrawn)
    _announce(tenant_id, year, result, routine=routine)
    return result


def close_year_for_balance(*, balance: LeaveBalance, actor_id: uuid.UUID | None) -> YearCloseResult:
    """Re-run close for one balance's year, for a request decided after the close.

    Runs in the caller's transaction, which already holds the staff member's lock (the lock is
    re-entrant). Flags an overdrawn next year in a notice, as `close_year` does.
    """
    year = LeaveYear(balance.period_start, balance.period_end)
    result = YearCloseResult()
    following = next_leave_year(year)
    if following is None:
        result.deferred_reason = NO_NEXT_SESSION
        return result
    outcome = _close_balance(balance.pk, following=following, actor_id=actor_id)
    if outcome is not None:
        carry, overdrawn = outcome
        result.closed = 1
        result.carried_total = carry
        if overdrawn is not None:
            result.overdrawn.append(overdrawn)
    _announce(balance.tenant_id, year, result, routine=True)
    return result


def close_tenant_ended_years(*, tenant_id: uuid.UUID, today: datetime.date | None = None) -> int:
    """The daily sweep for one school: close every ended year that is not closed yet.

    Returns the number of balances closed. The caller binds no tenant and opens no transaction.
    """
    today = today or timezone.localdate()
    with tenant_atomic(tenant_id):
        years = unclosed_years(today=today)
    return sum(
        close_year(tenant_id=tenant_id, year=year, actor_id=None, routine=True).closed
        for year in years
    )


def unclosed_years(*, today: datetime.date) -> list[LeaveYear]:
    """Ended leave years, oldest first, with a balance that is not closed (see the module doc).

    The caller binds the tenant.
    """
    ended = list(
        LeaveBalance.objects.alive()
        .filter(period_end__lt=today, period_end__gte=today - CATCH_UP_WINDOW)
        .select_related("leave_policy")
    )
    by_year: dict[LeaveYear, list[LeaveBalance]] = {}
    for balance in ended:
        by_year.setdefault(LeaveYear(balance.period_start, balance.period_end), []).append(balance)

    unclosed = []
    for year in sorted(by_year):
        following = next_leave_year(year)
        if following is None or today - year.end <= RECHECK_DAYS:
            unclosed.append(year)
            continue
        carried = {
            (row.staff_id, row.leave_type_id): row.carried_forward_days
            for row in LeaveBalance.objects.alive().filter(period_start=following.start)
        }
        if any(
            carried.get((row.staff_id, row.leave_type_id), Decimal(0)) != carry_for(row)
            for row in by_year[year]
        ):
            unclosed.append(year)
    return unclosed


def _announce(
    tenant_id: uuid.UUID, year: LeaveYear, result: YearCloseResult, *, routine: bool
) -> None:
    """Tell HR staff what close did; a routine run only reports what needs their action."""
    if result.deferred_reason:
        kind = NO_NEXT_SESSION
        outcome = (
            "The next leave year does not exist yet, so nothing was carried forward. "
            "Create the academic session that follows to close this year."
        )
    elif result.overdrawn or result.failed or not routine:
        kind = "closed"
        outcome = _closed_outcome(result)
    else:
        return
    source = uuid.uuid5(
        uuid.NAMESPACE_URL,
        "|".join(
            [str(tenant_id), year.start.isoformat(), kind]
            + sorted(str(row.balance_id) for row in result.overdrawn)
        ),
    )
    with tenant_atomic(tenant_id):
        notifications.notify_year_close(
            tenant_id=tenant_id,
            year_start=year.start.isoformat(),
            year_end=year.end.isoformat(),
            outcome=outcome,
            source_id=source,
            once=routine,
        )


def _closed_outcome(result: YearCloseResult) -> str:
    parts = [f"Closed {result.closed} balance(s); {result.carried_total} day(s) carried forward."]
    if result.failed:
        parts.append(f"{result.failed} could not be closed and will be retried.")
    if result.overdrawn:
        shown = [
            f"{row.staff_name} ({row.leave_type_name}, {row.shortfall} over)"
            for row in result.overdrawn[:NOTICE_NAME_LIMIT]
        ]
        more = len(result.overdrawn) - len(shown)
        tail = f" and {more} more" if more > 0 else ""
        parts.append("Overdrawn in the new year, adjust by hand: " + "; ".join(shown) + tail + ".")
    return " ".join(parts)
