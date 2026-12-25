"""Factories for the library tests.

Factories other modules own are re-exported, so a library test imports from one place.
"""

from __future__ import annotations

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
from apps.library.models import BookCategory, BookCopy, BookTitle
from apps.library.titles.services import recount_title
from apps.school_organization.tests.factories import CampusFactory
from core.files.tests.factories import FileFactory
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

__all__ = [
    "BookCategoryFactory",
    "BookCopyFactory",
    "BookTitleFactory",
    "CampusFactory",
    "FeeHeadFactory",
    "FileFactory",
    "TenantFactory",
    "UserFactory",
    "authenticate",
    "configure_library",
    "disable_feature",
    "enable_feature",
    "grant",
    "make_campus",
    "make_category",
    "make_copy",
    "make_fee_head",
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
