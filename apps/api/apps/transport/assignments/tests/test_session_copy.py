"""Copying a route's riders to the next session (ADR-0087, transport.md §5.4)."""

from __future__ import annotations

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.school_organization.models import AcademicSession, SessionStatus
from apps.school_organization.tests.factories import AcademicSessionFactory
from apps.student_management.models import (
    EnrollmentStatus,
    Student,
    StudentEnrollment,
    StudentStatus,
)
from apps.student_management.tests.factories import StudentFactory
from apps.transport.assignments.services import BULK_ASSIGN_MAX
from apps.transport.models import AssignmentStatus, Route, RouteStop, StudentTransportAssignment
from apps.transport.tests.assignment_base import (
    ASSIGN,
    DAY,
    MANAGER_KEYS,
    RIDES,
    STUDENT_VIEW,
    AssignmentTestCase,
)
from apps.transport.tests.factories import CampusFactory, RouteFactory, TenantFactory
from apps.transport.tests.route_base import locked_tables
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

COPY = f"{RIDES}:copy-riders"


class CopyTestCase(AssignmentTestCase):
    """`self.session` is the new one, 100 days in: the old one is over and closed."""

    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.old_session = AcademicSessionFactory(
                tenant=self.tenant,
                start_date=self.session.start_date - 300 * DAY,
                end_date=self.session.start_date - DAY,
                status=SessionStatus.CLOSED,
            )

    def old_ride(
        self, student: Student | None = None, route: Route | None = None, **fields
    ) -> StudentTransportAssignment:
        fields = {
            "academic_session": self.old_session,
            "start_date": self.old_session.start_date,
            **fields,
        }
        return self.ride(student, route, **fields)

    def query(self, **fields) -> dict:
        query = {
            "route_id": self.line.pk,
            "source_session_id": self.old_session.pk,
            "academic_session_id": self.session.pk,
            **fields,
        }
        return {key: str(value) for key, value in query.items()}

    def preview(self, **fields):
        return self.client.get(COPY, self.query(**fields))

    def copy(self, *students: Student, **fields):
        ids = [str(student.pk) for student in students]
        body = self.query(**{"start_date": self.today, **fields})
        return self.client.post(COPY, {**body, "student_ids": ids}, format="json")

    def previewed(self, **fields) -> dict:
        response = self.preview(**fields)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def checks(self, **fields) -> dict[str, tuple[str, str | None]]:
        riders = self.previewed(**fields)["riders"]
        return {row["student_id"]: (row["check"], row["code"]) for row in riders}

    def outcomes(self, response) -> dict[str, tuple[str, str | None]]:
        self.assertEqual(response.status_code, 200, response.content)
        rows = response.json()["data"]["results"]
        return {row["student_id"]: (row["outcome"], row["code"]) for row in rows}


