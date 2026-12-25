"""What riders owe on an invoice run: transport's charge source (transport.md §20, ADR-0052)."""

from __future__ import annotations

import datetime
import uuid
from collections import defaultdict
from collections.abc import Collection, Sequence
from dataclasses import dataclass
from decimal import Decimal

from django.db.models import Q, QuerySet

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
from apps.school_organization.models import AcademicSession
from apps.student_management.models import EnrollmentStatus, Student, StudentEnrollment
from apps.transport.billing import Ride, month_amounts, new_charges
from apps.transport.features import TRANSPORT_FEATURE
from apps.transport.models import AssignmentStatus, StudentTransportAssignment
from apps.transport.settings.services import (
    PartMonth,
    billing_fee_head_id,
    transport_settings,
)
from core.api.exceptions import DomainRuleViolation
from core.money import ZERO
from core.tenancy.dates import local_date_for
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


def _passed_over(ride: StudentTransportAssignment, month: _Month) -> bool:
    """Whether an invoice newer than the ride had its chance to charge it, and did not.

    A ride with a charge was not passed over: one released by a cancelled invoice is still due.
    """
    active_since = ride.activated_at or ride.created_at
    return (
        month.invoiced_at is not None
        and month.invoiced_at >= active_since
        and ride.pk not in month.charges
    )


def _owed(
    rides: Sequence[StudentTransportAssignment],
    window: tuple[datetime.date, datetime.date],
    settled: MonthCharges,
    part_month: PartMonth,
) -> dict[uuid.UUID, Decimal]:
    """What each ride owes. One already charged counts at the price it was charged."""
    priced = []
    for ride in rides:
        charge = settled.get(ride.pk)
        rate = charge.unit_amount if charge is not None else _price(ride)
        if rate is not None:
            priced.append(Ride(ride.pk, ride.start_date, ride.end_date, rate))
    return month_amounts(priced, window=window, part_month=part_month)


def _new_amounts(
    month: _Month, part_month: PartMonth
) -> list[tuple[StudentTransportAssignment, Decimal]]:
    """What to charge now for each ride this run may bill, zero included."""
    settled = {
        ride_id: charge
        for ride_id, charge in month.charges.items()
        if charge.status != StudentChargeStatus.PENDING
    }
    # A ride an earlier invoice passed over owes nothing, so no other ride is charged for it.
    rides = [ride for ride in month.rides if not _passed_over(ride, month)]
    owed = _owed(rides, month.window, settled, part_month)
    open_rides = [ride for ride in rides if ride.pk not in settled]
    amounts = new_charges(
        owed=owed,
        unsettled=[ride.pk for ride in open_rides if owed.get(ride.pk, ZERO) > ZERO],
        charged=sum((charge.amount for charge in settled.values()), ZERO),
    )
    return [(ride, amounts.get(ride.pk, ZERO)) for ride in open_rides]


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


def bills_riders(tenant_id: uuid.UUID) -> bool:
    """Whether the school bills riders at all: the module is on and its fee head can be used."""
    return (
        is_feature_enabled(TRANSPORT_FEATURE, tenant_id=tenant_id)
        and billing_fee_head_id(transport_settings()) is not None
    )


def _months_to_bill(
    run_months: Sequence[datetime.date],
    earlier: Collection[datetime.date],
    starts_on: datetime.date | None,
) -> list[datetime.date]:
    """The run's months and the earlier ones it may catch up, none before ``starts_on``."""
    if starts_on is None:
        return list(run_months)
    return [month for month in [*sorted(earlier), *run_months] if month >= starts_on]


def raise_transport_charges(run: ChargeRun) -> list[uuid.UUID]:
    """Raise what the run's riders owe, and return the charges it may bill.

    It covers the run's months, and any earlier month the student was invoiced for before the
    ride became active, but never a month before `billing_starts_on`. No query depends on the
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
        if charge.status == StudentChargeStatus.PENDING and (removed or too_early):
            no_longer_owed.append(charge.pk)
    run_months = month_starts(*run.window)
    invoiced_before = invoiced_months(
        student_ids=rides_by_student.keys(), session_id=run.session_id, before=run_months[0]
    )

    drafts: list[ChargeDraft] = []
    for student_id, rides in rides_by_student.items():
        earlier = invoiced_before.get(student_id, {})
        for start in _months_to_bill(run_months, earlier, starts_on):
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


@dataclass(frozen=True)
class MonthBalance:
    """One student's riding in one month of a session, against what was charged for it."""

    student: Student
    session: AcademicSession
    month: datetime.date
    routes: Sequence[str]
    owed: Decimal
    invoiced: Decimal
    waived: Decimal
    # A ride has no price, or had none when the month was invoiced.
    unpriced: bool
    # No later invoice run would pick up what is unbilled.
    needs_bill_now: bool

    @property
    def unbilled(self) -> Decimal:
        return max(self.owed - self.invoiced - self.waived, ZERO)

    @property
    def over_billed(self) -> Decimal:
        return max(self.invoiced - self.owed, ZERO)


