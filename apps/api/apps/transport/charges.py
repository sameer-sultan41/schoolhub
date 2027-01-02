"""What riders owe on an invoice run: transport's charge source (transport.md §20, ADR-0052)."""

from __future__ import annotations

import datetime
import uuid
from collections import Counter, defaultdict
from collections.abc import Collection, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal

from django.db.models import Q, QuerySet

from apps.fees_finance.charge_sources import ChargeRun
from apps.fees_finance.invoicing import month_end, month_starts
from apps.fees_finance.models import StudentCharge, StudentChargeStatus
from apps.fees_finance.services import (
    OPEN_CHARGE_STATUSES,
    ChargeDraft,
    cancel_pending_charge,
    cancel_pending_charges,
    charges_for_source,
    enrollments_a_run_can_bill,
    invoiced_months,
    raise_student_charges,
)
from apps.school_organization.models import AcademicSession
from apps.student_management.models import EnrollmentStatus, Student, StudentEnrollment
from apps.transport.assignments.riders import monthly_fee
from apps.transport.billing import (
    SETTLED,
    HeldCharge,
    MonthReview,
    MonthRide,
    NewCharge,
    review_month,
)
from apps.transport.features import TRANSPORT_FEATURE
from apps.transport.models import AssignmentStatus, StudentTransportAssignment
from apps.transport.settings.services import PartMonth, billing_fee_head_id, transport_settings
from core.api.exceptions import DomainRuleViolation
from core.money import ZERO
from core.tenancy.dates import local_date_for
from core.tenancy.features import is_feature_enabled

SOURCE_MODULE = "transport"
NOT_RIDING = (AssignmentStatus.PENDING, AssignmentStatus.REJECTED)
# What an invoice run warns about; the dashboard words them.
NO_FEE_HEAD = "no_fee_head"
NO_PRICE = "no_price"
PASSED_OVER = "passed_over"
NOTE_CODES = (NO_FEE_HEAD, NO_PRICE, PASSED_OVER)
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
        price=monthly_fee(ride),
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


def _is_ridden(ride: StudentTransportAssignment) -> bool:
    return ride.deleted_at is None and ride.status not in NOT_RIDING


def _is_too_early(month: datetime.date, starts_on: datetime.date | None) -> bool:
    return starts_on is not None and month < starts_on


def _review(
    rides: Sequence[StudentTransportAssignment],
    held: MonthCharges,
    *,
    start: datetime.date,
    session: AcademicSession,
    last_look: datetime.datetime | None,
    part_month: PartMonth,
) -> MonthReview:
    """One student's month, for the run and the reconciliation report alike.

    ``rides`` leaves out removed ones, whose charges ``held`` still has. ``last_look`` is
    `_last_look`, or None when a run bills the month itself.
    """
    ridden = {ride.pk for ride in rides}
    removed = [
        charge.amount
        for ride_id, charge in held.items()
        if ride_id not in ridden and charge.status in SETTLED
    ]
    return review_month(
        [_as_month_ride(ride, held.get(ride.pk), last_look) for ride in rides],
        window=(max(start, session.start_date), min(month_end(start), session.end_date)),
        part_month=part_month,
        charged_to_removed=sum(removed, ZERO),
    )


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
    return [month for month in [*earlier, *run_months] if not _is_too_early(month, starts_on)]


def _session_rides(run: ChargeRun) -> QuerySet[StudentTransportAssignment]:
    """Removed rides too: an exit can remove one a term run has already billed."""
    return (
        StudentTransportAssignment.objects.filter(
            student_id__in=run.student_ids, academic_session_id=run.session_id
        )
        .select_related("route", "pickup_stop", "academic_session")
        .order_by("pk")
    )


def _ridden_by_student(
    rides: Iterable[StudentTransportAssignment],
) -> dict[uuid.UUID, list[StudentTransportAssignment]]:
    """Each student's rides by start date, without the removed and unapproved ones."""
    by_student: dict[uuid.UUID, list[StudentTransportAssignment]] = defaultdict(list)
    for ride in sorted(rides, key=lambda ride: ride.start_date):
        if _is_ridden(ride):
            by_student[ride.student_id].append(ride)
    return by_student


def _by_student_month(
    charges: Iterable[StudentCharge],
) -> dict[tuple[uuid.UUID, datetime.date], MonthCharges]:
    by_month: dict[tuple[uuid.UUID, datetime.date], MonthCharges] = defaultdict(dict)
    for charge in charges:
        by_month[charge.student_id, charge.period_start][charge.source_reference] = charge
    return by_month


def _needs_bill_now(
    invoiced: Collection[datetime.date],
    month: datetime.date,
    *,
    session: AcademicSession,
    starts_on: datetime.date | None,
    today: datetime.date,
) -> bool:
    """Whether no later run would bill what an enrolled student still owes for ``month``.

    A run goes back only to a month already invoiced, and only from `billing_starts_on`.
    """
    if session.end_date < today or session.end_date.replace(day=1) in invoiced:
        return True
    if month in invoiced:
        return starts_on is None
    return max(invoiced, default=month) > month


