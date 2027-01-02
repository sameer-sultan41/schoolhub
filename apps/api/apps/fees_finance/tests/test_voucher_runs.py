"""`POST /vouchers:issue-run` and its job: one billing period's bank vouchers (ADR-0086)."""

from __future__ import annotations

import datetime
import functools
import uuid
from contextlib import AbstractContextManager
from decimal import Decimal
from unittest import mock

from django.utils import timezone

from apps.fees_finance import (
    charge_sources,
    documents,
    services,
    voucher_run_views,
    voucher_runs,
)
from apps.fees_finance.models import (
    FeeInvoice,
    FeeVoucher,
    InvoiceStatus,
    Payment,
    PaymentMethod,
    VoucherProvider,
    VoucherStatus,
)
from apps.fees_finance.tasks import print_voucher_run_task
from apps.fees_finance.tests.base import FEATURE, FeesFinanceAPITestCase
from apps.fees_finance.tests.charge_base import SEP, FakeRides, isolate_charge_sources
from apps.fees_finance.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    ClassFactory,
    FeeHeadFactory,
    FeeInvoiceFactory,
    FeeVoucherFactory,
    LedgerAccountFactory,
    SectionFactory,
    StudentEnrollmentFactory,
    StudentFactory,
    UserFactory,
    authenticate,
    disable_feature,
    grant,
)
from core.audit.models import AuditLog
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.tests.base import assert_sent_on_commit, run_on_commit
from core.rbac.cache import evict_rbac_caches
from core.rbac.impersonation import LiveGrant
from core.rbac.models import RecordScope, UserRole
from core.tenancy.context import tenant_context

URL = "/api/v1/vouchers:issue-run"
PERIODS_URL = "/api/v1/voucher-run-periods"
PERIOD = "2026-09"
KEYS = ("fees.invoice.view", "fees.payment.collect")


class VoucherRunTestCase(FeesFinanceAPITestCase):
    """The PDF engine is replaced; `self.printed` holds the HTML each run handed it."""

    def setUp(self) -> None:
        super().setUp()
        self.printed: list[str] = []
        patcher = mock.patch.object(documents, "render_pdf", side_effect=self._render)
        self.render = patcher.start()
        self.addCleanup(patcher.stop)

    def _render(self, html: str) -> bytes:
        self.printed.append(html)
        return b"%PDF-1.7"

    def invoice(self, student: int = 0, **fields) -> FeeInvoice:
        enrollment = fields.pop("enrollment", self.enrollments[student])
        with tenant_context(self.tenant.id):
            return FeeInvoiceFactory(
                tenant=self.tenant,
                **{
                    "student": enrollment.student,
                    "student_enrollment": enrollment,
                    "academic_session": self.session,
                    "period_label": PERIOD,
                    **fields,
                },
            )

    def charge_invoice(self, number: str, student: int = 0, **fields) -> FeeInvoice:
        """As Bill now makes one: no fee structure, and its own number in its label."""
        return self.invoice(student, invoice_no=number, period_label=f"Charges {number}", **fields)

    def voucher(self, invoice: FeeInvoice, **fields) -> FeeVoucher:
        with tenant_context(self.tenant.id):
            return FeeVoucherFactory(
                tenant=self.tenant,
                fee_invoice=invoice,
                student=invoice.student,
                **{"due_date": timezone.localdate() + datetime.timedelta(days=5), **fields},
            )

    def pay(self, invoice: FeeInvoice, amount: str) -> None:
        with tenant_context(self.tenant.id):
            services.record_payment(
                invoice=invoice,
                amount=Decimal(amount),
                method=PaymentMethod.CASH,
                reference_no=None,
                gateway_provider=None,
                actor_id=self.user.pk,
                tenant_id=self.tenant.pk,
            )

    def enroll(self, *, campus=None, school_class=None, section_name: str = "A", **student):
        campus = campus or self.campus
        with tenant_context(self.tenant.id):
            school_class = school_class or self.school_class
            return StudentEnrollmentFactory(
                tenant=self.tenant,
                student=StudentFactory(tenant=self.tenant, campus=campus, **student),
                academic_session=self.session,
                school_class=school_class,
                section=SectionFactory(
                    tenant=self.tenant, school_class=school_class, campus=campus, name=section_name
                ),
            )

    def ask(self, *, key: str | None = None, **body):
        return self.client.post(
            URL,
            {
                "academic_session_id": str(self.session.pk),
                "period_label": PERIOD,
                "provider": VoucherProvider.BANK_BRANCH,
                **body,
            },
            format="json",
            HTTP_IDEMPOTENCY_KEY=key or str(uuid.uuid4()),
        )

    def job_of(self, response) -> BackgroundJob:
        self.assertEqual(response.status_code, 202, response.content)
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])

    def run_vouchers(self, **body) -> BackgroundJob:
        """The whole path: the request, then the task its commit sends."""
        return self.job_of(run_on_commit(self, lambda: self.ask(**body)))

    def work(self, job: BackgroundJob) -> BackgroundJob:
        """Run the worker for a job whose commit callback was never fired."""
        print_voucher_run_task(
            tenant_id=str(self.tenant.pk), job_id=str(job.pk), actor_id=str(job.created_by)
        )
        with tenant_context(self.tenant.id):
            job.refresh_from_db()
        return job

    def sign_in(self, *, campus=None, keys: tuple[str, ...] = KEYS):
        user = UserFactory(tenant=self.tenant)
        scope = (
            {"scope": RecordScope.CAMPUS, "scope_ref": campus.pk}
            if campus
            else {"scope": RecordScope.ALL}
        )
        grant(user, *keys, **scope)
        authenticate(self.client, user)
        return user

    def vouchers(self, **filters) -> list[FeeVoucher]:
        with tenant_context(self.tenant.id):
            return list(FeeVoucher.objects.filter(**filters).select_related("fee_invoice"))

    def invoices_with_vouchers(self) -> set[uuid.UUID]:
        return {voucher.fee_invoice_id for voucher in self.vouchers()}

    def assertCounts(self, job: BackgroundJob, *, issued: int, reprinted: int, skipped: int):
        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        counts = {name: job.result[name] for name in ("issued", "reprinted", "skipped")}
        self.assertEqual(
            counts, {"issued": issued, "reprinted": reprinted, "skipped": skipped}, job.result
        )


