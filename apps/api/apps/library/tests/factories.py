"""Factories for the library tests.

Factories other modules own are re-exported, so a library test imports from one place.
"""

from __future__ import annotations

import datetime
from decimal import Decimal

import factory

from apps.fees_finance.models import FeeHeadCategory
from apps.fees_finance.tests.factories import (
    FeeHeadFactory,
    LedgerAccountFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    disable_feature,
    enable_feature,
    grant,
)
from apps.library.models import (
    BookCategory,
    BookCopy,
    BookIssue,
    BookTitle,
    LibraryFine,
    LibraryFineType,
    LibraryMember,
    MemberType,
    StockAudit,
    StockAuditScan,
)
from apps.library.titles.services import recount_title
from apps.school_organization.tests.factories import CampusFactory
from apps.staff_management.tests.factories import StaffFactory
from apps.student_management.tests.factories import StudentFactory
from core.files.tests.factories import FileFactory
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

__all__ = [
    "BookCategoryFactory",
    "BookCopyFactory",
    "BookIssueFactory",
    "BookTitleFactory",
    "CampusFactory",
    "FeeHeadFactory",
    "FileFactory",
    "LibraryFineFactory",
    "LibraryMemberFactory",
    "StockAuditFactory",
    "StockAuditScanFactory",
    "TenantFactory",
    "UserFactory",
    "authenticate",
    "configure_library",
    "disable_feature",
    "enable_feature",
    "grant",
    "make_audit",
    "make_campus",
    "make_category",
    "make_copy",
    "make_fee_head",
    "make_loan",
    "make_member",
    "make_scan",
    "make_staff",
    "make_student",
    "make_title",
    "stored_library",
]


class BookCategoryFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = BookCategory

    name = factory.Sequence(lambda n: f"Category {n}")


class BookTitleFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = BookTitle

    title = factory.Sequence(lambda n: f"Title {n}")
    authors = "A. Author"


class BookCopyFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = BookCopy

    accession_no = factory.Sequence(lambda n: f"TEST-{n:05d}")


class LibraryMemberFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = LibraryMember

    member_no = factory.Sequence(lambda n: f"MEM-{n:05d}")
    max_books = 3
    max_loan_days = 14
    joined_on = datetime.date(2026, 4, 1)


class BookIssueFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = BookIssue

    issued_on = datetime.date(2026, 4, 1)
    due_on = datetime.date(2026, 4, 15)


class LibraryFineFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = LibraryFine

    fine_type = LibraryFineType.DAMAGE
    amount = Decimal("50.00")


class StockAuditFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = StockAudit

    started_at = datetime.datetime(2026, 4, 1, 9, tzinfo=datetime.UTC)


class StockAuditScanFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = StockAuditScan

    scanned_at = datetime.datetime(2026, 4, 1, 10, tzinfo=datetime.UTC)


def make_campus(tenant, **fields):
    with tenant_context(tenant.id):
        return CampusFactory(tenant=tenant, **fields)


def make_category(tenant, **fields) -> BookCategory:
    with tenant_context(tenant.id):
        return BookCategoryFactory(tenant=tenant, **fields)


def make_title(tenant, **fields) -> BookTitle:
    with tenant_context(tenant.id):
        return BookTitleFactory(tenant=tenant, **fields)


def make_copy(title: BookTitle, **fields) -> BookCopy:
    """A copy in any status, `issued` included, with its title's counts kept true."""
    with tenant_context(title.tenant_id):
        copy = BookCopyFactory(tenant=title.tenant, book_title=title, **fields)
        recount_title(title_id=title.pk)
    return copy


def make_fee_head(tenant, *, category: str = FeeHeadCategory.FINE, **fields):
    with tenant_context(tenant.id):
        return FeeHeadFactory(
            tenant=tenant,
            ledger_account=LedgerAccountFactory(tenant=tenant),
            category=category,
            **fields,
        )


def configure_library(tenant, **keys) -> None:
    """Write raw `tenant_settings.library` keys, unvalidated, so a test can store a bad value."""
    with tenant_context(tenant.id):
        row, _ = TenantSettings.objects.get_or_create(tenant=tenant)
        row.library = {**row.library, **keys}
        row.save(update_fields=["library"])


def stored_library(tenant) -> dict:
    with tenant_context(tenant.id):
        return TenantSettings.objects.get(tenant=tenant).library


def make_student(tenant, *, campus=None, **fields):
    with tenant_context(tenant.id):
        campus = campus or CampusFactory(tenant=tenant)
        return StudentFactory(tenant=tenant, campus=campus, **fields)


def make_staff(tenant, *, account_active: bool = True, **fields):
    """A staff member with their own account."""
    user = UserFactory(tenant=tenant, is_active=account_active)
    with tenant_context(tenant.id):
        campus = CampusFactory(tenant=tenant)
        return StaffFactory(tenant=tenant, campus=campus, user_id=user.pk, **fields)


def make_member(tenant, *, student=None, user_id=None, **fields) -> LibraryMember:
    """A staff membership when `user_id` is given, otherwise a student's (made if not passed)."""
    if user_id is None:
        student = student or make_student(tenant)
    member_type = MemberType.STUDENT if user_id is None else MemberType.STAFF
    with tenant_context(tenant.id):
        return LibraryMemberFactory(
            tenant=tenant,
            member_type=member_type,
            student=student,
            user_id=user_id,
            **fields,
        )


def make_loan(member: LibraryMember, copy: BookCopy, **fields) -> BookIssue:
    """A loan row only: circulation's side effects on the copy are not applied."""
    with tenant_context(member.tenant_id):
        return BookIssueFactory(
            tenant=member.tenant, library_member=member, book_copy=copy, **fields
        )


def make_fine(loan: BookIssue, **fields) -> LibraryFine:
    """A fine row only: the loan's own state is not checked."""
    with tenant_context(loan.tenant_id):
        return LibraryFineFactory(
            tenant=loan.tenant,
            book_issue=loan,
            library_member=loan.library_member,
            **fields,
        )


def make_audit(tenant, **fields) -> StockAudit:
    """An open audit of the whole school, unless `campus` or `book_category` narrows it."""
    started_by = UserFactory(tenant=tenant)
    with tenant_context(tenant.id):
        return StockAuditFactory(tenant=tenant, started_by=started_by, **fields)


def make_scan(audit: StockAudit, copy: BookCopy) -> StockAuditScan:
    with tenant_context(audit.tenant_id):
        return StockAuditScanFactory(tenant=audit.tenant, stock_audit=audit, book_copy=copy)
