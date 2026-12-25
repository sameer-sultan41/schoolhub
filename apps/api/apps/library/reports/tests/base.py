"""Shared setup for the report tests."""

from __future__ import annotations

import datetime

from apps.library.models import BookIssue, CopyStatus, LoanStatus, StockAudit, StockAuditStatus
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import (
    make_audit,
    make_campus,
    make_category,
    make_copy,
    make_fine,
    make_loan,
    make_member,
    make_student,
    make_title,
)
from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    ClassFactory,
    SectionFactory,
)
from apps.student_management.models import EnrollmentStatus
from apps.student_management.tests.factories import StudentEnrollmentFactory
from core.tenancy.context import tenant_context

REPORTS_URL = "/api/v1/library-reports"
KINDS = ("circulation", "overdue", "utilization", "stock-audit")
VIEW = "library.report.view"
EXPORT = "library.report.export"
FINE_VIEW = "library.fine-report.view"
FINE_EXPORT = "library.fine-report.export"
VIEW_KEYS = (VIEW, FINE_VIEW)
EXPORT_KEYS = (EXPORT, FINE_EXPORT)
APRIL = {"start_date": "2026-04-01", "end_date": "2026-04-30"}


def april(day: int) -> datetime.date:
    return datetime.date(2026, 4, day)


class ReportTestCase(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.today = self.tenant.local_date()

    def days(self, count: int) -> datetime.date:
        return self.today + datetime.timedelta(days=count)

    def report(self, kind: str, client=None, **query) -> dict:
        response = (client or self.client).get(f"{REPORTS_URL}/{kind}", query)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def export(self, kind: str, client=None, **body):
        return (client or self.client).post(f"{REPORTS_URL}/{kind}:export", body, format="json")

    def make_class(self, **fields):
        with tenant_context(self.tenant.id):
            return ClassFactory(tenant=self.tenant, **fields)

    def enrol(self, student, school_class, *, status=EnrollmentStatus.ACTIVE, **fields) -> None:
        with tenant_context(self.tenant.id):
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=student,
                academic_session=AcademicSessionFactory(tenant=self.tenant),
                school_class=school_class,
                section=SectionFactory(
                    tenant=self.tenant, school_class=school_class, campus=student.campus
                ),
                status=status,
                **fields,
            )

    def member_in(self, school_class, *, campus=None):
        """The membership of a new student of `school_class`."""
        student = make_student(self.tenant, campus=campus)
        self.enrol(student, school_class)
        return make_member(self.tenant, student=student)

    def returned_loan(self, member, copy, **fields) -> BookIssue:
        """Issued on 2 April and returned on 9 April, unless told otherwise."""
        fields = {
            "issued_on": april(2),
            "returned_on": april(9),
            "status": LoanStatus.RETURNED,
            **fields,
        }
        return make_loan(member, copy, **fields)

    def lost_loan(self, member, copy, *, lost_at: datetime.datetime, **fields) -> BookIssue:
        loan = make_loan(member, copy, status=LoanStatus.LOST, **fields)
        with tenant_context(self.tenant.id):
            # `update` because saving sets `updated_at` to now.
            BookIssue.objects.filter(pk=loan.pk).update(updated_at=lost_at)
        return loan

    def overdue_loan(self, title, *, days_late: int, member=None, campus=None) -> BookIssue:
        copy = make_copy(title, campus=campus, status=CopyStatus.ISSUED)
        return make_loan(
            member or make_member(self.tenant),
            copy,
            issued_on=self.days(-days_late - 14),
            due_on=self.days(-days_late),
        )

    def closed_audit(self, *, closed_at: datetime.datetime | None = None, **fields) -> StockAudit:
        """Closed with 10 copies expected, 7 scanned and 3 missing, unless told otherwise."""
        counts = {
            "expected": 10,
            "scanned": 7,
            "missing": 3,
            "unexpected": 0,
            "on_loan": 0,
            "marked_lost": 1,
            "marked_withdrawn": 0,
        }
        summary = {**counts, **fields.pop("summary", {})}
        return make_audit(
            self.tenant,
            status=StockAuditStatus.CLOSED,
            closed_at=closed_at or datetime.datetime(2026, 4, 15, 9, tzinfo=datetime.UTC),
            summary=summary,
            **{"findings": {"missing": [], "unexpected": [], "on_loan": []}, **fields},
        )

    def add_rows_of_two_campuses(self) -> None:
        """One row per campus in every report; only `here`'s has `category` and `school_class`."""
        self.here, self.there = make_campus(self.tenant), make_campus(self.tenant)
        self.category = make_category(self.tenant)
        self.school_class = self.make_class()
        for campus, category, school_class in (
            (self.here, self.category, self.school_class),
            (self.there, None, self.make_class()),
        ):
            title = make_title(self.tenant, book_category=category)
            member = self.member_in(school_class, campus=campus)
            self.returned_loan(member, make_copy(title, campus=campus))
            make_fine(self.overdue_loan(title, days_late=9, member=member, campus=campus))
            self.closed_audit(campus=campus, book_category=category)

    def add_rows(self, count: int = 2) -> None:
        """That many more rows in every report, all of `self.category`; at most 27."""
        member = self.member_in(self.make_class())
        for number in range(count):
            # A month each, from January 2024, because circulation has a row per month.
            issued_on = datetime.date(2024 + number // 12, number % 12 + 1, 10)
            closed_at = datetime.datetime.combine(issued_on, datetime.time(9), tzinfo=datetime.UTC)
            title = make_title(self.tenant, book_category=self.category)
            self.returned_loan(member, make_copy(title), issued_on=issued_on, returned_on=issued_on)
            self.overdue_loan(title, days_late=number + 1, member=member)
            self.closed_audit(book_category=self.category, closed_at=closed_at)

    def set_timezone(self, name: str) -> None:
        with tenant_context(self.tenant.id):
            type(self.tenant).objects.filter(pk=self.tenant.pk).update(timezone=name)
        self.tenant.refresh_from_db()