class CoverageTests(VoucherRunTestCase):
    def test_every_unpaid_invoice_of_the_period_gets_one_voucher(self) -> None:
        with tenant_context(self.tenant.id):
            last_year = AcademicSessionFactory(tenant=self.tenant)
        owed = [self.invoice(0), self.invoice(1)]
        overdue = self.invoice(2, status=InvoiceStatus.OVERDUE)
        # One live invoice a student and period, so each of these is another student's.
        self.invoice(
            enrollment=self.enroll(section_name="P"),
            status=InvoiceStatus.PAID,
            paid_total=Decimal("1000.00"),
        )
        self.invoice(
            enrollment=self.enroll(section_name="C"),
            status=InvoiceStatus.CANCELED,
            canceled_reason="Wrong structure",
        )
        self.invoice(enrollment=self.enroll(section_name="D"), status=InvoiceStatus.DRAFT)
        self.invoice(enrollment=self.enroll(section_name="L"), academic_session=last_year)
        self.invoice(0, period_label="2026-08")

        job = self.run_vouchers()

        self.assertCounts(job, issued=3, reprinted=0, skipped=0)
        self.assertEqual(self.invoices_with_vouchers(), {row.pk for row in (*owed, overdue)})
        self.assertEqual(len(self.vouchers()), 3)
        self.assertTrue(job.result["result_file_id"])

    def test_class_and_section_narrow_the_run(self) -> None:
        with tenant_context(self.tenant.id):
            other_class = ClassFactory(tenant=self.tenant, level=2)
        in_other_class = self.enroll(school_class=other_class, section_name="B")
        in_other_section = self.enroll(section_name="C")
        first = self.invoice(0)
        by_class = self.invoice(enrollment=in_other_class)
        by_section = self.invoice(enrollment=in_other_section)

        self.run_vouchers(class_id=str(other_class.pk))
        self.assertEqual(self.invoices_with_vouchers(), {by_class.pk})

        self.run_vouchers(section_id=str(in_other_section.section_id))
        self.assertEqual(self.invoices_with_vouchers(), {by_class.pk, by_section.pk})
        self.assertNotIn(first.pk, self.invoices_with_vouchers())

    def test_a_campus_accountant_prints_only_their_campus(self) -> None:
        with tenant_context(self.tenant.id):
            north = CampusFactory(tenant=self.tenant)
        self.invoice(0)
        theirs = self.invoice(enrollment=self.enroll(campus=north))
        self.sign_in(campus=north)

        self.assertCounts(self.run_vouchers(), issued=1, reprinted=0, skipped=0)
        self.assertEqual(self.invoices_with_vouchers(), {theirs.pk})

    def test_the_job_applies_the_scope_again(self) -> None:
        """The student moves between the request and the worker."""
        with tenant_context(self.tenant.id):
            north = CampusFactory(tenant=self.tenant)
        self.sign_in(campus=self.campus)
        stays, moves = self.invoice(0), self.invoice(1)
        job = self.job_of(self.ask())
        with tenant_context(self.tenant.id):
            moves.student.campus = north
            moves.student.save(update_fields=["campus"])

        self.assertCounts(self.work(job), issued=1, reprinted=0, skipped=0)
        self.assertEqual(self.invoices_with_vouchers(), {stays.pk})

    def test_a_moved_student_belongs_to_the_new_campus(self) -> None:
        """In a run and in a single issue: the enrolment's section is still the old campus's."""
        with tenant_context(self.tenant.id):
            north = CampusFactory(tenant=self.tenant)
            self.student.campus = north
            self.student.save(update_fields=["campus"])
        invoice = self.invoice(0)
        single = f"/api/v1/fee-invoices/{invoice.pk}/vouchers"
        body = {"provider": VoucherProvider.EASYPAISA}

        self.sign_in(campus=self.campus)
        self.assertEqual(self.ask().status_code, 422)
        self.assertEqual(self.client.post(single, body, format="json").status_code, 404)

        self.sign_in(campus=north)
        self.assertEqual(self.client.post(single, body, format="json").status_code, 201)
        self.assertCounts(self.run_vouchers(), issued=1, reprinted=0, skipped=0)

    def test_both_keys_are_needed(self) -> None:
        invoice = self.invoice(0)
        self.sign_in(keys=("fees.invoice.view",))
        self.assertEqual(self.ask().status_code, 403)

        self.sign_in(keys=("fees.payment.collect",))
        self.assertEqual(self.ask().status_code, 422)
        single = self.client.post(
            f"/api/v1/fee-invoices/{invoice.pk}/vouchers",
            {"provider": VoucherProvider.EASYPAISA},
            format="json",
        )
        self.assertEqual(single.status_code, 404)

    def test_a_counter_payment_needs_an_invoice_the_caller_can_reach(self) -> None:
        with tenant_context(self.tenant.id):
            north = CampusFactory(tenant=self.tenant)
        invoice = self.invoice(0)

        for campus, status in ((north, 404), (self.campus, 201)):
            with self.subTest(status):
                self.sign_in(campus=campus)
                response = self.client.post(
                    "/api/v1/payments:record",
                    {"fee_invoice": str(invoice.pk), "amount": "100.00", "method": "cash"},
                    format="json",
                    HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()),
                )
                self.assertEqual(response.status_code, status, response.content)

    def test_a_refund_request_needs_a_payment_the_caller_can_reach(self) -> None:
        with tenant_context(self.tenant.id):
            north = CampusFactory(tenant=self.tenant)
        self.pay(self.invoice(0), "100.00")
        with tenant_context(self.tenant.id):
            payment = Payment.objects.get()

        for campus, status in ((north, 404), (self.campus, 201)):
            with self.subTest(status):
                self.sign_in(campus=campus, keys=("fees.payment.refund",))
                response = self.client.post(
                    "/api/v1/refunds:create",
                    {"payment": str(payment.pk), "amount": "50.00", "reason": "Paid twice"},
                    format="json",
                    HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()),
                )
                self.assertEqual(response.status_code, status, response.content)

    def test_the_period_list_counts_what_the_caller_can_collect(self) -> None:
        with tenant_context(self.tenant.id):
            north = CampusFactory(tenant=self.tenant)
        self.invoice(0)
        self.invoice(1)
        self.invoice(0, period_label="Museum trip", issue_date=datetime.date(2026, 9, 5))
        self.invoice(
            0,
            period_label="2026-08",
            status=InvoiceStatus.PAID,
            paid_total=Decimal("1000.00"),
        )
        self.invoice(1, period_label="2026-07", status=InvoiceStatus.DRAFT)
        self.invoice(enrollment=self.enroll(campus=north))
        self.sign_in(campus=self.campus)

        response = self.client.get(PERIODS_URL, {"academic_session_id": str(self.session.pk)})

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(
            response.json()["data"],
            [
                {"period_label": "Museum trip", "charges_only": False, "invoice_count": 1},
                {"period_label": PERIOD, "charges_only": False, "invoice_count": 2},
            ],
        )


