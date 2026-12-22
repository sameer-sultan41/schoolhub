"""Factories and helpers for the inventory-assets tests, plus the shared ones they build on."""

from __future__ import annotations

import datetime
import uuid

import factory

from apps.fees_finance.models import ExpenseCategory, LedgerAccountType
from apps.fees_finance.tests.factories import ExpenseCategoryFactory, LedgerAccountFactory
from apps.inventory_assets.models import Asset, AssetCategory, AssetStatus, Supplier
from apps.inventory_assets.uploads import ASSET_PHOTO
from apps.school_organization.models import Campus
from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
    grant_default_role,
)
from apps.timetable.tests.factories import disable_feature, enable_feature
from core.files.models import File
from core.files.tests.factories import FileFactory
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

__all__ = [
    "AssetCategoryFactory",
    "AssetFactory",
    "CampusFactory",
    "SupplierFactory",
    "TenantFactory",
    "UserFactory",
    "asset",
    "asset_category",
    "asset_photo",
    "authenticate",
    "campus",
    "configure_inventory",
    "disable_feature",
    "disposed_asset",
    "enable_feature",
    "expense_category",
    "grant",
    "grant_default_role",
    "supplier",
]


class SupplierFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Supplier

    name = factory.Sequence(lambda n: f"Supplier {n}")


class AssetCategoryFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = AssetCategory

    name = factory.Sequence(lambda n: f"Category {n}")


class AssetFactory(factory.django.DjangoModelFactory):
    """Pass ``campus``: the row belongs to one, of the same tenant."""

    class Meta:
        model = Asset

    asset_tag = factory.Sequence(lambda n: f"TAG-{n}")
    name = factory.Sequence(lambda n: f"Asset {n}")


def supplier(tenant, **fields) -> Supplier:
    with tenant_context(tenant.id):
        return SupplierFactory(tenant=tenant, **fields)


def asset_category(tenant, **fields) -> AssetCategory:
    with tenant_context(tenant.id):
        return AssetCategoryFactory(tenant=tenant, **fields)


def campus(tenant, **fields) -> Campus:
    with tenant_context(tenant.id):
        return CampusFactory(tenant=tenant, **fields)


def asset(tenant, **fields) -> Asset:
    """An asset in store; its own new campus unless ``campus`` is given."""
    with tenant_context(tenant.id):
        if "campus" not in fields:
            fields["campus"] = CampusFactory(tenant=tenant)
        return AssetFactory(tenant=tenant, **fields)


def disposed_asset(tenant, **fields) -> Asset:
    details = {
        "disposed_on": datetime.date(2026, 6, 1),
        "disposed_by": uuid.uuid4(),
        "disposal_reason": "Broken beyond repair",
    }
    return asset(tenant, status=AssetStatus.DISPOSED, **(details | fields))


def asset_photo(tenant, **fields) -> File:
    """A confirmed upload usable as an asset photo."""
    values = {"purpose": ASSET_PHOTO.key, "mime_type": "image/jpeg"} | fields
    with tenant_context(tenant.id):
        return FileFactory(tenant=tenant, **values)


def configure_inventory(tenant, **keys) -> None:
    """Merge ``keys`` into the school's stored inventory settings, unvalidated."""
    with tenant_context(tenant.id):
        row, _ = TenantSettings.objects.get_or_create(tenant=tenant)
        row.inventory = {**row.inventory, **keys}
        row.save(update_fields=["inventory", "updated_at"])


def expense_category(tenant, **fields) -> ExpenseCategory:
    with tenant_context(tenant.id):
        account = LedgerAccountFactory(tenant=tenant, account_type=LedgerAccountType.EXPENSE)
        return ExpenseCategoryFactory(tenant=tenant, ledger_account=account, **fields)
