"""Bill now for a month's riders, from the billing reconciliation (transport.md §13)."""

from __future__ import annotations

import datetime
import uuid
from unittest import mock

from django.utils import timezone
from rest_framework_simplejwt.tokens import AccessToken

from apps.fees_finance import services as fees_services
from apps.fees_finance.models import FeeInvoice, FeeStructureStatus
from apps.fees_finance.tests.charge_base import OCT, SEP
from apps.school_organization.tests.factories import AcademicSessionFactory, CampusFactory
from apps.student_management.models import EnrollmentStatus, StudentEnrollment
from apps.student_management.tests.factories import StudentEnrollmentFactory
from apps.transport.models import Route
from apps.transport.reports.bill_riders import bill_riders
from apps.transport.settings.services import update_transport_settings
from apps.transport.tasks import bill_riders_task
from apps.transport.tests.factories import TenantFactory, UserFactory, authenticate, grant
from apps.transport.tests.test_billing_concurrency import BillingRaceTestCase
from apps.transport.tests.test_charges import MONTHLY, RiderBillingTestCase
from core.api.exceptions import DomainRuleViolation
from core.audit.models import AuditLog
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.tests.base import assert_sent_on_commit
from core.rbac.impersonation import (
    ACTOR_CLAIM,
    GRANT_CLAIM,
    LiveGrant,
    get_current_impersonation,
)
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_atomic, tenant_context

URL = "/api/v1/transport-reports/billing-reconciliation:bill-now"
REPORT_VIEW = "transport.report.view"
INVOICE_CREATE = "fees.invoice.create"


class BillRidersTestCase(RiderBillingTestCase):
    def setUp(self) -> None:
        super().setUp()
        grant(self.user, REPORT_VIEW)
        clock = mock.patch(
            "apps.transport.charges.local_date_for", return_value=datetime.date(2026, 9, 20)
        )
        clock.start()
        self.addCleanup(clock.stop)

    def leave(self, index: int = 0) -> None:
        """A leaver is in no later run, so what they owe needs Bill now."""
        self.change(self.enrollments[index], status=EnrollmentStatus.WITHDRAWN)

    def count(self, month: datetime.date = SEP, **params) -> tuple[int, int, int]:
        """The riders to bill, then those left out: no fee structure, no price."""
        response = self.client.get(URL, {"month": month.isoformat(), **params})
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        return data["riders"], data["no_fee_structure"], data["no_price"]

    def post(self, month: datetime.date = SEP, *, key: str | None = None, **body):
        return self.client.post(
            URL,
            {"month": month.isoformat(), **body},
            format="json",
            headers={"Idempotency-Key": key or str(uuid.uuid4())},
        )

    def run_job(self, job_id: str, *, user=None) -> BackgroundJob:
        actor = user or self.user
        bill_riders_task(tenant_id=str(self.tenant.pk), job_id=job_id, actor_id=str(actor.pk))
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.get(pk=job_id)

    def bill(self, month: datetime.date = SEP, *, user=None, **body) -> dict:
        response = self.post(month, **body)
        self.assertEqual(response.status_code, 202, response.content)
        job = self.run_job(response.json()["data"]["job_id"], user=user)
        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        return job.result

    def assert_result(self, result: dict, *, billed: int, nothing_owed: int = 0) -> None:
        self.assertEqual(result, {"billed": billed, "nothing_owed": nothing_owed, "refused": []})


