"""What happens to a student's ride when they leave (plan decision 13)."""

from __future__ import annotations

import datetime

from apps.academics.promotions import services as promotions
from apps.academics.promotions.tests.test_promotion import PREPARE_KEYS, PromotionTestCase
from apps.fees_finance.models import StudentChargeStatus
from apps.fees_finance.tests.charge_base import SEP
from apps.school_organization.tests.factories import AcademicSessionFactory, SectionFactory
from apps.student_management.models import EnrollmentStatus, TransferType
from apps.student_management.services import approve_transfer, complete_transfer, request_transfer
from apps.transport.assignments.exit import MAX_LATE_DAYS, end_on_exit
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
from apps.transport.tests.test_charges import RiderBillingTestCase
from core.audit.models import AuditLog
from core.tenancy.context import tenant_context


class ExitTests(AssignmentTestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.students")
        self.allow(*MANAGER_KEYS, "students.student.withdraw", "students.student.delete")
        self.leaver = self.student()

    def withdraw(self, on: datetime.date | None = None) -> None:
        response = self.client.post(
            f"/api/v1/students/{self.leaver.pk}:withdraw",
            {"reason": "Family relocation", "effective_date": (on or self.today).isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.json())

    def complete(
        self,
        transfer_type: str,
        *,
        section=None,
        effective_date: datetime.date | None = None,
        **fields,
    ) -> None:
        requester = UserFactory(tenant=self.tenant)
        with tenant_context(self.tenant.id):
            transfer = request_transfer(
                student=self.leaver,
                transfer_type=transfer_type,
                reason="Family relocation.",
                effective_date=effective_date or self.today,
                from_campus=self.campus,
                actor_id=requester.pk,
                tenant_id=self.tenant.id,
                **fields,
            )
            approve_transfer(transfer=transfer, actor_id=self.user.pk)
            complete_transfer(transfer=transfer, actor_id=self.user.pk, section=section)

    def assert_ended(self, ride: StudentTransportAssignment, on: datetime.date) -> None:
        ride = self.reload(ride)
        self.assertEqual((ride.status, ride.end_date), (AssignmentStatus.ENDED, on))

    def assert_ended_today(self, ride: StudentTransportAssignment) -> None:
        self.assert_ended(ride, self.today)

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

    def test_a_withdrawal_recorded_late_ends_the_ride_on_the_leaving_date(self) -> None:
        left = self.today - 10 * DAY
        before = self.ride(
            self.leaver, status=AssignmentStatus.ENDED, start_date=left - 9 * DAY, end_date=left
        )
        # Ended already, but after the leaving date.
        ride = self.ride(
            self.leaver,
            status=AssignmentStatus.ENDED,
            start_date=left - 5 * DAY,
            end_date=self.today - DAY,
        )
        later = self.ride(self.leaver, self.route(), start_date=left + DAY)

        self.withdraw(on=left)

        # The ride that started after that day is gone.
        self.assertEqual([row.pk for row in self.rides_of(self.leaver)], [before.pk, ride.pk])
        self.assert_ended(ride, left)
        self.assertEqual(self.reload(before).updated_at, before.updated_at)
        for changed, removed in ((ride, False), (later, True)):
            audit = AuditLog.objects.get(resource_id=changed.pk, action="student_exit")
            expected = {
                "start_date": changed.start_date.isoformat(),
                "previous_end_date": changed.end_date and changed.end_date.isoformat(),
                "last_day": left.isoformat(),
                "removed": removed,
            }
            self.assertEqual({key: audit.after[key] for key in expected}, expected)

    def test_a_date_long_before_the_enrollment_counts_as_today(self) -> None:
        with tenant_context(self.tenant.id):
            last_session = AcademicSessionFactory(
                tenant=self.tenant,
                start_date=self.session.start_date - 365 * DAY,
                end_date=self.session.start_date - DAY,
            )
        for left in (datetime.date(2016, 9, 1), self.today - 365 * DAY):
            with self.subTest(left=left):
                self.leaver = self.student()
                self.enroll(self.leaver, last_session, status=EnrollmentStatus.PROMOTED)
                past = self.ride(
                    self.leaver,
                    academic_session=last_session,
                    start_date=last_session.start_date + 90 * DAY,
                )
                ride = self.ride(self.leaver)

                self.withdraw(on=left)

                self.assertEqual([row.pk for row in self.rides_of(self.leaver)], [past.pk, ride.pk])
                self.assertEqual(self.reload(past).updated_at, past.updated_at)
                self.assert_ended_today(ride)

    def test_leaving_just_before_a_promotion_recorded_after_it_is_not_a_mistake(self) -> None:
        promoted_on = self.today - 9 * DAY
        with tenant_context(self.tenant.id):
            old, new = (
                AcademicSessionFactory(tenant=self.tenant, start_date=start, end_date=end)
                for start, end in (
                    (promoted_on - 365 * DAY, promoted_on - DAY),
                    (promoted_on, promoted_on + 364 * DAY),
                )
            )
        leaver = self.leaver = self.student(enrolled=False)
        self.enroll(leaver, old, status=EnrollmentStatus.PROMOTED)
        self.enroll(leaver, new)
        ride = self.ride(leaver, academic_session=old, start_date=promoted_on - 60 * DAY)
        self.ride(leaver, academic_session=new, start_date=promoted_on)
        left = promoted_on - 7 * DAY

        self.withdraw(on=left)

        # The new session's ride is gone.
        self.assertEqual([row.pk for row in self.rides_of(leaver)], [ride.pk])
        self.assert_ended(ride, left)

    def test_how_late_a_date_before_the_enrollment_may_be_recorded(self) -> None:
        # Enrolled 100 days ago, so both dates are before that.
        for days, last_days in ((MAX_LATE_DAYS, []), (MAX_LATE_DAYS + 1, [self.today])):
            with self.subTest(days=days):
                self.leaver = self.student()
                self.ride(self.leaver)

                self.withdraw(on=self.today - days * DAY)

                self.assertEqual([row.end_date for row in self.rides_of(self.leaver)], last_days)

    def test_an_enrollment_still_to_start_does_not_make_the_date_a_mistake(self) -> None:
        with tenant_context(self.tenant.id):
            current, coming = (
                AcademicSessionFactory(
                    tenant=self.tenant, start_date=start, end_date=start + 364 * DAY
                )
                for start in (self.today - 300 * DAY, self.today + 65 * DAY)
            )
        self.leaver = self.student(enrolled=False)
        self.enroll(self.leaver, current, status=EnrollmentStatus.PROMOTED)
        self.enroll(self.leaver, coming)
        ride = self.ride(self.leaver, academic_session=current, start_date=self.today - 290 * DAY)
        left = self.today - (MAX_LATE_DAYS + 10) * DAY

        self.withdraw(on=left)

        self.assert_ended(ride, left)

    def test_a_running_ride_ends_on_the_leaving_date_and_never_after_today(self) -> None:
        for days, last_day in ((-10, self.today - 10 * DAY), (0, self.today), (10, self.today)):
            with self.subTest(days=days):
                self.leaver = self.student()
                ride = self.ride(self.leaver)

                self.withdraw(on=self.today + days * DAY)

                self.assert_ended(ride, last_day)

    def test_a_transfer_recorded_late_ends_the_ride_on_its_date(self) -> None:
        ride = self.ride(self.leaver)
        left = self.today - 10 * DAY

        self.complete(
            TransferType.OUTGOING, external_school_name="Another School", effective_date=left
        )

        self.assert_ended(ride, left)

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


class InvoicedRideExitTests(RiderBillingTestCase):
    def test_what_was_invoiced_stays_invoiced(self) -> None:
        """Whether the ride is cut short by the leaving date or removed by it."""
        stayed, joined_late = self.students[:2]
        cut = self.ride(stayed)
        self.ride(joined_late, start=SEP)
        self.generate(self.structure)

        for student, left in ((stayed, SEP + 9 * DAY), (joined_late, SEP - DAY)):
            with tenant_context(self.tenant.id):
                end_on_exit(student_id=student.pk, actor_id=self.user.pk, left_on=left)

        with tenant_context(self.tenant.id):
            rides = StudentTransportAssignment.objects.alive().values_list("pk", "end_date")
            self.assertEqual(list(rides), [(cut.pk, SEP + 9 * DAY)])
        for student in (stayed, joined_late):
            (charge,) = self.charges(student=student)
            self.assertEqual(charge.status, StudentChargeStatus.INVOICED)
            self.assertEqual(len(self.charge_lines(fee_invoice=self.invoice(student))), 1)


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
