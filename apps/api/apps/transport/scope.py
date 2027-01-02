"""Which transport rows a caller reaches, beyond the role scope the mixin applies.

A driver's role may be given at `all`, a campus or `assigned` (ADR-0061). `assigned` means the
routes they run, with the riders and vehicle on them (`filter_assigned_to_user` in `models.py`).
At the wider scopes `narrow_routes` and `narrow_assignments` narrow by the keys held
(transport.md §4).
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from typing import TYPE_CHECKING

from django.db.models import Case, Q, Value, When
from django.http import Http404
from rest_framework.exceptions import PermissionDenied, ValidationError

from apps.student_management.models import Student
from apps.student_management.services import STUDENT_SCOPE
from apps.transport.assignments.riders import riding_on
from apps.transport.models import (
    Driver,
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
from core.tenancy.context import require_current_tenant_id
from core.tenancy.dates import local_date_for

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


def _managed_routes(user: RbacUser) -> Q:
    """What a route manager or report reader reaches under that key."""
    managed = Q()
    for key in (ROUTE_UPDATE, REPORT_VIEW):
        reached = scope_queryset(Route.objects.alive(), user, permission=key, **SHARED_CAMPUS_SCOPE)
        managed |= Q(pk__in=reached.values("pk"))
    return managed


def manages_route(user: RbacUser, route: Route) -> bool:
    """Whether the caller reaches the route as more than its driver or attendant."""
    return Route.objects.alive().filter(_managed_routes(user), pk=route.pk).exists()


def narrow_routes(queryset: QuerySet[Route], user: RbacUser) -> QuerySet[Route]:
    """What a route manager or report reader reaches under that key, plus the caller's own runs.

    A deactivated driver or attendant no longer sees the route they are still allocated to.
    """
    if user is None or user.pk is None:
        return queryset.none()
    own_runs = Route.filter_assigned_to_user(Route.objects.alive(), user)
    return queryset.filter(_managed_routes(user) | Q(pk__in=own_runs.values("pk")))


def narrow_assignments(
    queryset: QuerySet[StudentTransportAssignment], user: RbacUser
) -> QuerySet[StudentTransportAssignment]:
    """A family's own rides; for staff, the rides they manage or decide, and on the routes they
    run, those under way today.

    Staff rows carry `is_managed`: whether the caller manages or decides that ride.
    """
    if user is None or user.pk is None:
        return queryset.none()
    if is_restricted_principal(user):
        return StudentTransportAssignment.filter_owned_by_user(queryset, user)
    rides = StudentTransportAssignment.objects.alive()
    is_managed = Q()
    for key in (ROUTE_UPDATE, ASSIGNMENT_ASSIGN, ASSIGNMENT_APPROVE):
        managed = scope_queryset(rides, user, permission=key, **ASSIGNMENT_SCOPE)
        is_managed |= Q(pk__in=managed.values("pk"))
    on_board = riding_on(
        StudentTransportAssignment.filter_assigned_to_user(rides, user),
        on=local_date_for(require_current_tenant_id()),
    )
    return queryset.filter(is_managed | Q(pk__in=on_board.values("pk"))).annotate(
        is_managed=Case(When(is_managed, then=Value(True)), default=Value(False))
    )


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