class ChargesOnlyTests(VoucherRunTestCase):
    """The invoices Bill now made: one choice and one run, whatever their labels."""

    def periods(self) -> list[dict]:
        response = self.client.get(PERIODS_URL, {"academic_session_id": str(self.session.pk)})
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def ask_for_charges(self, **body):
        """`ask` without its period."""
        return self.client.post(
            URL,
            {
                "academic_session_id": str(self.session.pk),
                "charges_only": True,
                "provider": VoucherProvider.BANK_BRANCH,
                **body,
            },
            format="json",
            HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()),
        )

    def run_charges(self, **body) -> BackgroundJob:
        return self.job_of(run_on_commit(self, lambda: self.ask_for_charges(**body)))

    def test_they_are_one_row_and_titles_that_look_alike_keep_their_own(self) -> None:
        self.charge_invoice("INV-8001", 0, issue_date=datetime.date(2026, 9, 3))
        self.charge_invoice("INV-8002", 1, issue_date=datetime.date(2026, 9, 2))
        self.invoice(0, period_label="Charges for the trip", issue_date=datetime.date(2026, 9, 4))
        # Another invoice's number: a title staff typed, not this invoice's own label.
        self.invoice(1, period_label="Charges INV-8001", issue_date=datetime.date(2026, 9, 1))

        self.assertEqual(
            self.periods(),
            [
                {"period_label": "Charges for the trip", "charges_only": False, "invoice_count": 1},
                {"period_label": None, "charges_only": True, "invoice_count": 2},
                {"period_label": "Charges INV-8001", "charges_only": False, "invoice_count": 1},
            ],
        )

    def test_there_is_no_row_without_one_to_collect(self) -> None:
        self.invoice(0)
        self.charge_invoice("INV-8001", 1, status=InvoiceStatus.PAID, paid_total=Decimal("1000.00"))

        self.assertEqual([row["charges_only"] for row in self.periods()], [False])

    def test_one_run_covers_each_of_them_and_nothing_else(self) -> None:
        billed = [self.charge_invoice("INV-8001", 0), self.charge_invoice("INV-8002", 1)]
        self.invoice(0)
        self.invoice(1, period_label="Charges for the trip")

        self.assertCounts(self.run_charges(), issued=2, reprinted=0, skipped=0)
        self.assertEqual(self.invoices_with_vouchers(), {row.pk for row in billed})

        self.assertCounts(self.run_charges(), issued=0, reprinted=2, skipped=0)

    def test_an_invoice_bill_now_made_is_one_of_them(self) -> None:
        """Through the service, so its label and the filter cannot part."""
        with tenant_context(self.tenant.id):
            head = FeeHeadFactory(
                tenant=self.tenant, ledger_account=LedgerAccountFactory(tenant=self.tenant)
            )
            rides = FakeRides(fee_head_id=head.pk)
            rides.add(self.student)
            isolate_charge_sources(self)
            charge_sources.register_charge_source(rides)
            invoice = services.invoice_student_charges(
                student_id=self.student.pk,
                session_id=self.session.pk,
                through=SEP,
                actor_id=self.user.pk,
            )

        self.assertCounts(self.run_charges(), issued=1, reprinted=0, skipped=0)
        self.assertEqual(self.invoices_with_vouchers(), {invoice.pk})

    def test_a_class_narrows_them_and_a_leaver_is_covered_without_one(self) -> None:
        with tenant_context(self.tenant.id):
            other_class = ClassFactory(tenant=self.tenant, level=2)
        in_class = self.charge_invoice(
            "INV-8001", enrollment=self.enroll(school_class=other_class, section_name="B")
        )
        elsewhere = self.charge_invoice("INV-8002", 0)
        leaver = self.charge_invoice("INV-8003", 1)
        with tenant_context(self.tenant.id):
            FeeInvoice.objects.filter(pk=leaver.pk).update(student_enrollment=None)

        self.run_charges(class_id=str(other_class.pk))
        self.assertEqual(self.invoices_with_vouchers(), {in_class.pk})

        self.assertCounts(self.run_charges(), issued=2, reprinted=1, skipped=0)
        self.assertEqual(self.invoices_with_vouchers(), {in_class.pk, elsewhere.pk, leaver.pk})
        numbers = {row.fee_invoice_id: row.consumer_number for row in self.vouchers()}
        in_print = sorted(numbers, key=lambda pk: self.printed[-1].index(numbers[pk]))
        self.assertEqual(in_print[-1], leaver.pk)

    def test_another_campus_is_neither_counted_nor_printed(self) -> None:
        with tenant_context(self.tenant.id):
            north = CampusFactory(tenant=self.tenant)
        self.charge_invoice("INV-8001", 0)
        theirs = self.charge_invoice("INV-8002", enrollment=self.enroll(campus=north))
        self.sign_in(campus=north)

        self.assertEqual([row["invoice_count"] for row in self.periods()], [1])
        self.run_charges()
        self.assertEqual(self.invoices_with_vouchers(), {theirs.pk})

    def test_the_limit_applies(self) -> None:
        self.charge_invoice("INV-8001", 0)
        self.charge_invoice("INV-8002", 1)

        with mock.patch.object(voucher_runs, "VOUCHER_RUN_MAX", 1):
            response = self.ask_for_charges()

        self.assertEqual(response.status_code, 422, response.content)
        self.assertEqual(response.json()["error"]["meta"]["invoice_count"], 2)

    def test_a_period_or_the_charges_and_not_both(self) -> None:
        self.invoice(0)
        self.charge_invoice("INV-8001", 1)

        for name, response in (
            ("both", self.ask_for_charges(period_label=PERIOD)),
            ("neither", self.ask_for_charges(charges_only=False)),
        ):
            with self.subTest(name):
                self.assertEqual(response.status_code, 400, response.content)
                [detail] = response.json()["error"]["details"]
                self.assertEqual(detail["field"], "period_label")
        with tenant_context(self.tenant.id):
            self.assertFalse(BackgroundJob.objects.exists())

    def test_a_job_queued_before_the_choice_existed_still_runs(self) -> None:
        invoice = self.invoice(0)
        self.charge_invoice("INV-8001", 1)
        job = self.job_of(self.ask())
        with tenant_context(self.tenant.id):
            del job.payload["charges_only"]
            job.save(update_fields=["payload"])

        self.assertCounts(self.work(job), issued=1, reprinted=0, skipped=0)
        self.assertEqual(self.invoices_with_vouchers(), {invoice.pk})


