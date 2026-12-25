"""`GET /library-reports/{kind}`: who may read each report, and what it counts."""

from __future__ import annotations

import datetime
from decimal import Decimal

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from apps.fees_finance import services as finance
from apps.fees_finance.models import Fine
from apps.fees_finance.tests.test_module_fines import ModuleFineTestCase
from apps.library.circulation.viewset import BookIssueViewSet
from apps.library.fines.services import post_fine
from apps.library.fines.viewset import LibraryFineViewSet
from apps.library.models import CopyStatus, LibraryFineStatus, LibraryFineType, LoanStatus
from apps.library.reports.serializers import DEFAULT_AUDIT_PERIOD_DAYS, DEFAULT_PERIOD_DAYS
from apps.library.reports.tests.base import (
    APRIL,
    EXPORT_KEYS,
    FINE_VIEW,
    KINDS,
    REPORTS_URL,
    VIEW,
    VIEW_KEYS,
    ReportTestCase,
    april,
)
from apps.library.scoping import FINE_SCOPE, LOAN_SCOPE, STOCK_AUDIT_SCOPE
from apps.library.stock_audits.viewset import StockAuditViewSet
from apps.library.tests.factories import (
    UserFactory,
    authenticate,
    configure_library,
    disable_feature,
    enable_feature,
    grant,
    make_audit,
    make_campus,
    make_category,
    make_copy,
    make_fine,
    make_loan,
    make_member,
    make_staff,
    make_student,
    make_title,
)
from apps.student_management.models import EnrollmentStatus
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class ReportAccessTests(ReportTestCase):
    def statuses(self, client=None) -> dict[str, int]:
        client = client or self.client
        reads = {kind: client.get(f"{REPORTS_URL}/{kind}").status_code for kind in KINDS}
        exports = {f"{kind}:export": self.export(kind, client=client).status_code for kind in KINDS}
        return {**reads, **exports}

    def test_accountant_reads_only_the_overdue_report(self) -> None:
        self.assertEqual(
            self.statuses(self.client_as("accountant")),
            {
                "circulation": 403,
                "overdue": 200,
                "utilization": 403,
                "stock-audit": 403,
                "circulation:export": 403,
                "overdue:export": 202,
                "utilization:export": 403,
                "stock-audit:export": 403,
            },
        )

    def test_default_roles(self) -> None:
        for role in ("librarian", "school_admin", "principal"):
            with self.subTest(role=role):
                self.assertEqual(set(self.statuses(self.client_as(role)).values()), {200, 202})
        for role in ("teacher", "student", "guardian"):
            with self.subTest(role=role):
                self.assertEqual(set(self.statuses(self.client_as(role)).values()), {403})

    def test_portal_user_is_refused_even_with_the_keys(self) -> None:
        user = UserFactory(tenant=self.tenant)
        grant(user, *VIEW_KEYS, *EXPORT_KEYS, is_restricted_principal=True)
        client = APIClient()
        authenticate(client, user)

        self.assertEqual(set(self.statuses(client).values()), {403})

    def test_viewing_does_not_allow_exporting(self) -> None:
        self.allow(*VIEW_KEYS)

        statuses = self.statuses()

        self.assertEqual({statuses[kind] for kind in KINDS}, {200})
        self.assertEqual({statuses[f"{kind}:export"] for kind in KINDS}, {403})
        self.assertEqual(self.job_count(), 0)

    def test_module_off(self) -> None:
        self.allow(*VIEW_KEYS, *EXPORT_KEYS)
        disable_feature(self.tenant, "module.library")

        self.assertEqual(set(self.statuses().values()), {403})
        for kind in KINDS:
            with self.subTest(kind=kind):
                error = self.client.get(f"{REPORTS_URL}/{kind}").json()["error"]
                self.assertEqual(error["code"], "module_disabled")

    def test_bad_filters_are_refused_by_field(self) -> None:
        self.allow(*VIEW_KEYS, *EXPORT_KEYS)
        cases = (
            ("circulation", {"campus_id": "x"}, "campus_id"),
            ("circulation", {"member_type": "guardian"}, "member_type"),
            ("circulation", {"start_date": "2026-02-30", "end_date": "2026-03-01"}, "start_date"),
            ("circulation", {"start_date": "2026-04-02", "end_date": "2026-04-01"}, "end_date"),
            ("circulation", {"start_date": "2026-04-01"}, "end_date"),
            ("circulation", {"view": "idle"}, "view"),
            ("circulation", {"campus": "x"}, "campus"),
            ("overdue", {"category": "x"}, "category"),
            ("utilization", {"from": "2026-04-01"}, "from"),
            ("stock-audit", {"campus-id": "x"}, "campus-id"),
            ("overdue", {"class_id": "x"}, "class_id"),
            ("overdue", {"start_date": "2026-04-01"}, "start_date"),
            ("utilization", {"view": "popular"}, "view"),
            ("utilization", {"class_id": "x"}, "class_id"),
            ("stock-audit", {"category_id": "x"}, "category_id"),
            ("stock-audit", {"end_date": "2026-04-01"}, "start_date"),
        )
        for kind, filters, field in cases:
            with self.subTest(kind=kind, filters=filters):
                read = self.client.get(f"{REPORTS_URL}/{kind}", filters)
                for response in (read, self.export(kind, **filters)):
                    self.assertEqual(response.status_code, 400)
                    self.assertEqual(self.field_errors(response), {field})
        self.assertEqual(self.job_count(), 0)

    def test_empty_library(self) -> None:
        self.allow(*VIEW_KEYS)

        reports = {kind: self.report(kind) for kind in KINDS}

        for kind, report in reports.items():
            self.assertEqual(report["rows"], [], kind)
        self.assertEqual(set(reports["circulation"]["totals"].values()), {0})
        self.assertEqual(
            reports["overdue"]["totals"]["fines"],
            {
                status: {"count": 0, "amount": "0.00"}
                for status in ("pending", "posted", "paid", "waived")
            },
        )
        self.assertIsNone(reports["utilization"]["totals"]["issues_per_active_student"])
        self.assertIsNone(reports["stock-audit"]["totals"]["loss_rate"])