class CopyRidersTests(CopyTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*MANAGER_KEYS)

    def test_the_preview_and_the_copy_agree_and_a_second_run_changes_nothing(self) -> None:
        market, closed_stop = self.stop(self.line), self.stop(self.line)
        ready = self.student()
        not_promoted = self.student(enrolled=False)
        graduated = self.student()
        withdrawn = self.student(status=StudentStatus.WITHDRAWN)
        stranded, stranded_drop = self.student(), self.student()
        elsewhere = self.student()
        self.old_ride(ready, drop_stop=market)
        self.old_ride(not_promoted)
        self.old_ride(graduated)
        self.old_ride(withdrawn)
        self.old_ride(stranded, pickup_stop=closed_stop)
        self.old_ride(stranded_drop, drop_stop=closed_stop)
        self.old_ride(elsewhere)
        self.ride(elsewhere, self.route())
        with tenant_context(self.tenant.id):
            RouteStop.objects.filter(pk=closed_stop.pk).update(deleted_at=timezone.now())
            # Their record is active still: the closed enrollment alone must refuse them.
            StudentEnrollment.objects.filter(student=graduated).update(
                status=EnrollmentStatus.GRADUATED
            )
        expected = {
            str(not_promoted.pk): ("refused", "not_enrolled"),
            str(graduated.pk): ("refused", "not_enrolled"),
            str(withdrawn.pk): ("refused", "student_not_active"),
            str(stranded.pk): ("refused", "stop_removed"),
            str(stranded_drop.pk): ("refused", "stop_removed"),
            str(elsewhere.pk): ("already_assigned", None),
        }
        everyone = (
            ready,
            not_promoted,
            graduated,
            withdrawn,
            stranded,
            stranded_drop,
            elsewhere,
        )

        self.assertEqual(self.checks(), {**expected, str(ready.pk): ("ready", None)})
        first = self.outcomes(self.copy(*everyone))
        self.assertEqual(first, {**expected, str(ready.pk): ("assigned", None)})

        done = {**expected, str(ready.pk): ("already_assigned", None)}
        self.assertEqual(self.checks(), done)
        self.assertEqual(self.outcomes(self.copy(*everyone)), done)
        old, new = self.rides_of(ready)
        self.assertEqual((old.status, old.end_date), (AssignmentStatus.ACTIVE, None))
        self.assertEqual(
            (new.route_id, new.pickup_stop_id, new.drop_stop_id, new.academic_session_id),
            (self.line.pk, self.gate.pk, market.pk, self.session.pk),
        )
        self.assertEqual((new.status, new.start_date), (AssignmentStatus.ACTIVE, self.today))
        self.assertTrue(AuditLog.objects.filter(resource_id=new.pk, action="assign").exists())
        self.assertEqual(len(self.rides_of(not_promoted)), 1)

    def test_only_who_still_rode_on_the_old_sessions_last_day_is_listed(self) -> None:
        last_day = self.old_session.end_date
        ended = {"status": AssignmentStatus.ENDED}
        until_the_end = self.old_ride(end_date=last_day, **ended).student
        left_before = self.old_ride(end_date=last_day - DAY, **ended).student
        never_approved = self.old_ride(status=AssignmentStatus.PENDING).student
        other_route = self.old_ride(route=self.route()).student

        self.assertEqual(self.checks(), {str(until_the_end.pk): ("ready", None)})
        self.assertEqual(
            set(self.outcomes(self.copy(left_before, never_approved, other_route)).values()),
            {("not_found", None)},
        )

    def test_the_last_seats_go_to_who_is_chosen(self) -> None:
        self.full_line(capacity=2)
        self.ride()
        one, two = self.old_ride().student, self.old_ride().student

        before = self.previewed()
        self.assertEqual(before["seats_left"], 1)
        self.assertEqual({row["check"] for row in before["riders"]}, {"ready"})

        outcomes = self.outcomes(self.copy(one, two))

        self.assertCountEqual(outcomes.values(), [("assigned", None), ("refused", "route_full")])
        after = self.previewed()
        self.assertEqual(after["seats_left"], 0)
        self.assertCountEqual(
            [(row["check"], row["code"]) for row in after["riders"]],
            [("already_assigned", None), ("refused", "route_full")],
        )

    def test_a_route_with_no_vehicle_has_no_seat_limit(self) -> None:
        self.old_ride()

        self.assertIsNone(self.previewed()["seats_left"])

    def test_who_has_left_the_bus_since_is_not_put_back(self) -> None:
        left, rejected = self.old_ride().student, self.old_ride().student
        self.ride(left, status=AssignmentStatus.ENDED, end_date=self.today - DAY)
        self.ride(rejected, status=AssignmentStatus.REJECTED)

        self.assertEqual(
            self.checks(),
            {str(left.pk): ("already_assigned", None), str(rejected.pk): ("ready", None)},
        )
        self.assertEqual(self.outcomes(self.copy(left)), {str(left.pk): ("already_assigned", None)})

    def test_copies_wait_for_approval_while_the_school_approves_rides(self) -> None:
        self.require_approval()
        student = self.old_ride().student

        self.assertEqual(self.outcomes(self.copy(student)), {str(student.pk): ("assigned", None)})

        self.assertEqual(self.rides_of(student)[-1].status, AssignmentStatus.PENDING)

    def test_a_new_ride_starts_with_the_session_or_today_if_later(self) -> None:
        self.old_ride()
        with tenant_context(self.tenant.id):
            following = AcademicSessionFactory(
                tenant=self.tenant,
                start_date=self.session.end_date + DAY,
                end_date=self.session.end_date + 300 * DAY,
            )

        started = self.previewed()
        coming = self.previewed(source_session_id=self.session.pk, academic_session_id=following.pk)

        self.assertEqual(started["start_date"], self.today.isoformat())
        # What tells the dashboard that days already ridden are left out.
        self.assertEqual(started["session_start_date"], self.session.start_date.isoformat())
        self.assertEqual(coming["start_date"], following.start_date.isoformat())

    def test_the_start_date_must_fall_in_the_new_session(self) -> None:
        student = self.old_ride().student
        too_early = self.session.start_date - DAY

        self.assert_refused(self.preview(start_date=too_early), 422, "start_date")
        self.assert_refused(self.copy(student, start_date=too_early), 422, "start_date")
        chosen = self.today + 5 * DAY
        self.assertEqual(self.previewed(start_date=chosen)["start_date"], chosen.isoformat())

    def test_riders_are_only_copied_forward(self) -> None:
        student = self.old_ride().student
        for target in (self.old_session, self.session):
            sessions = {"source_session_id": self.session.pk, "academic_session_id": target.pk}
            with self.subTest(target=target.pk):
                self.assert_refused(self.preview(**sessions), 400, "academic_session_id")
                self.assert_refused(self.copy(student, **sessions), 400, "academic_session_id")

    def test_nobody_is_copied_into_a_closed_session(self) -> None:
        student = self.old_ride().student
        with tenant_context(self.tenant.id):
            AcademicSession.objects.filter(pk=self.session.pk).update(status=SessionStatus.CLOSED)

        self.assert_refused(self.preview(), 422)
        self.assert_refused(self.copy(student), 422)
        self.assertEqual(len(self.rides_of(student)), 1)

    def test_at_most_a_bulk_run_of_students(self) -> None:
        students = [Student() for _ in range(BULK_ASSIGN_MAX + 1)]

        self.assert_refused(self.copy(*students), 400, "student_ids")

    def test_the_copy_locks_as_every_new_ride_does_and_the_preview_locks_nothing(self) -> None:
        self.full_line(capacity=9)
        students = [self.old_ride().student for _ in range(2)]

        with CaptureQueriesContext(connection) as previewing:
            self.checks()
        with CaptureQueriesContext(connection) as copying:
            self.outcomes(self.copy(*students))

        self.assertEqual(locked_tables(previewing), [])
        self.assertEqual(
            locked_tables(copying),
            ["students", "routes", "vehicles", "student_transport_assignments"],
        )

    def test_preview_reads_do_not_grow_with_the_riders(self) -> None:
        def reads() -> int:
            with CaptureQueriesContext(connection) as captured:
                self.checks()
            return len(captured)

        self.old_ride()
        self.checks()  # fills the per-process caches
        one = reads()
        for _ in range(3):
            self.old_ride(drop_stop=self.gate)

        self.assertEqual(reads(), one)


