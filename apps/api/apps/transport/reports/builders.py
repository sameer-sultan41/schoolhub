"""The transport reports' rows (transport.md §13).

The read and the export job both call `build_rows`, so a file never covers more than its
requester could read.
"""

from __future__ import annotations

import datetime
import uuid
from collections import defaultdict
from collections.abc import Callable
from dataclasses import asdict, dataclass
from decimal import Decimal

from django.db.models import Q, QuerySet

from apps.fees_finance.invoicing import month_starts
from apps.student_management.models import Student
from apps.student_management.services import STUDENT_SCOPE
from apps.transport.assignments.riders import route_rider_counts
from apps.transport.charges import bills_riders, month_balances
from apps.transport.models import MaintenanceStatus, Route, Vehicle, VehicleMaintenance
from apps.transport.reports.reconciliation import state_of
from apps.transport.scope import SHARED_CAMPUS_SCOPE
from core.exports.tabular import PDF_ROW_LIMIT
from core.money import ZERO, quantize_money
from core.rbac.permissions import AnyOf, RbacUser, scope_queryset
from core.tenancy.context import require_current_tenant_id
from core.tenancy.dates import local_date_for

FLEET_REGISTER = "fleet-register"
ROUTE_UTILIZATION = "route-utilization"
MAINTENANCE_COST = "maintenance-cost"
BILLING_RECONCILIATION = "billing-reconciliation"

TITLES = {
    FLEET_REGISTER: "Fleet and compliance register",
    ROUTE_UTILIZATION: "Route utilization",
    MAINTENANCE_COST: "Maintenance cost",
    BILLING_RECONCILIATION: "Transport billing reconciliation",
}
KINDS = tuple(TITLES)
# These cover a period, so both dates are required.
PERIOD_KINDS = (MAINTENANCE_COST, BILLING_RECONCILIATION)
MAX_REPORT_RANGE_DAYS = 366
SYNCHRONOUS_ROW_LIMIT = PDF_ROW_LIMIT

DAY = datetime.timedelta(days=1)
PERCENT_STEP = Decimal("0.1")

type Row = dict[str, object]
type Permission = str | AnyOf


@dataclass(frozen=True)
class ReportFilters:
    start_date: datetime.date | None = None
    end_date: datetime.date | None = None
    # route-utilization's day; today when left out.
    on: datetime.date | None = None
    campus_id: uuid.UUID | None = None
    # fleet-register's vehicle status.
    status: str | None = None

    def as_payload(self) -> dict[str, str | None]:
        """JSON for a job's payload."""
        return {key: None if value is None else str(value) for key, value in asdict(self).items()}

    @classmethod
    def from_payload(cls, payload: dict[str, str | None]) -> ReportFilters:
        def date(key: str) -> datetime.date | None:
            value = payload.get(key)
            return datetime.date.fromisoformat(value) if value else None

        campus = payload.get("campus_id")
        return cls(
            start_date=date("start_date"),
            end_date=date("end_date"),
            on=date("on"),
            campus_id=uuid.UUID(campus) if campus else None,
            status=payload.get("status"),
        )

    def period(self) -> tuple[datetime.date, datetime.date]:
        if self.start_date is None or self.end_date is None:
            raise ValueError("This report needs a start and an end date.")
        return self.start_date, self.end_date


def build_rows(
    kind: str,
    *,
    filters: ReportFilters,
    user: RbacUser,
    permission: Permission,
    limit: int | None = None,
) -> list[Row]:
    """One report's rows within what ``user`` reaches under ``permission``, at most ``limit``."""
    return BUILDERS[kind](filters, user, permission, limit)


def _campus_name(row: Vehicle | Route) -> str | None:
    return row.campus.name if row.campus else None


def _vehicles(filters: ReportFilters, user: RbacUser, permission: Permission) -> QuerySet[Vehicle]:
    fleet = scope_queryset(
        Vehicle.objects.alive(), user, permission=permission, **SHARED_CAMPUS_SCOPE
    )
    if filters.campus_id:
        fleet = fleet.filter(campus_id=filters.campus_id)
    return fleet


def fleet_register(
    filters: ReportFilters, user: RbacUser, permission: Permission, limit: int | None
) -> list[Row]:
    fleet = _vehicles(filters, user, permission)
    if filters.status:
        fleet = fleet.filter(status=filters.status)
    return [
        {
            "vehicle_id": str(vehicle.pk),
            "registration_no": vehicle.registration_no,
            "vehicle_type": vehicle.vehicle_type,
            "make_model": vehicle.make_model,
            "capacity": vehicle.capacity,
            "campus_name": _campus_name(vehicle),
            "ownership": vehicle.ownership,
            "status": vehicle.status,
            "insurance_expiry": vehicle.insurance_expiry,
            "fitness_expiry": vehicle.fitness_expiry,
        }
        for vehicle in fleet.select_related("campus").order_by("registration_no", "pk")[:limit]
    ]


