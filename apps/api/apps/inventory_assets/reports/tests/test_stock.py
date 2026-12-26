"""`GET /inventory/reports/stock-valuation` and `.../stock-consumption`."""

from __future__ import annotations

import uuid
from typing import Any

from apps.inventory_assets.reports.services import STOCK_CONSUMPTION, STOCK_VALUATION
from apps.inventory_assets.reports.tests.base import (
    EDGE_DAY,
    EDGES,
    ReportTestCase,
    moved,
    stocked,
    utc,
)
from apps.inventory_assets.tests.factories import staff_member, stock_item
from apps.school_organization.tests.factories import DepartmentFactory
from apps.staff_management.models import Staff
from core.tenancy.context import tenant_context


class StockValuationTests(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.paper = stock_item(self.tenant, campus=self.campus, name="Paper")

    def test_stock_valuation_as_of_a_past_date_uses_movements(self) -> None:
        stocked(self.paper, 10, "2.00", at=utc(6, 1))
        moved(self.paper, "issue_out", 4, at=utc(6, 5))
        # 6 at 2.00 and 6 at 3.00 make an average of 2.50.
        stocked(self.paper, 6, "3.00", at=utc(6, 10))
        expected: dict[str | None, tuple[list[tuple], str]] = {
            "2026-05-31": ([], "0.00"),
            "2026-06-01": ([("Paper", "10.00", "2.00", "20.00")], "20.00"),
            "2026-06-07": ([("Paper", "6.00", "2.00", "12.00")], "12.00"),
            "2026-06-10": ([("Paper", "12.00", "2.50", "30.00")], "30.00"),
            None: ([("Paper", "12.00", "2.50", "30.00")], "30.00"),
        }
        for as_of, (rows, total) in expected.items():
            with self.subTest(as_of=as_of):
                params = {"as_of": as_of} if as_of else {}
                body = self.report(STOCK_VALUATION, **params)
                self.assertEqual(
                    [
                        (row["item"], row["quantity"], row["average_cost"], row["value"])
                        for row in body["data"]
                    ],
                    rows,
                )
                self.assertEqual(body["meta"]["totals"], {"value": total})

    def test_as_of_is_the_end_of_the_schools_local_day(self) -> None:
        self.use_karachi_time()
        stocked(self.paper, 10, "2.00", at=EDGES["last second before"])
        moved(self.paper, "issue_out", 3, at=EDGES["first moment"])

        self.assertEqual(
            self.columns(STOCK_VALUATION, "quantity", as_of="2026-06-09"), [("10.00",)]
        )
        self.assertEqual(self.columns(STOCK_VALUATION, "quantity", as_of="2026-06-10"), [("7.00",)])

    def test_the_value_is_rounded_half_up(self) -> None:
        # 0.50 x 0.33 = 0.165, which rounding half to even would make 0.16.
        stocked(self.paper, "0.50", "0.33", at=utc(6, 1))

        self.assertEqual(self.columns(STOCK_VALUATION, "value"), [("0.17",)])

    def test_stock_without_a_cost_has_no_value(self) -> None:
        moved(self.paper, "adjustment", 5, at=utc(6, 1), increase=True, reason="Found")

        self.assertEqual(
            self.columns(STOCK_VALUATION, "quantity", "average_cost", "value"),
            [("5.00", None, None)],
        )


class StockConsumptionTests(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.paper = stock_item(self.tenant, campus=self.campus, name="Paper")

    def department(self, name: str):
        with tenant_context(self.tenant.id):
            return DepartmentFactory(tenant=self.tenant, name=name)

    def issued_in(self, **params) -> list[tuple]:
        return self.columns(STOCK_CONSUMPTION, "department", "item", "quantity", "value", **params)

    def test_consumption_by_department_and_period(self) -> None:
        science = staff_member(self.tenant, department=self.department("Science"))
        arts = staff_member(self.tenant, department=self.department("Arts"))
        unplaced = staff_member(self.tenant, department=None)
        stocked(self.paper, 100, "2.00", at=utc(5, 1))
        moved(self.paper, "issue_out", 7, at=utc(5, 31), issued_to_staff_id=science.pk)
        moved(self.paper, "issue_out", 10, at=utc(6, 2), issued_to_staff_id=science.pk)
        moved(self.paper, "return_in", 3, at=utc(6, 3), issued_to_staff_id=science.pk)
        # 86 at 2.00 and 86 at 4.00 make an average of 3.00.
        stocked(self.paper, 86, "4.00", at=utc(6, 4))
        moved(self.paper, "issue_out", 5, at=utc(6, 5), issued_to_staff_id=science.pk)
        moved(self.paper, "issue_out", 1, at=utc(6, 5), issued_to_staff_id=arts.pk)
        moved(self.paper, "issue_out", 1, at=utc(6, 5), issued_to_staff_id=unplaced.pk)
        moved(self.paper, "issue_out", 2, at=utc(6, 5))
        moved(self.paper, "issue_out", 9, at=utc(7, 1), issued_to_staff_id=arts.pk)

        body = self.report(STOCK_CONSUMPTION, date_from="2026-06-01", date_to="2026-06-30")

        self.assertEqual(
            [
                (row["department"], row["item"], row["quantity"], row["value"])
                for row in body["data"]
            ],
            [
                ("Arts", "Paper", "1.00", "3.00"),
                # 10 x 2.00 - 3 x 2.00 + 5 x 3.00
                ("Science", "Paper", "12.00", "29.00"),
                ("", "Paper", "3.00", "9.00"),
            ],
        )
        self.assertIsNone(body["data"][2]["department_id"])
        self.assertEqual(body["meta"]["totals"], {"value": "41.00"})

    def test_transfers_write_offs_and_adjustments_are_not_consumption(self) -> None:
        stocked(self.paper, 20, "2.00", at=utc(6, 1))
        lost: dict[str, Any] = {"at": utc(6, 2), "reason": "Damaged"}
        moved(self.paper, "write_off", 1, **lost)
        moved(self.paper, "adjustment", 1, increase=False, **lost)
        moved(self.paper, "transfer_out", 1, at=utc(6, 2), transfer_id=uuid.uuid4())
        moved(self.paper, "issue_out", 4, at=utc(6, 2))

        self.assertEqual(self.issued_in(), [("", "Paper", "4.00", "8.00")])

    def test_a_department_change_moves_past_consumption(self) -> None:
        teacher = staff_member(self.tenant, department=self.department("Science"))
        stocked(self.paper, 20, "2.00", at=utc(6, 1))
        moved(self.paper, "issue_out", 4, at=utc(6, 2), issued_to_staff_id=teacher.pk)
        self.assertEqual(self.issued_in(), [("Science", "Paper", "4.00", "8.00")])

        arts = self.department("Arts")
        with tenant_context(self.tenant.id):
            Staff.objects.filter(pk=teacher.pk).update(department=arts)

        self.assertEqual(self.issued_in(), [("Arts", "Paper", "4.00", "8.00")])

    def test_stock_without_a_cost_is_consumed_at_no_value(self) -> None:
        moved(self.paper, "adjustment", 5, at=utc(6, 1), increase=True, reason="Found")
        moved(self.paper, "issue_out", 2, at=utc(6, 2))

        self.assertEqual(self.issued_in(), [("", "Paper", "2.00", None)])

    def test_the_period_holds_both_of_its_local_days(self) -> None:
        self.use_karachi_time()
        stocked(self.paper, 100, "1.00", at=utc(6, 1))
        for quantity, moment in zip((1, 2, 4, 8), EDGES.values(), strict=True):
            moved(self.paper, "issue_out", quantity, at=moment)

        # 2 + 4: the first moment and the last second of 10 June.
        self.assertEqual(self.issued_in(**EDGE_DAY), [("", "Paper", "6.00", "6.00")])