class OpenVoucherTests(VoucherRunTestCase):
    """ADR-0086's table: what an invoice's open vouchers mean for a run."""

    def test_a_second_run_prints_the_same_vouchers(self) -> None:
        self.invoice(0)
        self.invoice(1)
        self.run_vouchers()
        numbers = {voucher.consumer_number for voucher in self.vouchers()}

        job = self.run_vouchers()

        self.assertCounts(job, issued=0, reprinted=2, skipped=0)
        self.assertEqual({row.consumer_number for row in self.vouchers()}, numbers)
        for number in numbers:
            self.assertIn(number, self.printed[-1])

    def test_an_open_voucher_for_another_amount_is_left_alone_and_named(self) -> None:
        invoice = self.invoice(0)
        held = self.voucher(invoice, amount=Decimal("1500.00"))
        self.invoice(1)

        job = self.run_vouchers()

        self.assertCounts(job, issued=1, reprinted=0, skipped=1)
        self.assertEqual(
            job.result["skipped_invoices"],
            [
                {
                    "invoice_id": str(invoice.pk),
                    "invoice_no": invoice.invoice_no,
                    "reason": "open_for_another_amount",
                    "consumer_number": held.consumer_number,
                }
            ],
        )
        self.assertNotIn(held.consumer_number, self.printed[-1])
        self.assertEqual(
            [row.status for row in self.vouchers(fee_invoice=invoice)], [VoucherStatus.ISSUED]
        )

    def test_another_providers_voucher_does_not_stop_this_one(self) -> None:
        invoice = self.invoice(0)
        self.voucher(invoice, provider=VoucherProvider.EASYPAISA, amount=Decimal("1500.00"))

        self.assertCounts(self.run_vouchers(), issued=1, reprinted=0, skipped=0)

    def test_a_voucher_that_lapsed_before_the_sweep_is_replaced(self) -> None:
        invoice = self.invoice(0)
        lapsed = self.voucher(invoice, due_date=timezone.localdate() - datetime.timedelta(days=1))

        self.assertCounts(self.run_vouchers(), issued=1, reprinted=0, skipped=0)

        statuses = {row.pk: row.status for row in self.vouchers(fee_invoice=invoice)}
        self.assertEqual(statuses.pop(lapsed.pk), VoucherStatus.EXPIRED)
        self.assertEqual(list(statuses.values()), [VoucherStatus.ISSUED])

    def test_a_voucher_due_today_is_still_printed(self) -> None:
        self.voucher(self.invoice(0), due_date=timezone.localdate())

        self.assertCounts(self.run_vouchers(), issued=0, reprinted=1, skipped=0)

    def test_the_validity_asked_for_is_the_new_vouchers_last_day(self) -> None:
        self.invoice(0)

        self.run_vouchers(validity_days=3)

        [voucher] = self.vouchers()
        self.assertEqual(voucher.due_date, timezone.localdate() + datetime.timedelta(days=3))


