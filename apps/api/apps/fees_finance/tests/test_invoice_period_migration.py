"""`0016`'s data step: the months an existing invoice covered, read from its label.

Called directly with the current app registry and no schema editor, as
`communication/notices/tests/test_submitted_by_migration.py` does.
"""

from __future__ import annotations

import datetime
import importlib

from django.apps import apps as django_apps

from apps.fees_finance.tests.base import SESSION_START, TERM_END, FeesFinanceAPITestCase
from apps.fees_finance.tests.factories import FeeInvoiceFactory, FeeStructureFactory
from core.tenancy.context import tenant_context


class InvoicePeriodBackfillTests(FeesFinanceAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.structure = FeeStructureFactory(tenant=self.tenant, academic_session=self.session)

    def period_after_backfill(self, label: str | None, **fields) -> tuple:
        with tenant_context(self.tenant.id):
            invoice = FeeInvoiceFactory(
                **{
                    "tenant": self.tenant,
                    "student": self.student,
                    "academic_session": self.session,
                    "fee_structure": self.structure,
                    "period_label": label,
                    **fields,
                }
            )
        migration = importlib.import_module(
            "apps.fees_finance.migrations.0016_student_charges_rls_and_invoice_periods"
        )
        migration.backfill_invoice_periods(django_apps, None)
        with tenant_context(self.tenant.id):
            invoice.refresh_from_db()
        return invoice.period_start, invoice.period_end

    def test_a_monthly_label_gives_that_month(self) -> None:
        self.assertEqual(
            self.period_after_backfill("2026-09"),
            (datetime.date(2026, 9, 1), datetime.date(2026, 9, 30)),
        )

    def test_a_month_is_clamped_to_the_session(self) -> None:
        with tenant_context(self.tenant.id):
            self.session.start_date = datetime.date(2026, 4, 15)
            self.session.save()

        self.assertEqual(
            self.period_after_backfill("2026-04"),
            (datetime.date(2026, 4, 15), datetime.date(2026, 4, 30)),
        )

    def test_a_term_label_gives_the_terms_dates(self) -> None:
        self.assertEqual(self.period_after_backfill(self.term.name), (SESSION_START, TERM_END))

    def test_a_label_that_matches_nothing_stays_empty(self) -> None:
        for label in (None, "Term nobody has", "2026-13", "2031-09"):
            with self.subTest(label):
                self.assertEqual(self.period_after_backfill(label), (None, None))

    def test_an_ad_hoc_invoice_stays_empty(self) -> None:
        self.assertEqual(self.period_after_backfill("2026-09", fee_structure=None), (None, None))
