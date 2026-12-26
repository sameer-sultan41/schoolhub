"""The four catalog routes, over fake reports."""

from __future__ import annotations

import datetime
from decimal import Decimal

from django.urls import resolve

from apps.fees_finance.tests.factories import jwt_only_client
from apps.fees_finance.views import FinanceReportView
from apps.reporting_analytics.catalog.engine import ROW_LIMIT, parse_config, run_report
from apps.reporting_analytics.catalog.viewset import ReportDetailView
from apps.reporting_analytics.tests.base import BASE, RUN, ReportingTestCase
from apps.reporting_analytics.tests.factories import RecordingBuilder
from apps.school_organization.models import Campus
from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    TenantFactory,
    TermFactory,
    UserFactory,
    authenticate,
    grant,
)
from core.api.exceptions import DomainRuleViolation
from core.rbac.models import RecordScope
from core.reports.tests.support import (
    SOURCE_EXPORT_KEY,
    VIEW_KEY,
    fake_report,
    only_reports,
)
from core.reports.types import ChartSpec, Column, FilterSpec, ReportContext, ReportRows
from core.tenancy.context import tenant_context
from core.tenancy.tests.clock import school_clock

CAMPUS_FILTER = FilterSpec("campus", "reference", options="campus")
RATE_FILTER = FilterSpec(
    "rate", "decimal", minimum=Decimal(0), maximum=Decimal(100), decimal_places=1
)
JANUARY = {"name": "custom", "start_date": "2026-01-01", "end_date": "2026-01-31"}
# No tenant has it on in these tests, and it is off by default.
OFF_FEATURE = "module.website"


class CatalogReadTests(ReportingTestCase):
    def test_list_shows_only_runnable_reports(self) -> None:
        with only_reports(
            fake_report(key="library.mine"),
            fake_report(key="library.no-key", view_key="library.fine-report.view"),
            fake_report(key="library.no-also-key", also_keys=("library.fine-report.view",)),
            fake_report(key="website.module-off", features=(OFF_FEATURE,)),
        ):
            response = self.client.get(BASE)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([item["key"] for item in response.json()["data"]], ["library.mine"])

    def test_detail_describes_the_report(self) -> None:
        self.register(
            filters=(
                CAMPUS_FILTER,
                FilterSpec("status", "enum", required=True, choices=("a",)),
                RATE_FILTER,
            ),
            period="range",
            columns=(Column("day", "date"), Column("total", "money")),
            chart=ChartSpec("bar", "day", ("total",)),
            compare_on="day",
            formats=("csv",),
            also_keys=("library.book.view",),
        )
        grant(self.user, "library.book.view")

        response = self.client.get(f"{BASE}/library.fake")

        no_limits = {"minimum": None, "maximum": None, "decimal_places": None}
        self.assertEqual(
            response.json()["data"],
            {
                "key": "library.fake",
                "title": "Fake report",
                "description": "Used in tests.",
                "period": "range",
                "max_days": 366,
                "filters": [
                    {
                        "name": "campus",
                        "kind": "reference",
                        "required": False,
                        "choices": [],
                        **no_limits,
                    },
                    {
                        "name": "status",
                        "kind": "enum",
                        "required": True,
                        "choices": ["a"],
                        **no_limits,
                    },
                    {
                        "name": "rate",
                        "kind": "decimal",
                        "required": False,
                        "choices": [],
                        "minimum": "0",
                        "maximum": "100",
                        "decimal_places": 1,
                    },
                ],
                "columns": [{"key": "day", "kind": "date"}, {"key": "total", "kind": "money"}],
                "formats": ["csv"],
                "chart": {"kind": "bar", "x": "day", "series": ["total"]},
                "compare_on": "day",
                "required_permissions": ["library.book.view", VIEW_KEY],
                "can_export": False,
            },
        )

    def test_can_export_needs_both_export_keys(self) -> None:
        self.register()
        for extra, expected in (
            ((SOURCE_EXPORT_KEY,), False),
            (("reports.report.export",), False),
            ((SOURCE_EXPORT_KEY, "reports.report.export"), True),
        ):
            with self.subTest(extra):
                user = UserFactory(tenant=self.tenant)
                grant(user, RUN, VIEW_KEY, *extra)
                authenticate(self.client, user)
                data = self.client.get(f"{BASE}/library.fake").json()["data"]
                self.assertEqual(data["can_export"], expected)

    def test_unknown_report_is_404(self) -> None:
        self.register()
        self.assertEqual(self.client.get(f"{BASE}/library.nothing").status_code, 404)
        self.assertEqual(self.run_report(key="library.nothing").status_code, 404)

    def test_every_route_needs_the_run_key_and_the_source_key(self) -> None:
        self.register(filters=(CAMPUS_FILTER,))
        for held in (RUN, VIEW_KEY):
            user = UserFactory(tenant=self.tenant)
            grant(user, held)
            authenticate(self.client, user)
            responses = {
                "detail": self.client.get(f"{BASE}/library.fake"),
                "options": self.client.get(f"{BASE}/library.fake/filter-options?filter=campus"),
                "run": self.run_report(),
            }
            for route, response in responses.items():
                with self.subTest(held=held, route=route):
                    self.assertEqual(response.status_code, 403)
                    self.assertEqual(response.json()["error"]["code"], "permission_denied")

    def test_a_disabled_source_module_is_refused(self) -> None:
        self.register(features=(OFF_FEATURE,))
        response = self.run_report()

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_existing_finance_summary_route_still_resolves(self) -> None:
        self.assertIs(resolve(f"{BASE}/finance-summary").func.view_class, FinanceReportView)
        self.assertIs(resolve(f"{BASE}/library.fake").func.view_class, ReportDetailView)


