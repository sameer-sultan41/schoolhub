"""The billing reconciliation: each student's month against what was charged (transport.md §13)."""

from __future__ import annotations

import csv
import datetime
import io
from decimal import Decimal
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.fees_finance.invoicing import month_end
from apps.fees_finance.models import FeeStructureStatus, StudentChargeStatus
from apps.fees_finance.tests.base import SESSION_END
from apps.fees_finance.tests.charge_base import OCT, SEP
from apps.fees_finance.tests.factories import ClassFactory
from apps.school_organization.tests.factories import CampusFactory
from apps.student_management.models import EnrollmentStatus
from apps.transport.assignments.exit import end_on_exit
from apps.transport.reports import builders
from apps.transport.tests.factories import UserFactory, authenticate, grant
from apps.transport.tests.test_charges import DEC, MONTHLY, NOV, RiderBillingTestCase
from core.exports import tabular
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

URL = "/api/v1/transport-reports/billing-reconciliation"
VIEW = "transport.report.view"
MID_SEP = datetime.date(2026, 9, 15)
TODAY = datetime.date(2026, 9, 20)
MARCH = SESSION_END.replace(day=1)
HALF = Decimal("1500.00")


class ReconciliationTests(RiderBillingTestCase):
    def setUp(self) -> None:
        super().setUp()
        grant(self.user, VIEW)
        self.set_today(TODAY)

    def set_today(self, day: datetime.date) -> None:
        clock = mock.patch("apps.transport.charges.local_date_for", return_value=day)
        clock.start()
        self.addCleanup(clock.stop)

    def rows(
        self, first: datetime.date = SEP, last: datetime.date | None = None, **params
    ) -> list[dict]:
        response = self.client.get(
            URL,
            {
                "start_date": first.isoformat(),
                "end_date": month_end(last or first).isoformat(),
                **params,
            },
        )
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def assert_state(
        self,
        state: str,
        *,
        month: datetime.date = SEP,
        expected: Decimal = MONTHLY,
        invoiced: Decimal = Decimal("0.00"),
        **amounts: Decimal | None,
    ) -> None:
        (row,) = self.rows(month)
        self.assertEqual(row["state"], state)
        self.assertEqual((row["student_id"], row["month"]), (str(self.student.pk), str(month)))
        figures = {
            "expected_amount": expected,
            "invoiced_amount": invoiced,
            "waived_amount": Decimal("0.00"),
            "unbilled_amount": Decimal("0.00"),
            "over_billed_amount": Decimal("0.00"),
            **amounts,
        }
        shown = {key: None if row[key] is None else Decimal(row[key]) for key in figures}
        self.assertEqual(shown, figures)

    def test_billed(self) -> None:
        self.ride()
        self.generate(self.structure)

        self.assert_state("billed", invoiced=MONTHLY)

    def test_a_later_price_does_not_change_a_billed_month(self) -> None:
        self.ride()
        self.generate(self.structure)
        self.reprice(Decimal("500.00"))

        self.assert_state("billed", invoiced=MONTHLY)

    def test_not_yet_invoiced(self) -> None:
        self.ride()

        self.assert_state("not_yet_invoiced", unbilled_amount=MONTHLY)

    def test_a_ride_added_after_the_invoice_waits_for_the_next_run(self) -> None:
        self.generate(self.structure)
        self.ride()

        self.assert_state("not_yet_invoiced", unbilled_amount=MONTHLY)

    def test_a_leaver_needs_bill_now(self) -> None:
        self.ride(end=MID_SEP)
        self.change(self.enrollments[0], status=EnrollmentStatus.WITHDRAWN)

        self.assert_state("needs_bill_now", expected=HALF, unbilled_amount=HALF)

    def test_a_session_with_no_run_left_needs_bill_now(self) -> None:
        self.generate(self.structure)
        self.generate(self.structure, MARCH)
        self.ride()

        self.assert_state("needs_bill_now", unbilled_amount=MONTHLY)

    def test_a_finished_session_needs_bill_now(self) -> None:
        self.ride()
        self.set_today(SESSION_END + datetime.timedelta(days=1))

        self.assert_state("needs_bill_now", unbilled_amount=MONTHLY)

    def test_a_rider_no_active_structure_covers_is_reached_by_no_run(self) -> None:
        self.ride()
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
            other_class = ClassFactory(tenant=self.tenant, level=9)
        active = {"status": FeeStructureStatus.ACTIVE, "campus": None, "school_class": None}

        for not_covering in (
            {"status": FeeStructureStatus.ARCHIVED},
            {"campus": elsewhere},
            {"school_class": other_class},
        ):
            with self.subTest(not_covering):
                self.change(self.structure, **{**active, **not_covering})
                self.assert_state("no_fee_structure", unbilled_amount=MONTHLY)

        self.change(
            self.structure, **{**active, "campus": self.campus, "school_class": self.school_class}
        )
        self.assert_state("not_yet_invoiced", unbilled_amount=MONTHLY)

    def test_a_leaver_needs_bill_now_with_or_without_a_structure(self) -> None:
        self.ride(end=MID_SEP)
        self.change(self.enrollments[0], status=EnrollmentStatus.WITHDRAWN)
        self.change(self.structure, status=FeeStructureStatus.ARCHIVED)

        self.assert_state("needs_bill_now", expected=HALF, unbilled_amount=HALF)

    def test_bill_now_settles_it(self) -> None:
        self.ride(end=MID_SEP)
        self.change(self.enrollments[0], status=EnrollmentStatus.WITHDRAWN)

        self.bill_now(MID_SEP)

        self.assert_state("billed", expected=HALF, invoiced=HALF)

    def test_no_fee_set(self) -> None:
        self.reprice(None)
        self.ride()

        self.assert_state("no_fee_set", expected=Decimal("0.00"), over_billed_amount=None)

    def test_a_fee_set_after_the_invoice_is_not_owed_for_that_month(self) -> None:
        self.reprice(None)
        self.ride()
        self.generate(self.structure)
        self.reprice(MONTHLY)

        self.assert_state("no_fee_set", expected=Decimal("0.00"))
        self.assert_state("not_yet_invoiced", month=OCT, unbilled_amount=MONTHLY)

    def test_without_a_fee_head_nothing_can_be_billed(self) -> None:
        self.configure(fee_head_id=None)
        self.ride()

        self.assert_state("no_fee_set", unbilled_amount=MONTHLY)

    def test_waived(self) -> None:
        self.ride()
        self.generate(self.structure)
        self.cancel(self.invoice())
        self.waive(self.charges(status=StudentChargeStatus.PENDING)[0])

        self.assert_state("waived", waived_amount=MONTHLY)

    def test_over_billed_when_the_ride_ends_after_its_invoice(self) -> None:
        ride = self.ride()
        self.generate(self.structure)
        self.end(ride, MID_SEP)

        self.assert_state("over_billed", expected=HALF, invoiced=MONTHLY, over_billed_amount=HALF)

    def test_over_billed_for_a_ride_an_exit_removed(self) -> None:
        self.ride(start=OCT)
        self.generate(self.structure, OCT)
        with (
            tenant_context(self.tenant.id),
            mock.patch("apps.transport.assignments.exit.local_date_for", return_value=TODAY),
        ):
            end_on_exit(student_id=self.student.pk, actor_id=self.user.pk)

        self.assert_state(
            "over_billed",
            month=OCT,
            expected=Decimal("0.00"),
            invoiced=MONTHLY,
            over_billed_amount=MONTHLY,
        )

    def test_a_route_change_after_the_invoice_is_one_billed_month(self) -> None:
        ride = self.ride()
        self.generate(self.structure)
        self.end(ride, MID_SEP)
        self.ride(
            route=self.route(MONTHLY),
            start=MID_SEP + datetime.timedelta(days=1),
            replaces=ride,
        )

        self.assert_state("billed", invoiced=MONTHLY)

    def change_route(self, ride, *, fee: Decimal | None):
        """From the 16th, on a route with its own fee."""
        self.end(ride, MID_SEP)
        return self.ride(route=self.route(fee), start=MID_SEP + datetime.timedelta(days=1))

    def test_a_covered_ride_belongs_to_a_billed_month(self) -> None:
        first = self.ride()
        self.generate(self.structure)
        second = self.change_route(first, fee=MONTHLY)
        lab, _, _ = self.active_structure(name="Lab")
        self.generate(lab)
        (covered,) = self.charges(status=StudentChargeStatus.COVERED)
        self.assertEqual(covered.source_reference, second.pk)

        self.assert_state("billed", invoiced=MONTHLY)

    def test_a_ride_unpriced_at_its_invoice_is_not_owed_once_priced(self) -> None:
        second = self.change_route(self.ride(), fee=None)
        self.generate(self.structure)
        self.change(second.route, default_fee_amount=MONTHLY)

        self.assert_state("no_fee_set", expected=HALF, invoiced=HALF)

        self.generate(self.structure, OCT)
        self.assertNotIn(SEP, self.lines_on(OCT))

    def test_the_unbilled_amount_is_what_the_next_run_charges(self) -> None:
        first = self.ride()
        self.generate(self.structure)
        self.change_route(first, fee=2 * MONTHLY)
        owed, unbilled = Decimal("4500.00"), Decimal("1500.00")
        self.assert_state(
            "not_yet_invoiced", expected=owed, invoiced=MONTHLY, unbilled_amount=unbilled
        )

        self.generate(self.structure, OCT)

        self.assertEqual(self.lines_on(OCT)[SEP], unbilled)
        self.assert_state("billed", expected=owed, invoiced=owed)

    def test_one_priced_ride_pays_for_a_full_month(self) -> None:
        self.configure(part_month="full_month")
        self.change_route(self.ride(), fee=MONTHLY)
        self.generate(self.structure)

        self.assert_state("billed", invoiced=MONTHLY)

    def test_a_priced_ride_pays_a_full_month_for_an_unpriced_one(self) -> None:
        self.configure(part_month="full_month")
        self.change_route(self.ride(), fee=None)
        self.generate(self.structure)

        self.assert_state("billed", invoiced=MONTHLY)

    def test_a_missing_price_is_shown_before_an_over_billed_month(self) -> None:
        first = self.ride()
        self.generate(self.structure)
        self.change_route(first, fee=None)

        self.assert_state("no_fee_set", expected=HALF, invoiced=MONTHLY, over_billed_amount=None)

        with tenant_context(self.tenant.id):
            rows = builders.build_rows(
                builders.BILLING_RECONCILIATION,
                filters=builders.ReportFilters(start_date=SEP, end_date=SEP),
                user=self.user,
                permission=VIEW,
            )
        data, _, _ = tabular.render(rows, fmt="csv", title="Reconciliation")
        (line,) = csv.DictReader(io.StringIO(data.decode()))
        self.assertEqual((line["state"], line["over_billed_amount"]), ("no_fee_set", ""))

    def test_a_missing_price_is_shown_before_the_month_is_invoiced(self) -> None:
        self.change_route(self.ride(), fee=None)

        self.assert_state(
            "no_fee_set", expected=HALF, unbilled_amount=HALF, over_billed_amount=None
        )

    def test_a_month_before_a_late_joiners_first_invoice_needs_bill_now(self) -> None:
        self.ride(start=datetime.date(2026, 10, 20))
        self.generate(self.structure, NOV)
        self.generate(self.structure, DEC)
        self.assertNotIn(OCT, self.lines_on(DEC))
        # 12 of October's 31 days.
        owed = Decimal("1161.29")

        self.assert_state("needs_bill_now", month=OCT, expected=owed, unbilled_amount=owed)

        self.bill_now(OCT)
        self.assert_state("billed", month=OCT, expected=owed, invoiced=owed)

    def test_a_cancelled_month_behind_a_later_invoice_needs_bill_now(self) -> None:
        self.ride()
        self.generate(self.structure)
        self.generate(self.structure, OCT)
        self.cancel(self.invoice(period_label="2026-09"))

        self.generate(self.structure, NOV)

        self.assertNotIn(SEP, self.lines_on(NOV))
        self.assert_state("needs_bill_now", unbilled_amount=MONTHLY)

    def test_a_read_that_becomes_a_job_stops_at_the_limit(self) -> None:
        for student in self.students:
            self.ride(student)

        with (
            mock.patch.object(builders, "SYNCHRONOUS_ROW_LIMIT", 0),
            mock.patch.object(builders, "state_of", wraps=builders.state_of) as decided,
        ):
            response = self.client.get(
                URL, {"start_date": SEP.isoformat(), "end_date": SEP.isoformat()}
            )

        self.assertEqual(response.status_code, 202)
        self.assertEqual(decided.call_count, 1)

    def test_a_free_ride_has_no_row_before_or_after_its_invoice(self) -> None:
        self.reprice(Decimal("0.00"))
        self.ride()
        self.assertEqual(self.rows(), [])

        self.generate(self.structure)

        self.assertEqual(self.rows(), [])

    def test_an_approval_that_moved_the_start_owes_only_the_days_ridden(self) -> None:
        ride = self.request_ride(start=SEP)
        self.assertEqual(self.rows(), [])

        self.approve(ride, on=datetime.date(2026, 9, 16))

        self.assert_state("not_yet_invoiced", expected=HALF, unbilled_amount=HALF)

    def test_no_month_before_billing_starts_is_owed(self) -> None:
        self.configure(billing_starts_on=OCT.isoformat())
        self.ride()

        months = [row["month"] for row in self.rows(SEP, NOV)]

        self.assertEqual(months, [OCT.isoformat(), NOV.isoformat()])

    def test_no_month_outside_the_session_is_owed(self) -> None:
        self.ride()

        months = [row["month"] for row in self.rows(MARCH, datetime.date(2027, 5, 1))]

        self.assertEqual(months, [MARCH.isoformat()])

    def test_the_report_changes_nothing(self) -> None:
        self.ride()

        self.rows()

        self.assertEqual(self.charges(), [])

    def test_a_campus_reader_sees_only_their_students(self) -> None:
        self.ride()
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        self.ride(self.students[1])
        self.change(self.students[1], campus=elsewhere)
        reader = UserFactory(tenant=self.tenant)
        grant(reader, VIEW, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        self.assertEqual(len(self.rows()), 2)
        self.assertEqual(len(self.rows(campus=str(elsewhere.pk))), 1)
        authenticate(self.client, reader)
        self.assertEqual([row["student_id"] for row in self.rows()], [str(self.student.pk)])
        self.assertEqual(self.rows(campus=str(elsewhere.pk)), [])

    def test_the_number_of_queries_does_not_grow_with_the_riders(self) -> None:
        self.ride()
        self.rows(SEP, NOV)
        with CaptureQueriesContext(connection) as one:
            self.rows(SEP, NOV)
        for student in self.students[1:]:
            self.ride(student, activated_at=timezone.now())

        with self.assertNumQueries(len(one)):
            self.assertEqual(len(self.rows(SEP, NOV)), 9)