class FailureTests(VoucherRunTestCase):
    def after_issuing(self, change) -> AbstractContextManager:
        """Run ``change`` once the first invoice is settled, before the printing."""
        real = voucher_runs.update_progress_if_due
        pending = [change]

        def update(**kwargs) -> int:
            if pending:
                pending.pop()()
            return real(**kwargs)

        return mock.patch.object(voucher_runs, "update_progress_if_due", side_effect=update)

    def test_a_taken_consumer_number_skips_that_invoice_only(self) -> None:
        blocked = self.invoice(0, invoice_no="INV-7001")
        self.invoice(1, invoice_no="INV-7002")
        other_period = self.invoice(2, period_label="2026-08")
        self.voucher(other_period, consumer_number="BAN700101")

        job = self.run_vouchers()

        self.assertCounts(job, issued=1, reprinted=0, skipped=1)
        [skipped] = job.result["skipped_invoices"]
        self.assertEqual(
            (skipped["invoice_id"], skipped["reason"]), (str(blocked.pk), "could_not_issue")
        )

    def test_an_invoice_paid_after_its_voucher_was_chosen_is_not_printed(self) -> None:
        """A part payment leaves the voucher `issued`, for more than is still owed."""
        for period, paid in (("2026-09", "1000.00"), ("2026-10", "400.00")):
            with self.subTest(paid):
                invoice = self.invoice(0, period_label=period)

                with self.after_issuing(functools.partial(self.pay, invoice, paid)):
                    job = self.run_vouchers(period_label=period)

                self.assertCounts(job, issued=0, reprinted=0, skipped=1)
                [skipped] = job.result["skipped_invoices"]
                self.assertEqual(skipped["reason"], "closed_before_printing")
                self.assertIsNone(job.result["result_file_id"])
                self.assertEqual(self.printed, [])

    def test_an_invoice_canceled_after_its_voucher_was_chosen_is_not_printed(self) -> None:
        """Canceling an invoice leaves its voucher `issued`."""
        invoice = self.invoice(0)

        def cancel() -> None:
            with tenant_context(self.tenant.id):
                services.cancel_invoice(invoice=invoice, reason="Wrong", actor_id=self.user.pk)

        with self.after_issuing(cancel):
            job = self.run_vouchers()

        self.assertCounts(job, issued=0, reprinted=0, skipped=1)

    def test_a_run_that_dies_while_rendering_keeps_its_vouchers(self) -> None:
        for student in range(3):
            self.invoice(student)
        self.render.side_effect = RuntimeError("no memory")

        with self.assertLogs(voucher_runs.logger, "ERROR"):
            failed = self.run_vouchers()

        self.assertEqual(failed.status, JobStatus.FAILED)
        self.assertEqual(failed.error, voucher_runs.RUN_STOPPED)
        self.assertEqual((failed.result["issued"], failed.result["result_file_id"]), (3, None))

        self.render.side_effect = self._render
        self.assertCounts(self.run_vouchers(), issued=0, reprinted=3, skipped=0)

    def test_a_requester_who_may_no_longer_ask_fails_the_job(self) -> None:
        def lose_the_keys(user) -> None:
            UserRole.objects.filter(user=user).delete()
            evict_rbac_caches([user.pk])

        def keep_only_collect(user) -> None:
            lose_the_keys(user)
            grant(user, "fees.payment.collect")
            evict_rbac_caches([user.pk])

        def deactivate(user) -> None:
            user.is_active = False
            user.save(update_fields=["is_active"])

        cases = (
            (voucher_runs.REQUESTER_NOT_ALLOWED, lose_the_keys),
            (voucher_runs.REQUESTER_NOT_ALLOWED, keep_only_collect),
            (voucher_runs.REQUESTER_GONE, deactivate),
            (voucher_runs.MODULE_OFF, lambda _user: disable_feature(self.tenant, FEATURE)),
        )
        self.invoice(0)
        for message, change in cases:
            with self.subTest(message, change=change.__name__):
                user = self.sign_in()
                job = self.job_of(self.ask())
                with tenant_context(self.tenant.id):
                    change(user)

                self.work(job)

                self.assertEqual((job.status, job.error), (JobStatus.FAILED, message))
                self.assertEqual(self.vouchers(), [])


