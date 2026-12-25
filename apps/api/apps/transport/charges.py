"""What riders owe on an invoice run: transport's charge source (transport.md §20, ADR-0052)."""

from __future__ import annotations

import datetime
import uuid
from collections import defaultdict
from collections.abc import Collection, Sequence
from dataclasses import dataclass
from decimal import Decimal

from apps.fees_finance.charge_sources import ChargeRun
from apps.fees_finance.invoicing import month_end, month_starts
from apps.fees_finance.models import StudentCharge, StudentChargeStatus
from apps.fees_finance.services import (
    ChargeDraft,
    cancel_pending_charge,
    cancel_pending_charges,
    charges_for_source,
    invoiced_months,
    raise_student_charges,
)
from apps.transport.billing import Ride, month_amounts, new_charge
from apps.transport.features import TRANSPORT_FEATURE
from apps.transport.models import AssignmentStatus, StudentTransportAssignment
from apps.transport.settings.services import (
    PartMonth,
    billing_fee_head_id,
    transport_settings,
)
from core.api.exceptions import DomainRuleViolation
from core.money import ZERO
from core.tenancy.features import is_feature_enabled

SOURCE_MODULE = "transport"
NOT_RIDING = (AssignmentStatus.PENDING, AssignmentStatus.REJECTED)
INVOICED = "This ride has been invoiced. End it instead, or cancel its invoice first."

# One student's charges for one month, by the ride that raised them.
type MonthCharges = dict[uuid.UUID, StudentCharge]


def _ride_charges(ride_ids: Collection[uuid.UUID]) -> list[StudentCharge]:
    return list(charges_for_source(source_module=SOURCE_MODULE, source_references=ride_ids))


def assert_not_invoiced(ride: StudentTransportAssignment) -> None:
    if any(charge.status == StudentChargeStatus.INVOICED for charge in _ride_charges([ride.pk])):
        raise DomainRuleViolation({"non_field": INVOICED})


def cancel_pending_ride_charges(ride: StudentTransportAssignment, *, actor_id: uuid.UUID) -> None:
    """For a ride being removed. A waived charge stays, as the record of what was forgiven."""
    for charge in _ride_charges([ride.pk]):
        if charge.status == StudentChargeStatus.PENDING:
            cancel_pending_charge(charge=charge, actor_id=actor_id)


def _price(ride: StudentTransportAssignment) -> Decimal | None:
    stop_fee = ride.pickup_stop.fee_amount
    return stop_fee if stop_fee is not None else ride.route.default_fee_amount


@dataclass(frozen=True)
class _Month:
    """One month of one student's riding."""

    start: datetime.date
    # Clamped to the session.
    window: tuple[datetime.date, datetime.date]
    rides: Sequence[StudentTransportAssignment]
    charges: MonthCharges
    # When the month was last invoiced; None for a month this run bills.
    invoiced_at: datetime.datetime | None


def _owed(month: _Month, settled: MonthCharges, part_month: PartMonth) -> dict[uuid.UUID, Decimal]:
    """What each ride owes. One already charged counts at the price it was charged."""
    priced = []
    for ride in month.rides:
        charge = settled.get(ride.pk)
        rate = charge.unit_amount if charge is not None else _price(ride)
        if rate is not None:
            priced.append(Ride(ride.pk, ride.start_date, ride.end_date, rate))
    return month_amounts(priced, window=month.window, part_month=part_month)


def _new_amounts(
    month: _Month, part_month: PartMonth
) -> list[tuple[StudentTransportAssignment, Decimal]]:
    """What to charge now for each ride this run may bill, zero included."""
    settled = {
        ride_id: charge
        for ride_id, charge in month.charges.items()
        if charge.status != StudentChargeStatus.PENDING
    }
    owed = _owed(month, settled, part_month)
    charged = sum((charge.amount for charge in settled.values()), ZERO)
    amounts = []
    for ride in month.rides:
        active_since = ride.activated_at or ride.created_at
        # An invoice newer than the ride already had its chance to charge it.
        passed_over = month.invoiced_at is not None and month.invoiced_at >= active_since
        if ride.pk in settled or passed_over:
            continue
        amount = new_charge(
            ride_amount=owed.get(ride.pk, ZERO),
            month_owed=sum(owed.values(), ZERO),
            month_charged=charged,
        )
        charged += amount
        amounts.append((ride, amount))
    return amounts