class CirculationReportTests(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW)
        self.title = make_title(self.tenant)
        self.grade_one = self.make_class(name="Grade One", level=1)
        self.grade_two = self.make_class(name="Grade Two", level=2)
        self.pupil = self.member_in(self.grade_two)

    def copy(self, **fields):
        return make_copy(self.title, **fields)

    def test_circulation_totals_match_seeded_loans(self) -> None:
        younger = self.member_in(self.grade_one)
        staff = make_member(self.tenant, user_id=make_staff(self.tenant).user_id)
        may = datetime.date(2026, 5, 4)
        self.returned_loan(self.pupil, self.copy(), renewals_count=2)
        self.returned_loan(self.pupil, self.copy(), returned_on=may, renewals_count=1)
        self.returned_loan(younger, self.copy(), issued_on=datetime.date(2026, 3, 20))
        make_loan(staff, self.copy(status=CopyStatus.ISSUED), issued_on=april(30))
        self.lost_loan(
            younger,
            self.copy(status=CopyStatus.LOST),
            issued_on=april(1),
            lost_at=datetime.datetime(2026, 4, 20, 12, tzinfo=datetime.UTC),
        )

        data = self.report("circulation", start_date="2026-04-01", end_date="2026-05-31")

        counts = ("issues", "returns", "lost", "renewals_of_issued_loans")
        self.assertEqual(
            [
                (row["month"], row["member_type"], row["class_name"], *(row[c] for c in counts))
                for row in data["rows"]
            ],
            [
                ("2026-04-01", "staff", None, 1, 0, 0, 0),
                ("2026-04-01", "student", "Grade One", 1, 1, 1, 0),
                ("2026-04-01", "student", "Grade Two", 2, 1, 0, 3),
                ("2026-05-01", "student", "Grade Two", 0, 1, 0, 0),
            ],
        )
        self.assertEqual(
            data["totals"],
            {"issues": 4, "returns": 3, "lost": 1, "renewals_of_issued_loans": 3},
        )

    def test_totals_cover_every_page(self) -> None:
        for member in (self.pupil, self.member_in(self.grade_one)):
            self.returned_loan(member, self.copy())

        response = self.client.get(
            f"{REPORTS_URL}/circulation", {**APRIL, "page_size": 1, "page": 2}
        ).json()

        self.assertEqual([row["class_name"] for row in response["data"]["rows"]], ["Grade Two"])
        self.assertEqual(response["data"]["totals"]["issues"], 2)
        self.assertEqual(response["meta"]["pagination"]["total_count"], 2)

    def test_first_and_last_day_of_the_period_count(self) -> None:
        for day in (datetime.date(2026, 3, 31), april(1), april(30), datetime.date(2026, 5, 1)):
            self.returned_loan(self.pupil, self.copy(), issued_on=day, returned_on=day)

        totals = self.report("circulation", **APRIL)["totals"]

        self.assertEqual((totals["issues"], totals["returns"]), (2, 2))

    def test_loss_counts_on_the_schools_date(self) -> None:
        self.set_timezone("Asia/Karachi")
        self.lost_loan(
            self.pupil,
            self.copy(status=CopyStatus.LOST),
            issued_on=april(2),
            # Already 1 May in Karachi.
            lost_at=datetime.datetime(2026, 4, 30, 20, tzinfo=datetime.UTC),
        )

        self.assertEqual(self.report("circulation", **APRIL)["totals"]["lost"], 0)
        data = self.report("circulation", start_date="2026-05-01", end_date="2026-05-31")
        self.assertEqual([(row["month"], row["lost"]) for row in data["rows"]], [("2026-05-01", 1)])

    def test_without_dates_covers_the_last_days_of_the_schools_calendar(self) -> None:
        # Never on the same date as each other, so one of them is not on the UTC date.
        for zone in ("Pacific/Kiritimati", "Etc/GMT+12"):
            with self.subTest(zone=zone):
                self.set_timezone(zone)
                today = self.tenant.local_date()
                school_class = self.make_class()
                member = self.member_in(school_class)
                for back in (-1, 0, DEFAULT_PERIOD_DAYS - 1, DEFAULT_PERIOD_DAYS):
                    issued_on = today - datetime.timedelta(days=back)
                    self.returned_loan(member, self.copy(), issued_on=issued_on)

                totals = self.report("circulation", class_id=str(school_class.pk))["totals"]

                self.assertEqual(totals["issues"], 2)

    def test_class_is_the_students_class_now(self) -> None:
        student = make_student(self.tenant)
        self.enrol(
            student,
            self.grade_one,
            status=EnrollmentStatus.PROMOTED,
            enrollment_date=datetime.date(2025, 4, 1),
        )
        self.enrol(student, self.grade_two)
        self.returned_loan(make_member(self.tenant, student=student), self.copy())

        (row,) = self.report("circulation", **APRIL)["rows"]

        self.assertEqual((row["class_name"], row["issues"]), ("Grade Two", 1))
        filtered = {}
        for grade in (self.grade_one, self.grade_two):
            totals = self.report("circulation", class_id=str(grade.pk), **APRIL)["totals"]
            filtered[grade.name] = totals["issues"]
        self.assertEqual(filtered, {"Grade One": 0, "Grade Two": 1})

    def test_category_and_member_type_filters(self) -> None:
        science = make_category(self.tenant)
        physics = make_category(self.tenant, parent=science)
        title = make_title(self.tenant, book_category=physics)
        staff = make_member(self.tenant, user_id=make_staff(self.tenant).user_id)
        self.returned_loan(self.pupil, make_copy(title))
        self.returned_loan(staff, self.copy())
        self.returned_loan(staff, self.copy())

        for filters, issues in (
            ({}, 3),
            ({"category_id": str(science.pk)}, 1),
            ({"category_id": str(make_category(self.tenant).pk)}, 0),
            ({"member_type": "staff"}, 2),
            ({"member_type": "student"}, 1),
        ):
            with self.subTest(filters=filters):
                totals = self.report("circulation", **APRIL, **filters)["totals"]
                self.assertEqual(totals["issues"], issues)