class ReportRunTests(ReportingTestCase):
    def test_empty_report_still_returns_columns(self) -> None:
        self.register(build=RecordingBuilder())

        response = self.run_report()

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(
            response.json()["data"],
            {
                "columns": [{"key": "name", "kind": "text"}],
                "rows": [],
                "totals": None,
                "filters": {},
                "comparison": None,
                "truncated": False,
            },
        )

    def test_only_declared_columns_are_returned(self) -> None:
        self.register(build=RecordingBuilder([{"name": "A", "phone": "0300"}]))

        self.assertEqual(self.run_report().json()["data"]["rows"], [{"name": "A"}])

    def test_over_row_limit_is_marked_truncated_without_totals(self) -> None:
        totals = {"count": 7}
        for count, truncated in ((ROW_LIMIT, False), (ROW_LIMIT + 1, True)):
            with self.subTest(count):
                builder = RecordingBuilder([{"name": str(n)} for n in range(count)], totals)
                with only_reports(fake_report(build=builder)):
                    data = self.run_report().json()["data"]

                self.assertEqual(len(data["rows"]), ROW_LIMIT)
                self.assertEqual(data["truncated"], truncated)
                self.assertEqual(data["totals"], None if truncated else totals)
                self.assertEqual(builder.contexts[0].limit, ROW_LIMIT + 1)

    def test_user_without_a_name_shows_no_email(self) -> None:
        nameless = UserFactory(tenant=self.tenant, first_name="", last_name="")
        named = UserFactory(tenant=self.tenant, first_name="Amina", last_name="Khan")
        rows = [{"cashier": nameless.pk}, {"cashier": named.pk}, {"cashier": None}]
        self.register(columns=(Column("cashier", "user"),), build=RecordingBuilder(rows))

        response = self.run_report()

        self.assertEqual(
            response.json()["data"]["rows"],
            [{"cashier": None}, {"cashier": "Amina Khan"}, {"cashier": None}],
        )
        self.assertNotIn(nameless.email, response.content.decode())

    def test_run_with_bearer_token_binds_tenant(self) -> None:
        with tenant_context(self.tenant.id):
            CampusFactory(tenant=self.tenant, name="Ours")
        other = TenantFactory()
        with tenant_context(other.id):
            CampusFactory(tenant=other, name="Theirs")

        def campuses(context: ReportContext) -> ReportRows:
            return ReportRows(rows=list(Campus.objects.alive().values("name")))

        self.register(build=campuses)

        response = self.run_report(jwt_only_client(self.user))

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"]["rows"], [{"name": "Ours"}])