def route_utilization(
    filters: ReportFilters, user: RbacUser, permission: Permission, limit: int | None
) -> list[Row]:
    """Seats taken against seats on one day; a pending request holds a seat."""
    on = filters.on or local_date_for(require_current_tenant_id())
    routes = scope_queryset(
        Route.objects.alive(), user, permission=permission, **SHARED_CAMPUS_SCOPE
    )
    if filters.campus_id:
        routes = routes.filter(campus_id=filters.campus_id)
    page = list(routes.select_related("campus", "vehicle").order_by("name", "pk")[:limit])
    taken = route_rider_counts([route.pk for route in page], from_date=on, to_date=on)
    rows: list[Row] = []
    for route in page:
        seats = route.vehicle.capacity if route.vehicle else None
        riders = taken[route.pk]
        rows.append(
            {
                "route_id": str(route.pk),
                "route_name": route.name,
                "campus_name": _campus_name(route),
                "shift": route.shift,
                "status": route.status,
                "registration_no": route.vehicle.registration_no if route.vehicle else None,
                "seats": seats,
                "seats_taken": riders,
                "seats_free": None if seats is None else seats - riders,
                "utilization_percent": (
                    None
                    if seats is None
                    else (Decimal(100 * riders) / seats).quantize(PERCENT_STEP)
                ),
            }
        )
    return rows


def _days_down(jobs: list[VehicleMaintenance], first: datetime.date, last: datetime.date) -> int:
    """Days off the road in the period, a day shared by two jobs counted once."""
    down: set[datetime.date] = set()
    for job in jobs:
        if job.down_from is None:
            continue
        day, end = max(job.down_from, first), min(job.down_until or last, last)
        while day <= end:
            down.add(day)
            day += DAY
    return len(down)


def _cost_row(
    vehicle: Vehicle,
    jobs: list[VehicleMaintenance],
    first: datetime.date,
    last: datetime.date,
    today: datetime.date,
) -> Row:
    done = [
        job
        for job in jobs
        if job.status == MaintenanceStatus.COMPLETED
        and job.performed_on is not None
        and first <= job.performed_on <= last
    ]
    cost = sum((job.cost or ZERO for job in done), ZERO)
    tax = sum((job.tax_amount or ZERO for job in done), ZERO)
    readings = [job.odometer_km for job in done if job.odometer_km is not None]
    # One reading says nothing about distance.
    distance = max(readings) - min(readings) if len(readings) > 1 else None
    return {
        "vehicle_id": str(vehicle.pk),
        "registration_no": vehicle.registration_no,
        "campus_name": _campus_name(vehicle),
        "jobs": len(done),
        "cost": quantize_money(cost),
        "tax_amount": quantize_money(tax),
        "total": quantize_money(cost + tax),
        "distance_km": distance,
        "cost_per_km": quantize_money((cost + tax) / distance) if distance else None,
        "downtime_days": _days_down(jobs, first, min(last, today)),
    }


def maintenance_cost(
    filters: ReportFilters, user: RbacUser, permission: Permission, limit: int | None
) -> list[Row]:
    """One row per vehicle that had work done, or was off the road, in the period."""
    first, last = filters.period()
    fleet = _vehicles(filters, user, permission)
    jobs = (
        VehicleMaintenance.objects.alive()
        .filter(vehicle__in=fleet)
        .filter(
            Q(status=MaintenanceStatus.COMPLETED, performed_on__range=(first, last))
            | Q(down_from__lte=last, down_until__isnull=True)
            | Q(down_from__lte=last, down_until__gte=first)
        )
        .select_related("vehicle__campus")
        .order_by("vehicle__registration_no", "vehicle_id")
    )
    by_vehicle: dict[Vehicle, list[VehicleMaintenance]] = defaultdict(list)
    for job in jobs:
        by_vehicle[job.vehicle].append(job)
    today = local_date_for(require_current_tenant_id())
    return [_cost_row(vehicle, work, first, last, today) for vehicle, work in by_vehicle.items()][
        :limit
    ]


def billing_reconciliation(
    filters: ReportFilters, user: RbacUser, permission: Permission, limit: int | None
) -> list[Row]:
    """One row per student, session and month: what the riding comes to against what was billed.

    By the student's campus, because the figures cover all of one student's rides in the month,
    whichever routes they are on. Students who have left or were deleted are included.
    ``limit`` stops the work early, so a cut-off result holds no particular rows.
    """
    students = scope_queryset(Student.objects.all(), user, permission=permission, **STUDENT_SCOPE)
    if filters.campus_id:
        students = students.filter(campus_id=filters.campus_id)
    can_bill = bills_riders(require_current_tenant_id())
    rows: list[Row] = []
    for balance in month_balances(students=students, months=month_starts(*filters.period())):
        state = state_of(balance, can_bill=can_bill)
        if state is None:
            continue
        student = balance.student
        rows.append(
            {
                "student_id": str(student.pk),
                "admission_number": student.admission_number,
                "student_name": f"{student.first_name} {student.last_name}".strip(),
                "session_name": balance.session.name,
                "month": balance.month,
                "routes": ", ".join(balance.routes),
                "state": state.value,
                "expected_amount": balance.owed,
                "invoiced_amount": balance.invoiced,
                "waived_amount": balance.waived,
                "unbilled_amount": balance.unbilled,
                # Not yet known: the missing price could account for all of it.
                "over_billed_amount": None if balance.no_price else balance.over_billed,
            }
        )
        if limit is not None and len(rows) >= limit:
            break
    rows.sort(key=lambda row: (str(row["month"]), str(row["student_name"]), str(row["student_id"])))
    return rows


BUILDERS: dict[str, Callable[[ReportFilters, RbacUser, Permission, int | None], list[Row]]] = {
    FLEET_REGISTER: fleet_register,
    ROUTE_UTILIZATION: route_utilization,
    MAINTENANCE_COST: maintenance_cost,
    BILLING_RECONCILIATION: billing_reconciliation,
}