class BillRidersTests(BillRidersTestCase):
    def test_a_month_invoiced_before_the_head_was_chosen_is_billed_in_bulk(self) -> None:
        """The whole way out of the late-modules audit's M1."""
        self.configure(fee_head_id=None, billing_starts_on=None)
        riders = self.students[:2]
        for student in riders:
            self.ride(student)
        self.generate(self.structure)

        with (
            tenant_context(self.tenant.id),
            mock.patch("apps.transport.settings.services.local_date_for", return_value=OCT),
        ):
            update_transport_settings(
                tenant_id=self.tenant.pk,
                changes={"fee_head_id": self.transport_head.pk},
                actor_id=self.user.pk,
                may_change_approval=False,
            )
        refused = self.client.get(URL, {"month": SEP.isoformat()})
        self.assertEqual(refused.status_code, 422, refused.content)
        (detail,) = refused.json()["error"]["details"]
        self.assertEqual(detail["field"], "month")
        self.assertIn("starts in October 2026", detail["issue"])
        self.assertIn("First month to bill", detail["issue"])
        self.assertEqual(self.post().status_code, 422)

        with tenant_context(self.tenant.id):
            update_transport_settings(
                tenant_id=self.tenant.pk,
                changes={"billing_starts_on": SEP},
                actor_id=self.user.pk,
                may_change_approval=False,
            )
        self.assertEqual(self.count(), (2, 0, 0))

        self.assert_result(self.bill(), billed=2)

        for student in riders:
            self.assertEqual(self.months_billed(fee_invoice__student=student), {SEP: MONTHLY})
        self.assertEqual(self.months_billed(fee_invoice__student=self.students[2]), {})

    def test_a_second_run_bills_nothing(self) -> None:
        self.ride()
        self.leave()
        self.assert_result(self.bill(), billed=1)

        self.assertEqual(self.count(), (0, 0, 0))
        self.assert_result(self.bill(), billed=0)

        self.assertEqual(len(self.charge_lines()), 1)

    def test_a_job_delivered_twice_runs_once(self) -> None:
        self.ride()
        self.leave()
        job_id = self.post().json()["data"]["job_id"]
        self.run_job(job_id)

        with mock.patch("apps.transport.reports.bill_riders.bill_riders") as again:
            job = self.run_job(job_id)

        again.assert_not_called()
        self.assert_result(job.result, billed=1)

    def test_one_key_queues_one_job(self) -> None:
        first, second = self.post(key="same"), self.post(key="same")

        self.assertEqual(first.status_code, 202, first.content)
        self.assertEqual(first.json()["data"], second.json()["data"])
        with tenant_context(self.tenant.id):
            self.assertEqual(BackgroundJob.objects.count(), 1)

    def test_the_idempotency_key_is_required(self) -> None:
        response = self.client.post(URL, {"month": SEP.isoformat()}, format="json")

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["error"]["code"], "idempotency_key_required")

    def test_the_job_is_sent_only_once_the_request_commits(self) -> None:
        job = assert_sent_on_commit(
            self, bill_riders_task, self.post, tenant_id=self.tenant.pk, actor_id=self.user.pk
        )

        self.assertEqual(
            job.payload, {"month": SEP.isoformat(), "campus_id": None, "impersonated_by": None}
        )

    def test_one_refusal_leaves_the_rest_billed(self) -> None:
        for index, student in enumerate(self.students):
            self.ride(student)
            self.leave(index)
        failures = {
            self.students[0].pk: DomainRuleViolation({"non_field": "This one is refused."}),
            self.students[1].pk: RuntimeError("secret"),
        }
        real = fees_services.invoice_student_charges

        def bill(*, student_id, **options):
            if student_id in failures:
                raise failures[student_id]
            return real(student_id=student_id, **options)

        with mock.patch.object(fees_services, "invoice_student_charges", side_effect=bill):
            result = self.bill()

        self.assertEqual((result["billed"], result["nothing_owed"]), (1, 0))
        reasons = {row["student_id"]: row["reason"] for row in result["refused"]}
        self.assertEqual(reasons[str(self.students[0].pk)], "This one is refused.")
        self.assertNotIn("secret", reasons[str(self.students[1].pk)])
        self.assertEqual(len(reasons), 2)
        self.assertEqual(
            {row["admission_number"] for row in result["refused"]},
            {student.admission_number for student in self.students[:2]},
        )
        self.assertEqual(self.months_billed(fee_invoice__student=self.students[2]), {SEP: MONTHLY})

    def test_a_rider_billed_meanwhile_owes_nothing(self) -> None:
        self.ride()
        self.leave()
        real = fees_services.invoice_student_charges

        def billed_first(**options):
            real(**options)
            return real(**options)

        with mock.patch.object(fees_services, "invoice_student_charges", side_effect=billed_first):
            self.assert_result(self.bill(), billed=0, nothing_owed=1)

        self.assertEqual(len(self.charge_lines()), 1)

    def test_the_family_is_told_and_the_invoice_is_audited(self) -> None:
        self.ride()
        self.leave()

        with (
            mock.patch("apps.fees_finance.bill_now.notify_invoice_issued.delay") as notify,
            mock.patch.object(bill_riders_task, "apply_async"),
            self.captureOnCommitCallbacks(execute=True),
        ):
            self.bill()

        invoice = self.invoice()
        notify.assert_called_once_with(tenant_id=str(self.tenant.pk), invoice_id=str(invoice.pk))
        entry = AuditLog.objects.get(action="create", resource_id=invoice.pk)
        self.assertEqual((entry.tenant_id, entry.actor_id), (self.tenant.pk, self.user.pk))
        self.assertEqual(entry.after["invoice_no"], invoice.invoice_no)

    def test_the_operator_who_started_the_job_is_on_the_invoices_row(self) -> None:
        self.ride()
        self.leave()
        live = LiveGrant(
            grant_id=uuid.uuid4(),
            operator_id=uuid.uuid4(),
            operator_name="Support",
            expires_at=timezone.now() + datetime.timedelta(minutes=5),
        )
        token = AccessToken.for_user(self.user)
        token[GRANT_CLAIM] = str(live.grant_id)
        token[ACTOR_CLAIM] = {"sub": str(live.operator_id)}
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")

        with mock.patch("core.rbac.impersonation.check_grant", return_value=live):
            self.assert_result(self.bill(), billed=1)

        self.assertIsNone(get_current_impersonation())
        entry = AuditLog.objects.get(action="create", resource_id=self.invoice().pk)
        self.assertEqual((entry.actor_id, entry.impersonated_by), (self.user.pk, live.operator_id))

    def test_an_operator_named_in_the_body_is_ignored(self) -> None:
        self.ride()
        self.leave()

        self.assert_result(self.bill(impersonated_by=str(uuid.uuid4())), billed=1)

        entry = AuditLog.objects.get(action="create", resource_id=self.invoice().pk)
        self.assertEqual(entry.actor_id, self.user.pk)
        self.assertIsNone(entry.impersonated_by)