def _draft(
    run: ChargeRun,
    ride: StudentTransportAssignment,
    month: _Month,
    fee_head_id: uuid.UUID,
    price: Decimal,
    amount: Decimal,
) -> ChargeDraft:
    last = month.window[1]
    return ChargeDraft(
        student_id=ride.student_id,
        academic_session_id=run.session_id,
        fee_head_id=fee_head_id,
        description=f"Transport: {ride.route.name}, {month.start:%B %Y}",
        unit_amount=price,
        amount=amount,
        period_start=month.start,
        period_end=min(ride.end_date or last, last),
        source_module=SOURCE_MODULE,
        source_reference=ride.pk,
    )


def raise_transport_charges(run: ChargeRun) -> list[uuid.UUID]:
    """Raise what the run's riders owe, and return the charges it may bill.

    It covers the run's months, and any earlier month the student was invoiced for before the
    ride became active. No query depends on the number of riders. The run holds the students'
    rows, so no ride changes until it commits.
    """
    if not is_feature_enabled(TRANSPORT_FEATURE, tenant_id=run.tenant_id):
        return []
    config = transport_settings()
    fee_head_id = billing_fee_head_id(config)
    if fee_head_id is None:
        return []
    # Removed rides too: an exit can remove one a term run has already billed.
    assignments = list(
        StudentTransportAssignment.objects.select_for_update(of=("self",), no_key=True)
        .filter(student_id__in=run.student_ids, academic_session_id=run.session_id)
        .select_related("route", "pickup_stop", "academic_session")
        .order_by("pk")
    )
    if not assignments:
        return []

    session = assignments[0].academic_session
    rides_by_student: dict[uuid.UUID, list[StudentTransportAssignment]] = defaultdict(list)
    for ride in sorted(assignments, key=lambda ride: ride.start_date):
        if ride.deleted_at is None and ride.status not in NOT_RIDING:
            rides_by_student[ride.student_id].append(ride)
    charges: dict[tuple[uuid.UUID, datetime.date], MonthCharges] = defaultdict(dict)
    for charge in _ride_charges([ride.pk for ride in assignments]):
        charges[charge.student_id, charge.period_start][charge.source_reference] = charge
    run_months = month_starts(*run.window)
    invoiced_before = invoiced_months(
        student_ids=rides_by_student.keys(), session_id=run.session_id, before=run_months[0]
    )

    drafts: list[ChargeDraft] = []
    no_longer_owed: list[uuid.UUID] = []
    for student_id, rides in rides_by_student.items():
        earlier = invoiced_before.get(student_id, {})
        for start in [*sorted(earlier), *run_months]:
            month = _Month(
                start=start,
                window=(max(start, session.start_date), min(month_end(start), session.end_date)),
                rides=rides,
                charges=charges.get((student_id, start), {}),
                invoiced_at=earlier.get(start),
            )
            for ride, amount in _new_amounts(month, config.part_month):
                price = _price(ride)
                if price is not None and amount > ZERO:
                    drafts.append(_draft(run, ride, month, fee_head_id, price, amount))
                elif ride.pk in month.charges:
                    no_longer_owed.append(month.charges[ride.pk].pk)

    if no_longer_owed:
        cancel_pending_charges(charge_ids=no_longer_owed, actor_id=run.actor_id)
    raised = raise_student_charges(tenant_id=run.tenant_id, drafts=drafts, actor_id=run.actor_id)
    return [charge.pk for charge in raised if charge.status == StudentChargeStatus.PENDING]