class RequestTests(VoucherRunTestCase):
    def jobs(self) -> int:
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.filter(job_type=voucher_runs.VOUCHER_RUN_JOB).count()

    def test_no_invoice_and_too_many_are_refused_before_a_job_exists(self) -> None:
        nothing = self.ask()
        self.assertEqual(nothing.status_code, 422, nothing.content)
        self.assertEqual(nothing.json()["error"]["details"][0]["field"], "period_label")

        self.invoice(0)
        self.invoice(1)
        with mock.patch.object(voucher_runs, "VOUCHER_RUN_MAX", 1):
            too_many = self.ask()
        self.assertEqual(too_many.status_code, 422, too_many.content)
        error = too_many.json()["error"]
        self.assertEqual(error["details"][0]["field"], "class_id")
        self.assertEqual(error["meta"], {"invoice_count": 2, "invoice_limit": 1})
        self.assertEqual(self.jobs(), 0)

    def test_the_job_checks_the_limit_again(self) -> None:
        self.invoice(0)
        job = self.job_of(self.ask())
        self.invoice(1)

        with mock.patch.object(voucher_runs, "VOUCHER_RUN_MAX", 1):
            self.work(job)

        self.assertEqual(job.status, JobStatus.FAILED)
        self.assertEqual(self.vouchers(), [])

    def test_one_key_starts_one_job(self) -> None:
        self.invoice(0)

        first, second = self.ask(key="run-1"), self.ask(key="run-1")

        self.assertEqual(self.job_of(first).pk, self.job_of(second).pk)
        self.assertEqual(self.jobs(), 1)

    def test_a_retry_gets_its_job_back_after_the_period_is_paid(self) -> None:
        invoice = self.invoice(0)
        first = self.ask(key="run-1")
        with tenant_context(self.tenant.id):
            services.cancel_invoice(invoice=invoice, reason="Wrong", actor_id=self.user.pk)

        self.assertEqual(self.job_of(self.ask(key="run-1")).pk, self.job_of(first).pk)

    def test_the_key_is_required(self) -> None:
        response = self.client.post(URL, {}, format="json")

        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.jobs(), 0)

    def test_the_task_is_sent_only_after_its_job_commits(self) -> None:
        self.invoice(0)

        assert_sent_on_commit(
            self,
            print_voucher_run_task,
            self.ask,
            tenant_id=self.tenant.pk,
            actor_id=self.user.pk,
        )

    def test_the_run_and_each_voucher_are_audited_without_the_period(self) -> None:
        self.invoice(0, period_label="Trip for one child")

        job = self.run_vouchers(period_label="Trip for one child")

        [voucher] = self.vouchers()
        with tenant_context(self.tenant.id):
            rows = {
                row.resource_id: row
                for row in AuditLog.objects.filter(action="issue", actor_id=self.user.pk)
            }
        self.assertEqual(set(rows), {voucher.pk, job.pk})
        self.assertEqual(rows[voucher.pk].after["job_id"], str(job.pk))
        self.assertEqual(rows[job.pk].after["issued"], 1)
        self.assertNotIn("Trip", str(rows[job.pk].after))

    def test_the_workers_audit_rows_name_the_impersonating_operator(self) -> None:
        self.invoice(0)
        live = LiveGrant(
            grant_id=uuid.uuid4(),
            operator_id=uuid.uuid4(),
            operator_name="",
            expires_at=timezone.now() + datetime.timedelta(minutes=5),
        )
        with mock.patch.object(voucher_run_views, "get_current_impersonation", return_value=live):
            job = self.job_of(self.ask())

        self.work(job)

        with tenant_context(self.tenant.id):
            operators = AuditLog.objects.filter(action="issue").values_list(
                "impersonated_by", flat=True
            )
            self.assertEqual(list(operators), [live.operator_id, live.operator_id])