class RidersToBillTests(BillRidersTestCase):
    def test_a_rider_a_later_run_bills_is_not_counted(self) -> None:
        self.ride()

        self.assertEqual(self.count(), (0, 0, 0))

    def test_a_rider_with_no_price_is_counted_apart_and_not_billed(self) -> None:
        """Once only, though each also has a priced ride: a leaver, and one no structure covers."""
        moved_on = datetime.date(2026, 9, 15)
        for student in self.students[:2]:
            self.ride(student, end=moved_on - datetime.timedelta(days=1))
            self.ride(student, route=self.route(None), start=moved_on)
        self.leave(1)
        self.change(self.structure, status=FeeStructureStatus.ARCHIVED)

        self.assertEqual(self.count(), (0, 0, 2))
        self.assert_result(self.bill(), billed=0)

    def test_a_rider_no_structure_covers_is_counted_apart_and_not_billed(self) -> None:
        """The leaver is billed all the same: no structure would bring them back into a run."""
        self.ride()
        self.ride(self.students[1])
        self.leave(1)
        self.change(self.structure, status=FeeStructureStatus.ARCHIVED)

        self.assertEqual(self.count(), (1, 1, 0))
        self.assert_result(self.bill(), billed=1)

        self.assertEqual(self.months_billed(fee_invoice__student=self.student), {})

    def test_a_passed_over_ride_is_billed_after_its_structure_is_archived(self) -> None:
        self.reprice(None)
        self.ride()
        self.generate(self.structure)
        self.reprice(MONTHLY)
        self.change(self.structure, status=FeeStructureStatus.ARCHIVED)

        self.assertEqual(self.count(), (1, 0, 0))
        self.assert_result(self.bill(), billed=1)

        self.assertEqual(self.months_billed(), {SEP: MONTHLY})

    def test_a_finished_session_is_billed_after_its_structure_is_archived(self) -> None:
        self.ride()
        self.change(self.structure, status=FeeStructureStatus.ARCHIVED)
        after = self.session.end_date + datetime.timedelta(days=1)

        with mock.patch("apps.transport.charges.local_date_for", return_value=after):
            self.assertEqual(self.count(), (1, 0, 0))
            self.assert_result(self.bill(), billed=1)

        self.assertEqual(self.months_billed(), {SEP: MONTHLY})

    def test_a_deleted_student_is_left_out(self) -> None:
        self.ride()
        self.leave()
        self.change(self.student, deleted_at=timezone.now())

        self.assertEqual(self.count(), (0, 0, 0))

    def test_a_school_with_no_fee_head_is_refused(self) -> None:
        self.ride()
        self.leave()
        self.configure(fee_head_id=None)

        self.assertEqual(self.client.get(URL, {"month": SEP.isoformat()}).status_code, 422)
        self.assertEqual(self.post().status_code, 422)

    def test_settings_changed_before_the_job_runs_fail_it_with_the_reason(self) -> None:
        job_id = self.post().json()["data"]["job_id"]
        self.configure(billing_starts_on=OCT.isoformat())

        job = self.run_job(job_id)

        self.assertEqual(job.status, JobStatus.FAILED)
        self.assertIn("starts in October 2026", job.error)


