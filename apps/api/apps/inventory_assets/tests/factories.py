"""Factories and helpers for the inventory-assets tests, plus the shared ones they build on."""

from __future__ import annotations

import factory

from apps.fees_finance.models import ExpenseCategory, LedgerAccountType
from apps.fees_finance.tests.factories import ExpenseCategoryFactory, LedgerAccountFactory
from apps.inventory_assets.models import AssetCategory, Supplier
from apps.school_organization.tests.factories import (
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
    grant_default_role,
)
from apps.timetable.tests.factories import disable_feature, enable_feature
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

__all__ = [
    "AssetCategoryFactory",
    "SupplierFactory",
    "TenantFactory",
    "UserFactory",
    "asset_category",
    "authenticate",
    "configure_inventory",
    "disable_feature",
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


def supplier(tenant, **fields) -> Supplier:
    with tenant_context(tenant.id):
        return SupplierFactory(tenant=tenant, **fields)


def asset_category(tenant, **fields) -> AssetCategory:
    with tenant_context(tenant.id):
        return AssetCategoryFactory(tenant=tenant, **fields)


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