class ReportFilterTests(ReportingTestCase):
    def _campus_user(self, campus: Campus) -> None:
        user = UserFactory(tenant=self.tenant)
        grant(user, RUN, VIEW_KEY, scope=RecordScope.CAMPUS, scope_ref=campus.pk)
        authenticate(self.client, user)

    def test_unknown_filter_refused(self) -> None:
        self.register(filters=(CAMPUS_FILTER,))
        self.assert_refused(self.run_report(filters={"nope": "1"}), "filters.nope")

    def test_missing_required_and_bad_values_refused(self) -> None:
        specs = {
            "status": FilterSpec("status", "enum", required=True, choices=("open", "closed")),
            "since": FilterSpec("since", "date"),
            "minimum": FilterSpec("minimum", "decimal"),
        }
        cases = (
            ("status", {}),
            ("status", {"status": None}),
            ("status", {"status": "lost"}),
            ("since", {"since": "31/01/2026"}),
            ("minimum", {"minimum": "many"}),
        )
        for name, sent in cases:
            with self.subTest(sent), only_reports(fake_report(filters=(specs[name],))):
                self.assert_refused(self.run_report(filters=sent), f"filters.{name}")

    def test_a_number_outside_its_filters_limits_is_refused(self) -> None:
        builder = RecordingBuilder()
        self.register(filters=(RATE_FILTER,), build=builder)

        for sent in ("-0.1", "100.1", "50.55"):
            with self.subTest(sent):
                self.assert_refused(self.run_report(filters={"rate": sent}), "filters.rate")
        self.assertEqual(builder.contexts, [])
        for sent in ("0", "50.5", "100"):
            with self.subTest(sent):
                response = self.run_report(filters={"rate": sent})
                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual(builder.contexts[-1].filters["rate"], Decimal(sent))

    def test_a_refused_number_says_what_the_filter_takes(self) -> None:
        zero, ten = Decimal(0), Decimal(10)
        cases = (
            (FilterSpec("rate", "decimal"), "Enter a number."),
            (FilterSpec("rate", "decimal", minimum=zero), "Enter a number of at least 0."),
            (FilterSpec("rate", "decimal", maximum=ten), "Enter a number of at most 10."),
            (RATE_FILTER, "Enter a number from 0 to 100. Decimal places allowed: 1."),
        )
        for spec, issue in cases:
            with self.subTest(issue), only_reports(fake_report(filters=(spec,))):
                response = self.run_report(filters={"rate": "many"})
                (detail,) = response.json()["error"]["details"]
                self.assertEqual(detail["issue"], issue)

    def test_builder_gets_parsed_filters(self) -> None:
        builder = RecordingBuilder()
        with tenant_context(self.tenant.id):
            campus = CampusFactory(tenant=self.tenant)
        self.register(
            filters=(CAMPUS_FILTER, FilterSpec("since", "date"), FilterSpec("minimum", "decimal")),
            build=builder,
        )

        response = self.run_report(filters={"campus": str(campus.pk), "since": "2026-01-31"})

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(
            builder.filters,
            {"campus": campus.pk, "since": datetime.date(2026, 1, 31), "minimum": None},
        )

    def test_unknown_out_of_scope_and_other_school_filter_ids_get_same_422(self) -> None:
        with tenant_context(self.tenant.id):
            own = CampusFactory(tenant=self.tenant)
            out_of_scope = CampusFactory(tenant=self.tenant)
            deleted = CampusFactory(tenant=self.tenant)
            Campus.objects.filter(pk=deleted.pk).update(deleted_at=deleted.created_at)
        other = TenantFactory()
        with tenant_context(other.id):
            foreign = CampusFactory(tenant=other)
        self.register(filters=(CAMPUS_FILTER,))
        self._campus_user(own)

        self.assertEqual(self.run_report(filters={"campus": str(own.pk)}).status_code, 200)
        errors = []
        for value in (
            "6f0f7a52-7f0a-4b8e-9a55-0d6d6c6f3b11",
            "not-an-id",
            str(out_of_scope.pk),
            str(deleted.pk),
            str(foreign.pk),
        ):
            with self.subTest(value):
                response = self.run_report(filters={"campus": value})
                self.assert_refused(response, "filters.campus")
                error = response.json()["error"]
                errors.append((error["code"], error["message"], error["details"]))
        self.assertTrue(all(error == errors[0] for error in errors), errors)

    def test_export_resolves_a_reference_under_both_keys(self) -> None:
        with tenant_context(self.tenant.id):
            near = CampusFactory(tenant=self.tenant)
            far = CampusFactory(tenant=self.tenant)
        user = UserFactory(tenant=self.tenant)
        grant(user, VIEW_KEY)
        grant(user, SOURCE_EXPORT_KEY, scope=RecordScope.CAMPUS, scope_ref=near.pk)
        definition = self.register(filters=(CAMPUS_FILTER,))

        def parse(campus: Campus, mode):
            config = {"filters": {"campus": str(campus.pk)}}
            return parse_config(definition, config, user=user, mode=mode).filters["campus"]

        with tenant_context(self.tenant.id):
            self.assertEqual(parse(far, "view"), far.pk)
            self.assertEqual(parse(near, "export"), near.pk)
            with self.assertRaises(DomainRuleViolation):
                parse(far, "export")

    def test_filter_options_limited_to_callers_campus(self) -> None:
        with tenant_context(self.tenant.id):
            own = CampusFactory(tenant=self.tenant, name="North")
            CampusFactory(tenant=self.tenant, name="South")
        self.register(filters=(CAMPUS_FILTER,))
        self._campus_user(own)

        response = self.client.get(f"{BASE}/library.fake/filter-options?filter=campus")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"], [{"id": str(own.pk), "label": "North"}])

    def test_filter_options_search(self) -> None:
        with tenant_context(self.tenant.id):
            north = CampusFactory(tenant=self.tenant, name="North Boys")
            CampusFactory(tenant=self.tenant, name="North Girls")
        self.register(filters=(CAMPUS_FILTER,))

        response = self.client.get(
            f"{BASE}/library.fake/filter-options?filter=campus&search=boys%20north"
        )

        self.assertEqual([row["id"] for row in response.json()["data"]], [str(north.pk)])

    def test_filter_option_by_id(self) -> None:
        with tenant_context(self.tenant.id):
            own = CampusFactory(tenant=self.tenant, name="North")
            out_of_scope = CampusFactory(tenant=self.tenant, name="South")
        other = TenantFactory()
        with tenant_context(other.id):
            foreign = CampusFactory(tenant=other, name="Theirs")
        self.register(filters=(CAMPUS_FILTER,))
        self._campus_user(own)
        for sent, expected in (
            (str(own.pk), [{"id": str(own.pk), "label": "North"}]),
            (str(out_of_scope.pk), []),
            (str(foreign.pk), []),
            ("6f0f7a52-7f0a-4b8e-9a55-0d6d6c6f3b11", []),
            ("not-an-id", []),
            ("x" * 200, []),
            ("", []),
        ):
            with self.subTest(sent):
                response = self.client.get(
                    f"{BASE}/library.fake/filter-options", {"filter": "campus", "id": sent}
                )
                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual(response.json()["data"], expected)

    def test_filter_options_refuse_an_id_with_a_search(self) -> None:
        with tenant_context(self.tenant.id):
            campus = CampusFactory(tenant=self.tenant)
        self.register(filters=(CAMPUS_FILTER,))
        for search in ("north", ""):
            with self.subTest(search=search):
                response = self.client.get(
                    f"{BASE}/library.fake/filter-options",
                    {"filter": "campus", "id": str(campus.pk), "search": search},
                )
                self.assert_refused(response, "id")

    def test_filter_options_only_for_a_reference_filter(self) -> None:
        self.register(filters=(FilterSpec("since", "date"),))
        for name in ("since", "campus"):
            with self.subTest(name):
                response = self.client.get(f"{BASE}/library.fake/filter-options?filter={name}")
                self.assert_refused(response, "filter")