class OverdueReportTests(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(FINE_VIEW)
        self.title = make_title(self.tenant, title="Atlas")

    def test_ageing_buckets_and_days_late(self) -> None:
        for days_late in (0, 1, 7, 8, 30, 31):
            self.overdue_loan(self.title, days_late=days_late)
        make_loan(
            make_member(self.tenant),
            make_copy(self.title),
            due_on=self.days(-3),
            returned_on=self.today,
            status=LoanStatus.RETURNED,
        )

        data = self.report("overdue")

        self.assertEqual(
            [(row["days_late"], row["ageing_bucket"]) for row in data["rows"]],
            [
                (31, "days_31_plus"),
                (30, "days_8_30"),
                (8, "days_8_30"),
                (7, "days_1_7"),
                (1, "days_1_7"),
            ],
        )
        self.assertEqual(data["totals"]["overdue_loans"], 5)
        self.assertEqual(
            data["totals"]["ageing"], {"days_1_7": 2, "days_8_30": 2, "days_31_plus": 1}
        )

    def test_overdue_follows_the_schools_date(self) -> None:
        # Never on the same date as each other, so one of them is not on the UTC date.
        for zone in ("Pacific/Kiritimati", "Etc/GMT+12"):
            with self.subTest(zone=zone):
                self.set_timezone(zone)
                school_class = self.make_class()
                self.today = self.tenant.local_date()
                for days_late in (0, 1):
                    member = self.member_in(school_class)
                    self.overdue_loan(self.title, days_late=days_late, member=member)

                rows = self.report("overdue", class_id=str(school_class.pk))["rows"]

                self.assertEqual([row["days_late"] for row in rows], [1])

    def test_loan_with_two_fines_is_counted_once(self) -> None:
        loan = self.overdue_loan(self.title, days_late=3)
        make_fine(loan, fine_type=LibraryFineType.OVERDUE, amount=Decimal("20.00"))
        make_fine(loan, fine_type=LibraryFineType.DAMAGE, amount=Decimal("5.50"))
        make_fine(
            loan,
            fine_type=LibraryFineType.LOST,
            amount=Decimal("100.00"),
            status=LibraryFineStatus.WAIVED,
        )
        make_fine(
            loan,
            fine_type=LibraryFineType.DAMAGE,
            amount=Decimal("7.00"),
            deleted_at=datetime.datetime(2026, 4, 1, tzinfo=datetime.UTC),
        )

        data = self.report("overdue")

        self.assertEqual([row["pending_fines"] for row in data["rows"]], ["25.50"])
        self.assertEqual(data["totals"]["overdue_loans"], 1)
        self.assertEqual(data["totals"]["ageing"]["days_1_7"], 1)
        self.assertEqual(data["totals"]["fines"]["pending"], {"count": 2, "amount": "25.50"})
        self.assertEqual(data["totals"]["fines"]["waived"], {"count": 1, "amount": "100.00"})

    def test_row_names_the_borrower_and_the_book(self) -> None:
        campus = make_campus(self.tenant)
        student = make_student(self.tenant, first_name="Zainab", last_name="Khan")
        self.enrol(student, self.make_class(name="Grade Five"))
        member = make_member(self.tenant, student=student, member_no="M-1")
        loan = self.overdue_loan(self.title, days_late=2, member=member, campus=campus)

        (row,) = self.report("overdue")["rows"]

        self.assertEqual(
            row,
            {
                "book_issue_id": str(loan.pk),
                "book_title": "Atlas",
                "accession_no": loan.book_copy.accession_no,
                "campus_name": campus.name,
                "member_no": "M-1",
                "member_name": "Zainab Khan",
                "member_type": "student",
                "class_name": "Grade Five",
                "issued_on": self.days(-16).isoformat(),
                "due_on": self.days(-2).isoformat(),
                "days_late": 2,
                "ageing_bucket": "days_1_7",
                "pending_fines": "0.00",
            },
        )

    def test_fine_totals_cover_returned_books_and_follow_the_filters(self) -> None:
        category = make_category(self.tenant)
        member = self.member_in(self.make_class())
        copy = make_copy(make_title(self.tenant, book_category=category))
        make_fine(self.returned_loan(member, copy), amount=Decimal("12.00"))
        staff = make_member(self.tenant, user_id=make_staff(self.tenant).user_id)
        self.overdue_loan(self.title, days_late=2, member=staff)

        for filters, overdue, pending in (
            ({}, 1, "12.00"),
            ({"category_id": str(category.pk)}, 0, "12.00"),
            ({"member_type": "staff"}, 1, "0.00"),
        ):
            with self.subTest(filters=filters):
                totals = self.report("overdue", **filters)["totals"]
                self.assertEqual(totals["overdue_loans"], overdue)
                self.assertEqual(totals["fines"]["pending"]["amount"], pending)


class OverdueFinanceStateTests(ModuleFineTestCase):
    """The fine totals followed through a real invoice, payment, refund and waiver."""

    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.library")
        grant(self.user, FINE_VIEW)
        configure_library(self.tenant, fine_fee_head_id=str(self.head.pk))
        self.member = make_member(self.tenant, student=self.student)

    def posted(self, amount: str):
        copy = make_copy(make_title(self.tenant))
        fine = make_fine(
            make_loan(self.member, copy, status=LoanStatus.RETURNED), amount=Decimal(amount)
        )
        with tenant_context(self.tenant.id):
            return post_fine(fine_id=fine.pk, actor_id=self.user.pk)

    def fines(self) -> dict[str, tuple[int, str]]:
        """Only the statuses that have a fine."""
        response = self.client.get(f"{REPORTS_URL}/overdue")
        self.assertEqual(response.status_code, 200, response.content)
        totals = response.json()["data"]["totals"]["fines"]
        return {
            status: (found["count"], found["amount"])
            for status, found in totals.items()
            if found["count"]
        }

    def test_overdue_report_uses_finance_state(self) -> None:
        structure, _, _ = self.active_structure()
        self.posted("120.00")
        self.assertEqual(self.fines(), {"posted": (1, "120.00")})

        invoice = self.bill(structure)
        paid = invoice.balance_due
        payment = self.pay(invoice, paid)
        self.assertEqual(self.fines(), {"paid": (1, "120.00")})

        self.refund(payment, paid)
        self.assertEqual(self.fines(), {"posted": (1, "120.00")})

        waived = self.posted("30.00")
        with tenant_context(self.tenant.id):
            finance.waive_fine(
                fine=Fine.objects.get(pk=waived.posted_fine_id),
                reason="Goodwill",
                actor_id=self.user.pk,
            )
        self.assertEqual(self.fines(), {"posted": (1, "120.00"), "waived": (1, "30.00")})


class UtilizationReportTests(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW)
        school_class = self.make_class()
        first, second = self.member_in(school_class), self.member_in(school_class)
        staff = make_member(self.tenant, user_id=make_staff(self.tenant).user_id)
        self.atlas = make_title(self.tenant, title="Atlas")
        copy = make_copy(self.atlas)
        make_copy(self.atlas)
        make_copy(self.atlas, status=CopyStatus.LOST)
        for member in (first, second, staff):
            self.returned_loan(member, copy)
        biology = make_title(self.tenant, title="Biology")
        self.returned_loan(first, make_copy(biology))
        # In stock, but borrowed only before the period.
        chess = make_title(self.tenant, title="Chess")
        self.returned_loan(first, make_copy(chess), issued_on=datetime.date(2026, 3, 1))
        make_copy(make_title(self.tenant, title="Drama"), status=CopyStatus.WITHDRAWN)
        make_title(self.tenant, title="Empty")

    def listed(self, **query) -> list[tuple[str, int, int]]:
        rows = self.report("utilization", **APRIL, **query)["rows"]
        return [(row["title"], row["copies_held"], row["issues"]) for row in rows]

    def test_views_and_copies_in_stock(self) -> None:
        atlas, biology = ("Atlas", 2, 3), ("Biology", 1, 1)

        self.assertEqual(self.listed(), [atlas, biology])
        self.assertEqual(self.listed(view="most_issued"), [atlas, biology])
        self.assertEqual(self.listed(view="least_issued"), [biology, atlas])
        self.assertEqual(self.listed(view="idle"), [("Chess", 1, 0)])

    def test_totals_are_the_same_in_every_view(self) -> None:
        for view in ("most_issued", "least_issued", "idle"):
            with self.subTest(view=view):
                self.assertEqual(
                    self.report("utilization", view=view, **APRIL)["totals"],
                    {
                        "total_issues": 4,
                        "titles_issued": 2,
                        "idle_titles": 1,
                        "titles_in_stock": 3,
                        "copies_in_stock": 4,
                        "active_students": 2,
                        "active_student_issues": 3,
                        "issues_per_active_student": "1.50",
                    },
                )

    def test_a_graduates_loans_do_not_count_per_active_student(self) -> None:
        graduate = make_student(self.tenant)
        self.enrol(graduate, self.make_class(), status=EnrollmentStatus.GRADUATED)
        self.returned_loan(make_member(self.tenant, student=graduate), make_copy(self.atlas))

        totals = self.report("utilization", **APRIL)["totals"]

        self.assertEqual(totals["total_issues"], 5)
        self.assertEqual((totals["active_students"], totals["active_student_issues"]), (2, 3))

    def test_category_filter_includes_subcategories(self) -> None:
        science = make_category(self.tenant, name="Science")
        physics = make_category(self.tenant, name="Physics", parent=science)
        make_copy(make_title(self.tenant, title="Optics", book_category=physics))

        data = self.report("utilization", view="idle", category_id=str(science.pk), **APRIL)

        self.assertEqual(
            [(row["title"], row["book_category_name"]) for row in data["rows"]],
            [("Optics", "Physics")],
        )
        totals = data["totals"]
        self.assertEqual((totals["total_issues"], totals["titles_in_stock"]), (0, 1))


class StockAuditReportTests(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW)

    def test_one_row_per_closed_audit_oldest_first(self) -> None:
        campus, category = make_campus(self.tenant), make_category(self.tenant)
        march = datetime.datetime(2026, 3, 2, 9, tzinfo=datetime.UTC)
        self.closed_audit(campus=campus, book_category=category)
        first = self.closed_audit(
            closed_at=march, summary={"expected": 0, "scanned": 0, "missing": 0, "marked_lost": 0}
        )
        make_audit(self.tenant)

        data = self.report("stock-audit", start_date="2026-03-01", end_date="2026-04-30")

        empty, counted = data["rows"]
        self.assertEqual(
            (empty["stock_audit_id"], empty["closed_on"], empty["loss_rate"]),
            (str(first.pk), "2026-03-02", None),
        )
        self.assertEqual((empty["campus_name"], empty["book_category_name"]), (None, None))
        self.assertEqual(
            (counted["campus_name"], counted["book_category_name"]), (campus.name, category.name)
        )
        counts = ("expected", "scanned", "missing", "marked_lost", "marked_withdrawn", "loss_rate")
        self.assertEqual([counted[name] for name in counts], [10, 7, 3, 1, 0, "0.3000"])

    def test_total_loss_rate_weighs_every_copy_alike(self) -> None:
        self.closed_audit()
        self.closed_audit(summary={"expected": 90, "missing": 0, "marked_lost": 0})

        totals = self.report("stock-audit", page_size=1, **APRIL)["totals"]

        self.assertEqual(
            (totals["audits"], totals["expected"], totals["missing"], totals["loss_rate"]),
            (2, 100, 3, "0.0300"),
        )

    def test_without_dates_covers_the_default_period(self) -> None:
        now = timezone.now()
        first_day = now - datetime.timedelta(days=DEFAULT_AUDIT_PERIOD_DAYS - 1)
        inside = self.closed_audit(closed_at=first_day)
        self.closed_audit(closed_at=first_day - datetime.timedelta(days=1))

        rows = self.report("stock-audit")["rows"]

        self.assertEqual([row["stock_audit_id"] for row in rows], [str(inside.pk)])

    def test_period_uses_the_schools_date_of_closing(self) -> None:
        self.set_timezone("Asia/Karachi")
        # Already 1 May in Karachi.
        self.closed_audit(closed_at=datetime.datetime(2026, 4, 30, 20, tzinfo=datetime.UTC))

        self.assertEqual(self.report("stock-audit", **APRIL)["rows"], [])
        data = self.report("stock-audit", start_date="2026-05-01", end_date="2026-05-01")
        self.assertEqual([row["closed_on"] for row in data["rows"]], ["2026-05-01"])

    def test_category_filter_includes_subcategories(self) -> None:
        science = make_category(self.tenant)
        physics = make_category(self.tenant, parent=science)
        audit = self.closed_audit(book_category=physics)
        self.closed_audit()

        rows = self.report("stock-audit", category_id=str(science.pk), **APRIL)["rows"]

        self.assertEqual([row["stock_audit_id"] for row in rows], [str(audit.pk)])


class ReportScopeTests(ReportTestCase):
    """Two campuses and shared copies, read by a librarian of one campus."""

    def setUp(self) -> None:
        super().setUp()
        self.here, self.there = make_campus(self.tenant), make_campus(self.tenant)
        school_class = self.make_class()
        # Two in another campus, one of each here and shared, so no wrong total matches.
        for number, campus in enumerate((self.here, None, self.there, self.there)):
            title = make_title(self.tenant, title=f"Book {number}")
            member = self.member_in(school_class, campus=campus)
            loan = self.returned_loan(member, make_copy(title, campus=campus))
            make_fine(loan, amount=Decimal("10.00"))
            self.overdue_loan(title, days_late=2, member=member, campus=campus)
        for campus in (self.here, None, self.there):
            self.closed_audit(campus=campus)
        self.client_here = APIClient()
        user = UserFactory(tenant=self.tenant)
        grant(user, *VIEW_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.here.pk)
        authenticate(self.client_here, user)
        self.allow(*VIEW_KEYS)

    def figures(self, client=None, **query) -> dict[str, tuple]:
        """The numbers of rows and the totals of all four reports."""
        circulation = self.report("circulation", client, **APRIL, **query)
        overdue = self.report("overdue", client, **query)
        used = self.report("utilization", client, **APRIL, **query)
        audits = self.report("stock-audit", client, **APRIL, **query)
        return {
            "circulation": (
                sum(row["issues"] for row in circulation["rows"]),
                circulation["totals"]["issues"],
            ),
            "overdue": (
                len(overdue["rows"]),
                overdue["totals"]["overdue_loans"],
                overdue["totals"]["fines"]["pending"]["amount"],
            ),
            "utilization": (
                len(used["rows"]),
                used["totals"]["total_issues"],
                used["totals"]["copies_in_stock"],
                used["totals"]["active_students"],
            ),
            "stock-audit": (len(audits["rows"]), audits["totals"]["expected"]),
        }

    def test_report_respects_campus_scope(self) -> None:
        self.assertEqual(
            self.figures(self.client_here),
            {
                "circulation": (2, 2),
                "overdue": (2, 2, "20.00"),
                "utilization": (2, 2, 4, 1),
                # Not the whole-school audit, whose counts cover the other campus.
                "stock-audit": (1, 10),
            },
        )
        self.assertEqual(
            self.figures(),
            {
                "circulation": (4, 4),
                "overdue": (4, 4, "40.00"),
                "utilization": (4, 4, 8, 4),
                "stock-audit": (3, 30),
            },
        )

    def test_campus_filter_leaves_out_shared_copies(self) -> None:
        own = {
            "circulation": (1, 1),
            "overdue": (1, 1, "10.00"),
            "utilization": (1, 1, 2, 1),
            "stock-audit": (1, 10),
        }
        for client in (self.client, self.client_here):
            self.assertEqual(self.figures(client, campus_id=str(self.here.pk)), own)

    def test_another_campus_is_empty_not_an_error(self) -> None:
        self.assertEqual(
            self.figures(self.client_here, campus_id=str(self.there.pk)),
            {
                "circulation": (0, 0),
                "overdue": (0, 0, "0.00"),
                "utilization": (0, 0, 0, 0),
                "stock-audit": (0, 0),
            },
        )

    def test_scopes_are_the_viewsets_own(self) -> None:
        self.assertEqual(LOAN_SCOPE, BookIssueViewSet.scope_kwargs())
        self.assertEqual(FINE_SCOPE, LibraryFineViewSet.scope_kwargs())
        self.assertEqual(STOCK_AUDIT_SCOPE, StockAuditViewSet.scope_kwargs())


class ReportQueryCountTests(ReportTestCase):
    def test_each_report_uses_a_constant_number_of_queries(self) -> None:
        campus = make_campus(self.tenant)
        self.allow(*VIEW_KEYS)
        campus_client = APIClient()
        user = UserFactory(tenant=self.tenant)
        grant(user, *VIEW_KEYS, scope=RecordScope.CAMPUS, scope_ref=campus.pk)
        authenticate(campus_client, user)
        clients = {"school": self.client, "campus": campus_client}
        queries = {
            "circulation": APRIL,
            "overdue": {},
            "utilization": APRIL,
            "stock-audit": APRIL,
        }

        def add() -> None:
            title = make_title(self.tenant, book_category=make_category(self.tenant))
            member = self.member_in(self.make_class(), campus=campus)
            self.returned_loan(member, make_copy(title, campus=campus))
            make_fine(self.overdue_loan(title, days_late=2, member=member, campus=campus))
            self.closed_audit(campus=campus, book_category=title.book_category)

        def measured() -> dict[tuple[str, str], tuple[int, int]]:
            """Rows returned and queries made, per reader and report."""
            found = {}
            for reader, client in clients.items():
                for kind, query in queries.items():
                    with CaptureQueriesContext(connection) as captured:
                        rows = self.report(kind, client, **query)["rows"]
                    found[reader, kind] = (len(rows), len(captured))
            return found

        add()
        measured()  # The first call may fill the permission caches.
        before = measured()
        for _ in range(3):
            add()
        after = measured()

        self.assertEqual({rows for rows, _ in before.values()}, {1})
        self.assertEqual({rows for rows, _ in after.values()}, {4})
        self.assertEqual(
            {key: count for key, (_, count) in after.items()},
            {key: count for key, (_, count) in before.items()},
        )
