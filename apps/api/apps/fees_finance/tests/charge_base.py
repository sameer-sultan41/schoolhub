"""A stand-in for the module that charges students by the month (ADR-0052).

Transport is the real one. These tests prove finance's side with a source they own.
"""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal
from unittest import mock

from apps.fees_finance import charge_sources, invoicing, services
from apps.fees_finance.charge_sources import ChargeRun, register_charge_source
from apps.fees_finance.models import (
    FeeHeadCategory,
    FeeInvoice,
    FeeInvoiceLine,
    InvoiceLineSource,
    StudentCharge,
)
from apps.fees_finance.tests.base import FeesFinanceAPITestCase
from apps.fees_finance.tests.factories import FeeHeadFactory, LedgerAccountFactory
from core.tenancy.context import tenant_context

SOURCE_MODULE = "fake_rides"
RIDE_PRICE = Decimal("3000.00")
SEP = datetime.date(2026, 9, 1)
OCT = datetime.date(2026, 10, 1)


class FakeRides:
    """Charges every rider `price` for each month of the run, and for any `missed_months`."""

    def __init__(self, *, fee_head_id: uuid.UUID) -> None:
        self.fee_head_id = fee_head_id
        self.price = RIDE_PRICE
        self.on = True
        self.missed_months: list[datetime.date] = []
        self.references: dict[uuid.UUID, uuid.UUID] = {}
        self.runs: list[ChargeRun] = []

    def add(self, *students) -> None:
        for student in students:
            self.references[student.pk] = uuid.uuid4()

    def charge(self, run: ChargeRun, student_id: uuid.UUID, month: datetime.date) -> StudentCharge:
        return services.raise_student_charge(
            tenant_id=run.tenant_id,
            student_id=student_id,
            academic_session_id=run.session_id,
            fee_head_id=self.fee_head_id,
            description=f"Bus, {month:%B %Y}",
            unit_amount=self.price,
            amount=self.price,
            period_start=month,
            period_end=invoicing.month_end(month),
            source_module=SOURCE_MODULE,
            source_reference=self.references[student_id],
            actor_id=run.actor_id,
        )

    def __call__(self, run: ChargeRun) -> list[uuid.UUID]:
        self.runs.append(run)
        if not self.on:
            return []
        months = [*self.missed_months, *invoicing.month_starts(*run.window)]
        return [
            self.charge(run, student_id, month).pk
            for student_id in run.student_ids
            if student_id in self.references
            for month in months
        ]


def isolate_charge_sources(test) -> None:
    """Empty the source registry for one test, and restore it afterwards."""
    registry = mock.patch.object(charge_sources, "_charge_sources", [])
    registry.start()
    test.addCleanup(registry.stop)


def raise_charge(test, *, student, fee_head, reference=None, **overrides) -> StudentCharge:
    """One September charge; the caller binds the tenant."""
    values = {
        "tenant_id": test.tenant.pk,
        "student_id": student.pk,
        "academic_session_id": test.session.pk,
        "fee_head_id": fee_head.pk,
        "description": "Bus, September 2026",
        "unit_amount": RIDE_PRICE,
        "amount": RIDE_PRICE,
        "period_start": SEP,
        "period_end": datetime.date(2026, 9, 30),
        "source_module": SOURCE_MODULE,
        "source_reference": reference or uuid.uuid4(),
        "actor_id": test.user.pk,
        **overrides,
    }
    return services.raise_student_charge(**values)


class InvoiceRunTestCase(FeesFinanceAPITestCase):
    """Runs invoices and reads back their charges; transport's billing tests share it."""

    def generate(self, structure, month: datetime.date | None = SEP, *, term=None) -> dict:
        with tenant_context(self.tenant.id):
            return services.generate_invoices(
                structure=structure,
                period_start=month,
                term=term,
                actor_id=self.user.pk,
                tenant_id=self.tenant.pk,
            )

    def invoice(self, student=None, **filters) -> FeeInvoice:
        """The one live invoice of ``student`` (the rider by default)."""
        with tenant_context(self.tenant.id):
            return (
                FeeInvoice.objects.alive()
                .exclude(status="canceled")
                .get(student=student or self.student, **filters)
            )

    def cancel(self, invoice: FeeInvoice) -> None:
        with tenant_context(self.tenant.id):
            services.cancel_invoice(invoice=invoice, reason="Wrong", actor_id=self.user.pk)

    def charges(self, **filters) -> list[StudentCharge]:
        with tenant_context(self.tenant.id):
            return list(StudentCharge.objects.filter(**filters).order_by("period_start"))

    def charge_lines(self, **filters) -> list[FeeInvoiceLine]:
        with tenant_context(self.tenant.id):
            return list(
                FeeInvoiceLine.objects.filter(
                    source_type=InvoiceLineSource.CHARGE, **filters
                ).order_by("description")
            )


class ChargeTestCase(InvoiceRunTestCase):
    """A school whose first student rides, with the fake source registered."""

    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.transport_income = LedgerAccountFactory(tenant=self.tenant, code="4200")
            self.transport_head = FeeHeadFactory(
                tenant=self.tenant,
                ledger_account=self.transport_income,
                category=FeeHeadCategory.TRANSPORT,
            )
        self.rides = FakeRides(fee_head_id=self.transport_head.pk)
        self.rides.add(self.student)
        isolate_charge_sources(self)
        register_charge_source(self.rides)