class ReportPeriodTests(ReportingTestCase):
    def test_range_over_limit_refused(self) -> None:
        self.register(period="range", max_days=31)

        self.assertEqual(self.run_report(period=JANUARY).status_code, 200)
        self.assert_refused(self.run_report(period=JANUARY | {"end_date": "2026-02-01"}), "period")

    def test_named_range_over_limit_refused(self) -> None:
        self.register(period="range", max_days=7)

        self.assertEqual(self.run_report(period={"name": "last_7_days"}).status_code, 200)
        self.assert_refused(self.run_report(period={"name": "last_30_days"}), "period")

    def test_a_range_to_the_last_possible_day_is_refused(self) -> None:
        self.register(period="range")
        period = {"name": "custom", "start_date": "9999-12-30", "end_date": "9999-12-30"}

        self.assertEqual(self.run_report(period=period).status_code, 200)
        self.assert_refused(self.run_report(period=period | {"end_date": "9999-12-31"}), "period")

    def test_periods_the_report_cannot_use_are_refused(self) -> None:
        fixed = {"name": "custom", "date": "2026-01-31"}
        cases = (
            ("range", None),
            ("range", fixed),
            ("range", {"name": "custom", "start_date": "2026-01-01"}),
            ("range", {"name": "today", "date": "2026-01-31"}),
            ("range", JANUARY | {"end_date": "2025-12-31"}),
            ("as_of", None),
            ("as_of", {"name": "last_month"}),
            ("as_of", JANUARY),
            ("none", {"name": "today"}),
        )
        for kind, period in cases:
            with self.subTest(kind=kind, period=period), only_reports(fake_report(period=kind)):
                self.assert_refused(self.run_report(period=period), "period")

    def test_as_of_takes_a_fixed_date(self) -> None:
        builder = RecordingBuilder()
        self.register(period="as_of", build=builder)

        self.run_report(period={"name": "custom", "date": "2026-01-31"})

        self.assertEqual(builder.filters, {"as_of": datetime.date(2026, 1, 31)})

    def test_this_month_uses_school_timezone(self) -> None:
        self.register(period="range")

        # 02:00 on 1 September in Karachi is still 31 August in UTC.
        with school_clock(self.tenant, datetime.datetime(2026, 9, 1, 2, 0)):
            response = self.run_report(period={"name": "this_month"})

        self.assertEqual(
            response.json()["data"]["filters"],
            {"start_date": "2026-09-01", "end_date": "2026-09-30"},
        )

    def test_no_term_returns_422(self) -> None:
        self.register(period="range")
        for name in ("this_term", "last_term", "this_session"):
            with self.subTest(name):
                response = self.run_report(period={"name": name})
                self.assertEqual(response.status_code, 422, response.content)
                self.assertEqual(response.json()["error"]["code"], "no_matching_term")