def billing_notes(run: ChargeRun) -> list[tuple[str, int]]:
    """How many of the run's students ride in its period without being billed for it, and why.

    Read after the run's own invoices are written. Each student counts once, under the first that
    applies:
    - `no_fee_head`: they owe for the period, and no fee head can be used;
    - `no_price`: a ride of theirs has no price;
    - `passed_over`: a priced ride was left off an invoice, and no later run bills it.
    With a usable head, months before `billing_starts_on` are left out. A free ride never counts.
    Reads only, without locks; no query depends on the number of riders.
    """
    if not is_feature_enabled(TRANSPORT_FEATURE, tenant_id=run.tenant_id):
        return []
    assignments = list(_session_rides(run))
    if not assignments:
        return []
    config = transport_settings()
    starts_on = config.billing_starts_on
    has_no_head = billing_fee_head_id(config) is None
    months = [
        month
        for month in month_starts(*run.window)
        if has_no_head or not _is_too_early(month, starts_on)
    ]
    rides_by_student = _ridden_by_student(assignments)
    charges = _by_student_month(_ride_charges([ride.pk for ride in assignments]))
    session = assignments[0].academic_session
    invoiced_by_student = invoiced_months(
        student_ids=rides_by_student.keys(),
        session_id=run.session_id,
        before=session.end_date + datetime.timedelta(days=1),
    )
    today = local_date_for(run.tenant_id)

    def reason(student_id: uuid.UUID, rides: Sequence[StudentTransportAssignment]) -> str | None:
        invoiced = invoiced_by_student.get(student_id, {})
        reviews = [
            (
                month,
                _review(
                    rides,
                    charges.get((student_id, month), {}),
                    start=month,
                    session=session,
                    # Without a head every ride would count as passed over, and owe nothing.
                    last_look=None if has_no_head else _last_look(invoiced, month),
                    part_month=config.part_month,
                ),
            )
            for month in months
        ]
        has_no_price = any(review.no_price for _, review in reviews)
        if has_no_head:
            owes = has_no_price or any(review.unbilled > ZERO for _, review in reviews)
            return NO_FEE_HEAD if owes else None
        if has_no_price:
            return NO_PRICE
        is_left_off = any(
            review.passed_over
            or (
                review.unbilled > ZERO
                and _needs_bill_now(
                    invoiced, month, session=session, starts_on=starts_on, today=today
                )
            )
            for month, review in reviews
        )
        return PASSED_OVER if is_left_off else None

    found = Counter(reason(*item) for item in rides_by_student.items())
    return [(code, found[code]) for code in NOTE_CODES if found[code]]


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
    assignments = list(_session_rides(run).select_for_update(of=("self",), no_key=True))
    if not assignments:
        return []

    session = assignments[0].academic_session
    rides_by_student = _ridden_by_student(assignments)
    billable = {ride.pk for rides in rides_by_student.values() for ride in rides}
    starts_on = config.billing_starts_on
    ride_charges = _ride_charges([ride.pk for ride in assignments])
    charges = _by_student_month(ride_charges)
    no_longer_owed: list[uuid.UUID] = []
    for charge in ride_charges:
        too_early = _is_too_early(charge.period_start, starts_on)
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
            new_charges = _review(
                rides,
                held,
                start=start,
                session=session,
                last_look=last_look,
                part_month=config.part_month,
            ).charges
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
    # What a run would charge now.
    unbilled: Decimal
    # See `MonthReview`.
    no_price: bool
    passed_over: bool
    # No later invoice run would pick up what is unbilled.
    needs_bill_now: bool
    # The student is enrolled, but no active fee structure covers them, so no run reaches them.
    no_fee_structure: bool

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
) -> Iterator[MonthBalance]:
    """What consecutive ``months`` of riding come to and what was charged, by the rules of a run.

    Reads only. Queries grow with the sessions the months touch, never with the riders.
    """
    first, last = months[0], month_end(months[-1])
    rides = _rides_or_charged(students, first, last)
    if not rides:
        return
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
    reachable = enrollments_a_run_can_bill(
        student_ids={student_id for student_id, _ in groups}, session_ids=sessions
    )

    for (student_id, session_id), group in groups.items():
        session = sessions[session_id]
        invoiced_at = invoiced_by_session[session_id].get(student_id, {})
        is_enrolled = (student_id, session_id) in enrolled
        for start in months:
            held = charges.get((student_id, session_id, start), {})
            last_day = min(month_end(start), session.end_date)
            shown = [
                ride
                for ride in group
                if ride.pk in held
                or (
                    _is_ridden(ride)
                    and max(start, session.start_date, ride.start_date)
                    <= min(last_day, ride.end_date or last_day)
                )
            ]
            if not shown:
                continue
            too_early = _is_too_early(start, starts_on)
            review = _review(
                [] if too_early else [ride for ride in group if _is_ridden(ride)],
                held,
                start=start,
                session=session,
                last_look=_last_look(invoiced_at, start),
                part_month=config.part_month,
            )
            yield MonthBalance(
                student=group[0].student,
                session=session,
                month=start,
                routes=sorted({ride.route.name for ride in shown}),
                owed=review.owed,
                invoiced=_charged(held, StudentChargeStatus.INVOICED),
                waived=_charged(held, StudentChargeStatus.WAIVED),
                unbilled=review.unbilled,
                no_price=review.no_price,
                passed_over=review.passed_over,
                needs_bill_now=not is_enrolled
                or _needs_bill_now(
                    invoiced_at, start, session=session, starts_on=starts_on, today=today
                ),
                no_fee_structure=is_enrolled and (student_id, session_id) not in reachable,
            )