class PrintedPageTests(VoucherRunTestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            junior = ClassFactory(tenant=self.tenant, level=1, name="Junior")
            senior = ClassFactory(tenant=self.tenant, level=9, name="Senior")
        # Created out of order, so neither creation nor invoice number gives the right answer.
        placed = [
            (junior, "A", "Yusuf"),
            (senior, "A", "Zain"),
            (junior, "A", "Bilal"),
            (junior, "B", "Adeel"),
        ]
        sections: dict = {}
        self.names = [name for _, _, name in placed]
        for school_class, section_name, last_name in placed:
            key = (school_class.pk, section_name)
            with tenant_context(self.tenant.id):
                if key not in sections:
                    sections[key] = SectionFactory(
                        tenant=self.tenant,
                        school_class=school_class,
                        campus=self.campus,
                        name=section_name,
                    )
                enrollment = StudentEnrollmentFactory(
                    tenant=self.tenant,
                    student=StudentFactory(
                        tenant=self.tenant, campus=self.campus, last_name=last_name
                    ),
                    academic_session=self.session,
                    school_class=school_class,
                    section=sections[key],
                )
            self.invoice(enrollment=enrollment)

    def test_the_slips_are_in_class_section_and_name_order(self) -> None:
        self.run_vouchers()

        [html] = self.printed
        self.assertEqual(sorted(self.names, key=html.index), ["Bilal", "Yusuf", "Adeel", "Zain"])
        self.assertIn("Junior", html)
        for voucher in self.vouchers():
            self.assertEqual(html.count(voucher.consumer_number), 1)

    def test_each_voucher_is_one_page(self) -> None:
        from weasyprint import HTML

        self.run_vouchers()

        self.assertEqual(len(HTML(string=self.printed[0]).render().pages), 4)

    def test_reading_the_slips_is_one_query_for_any_number(self) -> None:
        self.run_vouchers()
        voucher_ids = [voucher.pk for voucher in self.vouchers()]

        with tenant_context(self.tenant.id), self.assertNumQueries(1):
            slips = voucher_runs._still_open(voucher_ids)
            documents.voucher_run_html(vouchers=slips, school_name="School")

        self.assertEqual(len(slips), 4)
