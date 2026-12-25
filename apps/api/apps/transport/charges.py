"""What riders owe on an invoice run: transport's charge source (transport.md §20, ADR-0052)."""

from __future__ import annotations

import datetime
import uuid
from collections import defaultdict
from collections.abc import Collection, Mapping, Sequence
from decimal import Decimal

from apps.fees_finance.charge_sources import ChargeRun
from apps.fees_finance.invoicing import month_end, month_starts
from apps.fees_finance.models import StudentCharge, StudentChargeStatus
from apps.fees_finance.services import (
    OPEN_CHARGE_STATUSES,
    ChargeDraft,
    cancel_pending_charge,
    cancel_pending_charges,
    charges_for_source,
    invoiced_months,
    raise_student_charges,
)
from apps.transport.billing import SETTLED, HeldCharge, MonthRide, NewCharge, settle_month
from apps.transport.features import TRANSPORT_FEATURE
from apps.transport.models import AssignmentStatus, StudentTransportAssignment
from apps.transport.settings.services import billing_fee_head_id, transport_settings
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
        if charge.status in OPEN_CHARGE_STATUSES:
            cancel_pending_charge(charge=charge, actor_id=actor_id)


def _price(ride: StudentTransportAssignment) -> Decimal | None:
    stop_fee = ride.pickup_stop.fee_amount
    return stop_fee if stop_fee is not None else ride.route.default_fee_amount


def _as_month_ride(
    ride: StudentTransportAssignment,
    charge: StudentCharge | None,
    last_look: datetime.datetime | None,
) -> MonthRide:
    active_since = ride.activated_at or ride.created_at
    held = None
    if charge is not None:
        held = HeldCharge(charge.status, amount=charge.amount, rate=charge.unit_amount)
    return MonthRide(
        assignment_id=ride.pk,
        start=ride.start_date,
        end=ride.end_date,
        price=_price(ride),
        charge=held,
        passed_over=charge is None and last_look is not None and last_look >= active_since,
    )


def _last_look(
    invoiced: Mapping[datetime.date, datetime.datetime], month: datetime.date
) -> datetime.datetime | None:
    """When a run last looked at an earlier month: at its own invoice, or a later month's.

    Each run settles the invoiced months before its own as well, so a ride with no charge that
    is older than this was passed over, and stays so. None: the month has no invoice.
    """
    if month not in invoiced:
        return None
    return max(at for start, at in invoiced.items() if start >= month)


def _draft(
    run: ChargeRun,
    ride: StudentTransportAssignment,
    start: datetime.date,
    last: datetime.date,
    fee_head_id: uuid.UUID,
    new: NewCharge,
) -> ChargeDraft:
    return ChargeDraft(
        student_id=ride.student_id,
        academic_session_id=run.session_id,
        fee_head_id=fee_head_id,
        description=f"Transport: {ride.route.name}, {start:%B %Y}",
        unit_amount=new.rate,
        amount=new.amount,
        period_start=start,
        period_end=min(ride.end_date or last, last),
        source_module=SOURCE_MODULE,
        source_reference=ride.pk,
        covered=new.amount == ZERO,
    )


def bills_riders(tenant_id: uuid.UUID) -> bool:
    """Whether the school bills riders at all: the module is on and its fee head can be used."""
    return (
        is_feature_enabled(TRANSPORT_FEATURE, tenant_id=tenant_id)
        and billing_fee_head_id(transport_settings()) is not None
    )


def _months_to_bill(
    run_months: Sequence[datetime.date],
    invoiced: Collection[datetime.date],
    starts_on: datetime.date | None,
) -> list[datetime.date]:
    """The run's months and the earlier invoiced ones, none before ``starts_on``."""
    if starts_on is None:
        return list(run_months)
    earlier = sorted(month for month in invoiced if month < run_months[0])
    return [month for month in [*earlier, *run_months] if month >= starts_on]


def raise_transport_charges(run: ChargeRun) -> list[uuid.UUID]:
    """Raise what the run's riders owe, and return the charges it may bill.

    It covers the run's months, and any earlier invoiced month that no run has looked at since
    the ride became active, but never a month before `billing_starts_on`. No query depends on the
    number of riders. The run holds the students' rows, so no ride changes until it commits.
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
    billable = {ride.pk for rides in rides_by_student.values() for ride in rides}
    starts_on = config.billing_starts_on
    charges: dict[tuple[uuid.UUID, datetime.date], MonthCharges] = defaultdict(dict)
    no_longer_owed: list[uuid.UUID] = []
    for charge in _ride_charges([ride.pk for ride in assignments]):
        charges[charge.student_id, charge.period_start][charge.source_reference] = charge
        too_early = starts_on is not None and charge.period_start < starts_on
        removed = charge.source_reference not in billable
        is_pending = charge.status == StudentChargeStatus.PENDING
        if (removed and charge.status in OPEN_CHARGE_STATUSES) or (too_early and is_pending):
            no_longer_owed.append(charge.pk)
    run_months = month_starts(*run.window)
    invoiced_by_student = invoiced_months(
        student_ids=rides_by_student.keys(),
        session_id=run.session_id,
        before=session.end_date + datetime.timedelta(days=1),
    )

    drafts: list[ChargeDraft] = []
    for student_id, rides in rides_by_student.items():
        invoiced = invoiced_by_student.get(student_id, {})
        for start in _months_to_bill(run_months, invoiced, starts_on):
            last_look = _last_look(invoiced, start) if start < run_months[0] else None
            held = charges.get((student_id, start), {})
            last = min(month_end(start), session.end_date)
            new_charges = settle_month(
                [_as_month_ride(ride, held.get(ride.pk), last_look) for ride in rides],
                window=(max(start, session.start_date), last),
                part_month=config.part_month,
                charged_to_removed=sum(
                    (
                        charge.amount
                        for ride_id, charge in held.items()
                        if ride_id not in billable and charge.status in SETTLED
                    ),
                    ZERO,
                ),
            )
            for ride in rides:
                open_charge = held.get(ride.pk)
                if ride.pk in new_charges:
                    new = new_charges[ride.pk]
                    drafts.append(_draft(run, ride, start, last, fee_head_id, new))
                elif open_charge is not None and open_charge.status in OPEN_CHARGE_STATUSES:
                    no_longer_owed.append(open_charge.pk)

    if no_longer_owed:
        cancel_pending_charges(charge_ids=no_longer_owed, actor_id=run.actor_id)
    raised = raise_student_charges(tenant_id=run.tenant_id, drafts=drafts, actor_id=run.actor_id)
    return [charge.pk for charge in raised if charge.status == StudentChargeStatus.PENDING]