class CopyScopeTests(CopyTestCase):
    def test_both_need_the_assign_key(self) -> None:
        student = self.old_ride().student
        self.sign_in(*(key for key in MANAGER_KEYS if key != ASSIGN))

        self.assertEqual(self.preview().status_code, 403)
        self.assertEqual(self.copy(student).status_code, 403)

    def test_students_the_caller_may_not_read_are_only_counted(self) -> None:
        student = self.old_ride().student
        self.sign_in(*(key for key in MANAGER_KEYS if key != STUDENT_VIEW))

        preview = self.previewed()

        self.assertEqual((preview["riders"], preview["unreachable_riders"]), ([], 1))
        self.assertEqual(self.outcomes(self.copy(student)), {str(student.pk): ("not_found", None)})

    def test_a_campus_manager_copies_their_campus_only(self) -> None:
        with tenant_context(self.tenant.id):
            far = CampusFactory(tenant=self.tenant)
        route = self.route(campus=self.campus)
        mine = self.old_ride(route=route).student
        moved = self.old_ride(self.student(campus=far), route).student
        shared = self.old_ride().student
        self.sign_in(*MANAGER_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        self.assertEqual(self.checks(route_id=route.pk), {str(mine.pk): ("ready", None)})
        self.assertEqual(self.previewed(route_id=route.pk)["unreachable_riders"], 1)
        self.assertEqual(
            self.outcomes(self.copy(mine, moved, route_id=route.pk)),
            {str(mine.pk): ("assigned", None), str(moved.pk): ("not_found", None)},
        )
        # `self.line` serves every campus.
        self.assertEqual(self.preview().status_code, 403)
        self.assertEqual(self.copy(shared).status_code, 403)

    def test_another_schools_rows_do_not_exist(self) -> None:
        self.allow(*MANAGER_KEYS)
        student = self.old_ride().student
        other = TenantFactory()
        with tenant_context(other.id):
            foreign_route = RouteFactory(tenant=other)
            foreign_session = AcademicSessionFactory(tenant=other)
            foreign_student = StudentFactory(tenant=other, campus=CampusFactory(tenant=other))

        for field, row in (
            ("route_id", foreign_route),
            ("source_session_id", foreign_session),
            ("academic_session_id", foreign_session),
        ):
            with self.subTest(field):
                self.assert_refused(self.preview(**{field: row.pk}), 400, field)
                self.assert_refused(self.copy(student, **{field: row.pk}), 400, field)
        self.assertEqual(
            self.outcomes(self.copy(foreign_student)),
            {str(foreign_student.pk): ("not_found", None)},
        )