def _charged(charges: MonthCharges, status: StudentChargeStatus) -> Decimal:
    return sum((charge.amount for charge in charges.values() if charge.status == status), ZERO)


def _rides_or_charged(
    students: QuerySet[Student], first: datetime.date, last: datetime.date
) -> list[StudentTransportAssignment]:
    """The rides under way between two dates, and any other ride charged for those months."""
    charged = (
        StudentCharge.objects.alive()
        .filter(source_module=SOURCE_MODULE, period_start__range=(first, last))
        .exclude(status=StudentChargeStatus.CANCELED)
    )
    riding = (
        Q(deleted_at__isnull=True, start_date__lte=last, academic_session__end_date__gte=first)
        & (Q(end_date__isnull=True) | Q(end_date__gte=first))
        & ~Q(status__in=NOT_RIDING)
    )
    return list(
        StudentTransportAssignment.objects.filter(student__in=students)
        .filter(riding | Q(pk__in=charged.values("source_reference")))
        .select_related("student", "route", "pickup_stop", "academic_session")
        .order_by("start_date", "pk")
    )


def month_balances(
    *, students: QuerySet[Student], months: Sequence[datetime.date]
) -> list[MonthBalance]:
    """What consecutive ``months`` of riding come to and what was charged, by the rules of a run.

    Reads only. Queries grow with the sessions the months touch, never with the riders.
    """
    first, last = months[0], month_end(months[-1])
    rides = _rides_or_charged(students, first, last)
    if not rides:
        return []
    config = transport_settings()
    starts_on = config.billing_starts_on
    today = local_date_for(rides[0].tenant_id)

    charges: dict[tuple[uuid.UUID, uuid.UUID, datetime.date], MonthCharges] = defaultdict(dict)
    session_of = {ride.pk: ride.academic_session_id for ride in rides}
    for charge in _ride_charges(session_of):
        key = (charge.student_id, session_of[charge.source_reference], charge.period_start)
        charges[key][charge.source_reference] = charge

    groups: dict[tuple[uuid.UUID, uuid.UUID], list[StudentTransportAssignment]] = defaultdict(list)
    for ride in rides:
        groups[ride.student_id, ride.academic_session_id].append(ride)
    sessions = {ride.academic_session_id: ride.academic_session for ride in rides}
    invoiced_by_session = {
        session.pk: invoiced_months(
            student_ids={
                student_id for student_id, session_id in groups if session_id == session.pk
            },
            session_id=session.pk,
            before=session.end_date + datetime.timedelta(days=1),
        )
        for session in sessions.values()
    }
    enrolled = set(
        StudentEnrollment.objects.alive()
        .filter(
            status=EnrollmentStatus.ACTIVE,
            academic_session_id__in=sessions,
            student_id__in={student_id for student_id, _ in groups},
        )
        .values_list("student_id", "academic_session_id")
    )

    balances: list[MonthBalance] = []
    for (student_id, session_id), group in groups.items():
        session = sessions[session_id]
        invoiced_at = invoiced_by_session[session_id].get(student_id, {})
        runs_over = (
            (student_id, session_id) not in enrolled
            or session.end_date < today
            or session.end_date.replace(day=1) in invoiced_at
        )
        for start in months:
            window = (max(start, session.start_date), min(month_end(start), session.end_date))
            in_session = window[0] <= window[1]
            month = _Month(
                start=start,
                window=window,
                rides=[
                    ride
                    for ride in group
                    if in_session
                    and ride.deleted_at is None
                    and ride.status not in NOT_RIDING
                    and ride.start_date <= window[1]
                    and (ride.end_date is None or ride.end_date >= window[0])
                ],
                charges=charges.get((student_id, session_id, start), {}),
                invoiced_at=invoiced_at.get(start),
            )
            if not month.rides and not month.charges:
                continue
            too_early = starts_on is not None and start < starts_on
            due = [] if too_early else [r for r in month.rides if not _passed_over(r, month)]
            settled = {
                ride_id: charge
                for ride_id, charge in month.charges.items()
                if charge.status != StudentChargeStatus.PENDING
            }
            unpriced = any(_price(ride) is None and ride.pk not in settled for ride in month.rides)
            balances.append(
                MonthBalance(
                    student=group[0].student,
                    session=session,
                    month=start,
                    routes=sorted(
                        {
                            ride.route.name
                            for ride in group
                            if ride in month.rides or ride.pk in month.charges
                        }
                    ),
                    owed=sum(_owed(due, window, settled, config.part_month).values(), ZERO),
                    invoiced=_charged(month.charges, StudentChargeStatus.INVOICED),
                    waived=_charged(month.charges, StudentChargeStatus.WAIVED),
                    unpriced=not too_early
                    and (unpriced or (bool(month.rides) and not due and not settled)),
                    # Without a first month, a run never goes back to a month already invoiced.
                    needs_bill_now=runs_over
                    or (starts_on is None and month.invoiced_at is not None),
                )
            )
    return balances
