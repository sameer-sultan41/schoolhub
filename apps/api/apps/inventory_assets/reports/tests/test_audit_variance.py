"""`GET /inventory/reports/audit-variance`."""

from __future__ import annotations

from apps.inventory_assets.reports.services import AUDIT_VARIANCE
from apps.inventory_assets.reports.tests.base import (
    EDGE_DAY,
    EDGES,
    ReportTestCase,
    counted_audit,
    moved,
    stocked,
    utc,
)
from apps.inventory_assets.tests.factories import stock_audit, stock_item

COUNTS = ("item", "expected_quantity", "counted_quantity", "variance")


class AuditVarianceReportTests(ReportTestCase):
    def stock(self, name: str, quantity, price: str):
        item = stock_item(self.tenant, campus=self.campus, name=name)
        stocked(item, quantity, price, at=utc(6, 1))
        return item

    def test_audit_variance_values_at_unit_cost(self) -> None:
        paper = self.stock("Paper", 10, "2.00")
        glue = self.stock("Glue", 5, "1.50")
        audit = counted_audit(
            self.tenant,
            [(paper, 8), (glue, 7)],
            counted_at=utc(6, 10),
            closed_at=utc(6, 14),
        )
        # A price paid after the count does not change what the variance was worth.
        stocked(paper, 10, "5.00", at=utc(6, 12))

        body = self.report(AUDIT_VARIANCE)

        columns = (*COUNTS, "unit_cost", "variance_value")
        self.assertEqual(
            [tuple(row[column] for column in columns) for row in body["data"]],
            [
                ("Glue", "5.00", "7.00", "2.00", "1.50", "3.00"),
                ("Paper", "10.00", "8.00", "-2.00", "2.00", "-4.00"),
            ],
        )
        self.assertEqual(
            {(row["stock_audit_id"], row["closed_on"], row["campus"]) for row in body["data"]},
            {(str(audit.pk), "2026-06-14", self.campus.name)},
        )
        self.assertEqual(body["meta"]["totals"], {"variance_value": "-1.00"})

    def test_an_uncounted_item_is_not_a_row(self) -> None:
        lines = [(self.stock("Paper", 10, "2.00"), 0), (self.stock("Glue", 5, "1.50"), None)]
        counted_audit(self.tenant, lines, counted_at=utc(6, 10), closed_at=utc(6, 14))

        # Paper was counted, and none was found.
        self.assertEqual(
            self.columns(AUDIT_VARIANCE, *COUNTS), [("Paper", "10.00", "0.00", "-10.00")]
        )

    def test_an_open_audit_is_left_out(self) -> None:
        paper, glue = self.stock("Paper", 10, "2.00"), self.stock("Glue", 5, "1.50")
        counted_audit(self.tenant, [(paper, 8)], counted_at=utc(6, 10), closed_at=utc(6, 14))
        stock_audit(self.tenant, lines=[(glue, 4)])

        self.assertEqual(self.columns(AUDIT_VARIANCE, "item"), [("Paper",)])

    def test_an_item_without_a_cost_has_no_variance_value(self) -> None:
        item = stock_item(self.tenant, campus=self.campus)
        moved(item, "adjustment", 5, at=utc(6, 1), increase=True, reason="Found")
        counted_audit(self.tenant, [(item, 4)], counted_at=utc(6, 10), closed_at=utc(6, 14))

        self.assertEqual(
            self.columns(AUDIT_VARIANCE, "variance", "unit_cost", "variance_value"),
            [("-1.00", None, None)],
        )

    def test_the_period_holds_both_of_its_local_days(self) -> None:
        self.use_karachi_time()
        paper = self.stock("Paper", 10, "2.00")
        for counted, moment in enumerate(EDGES.values(), start=1):
            counted_audit(self.tenant, [(paper, counted)], counted_at=utc(6, 5), closed_at=moment)

        self.assertEqual(
            self.columns(AUDIT_VARIANCE, "counted_quantity", "closed_on", **EDGE_DAY),
            [("2.00", "2026-06-10"), ("3.00", "2026-06-10")],
        )
