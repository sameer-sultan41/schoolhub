"""The library's reports in the reporting catalog: the same rows as `/library-reports`."""

from __future__ import annotations

import datetime

from apps.library.models import BookCategory
from apps.library.reports.tests.base import FINE_VIEW, VIEW, ReportTestCase, april
from apps.library.tests.factories import (
    TenantFactory,
    UserFactory,
    enable_feature,
    grant,
    make_category,
    make_copy,
    make_loan,
    make_member,
    make_title,
)
from core.rbac.models import RecordScope
from core.reports import options
from core.reports.tests.parity import CatalogParityTests, ParityCase, TileCase
from core.tenancy.context import tenant_context
from core.tenancy.tests.clock import school_clock

CATALOG_URL = "/api/v1/reports"
PERIOD = {"start_date": datetime.date(2024, 1, 1), "end_date": april(30)}
#: The endpoint's name for each filter that has another one there.
QUERY_NAMES = {"campus": "campus_id", "category": "category_id", "class": "class_id"}


class LibraryCatalogTestCase(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.add_rows_of_two_campuses()
        staff = make_member(self.tenant, user_id=UserFactory(tenant=self.tenant).pk)
        title = make_title(self.tenant)
        self.returned_loan(staff, make_copy(title, campus=self.there))
        self.overdue_loan(title, days_late=3, member=staff, campus=self.there)


class LibraryCatalogParityTests(CatalogParityTests, LibraryCatalogTestCase):
    def setUp(self) -> None:
        super().setUp()
        make_copy(make_title(self.tenant), campus=self.here)  # never issued, so idle

    def parity_cases(self) -> list[ParityCase]:
        places = {"campus": self.here.pk, "category": self.category.pk}
        borrowers = {**places, "class": self.school_class.pk, "member_type": "staff"}
        return [
            ParityCase("library.circulation", PERIOD, borrowers, frozenset({"class_id"})),
            ParityCase("library.overdue", {}, borrowers, frozenset({"book_issue_id"})),
            ParityCase(
                "library.utilization",
                PERIOD,
                {**places, "view": "idle"},
                frozenset({"book_title_id"}),
            ),
            ParityCase("library.stock-audit", PERIOD, places, frozenset({"stock_audit_id"})),
        ]

    def tile_cases(self) -> list[TileCase]:
        def overdue(rows, totals) -> dict[str, int]:
            return {"overdue_loans": totals["overdue_loans"]}

        return [TileCase("library.overdue", overdue)]

    def _query(self, case: ParityCase) -> dict[str, str]:
        return {QUERY_NAMES.get(name, name): str(value) for name, value in case.filters.items()}

    def _source_report(self, client, case):
        kind = case.key.removeprefix("library.")
        return self.report(kind, client, page_size=100, **self._query(case))

    def source_rows(self, client, case):
        return self._source_report(client, case)["rows"]

    def source_totals(self, client, case):
        totals = self._source_report(client, case)["totals"]
        if case.key == "library.overdue":
            ageing, fines = totals.pop("ageing"), totals.pop("fines")
            totals |= {f"ageing_{bucket}": loans for bucket, loans in ageing.items()}
            for status, sums in fines.items():
                totals |= {f"fines_{status}_{name}": figure for name, figure in sums.items()}
        return totals

    def request_source_export(self, client, case):
        return self.export(case.key.removeprefix("library."), client, **self._query(case))

    def test_overdue_counts_from_the_schools_date(self) -> None:
        case = ParityCase("library.overdue")
        user, _ = self._reader(case, FINE_VIEW)
        # 02:00 on 10 June in Karachi is still 9 June in UTC.
        with school_clock(self.tenant, datetime.datetime(2026, 6, 10, 2)):
            title = make_title(self.tenant, title="Due yesterday")
            make_loan(
                make_member(self.tenant),
                make_copy(title),
                issued_on=datetime.date(2026, 5, 20),
                due_on=datetime.date(2026, 6, 9),
            )
            rows = self._build(user, case)

        self.assertEqual(
            [(row["book_title"], row["days_late"]) for row in rows], [("Due yesterday", 1)]
        )


class LibraryCatalogRunTests(LibraryCatalogTestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.reports")

    def run_report(self, client, key: str, **body):
        return client.post(f"{CATALOG_URL}/{key}:run", body, format="json")

    def test_accountant_sees_overdue_but_not_circulation(self) -> None:
        accountant = self.client_as("accountant")

        listed = accountant.get(CATALOG_URL).json()["data"]

        self.assertEqual([report["key"] for report in listed], ["library.overdue"])
        self.assertEqual(self.run_report(accountant, "library.overdue").status_code, 200)
        period = {"name": "last_30_days"}
        refused = self.run_report(accountant, "library.circulation", period=period)
        self.assertEqual(refused.status_code, 403)
        self.assertEqual(refused.json()["error"]["code"], "permission_denied")

    def test_nested_totals_are_flattened(self) -> None:
        self.allow("reports.report.run", FINE_VIEW)

        response = self.run_report(self.client, "library.overdue")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(
            response.json()["data"]["totals"],
            {
                "overdue_loans": 3,
                "ageing_days_1_7": 1,
                "ageing_days_8_30": 2,
                "ageing_days_31_plus": 0,
                "fines_pending_count": 2,
                "fines_pending_amount": "100.00",
                "fines_posted_count": 0,
                "fines_posted_amount": "0.00",
                "fines_paid_count": 0,
                "fines_paid_amount": "0.00",
                "fines_waived_count": 0,
                "fines_waived_amount": "0.00",
            },
        )


class LibraryCategoryOptionTests(ReportTestCase):
    def labels(self, user, search: str = "") -> list[str]:
        with tenant_context(self.tenant.pk):
            found = options.search(
                "library-category", user=user, permission=VIEW, search=search, limit=10
            )
        return [option.label for option in found]

    def test_every_reader_sees_the_schools_whole_category_list(self) -> None:
        for name in ("Science", "Art"):
            make_category(self.tenant, name=name)
        removed = make_category(self.tenant, name="Removed")
        with tenant_context(self.tenant.pk):
            BookCategory.objects.filter(pk=removed.pk).update(
                deleted_at=datetime.datetime(2026, 5, 1, tzinfo=datetime.UTC)
            )
        self.add_rows_of_two_campuses()
        campus_reader, nobody = UserFactory(tenant=self.tenant), UserFactory(tenant=self.tenant)
        grant(campus_reader, VIEW, scope=RecordScope.CAMPUS, scope_ref=self.here.pk)

        self.assertEqual(self.labels(campus_reader), ["Art", self.category.name, "Science"])
        self.assertEqual(self.labels(campus_reader, "sci"), ["Science"])
        self.assertEqual(self.labels(nobody), [])

    def test_another_schools_category_is_not_a_choice(self) -> None:
        self.allow(VIEW)
        ours, theirs = make_category(self.tenant), make_category(TenantFactory())

        with tenant_context(self.tenant.pk):
            found = [
                options.resolve("library-category", user=self.user, permission=VIEW, id=pk)
                for pk in (ours.pk, theirs.pk)
            ]

        self.assertEqual([option and option.label for option in found], [ours.name, None])