class ReportComparisonTests(ReportingTestCase):
    def _comparable(self, build):
        return fake_report(
            period="range",
            columns=(Column("start", "text"),),
            compare_on="start",
            build=build,
        )

    def test_compare_previous_year_returns_both_periods(self) -> None:
        def build(context: ReportContext) -> ReportRows:
            start = str(context.filters["start_date"])
            return ReportRows(rows=[{"start": start}], totals={"start": start})

        with only_reports(self._comparable(build)):
            data = self.run_report(period=JANUARY, compare="previous_year").json()["data"]

        self.assertEqual(data["rows"], [{"start": "2026-01-01"}])
        self.assertEqual(data["totals"], {"start": "2026-01-01"})
        self.assertEqual(
            data["comparison"],
            {
                "start_date": "2025-01-01",
                "end_date": "2025-01-31",
                "rows": [{"start": "2025-01-01"}],
                "totals": {"start": "2025-01-01"},
            },
        )

    def test_a_cut_off_period_removes_both_totals(self) -> None:
        for cut_year in (2025, 2026):

            def build(context: ReportContext, cut_year: int = cut_year) -> ReportRows:
                count = 3 if context.filters["start_date"].year == cut_year else 1
                rows = [{"start": str(n)} for n in range(count)]
                return ReportRows(rows=rows[: context.limit], totals={"start": "x"})

            definition = self._comparable(build)
            with (
                self.subTest(cut_year),
                only_reports(definition),
                tenant_context(self.tenant.id),
            ):
                config = parse_config(
                    definition,
                    {"period": JANUARY, "compare": "previous_year"},
                    user=self.user,
                    mode="view",
                )
                run = run_report(
                    definition=definition,
                    user=self.user,
                    tenant=self.tenant,
                    config=config,
                    on=datetime.date(2026, 2, 1),
                    mode="view",
                    limit=2,
                )
                self.assertTrue(run.truncated)
                self.assertIsNone(run.totals)
                assert run.comparison is not None
                self.assertIsNone(run.comparison.totals)

    def _run(self, max_days: int, compare: str, period: dict, on: datetime.date):
        definition = fake_report(
            period="range", max_days=max_days, compare_on="name", build=RecordingBuilder()
        )
        with only_reports(definition), tenant_context(self.tenant.id):
            config = parse_config(
                definition, {"period": period, "compare": compare}, user=self.user, mode="view"
            )
            return run_report(
                definition=definition,
                user=self.user,
                tenant=self.tenant,
                config=config,
                on=on,
                mode="view",
                limit=ROW_LIMIT,
            )

    def test_a_previous_term_over_the_range_limit_is_refused(self) -> None:
        with tenant_context(self.tenant.id):
            session = AcademicSessionFactory(tenant=self.tenant)
            for start, end in (
                (datetime.date(2026, 4, 1), datetime.date(2026, 8, 31)),
                (datetime.date(2026, 9, 1), datetime.date(2026, 10, 31)),
            ):
                TermFactory(
                    tenant=self.tenant, academic_session=session, start_date=start, end_date=end
                )
        on = datetime.date(2026, 9, 15)

        with self.assertRaises(DomainRuleViolation) as refused:
            self._run(62, "previous_period", {"name": "this_term"}, on)
        self.assertEqual(list(refused.exception.detail), ["compare"])

        # The 61-day term itself is inside the limit, and so is the year before it.
        run = self._run(62, "previous_year", {"name": "this_term"}, on)
        self.assertIsNotNone(run.comparison)

    def test_previous_year_may_be_a_leap_day_longer(self) -> None:
        february = {"name": "custom", "start_date": "2025-02-01", "end_date": "2025-02-28"}

        run = self._run(28, "previous_year", february, datetime.date(2025, 3, 1))

        assert run.comparison is not None
        self.assertEqual(run.comparison.start_date, datetime.date(2024, 2, 1))
        self.assertEqual(run.comparison.end_date, datetime.date(2024, 2, 29))

    def test_compare_refused_when_the_report_cannot(self) -> None:
        self.register(period="range")
        self.assert_refused(self.run_report(period=JANUARY, compare="previous_year"), "compare")
