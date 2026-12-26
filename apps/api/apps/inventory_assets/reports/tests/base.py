"""Shared set-up for the report tests: dated records, one filled campus, and the two endpoints."""

from __future__ import annotations

import csv
import datetime
import io
import uuid
from decimal import Decimal
from typing import Any
from unittest import mock

from apps.inventory_assets.models import (
    AssetStatus,
    PurchaseOrder,
    PurchaseOrderStatus,
    PurchaseReceipt,
    StockAudit,
    StockAuditStatus,
    StockItem,
    StockMovement,
)
from apps.inventory_assets.reports import services
from apps.inventory_assets.stock_movements.services import post_movement
from apps.inventory_assets.tests.base import StockTestCase
from apps.inventory_assets.tests.factories import (
    asset,
    asset_category,
    assignment,
    expense_category,
    finished_repair,
    purchase_invoice,
    purchase_order,
    staff_member,
    stock_audit,
    stock_item,
    supplier,
)
from apps.school_organization.models import Campus
from apps.school_organization.tests.factories import DepartmentFactory
from core.files.storage import NullPresigner
from core.jobs.models import BackgroundJob
from core.tenancy.context import tenant_context

REPORTS_URL = "/api/v1/inventory/reports"
VIEW = services.VIEW_KEY
EXPORT = services.EXPORT_KEY
KINDS = (
    services.ASSET_REGISTER,
    services.STOCK_VALUATION,
    services.STOCK_CONSUMPTION,
    services.PROCUREMENT,
    services.PROCUREMENT_SPEND,
    services.AUDIT_VARIANCE,
    services.MAINTENANCE_COST,
)
# The column of each report that carries the label `fill_campus` gave its records.
LABEL_COLUMNS = {
    services.ASSET_REGISTER: "asset_tag",
    services.STOCK_VALUATION: "item",
    services.STOCK_CONSUMPTION: "item",
    services.PROCUREMENT: "supplier",
    services.PROCUREMENT_SPEND: "expense_category",
    services.AUDIT_VARIANCE: "item",
    services.MAINTENANCE_COST: "asset_tag",
}


def utc(
    month: int, day: int, hour: int = 12, minute: int = 0, second: int = 0
) -> datetime.datetime:
    """A moment of 2026, noon unless an hour is given."""
    return datetime.datetime(2026, month, day, hour, minute, second, tzinfo=datetime.UTC)


def clock_at(moment: datetime.datetime):
    """The services and factories store ``moment`` as their time."""
    return mock.patch("django.utils.timezone.now", return_value=moment)


def moved(
    item: StockItem, movement_type: str, quantity, *, at: datetime.datetime, **fields
) -> StockMovement:
    """A movement recorded at ``at``."""
    if "unit_price" in fields:
        fields["unit_price"] = Decimal(fields["unit_price"])
    with clock_at(at), tenant_context(item.tenant_id):
        return post_movement(
            item_id=item.pk,
            movement_type=movement_type,
            quantity=Decimal(quantity),
            actor_id=uuid.uuid4(),
            **fields,
        )


def stocked(item: StockItem, quantity, unit_price, *, at: datetime.datetime) -> StockMovement:
    """Stock added at ``unit_price`` a piece."""
    return moved(
        item, "adjustment", quantity, at=at, increase=True, reason="Count", unit_price=unit_price
    )


def counted_audit(
    tenant, lines, *, counted_at: datetime.datetime, closed_at: datetime.datetime
) -> StockAudit:
    """A closed audit of ``lines``, a list of (stock item, counted quantity or None)."""
    with clock_at(counted_at):
        return stock_audit(tenant, lines=lines, status=StockAuditStatus.CLOSED, closed_at=closed_at)


def received(order: PurchaseOrder, on: datetime.date) -> PurchaseReceipt:
    with tenant_context(order.tenant_id):
        return PurchaseReceipt.objects.create(
            tenant_id=order.tenant_id,
            purchase_order=order,
            received_on=on,
            received_by=uuid.uuid4(),
            idempotency_key=str(uuid.uuid4()),
        )


