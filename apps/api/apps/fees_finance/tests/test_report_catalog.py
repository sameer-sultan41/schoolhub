"""The finance reports in the reporting catalog: the same rows as `/reports/finance-summary`."""

from __future__ import annotations

import datetime
from decimal import Decimal

from apps.fees_finance import services
from apps.fees_finance.models import BudgetStatus, PaymentMethod
from apps.fees_finance.report_serializers import serialize_report_rows
from apps.fees_finance.tests.factories import (
    BudgetFactory,
    DiscountFactory,
    ExpenseCategoryFactory,
    ExpenseFactory,
    FineFactory,
    enable_feature,
    expense_account,
    fine_head,
    grant,
)
from apps.fees_finance.tests.test_report_filters import URL, ReportFilterTestCase
from core.reports.tests.parity import CatalogParityTests, ParityCase
from core.tenancy.context import tenant_context

PERIOD = {"start_date": datetime.date(2026, 1, 1), "end_date": datetime.date(2030, 1, 1)}
# The invoices fell due on 10 September, so this puts them in the 31-60 bucket.
AS_OF = {"as_of": datetime.date(2026, 10, 20)}
QUERY_NAMES = {"campus": "campus_id", "session": "academic_session_id", "class": "class_id"}
#: The source's query for each catalog key whose name is not its `kind`.
COLLECTIONS = {
    "fees.collection-by-day": {"kind": "collection", "group_by": "day"},
    "fees.collection-by-method": {"kind": "collection", "group_by": "method"},
    "fees.collection-by-cashier": {"kind": "collection", "group_by": "cashier"},
}


class FeesCatalogParityTests(CatalogParityTests, ReportFilterTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.here = self.campus
        self.head_for_fines = fine_head(self.tenant, self.fine_income)
        self.spending = expense_account(self.tenant, code="5100", name="Utilities")
        for student, session in (
            (self.student_a, self.session),
            (self.student_b, self.session),
            (self.student_a, self.session_old),
        ):
            self._reduce(student, session)
        for campus in (self.campus, self.campus_b):
            self._spend(campus)

    def _reduce(self, student, session) -> None:
        """A discount and a waived fine."""
        with tenant_context(self.tenant.id):
            DiscountFactory(
                tenant=self.tenant,
                student=student,
                academic_session=session,
                approved_by=self.user.pk,
            )
            fine = FineFactory(tenant=self.tenant, student=student, fee_head=self.head_for_fines)
            services.waive_fine(fine=fine, reason="Returned", actor_id=self.user.pk)

    def _spend(self, campus) -> None:
        """An expense and an approved budget."""
        with tenant_context(self.tenant.id):
            category = ExpenseCategoryFactory(tenant=self.tenant, ledger_account=self.spending)
            ExpenseFactory(
                tenant=self.tenant,
                expense_category=category,
                campus=campus,
                created_by=self.user.pk,
                payment_method=PaymentMethod.CASH,
            )
            BudgetFactory(
                tenant=self.tenant,
                expense_category=category,
                campus=campus,
                status=BudgetStatus.APPROVED,
                approved_by=self.user.pk,
            )

    def add_rows(self) -> None:
        self._pay(self.inv_a, Decimal("5.00"))
        self._pay(self.inv_b, Decimal("7.00"), method=PaymentMethod.BANK_TRANSFER)
        self._reduce(self.student_b, self.session)
        self._spend(self.campus)

    def parity_cases(self) -> list[ParityCase]:
        choices = {
            "campus": self.campus.pk,
            "session": self.session.pk,
            "class": self.school_class.pk,
        }
        kind = frozenset({"kind"})
        return [
            ParityCase("fees.collection-by-day", PERIOD, choices, kind | {"method", "received_by"}),
            ParityCase("fees.collection-by-method", PERIOD, choices, kind | {"day", "received_by"}),
            ParityCase("fees.collection-by-cashier", PERIOD, choices, kind | {"day", "method"}),
            ParityCase("fees.outstanding-aging", AS_OF, choices, kind | {"student_id"}),
            ParityCase("fees.grant-register", {}, choices, kind | {"id"}),
            ParityCase("fees.budget-variance", AS_OF, {}, kind | {"budget_id"}),
            ParityCase("fees.expense-register", PERIOD, {"campus": self.campus.pk}, kind | {"id"}),
            ParityCase("fees.income-vs-expense", PERIOD, {}, kind | {"ledger_account_id"}),
            ParityCase("fees.trial-balance", PERIOD, {}, kind | {"ledger_account_id"}),
        ]

    def _query(self, case: ParityCase) -> dict[str, str]:
        chosen = dict(case.filters)
        as_of = chosen.pop("as_of", None)
        dates = {
            "date_from": chosen.pop("start_date", PERIOD["start_date"]),
            "date_to": chosen.pop("end_date", as_of or PERIOD["end_date"]),
        }
        named = {QUERY_NAMES[name]: value for name, value in chosen.items()}
        source = COLLECTIONS.get(case.key, {"kind": case.key.removeprefix("fees.")})
        return {name: str(value) for name, value in {**source, **dates, **named}.items()}

    def source_rows(self, client, case):
        response = client.get(URL, self._query(case))
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def request_source_export(self, client, case):
        return client.post(URL, self._query(case), format="json")

    def as_wire_rows(self, case, rows):
        return serialize_report_rows(self._query(case)["kind"], rows)


class FeesCatalogRunTests(ReportFilterTestCase):
    def test_cashier_shows_name_not_id(self) -> None:
        enable_feature(self.tenant, "module.reports")
        grant(self.user, "reports.report.run")
        self.user.first_name, self.user.last_name = "Ayesha", "Khan"
        self.user.save(update_fields=["first_name", "last_name"])

        response = self.client.post(
            "/api/v1/reports/fees.collection-by-cashier:run",
            {"period": {"name": "last_7_days"}},
            format="json",
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(
            response.json()["data"]["rows"],
            [{"received_by": "Ayesha Khan", "count": 3, "total": "700.00"}],
        )
