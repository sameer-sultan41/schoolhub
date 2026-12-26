"""What happens to a student's ride when they leave (plan decision 13)."""

from __future__ import annotations

import datetime

from apps.academics.promotions import services as promotions
from apps.academics.promotions.tests.test_promotion import PREPARE_KEYS, PromotionTestCase
from apps.school_organization.tests.factories import AcademicSessionFactory, SectionFactory
from apps.student_management.models import TransferType
from apps.student_management.services import approve_transfer, complete_transfer, request_transfer
from apps.transport.assignments.riders import route_rider_counts
from apps.transport.models import AssignmentStatus, StudentTransportAssignment
from apps.transport.tests.assignment_base import DAY, MANAGER_KEYS, RIDES, AssignmentTestCase
from apps.transport.tests.factories import (
    CampusFactory,
    RouteFactory,
    RouteStopFactory,
    UserFactory,
    authenticate,
    enable_feature,
)
from core.audit.models import AuditLog
from core.tenancy.context import tenant_context


class ExitTests(AssignmentTestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.students")
        self.allow(*MANAGER_KEYS, "students.student.withdraw", "students.student.delete")
        self.leaver = self.student()

    def withdraw(self) -> None:
        response = self.client.post(
            f"/api/v1/students/{self.leaver.pk}:withdraw",
            {"reason": "Family relocation", "effective_date": self.today.isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.json())

    def complete(self, transfer_type: str, *, section=None, **fields) -> None:
        requester = UserFactory(tenant=self.tenant)
        with tenant_context(self.tenant.id):
            transfer = request_transfer(
                student=self.leaver,
                transfer_type=transfer_type,
                reason="Family relocation.",
                effective_date=self.today,
                from_campus=self.campus,
                actor_id=requester.pk,
                tenant_id=self.tenant.id,
                **fields,
            )
            approve_transfer(transfer=transfer, actor_id=self.user.pk)
            complete_transfer(transfer=transfer, actor_id=self.user.pk, section=section)

    def assert_ended_today(self, ride: StudentTransportAssignment) -> None:
        ride = self.reload(ride)
        self.assertEqual((ride.status, ride.end_date), (AssignmentStatus.ENDED, self.today))

    def test_withdrawal_ends_ride_without_waiver(self) -> None:
        ride = self.ride(self.leaver)
        staying = self.ride()

        self.withdraw()

        self.assert_ended_today(ride)
        self.assertEqual(self.reload(staying).status, AssignmentStatus.ACTIVE)
        audit = AuditLog.objects.get(resource_id=ride.pk, action="student_exit")
        self.assertEqual(audit.actor_id, self.user.pk)

    def test_outgoing_transfer_ends_ride(self) -> None:
        ride = self.ride(self.leaver)

        self.complete(TransferType.OUTGOING, external_school_name="Another School")

        self.assert_ended_today(ride)

    def test_moving_campus_keeps_the_ride(self) -> None:
        ride = self.ride(self.leaver)
        with tenant_context(self.tenant.id):
            destination = CampusFactory(tenant=self.tenant)
            section = SectionFactory(
                tenant=self.tenant, school_class=self.school_class, campus=destination
            )

        self.complete(TransferType.INTER_CAMPUS, to_campus=destination, section=section)

        self.assertEqual(self.reload(ride).status, AssignmentStatus.ACTIVE)

    def test_deleting_the_student_ends_ride(self) -> None:
        ride = self.ride(self.leaver)

        response = self.client.delete(f"/api/v1/students/{self.leaver.pk}")

        self.assertEqual(response.status_code, 204, response.content)
        self.assert_ended_today(ride)

    def test_future_ride_removed_on_exit(self) -> None:
        self.ride(self.leaver, start_date=self.today + DAY)

        self.withdraw()

        self.assertEqual(self.rides_of(self.leaver), [])

    def test_exit_cuts_ride_already_ended_for_a_future_date(self) -> None:
        ride = self.ride(self.leaver, status=AssignmentStatus.ENDED, end_date=self.today + 20 * DAY)
        tomorrow = self.today + DAY

        self.withdraw()

        self.assert_ended_today(ride)
        self.assertEqual(self.listed(RIDES, riding_on=tomorrow.isoformat()), [])
        with tenant_context(self.tenant.id):
            counts = route_rider_counts([self.line.pk], from_date=tomorrow)
        self.assertEqual(counts[self.line.pk], 0)

    def test_exit_rejects_pending_request(self) -> None:
        ride = self.ride(self.leaver, status=AssignmentStatus.PENDING)

        self.withdraw()

        ride = self.reload(ride)
        self.assertEqual((ride.status, ride.decided_by), (AssignmentStatus.REJECTED, self.user.pk))

    def test_a_ride_already_over_is_left_alone(self) -> None:
        last_day = self.today - DAY
        ride = self.ride(self.leaver, status=AssignmentStatus.ENDED, end_date=last_day)

        self.withdraw()

        self.assertEqual(self.reload(ride).end_date, last_day)


class GraduationTests(PromotionTestCase):
    def test_graduation_ends_ride(self) -> None:
        self.allow(*PREPARE_KEYS)
        today = self.tenant.local_date()
        with tenant_context(self.tenant.id):
            top_section = SectionFactory(
                tenant=self.tenant, school_class=self.next_class, campus=self.campus
            )
        # In the top class, so the default proposal graduates them.
        student = self.enroll_classmate(school_class=self.next_class, section=top_section)
        with tenant_context(self.tenant.id):
            route = RouteFactory(tenant=self.tenant)
            ride = StudentTransportAssignment.objects.create(
                tenant=self.tenant,
                student=student,
                route=route,
                pickup_stop=RouteStopFactory(tenant=self.tenant, route=route),
                # Its own dates, around the real today.
                academic_session=AcademicSessionFactory(
                    tenant=self.tenant,
                    start_date=today - datetime.timedelta(days=30),
                    end_date=today + datetime.timedelta(days=30),
                ),
                start_date=today - datetime.timedelta(days=10),
            )
        batch_id = self.create_batch(school_class=self.next_class)
        self.assertEqual(self.transition(batch_id, "submit").status_code, 200)
        authenticate(self.client, self.second_user("academics.promotion.approve"))
        self.assertEqual(self.transition(batch_id, "approve").status_code, 200)

        report = promotions.execute_batch(
            batch_id=batch_id, tenant_id=self.tenant.id, actor_id=self.user.pk
        )

        self.assertEqual(report["graduated"], [{"student_id": str(student.pk)}], report)
        with tenant_context(self.tenant.id):
            ride = StudentTransportAssignment.objects.get(pk=ride.pk)
        self.assertEqual((ride.status, ride.end_date), (AssignmentStatus.ENDED, today))