# A period of the one local day 10 June in Karachi, and a moment on each side of its two ends.
EDGE_DAY = {"date_from": "2026-06-10", "date_to": "2026-06-10"}
EDGES = {
    "last second before": utc(6, 9, 18, 59, 59),
    "first moment": utc(6, 9, 19),
    "last second": utc(6, 10, 18, 59, 59),
    "first moment after": utc(6, 10, 19),
}


def fill_campus(tenant, place: Campus, label: str) -> None:
    """One row for every report, each named after ``label`` and with every relation set."""
    with tenant_context(tenant.id):
        department = DepartmentFactory(tenant=tenant)
    keeper = staff_member(tenant, campus=place, department=department)
    held = asset(
        tenant,
        campus=place,
        asset_tag=f"{label} asset",
        asset_category=asset_category(tenant),
        supplier=supplier(tenant),
        purchase_cost=Decimal("100.00"),
        status=AssetStatus.ASSIGNED,
    )
    assignment(tenant, asset=held, staff=keeper)
    finished_repair(
        tenant,
        asset=held,
        started_at=utc(6, 1),
        finished_at=utc(6, 2),
        cost=Decimal("30.00"),
        tax_amount=Decimal("3.00"),
    )
    item = stock_item(tenant, campus=place, name=f"{label} paper", quantity=10, unit_cost="2.00")
    with tenant_context(tenant.id):
        post_movement(
            item_id=item.pk,
            movement_type="issue_out",
            quantity=Decimal(1),
            actor_id=uuid.uuid4(),
            issued_to_staff_id=keeper.pk,
        )
    stock_audit(tenant, lines=[(item, 8)], status=StockAuditStatus.CLOSED)
    category = expense_category(tenant, name=f"{label} spend")
    order = purchase_order(
        tenant,
        campus=place,
        supplier=supplier(tenant, name=f"{label} supplier"),
        expense_category=category,
        lines=[{"stock_item": item, "received_quantity": 10}],
        status=PurchaseOrderStatus.RECEIVED,
        order_date=datetime.date(2026, 6, 1),
    )
    received(order, datetime.date(2026, 6, 3))
    purchase_invoice(tenant, purchase_order=order, expense_category=category)


class ReportTestCase(StockTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW)

    def use_karachi_time(self) -> None:
        """UTC+5, so the local day differs from the UTC day; see `EDGES`."""
        self.tenant.timezone = "Asia/Karachi"
        self.tenant.save(update_fields=["timezone"])

    def get(self, kind: str, **params):
        return self.client.get(f"{REPORTS_URL}/{kind}", params)

    def report(self, kind: str, **params) -> dict[str, Any]:
        """The whole answer: `data` and `meta`."""
        response = self.get(kind, **params)
        self.assertEqual(response.status_code, 200, response.content)
        body: dict[str, Any] = response.json()
        self.assertEqual(body["meta"]["kind"], kind)
        self.assertEqual(body["meta"]["row_count"], len(body["data"]))
        return body

    def columns(self, kind: str, *names: str, **params) -> list[tuple]:
        """The named columns of each row, in order."""
        return [tuple(row[name] for name in names) for row in self.report(kind, **params)["data"]]

    def labels(self, kind: str, **params) -> list[str]:
        """The `fill_campus` label of each row, sorted."""
        cells = self.columns(kind, LABEL_COLUMNS[kind], **params)
        return sorted(cell.split()[0] for (cell,) in cells)


class ExportTestCase(ReportTestCase):
    """Runs an export job inline, with the storage presigner mocked."""

    def setUp(self) -> None:
        super().setUp()
        self.allow(EXPORT)
        self.presigner = mock.Mock(spec=NullPresigner)
        self.presigner.presign_download.return_value = "https://files.test/report"
        patcher = mock.patch("core.files.services.get_presigner", return_value=self.presigner)
        patcher.start()
        self.addCleanup(patcher.stop)

    def export(self, kind: str, **body) -> BackgroundJob:
        """The job after it ran, whatever its outcome."""
        return self.run_job(f"{REPORTS_URL}/{kind}:export", body, format="json")

    def exported_rows(self, kind: str, **body) -> list[dict[str, str]]:
        """The rows of the CSV file, by column."""
        job = self.export(kind, **body)
        self.assertEqual(job.status, "succeeded", job.error)
        data = self.presigner.put.call_args.kwargs["data"]
        return list(csv.DictReader(io.StringIO(data.decode())))
