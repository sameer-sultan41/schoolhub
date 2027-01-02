"""A route with a stop, and enrolled students to put on it, for the assignment tests."""

from __future__ import annotations

import datetime

from apps.school_organization.models import AcademicSession
from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    ClassFactory,
    SectionFactory,
)
from apps.student_management.models import Student
from apps.student_management.tests.factories import StudentEnrollmentFactory, StudentFactory
from apps.transport.models import AssignmentStatus, Route, StudentTransportAssignment
from apps.transport.tests.factories import UserFactory, authenticate, grant
from apps.transport.tests.route_base import ALL_KEYS as ROUTE_KEYS
from apps.transport.tests.route_base import RouteTestCase
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

RIDES = "/api/v1/student-transport-assignments"
STUDENT_VIEW = "students.student.view"
VIEW = "transport.assignment.view"
ASSIGN = "transport.assignment.assign"
APPROVE = "transport.assignment.approve"
MANAGER_KEYS = (*ROUTE_KEYS, STUDENT_VIEW, VIEW, ASSIGN)
DAY = datetime.timedelta(days=1)


class AssignmentTestCase(RouteTestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            # Around the real today: who holds a seat depends on it.
            self.session = AcademicSessionFactory(
                tenant=self.tenant,
                start_date=self.today - 100 * DAY,
                end_date=self.today + 200 * DAY,
            )
            self.school_class = ClassFactory(tenant=self.tenant)
        self.line = self.route()
        self.gate = self.stop(self.line, name="Gate")

    def student(self, *, enrolled: bool = True, **fields) -> Student:
        with tenant_context(self.tenant.id):
            student = StudentFactory(**{"tenant": self.tenant, "campus": self.campus, **fields})
        if enrolled:
            self.enroll(student, self.session)
        return student

    def enroll(self, student: Student, session: AcademicSession, **fields) -> None:
        """Enrolled from the session's first day."""
        with tenant_context(self.tenant.id):
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=student,
                academic_session=session,
                school_class=self.school_class,
                section=SectionFactory(
                    tenant=self.tenant, school_class=self.school_class, campus=student.campus
                ),
                enrollment_date=session.start_date,
                **fields,
            )

    def ride(
        self, student: Student | None = None, route: Route | None = None, **fields
    ) -> StudentTransportAssignment:
        """A stored ride, a month old unless told otherwise."""
        route = route or self.line
        stop = fields.pop("pickup_stop", None) or (
            self.gate if route == self.line else self.stop(route)
        )
        student = student or self.student()
        with tenant_context(self.tenant.id):
            return StudentTransportAssignment.objects.create(
                **{
                    "tenant": self.tenant,
                    "student": student,
                    "route": route,
                    "pickup_stop": stop,
                    "academic_session": self.session,
                    "start_date": self.today - 30 * DAY,
                    "status": AssignmentStatus.ACTIVE,
                    **fields,
                }
            )

    def full_line(self, capacity: int = 1) -> None:
        """Give the route a vehicle with this many seats."""
        vehicle = self.vehicle(capacity=capacity)
        with tenant_context(self.tenant.id):
            Route.objects.filter(pk=self.line.pk).update(vehicle=vehicle)
        self.line = self.reload(self.line)

    def body(self, **fields) -> dict:
        body = {
            "route_id": self.line.pk,
            "pickup_stop_id": self.gate.pk,
            "academic_session_id": self.session.pk,
            "start_date": self.today,
            **fields,
        }
        return {
            key: value if value is None or isinstance(value, bool) else str(value)
            for key, value in body.items()
        }

    def assign(self, student: Student, **fields):
        return self.client.post(
            f"/api/v1/students/{student.pk}:assign-transport", self.body(**fields), format="json"
        )

    def bulk(self, *students: Student, **fields):
        ids = [str(student.pk) for student in students]
        return self.client.post(
            f"{RIDES}:bulk-assign", {**self.body(**fields), "student_ids": ids}, format="json"
        )

    def act(self, ride: StudentTransportAssignment, action: str, **body):
        return self.client.post(f"{RIDES}/{ride.pk}:{action}", body, format="json")

    def end(self, ride: StudentTransportAssignment, on: datetime.date):
        return self.act(ride, "end", end_date=on.isoformat())

    def require_approval(self, on: bool = True) -> None:
        with tenant_context(self.tenant.id):
            TenantSettings.objects.update_or_create(
                tenant=self.tenant, defaults={"transport": {"require_approval": on}}
            )

    def sign_in(self, *keys: str, **scope):
        """Act as someone else holding these keys."""
        user = UserFactory(tenant=self.tenant)
        grant(user, *keys, **scope)
        authenticate(self.client, user)
        return user

    def rides_of(self, student: Student) -> list[StudentTransportAssignment]:
        with tenant_context(self.tenant.id):
            rides = StudentTransportAssignment.objects.alive().filter(student=student)
            return list(rides.order_by("start_date"))

    def assert_refused(self, response, code: int, *fields: str) -> None:
        self.assertEqual(response.status_code, code, response.content)
        if fields:
            self.assertEqual(self.field_errors(response), set(fields))