class TwoSessionTests(BillRidersTestCase):
    """The first student's session ends on 14 September and their next one starts the day after."""

    def setUp(self) -> None:
        super().setUp()
        starts_on = datetime.date(2026, 9, 15)
        self.change(self.session, end_date=starts_on - datetime.timedelta(days=1))
        with tenant_context(self.tenant.id):
            self.next_session = AcademicSessionFactory(tenant=self.tenant, start_date=starts_on)
            self.next_enrollment = StudentEnrollmentFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.next_session,
                school_class=self.school_class,
                section=self.section,
                enrollment_date=starts_on,
            )

    def ride_next(self, route: Route | None = None) -> None:
        self.ride(
            route=route,
            start=self.next_session.start_date,
            academic_session=self.next_session,
        )

    def owe_in_both(self) -> None:
        self.ride()
        self.ride_next()
        self.change(self.next_enrollment, status=EnrollmentStatus.WITHDRAWN)

    def invoiced_sessions(self) -> list[uuid.UUID]:
        with tenant_context(self.tenant.id):
            invoices = FeeInvoice.objects.filter(student=self.student)
            return list(invoices.values_list("academic_session_id", flat=True))

    def test_a_student_owing_in_both_is_counted_once_and_billed_for_each(self) -> None:
        self.owe_in_both()

        self.assertEqual(self.count(), (1, 0, 0))
        self.assert_result(self.bill(), billed=1)

        self.assertCountEqual(self.invoiced_sessions(), [self.session.pk, self.next_session.pk])

    def test_a_student_with_anything_to_bill_is_not_counted_as_left_out(self) -> None:
        self.ride()
        self.ride_next()
        self.assertEqual(self.count(), (1, 0, 0), "no structure covers the next session")

        self.change(self.line, default_fee_amount=None)
        self.change(self.next_enrollment, status=EnrollmentStatus.WITHDRAWN)
        self.assertEqual(self.count(), (0, 0, 1), "neither ride has a price")

    def test_a_missing_price_comes_before_a_missing_structure(self) -> None:
        self.ride(route=self.route(None))
        self.ride_next()

        self.assertEqual(self.count(), (0, 0, 1))

    def test_a_student_refused_for_one_session_counts_as_refused_only(self) -> None:
        self.owe_in_both()
        real = fees_services.invoice_student_charges

        def bill(*, session_id, **options):
            if session_id == self.next_session.pk:
                raise DomainRuleViolation({"non_field": "This one is refused."})
            return real(session_id=session_id, **options)

        with mock.patch.object(fees_services, "invoice_student_charges", side_effect=bill):
            result = self.bill()

        self.assertEqual((result["billed"], result["nothing_owed"]), (0, 0))
        (row,) = result["refused"]
        self.assertEqual(row["student_id"], str(self.student.pk))
        self.assertEqual(row["session_id"], str(self.next_session.pk))
        self.assertEqual(row["session_name"], self.next_session.name)
        self.assertEqual(self.invoiced_sessions(), [self.session.pk])


