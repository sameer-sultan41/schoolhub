"""Which transport rows a caller reaches, beyond the role scope the mixin applies.

The `own` role scope is never assigned in production, so a driver's role arrives as `all`.
`narrow_routes` therefore narrows by the keys held (transport.md §4).
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from typing import TYPE_CHECKING

from django.db.models import Q
from django.http import Http404
from rest_framework.exceptions import PermissionDenied, ValidationError

from apps.student_management.models import Student
from apps.student_management.services import STUDENT_SCOPE
from apps.transport.models import (
    Driver,
    DriverStatus,
    Route,
    StudentTransportAssignment,
    Vehicle,
)
from core.rbac.permissions import (
    RbacUser,
    ScopeKwargs,
    assert_campus_in_reach,
    is_restricted_principal,
    scope_queryset,
)

if TYPE_CHECKING:
    from django.db.models import QuerySet

VEHICLE_VIEW = "transport.vehicle.view"
DRIVER_VIEW = "transport.driver.view"
ROUTE_VIEW = "transport.route.view"
ROUTE_UPDATE = "transport.route.update"
TRIP_ALERT_CREATE = "transport.trip-alert.create"
REPORT_VIEW = "transport.report.view"
REPORT_EXPORT = "transport.report.export"
MAINTENANCE_VIEW = "transport.maintenance.view"
MAINTENANCE_UPDATE = "transport.maintenance.update"
ASSIGNMENT_VIEW = "transport.assignment.view"
ASSIGNMENT_ASSIGN = "transport.assignment.assign"
ASSIGNMENT_APPROVE = "transport.assignment.approve"
STUDENT_VIEW = "students.student.view"
# Finance's key: whoever may bill one student now may bill the riders in reach.
INVOICE_CREATE = "fees.invoice.create"

# A vehicle or route with no campus is shared, so a campus-scoped reader still sees it.
SHARED_CAMPUS_SCOPE: ScopeKwargs = {
    "own_field": None,
    "campus_field": "campus_id",
    "campus_allows_null": True,
}
ASSIGNMENT_SCOPE: ScopeKwargs = {
    "own_field": None,
    "campus_field": "route__campus_id",
    "campus_allows_null": True,
}
DRIVER_SCOPE: ScopeKwargs = {
    "own_field": None,
    "campus_field": "staff__campus_id",
    "campus_allows_null": False,
}

#: Raises when the caller may not write a row on this campus (None: a shared row).
type CampusCheck = Callable[[uuid.UUID | None], None]

SHARED_ROW = "Only a role covering every campus can change a record shared by all campuses."


def narrow_routes(queryset: QuerySet[Route], user: RbacUser) -> QuerySet[Route]:
    """What a route manager or report reader reaches under that key, plus the caller's own runs.

    A deactivated driver or attendant no longer sees the route they are still allocated to.
    """
    if user is None or user.pk is None:
        # Filtering on a null user id would match crew who have no login.
        return queryset.none()
    visible = Q(driver__status=DriverStatus.ACTIVE, driver__staff__user_id=user.pk) | Q(
        attendant__status=DriverStatus.ACTIVE, attendant__staff__user_id=user.pk
    )
    for key in (ROUTE_UPDATE, REPORT_VIEW):
        reached = scope_queryset(Route.objects.alive(), user, permission=key, **SHARED_CAMPUS_SCOPE)
        visible |= Q(pk__in=reached.values("pk"))
    return queryset.filter(visible)


def narrow_assignments(
    queryset: QuerySet[StudentTransportAssignment], user: RbacUser
) -> QuerySet[StudentTransportAssignment]:
    """A family's own rides; for staff, the rides they manage or decide, and their own route's."""
    if user is None or user.pk is None:
        return queryset.none()
    if is_restricted_principal(user):
        return StudentTransportAssignment.filter_owned_by_user(queryset, user)
    visible = Q(
        route__driver__status=DriverStatus.ACTIVE, route__driver__staff__user_id=user.pk
    ) | Q(route__attendant__status=DriverStatus.ACTIVE, route__attendant__staff__user_id=user.pk)
    for key in (ROUTE_UPDATE, ASSIGNMENT_ASSIGN, ASSIGNMENT_APPROVE):
        managed = scope_queryset(
            StudentTransportAssignment.objects.alive(), user, permission=key, **ASSIGNMENT_SCOPE
        )
        visible |= Q(pk__in=managed.values("pk"))
    return queryset.filter(visible)


def assignable_students(user: RbacUser) -> QuerySet[Student]:
    """The students the caller may both read and put on a route."""
    students = scope_queryset(
        Student.objects.alive(), user, permission=STUDENT_VIEW, **STUDENT_SCOPE
    )
    return scope_queryset(students, user, permission=ASSIGNMENT_ASSIGN, **STUDENT_SCOPE)


def reachable_routes(user: RbacUser, permission: str | None = None) -> QuerySet[Route]:
    """The live routes the caller reads and, when given, also reaches under ``permission``."""
    routes = scope_queryset(
        narrow_routes(Route.objects.alive(), user),
        user,
        permission=ROUTE_VIEW,
        **SHARED_CAMPUS_SCOPE,
    )
    if permission is None:
        return routes
    return scope_queryset(routes, user, permission=permission, **SHARED_CAMPUS_SCOPE)


def reachable_vehicles(user: RbacUser) -> QuerySet[Vehicle]:
    return scope_queryset(
        Vehicle.objects.alive(), user, permission=VEHICLE_VIEW, **SHARED_CAMPUS_SCOPE
    )


def reachable_drivers(user: RbacUser) -> QuerySet[Driver]:
    return scope_queryset(Driver.objects.alive(), user, permission=DRIVER_VIEW, **DRIVER_SCOPE)


def assert_row_in_reach(user: RbacUser, permission: str, campus_id: uuid.UUID | None) -> None:
    """May the caller write a row now on ``campus_id``? 403 on a shared row, 404 on one that
    has just moved to a campus the caller cannot reach."""
    try:
        assert_campus_in_reach(user, permission, campus_id, field="campus_id")
    except ValidationError as exc:
        if campus_id is not None:
            raise Http404("No such record.") from exc
        raise PermissionDenied(SHARED_ROW) from exc