class BillRidersAccessTests(BillRidersTestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.elsewhere = CampusFactory(tenant=self.tenant)
        self.change(self.students[1], campus=self.elsewhere)
        for index in (0, 1):
            self.ride(self.students[index])
            self.leave(index)

    def test_either_keys_scope_limits_who_is_billed(self) -> None:
        for narrow, wide in ((REPORT_VIEW, INVOICE_CREATE), (INVOICE_CREATE, REPORT_VIEW)):
            with self.subTest(narrow=narrow):
                clerk = UserFactory(tenant=self.tenant)
                grant(clerk, narrow, scope=RecordScope.CAMPUS, scope_ref=self.elsewhere.pk)
                grant(clerk, wide)
                authenticate(self.client, clerk)

                self.assertEqual(self.count(), (1, 0, 0))

        self.assert_result(self.bill(user=clerk), billed=1)

        self.assertEqual(self.months_billed(fee_invoice__student=self.student), {})
        self.assertEqual(self.months_billed(fee_invoice__student=self.students[1]), {SEP: MONTHLY})

    def test_a_campus_narrows_it(self) -> None:
        self.assertEqual(self.count(), (2, 0, 0))
        campus = str(self.elsewhere.pk)
        self.assertEqual(self.count(campus=campus), (1, 0, 0))

        self.assert_result(self.bill(campus=campus), billed=1)

        self.assertEqual(self.months_billed(fee_invoice__student=self.student), {})

    def test_another_schools_campus_is_not_found(self) -> None:
        other = TenantFactory()
        with tenant_context(other.id):
            campus = str(CampusFactory(tenant=other).pk)

        response = self.client.get(URL, {"month": SEP.isoformat(), "campus": campus})

        self.assertEqual(response.status_code, 404)
        self.assertEqual(self.post(campus=campus).status_code, 404)

    def test_both_keys_are_required(self) -> None:
        for key in (REPORT_VIEW, INVOICE_CREATE):
            with self.subTest(only=key):
                clerk = UserFactory(tenant=self.tenant)
                grant(clerk, key)
                authenticate(self.client, clerk)

                response = self.client.get(URL, {"month": SEP.isoformat()})
                self.assertEqual(response.status_code, 403)
                self.assertEqual(self.post().status_code, 403)


class BillRidersCommitTests(BillingRaceTestCase):
    """Real commits: under `TestCase` the notice would never be sent."""

    def test_a_notice_that_cannot_be_queued_leaves_the_rider_billed(self) -> None:
        self.stored_ride(self.rider)
        with tenant_atomic(self.tenant.id):
            grant(self.user, REPORT_VIEW, INVOICE_CREATE)
            StudentEnrollment.objects.filter(student=self.rider).update(
                status=EnrollmentStatus.WITHDRAWN
            )

        with mock.patch(
            "apps.fees_finance.bill_now.notify_invoice_issued.delay",
            side_effect=ConnectionError("broker down"),
        ) as notify:
            result = bill_riders(
                tenant_id=self.tenant.pk,
                user=self.user,
                actor_id=self.user.pk,
                month=self.today.replace(day=1),
                campus_id=None,
                on_rider=lambda done, total: None,
            )

        notify.assert_called_once()
        self.assertEqual(result, {"billed": 1, "nothing_owed": 0, "refused": []})
        with tenant_atomic(self.tenant.id):
            self.assertEqual(FeeInvoice.objects.count(), 1)
