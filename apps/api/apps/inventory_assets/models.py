"""Models for the inventory-assets module.

Columns: docs/05-database/entities/library-transport-inventory.md. The module's settings live in
`TenantSettings.inventory`.
"""

from __future__ import annotations

from django.db import models
from django.db.models.functions import Lower

from core.tenancy.models import TenantOwnedModel


class SupplierStatus(models.TextChoices):
    ACTIVE = "active", "Active"
    INACTIVE = "inactive", "Inactive"


class SupplierTag(models.TextChoices):
    """What a supplier sells; one supplier may carry several."""

    STATIONERY = "stationery", "Stationery"
    FURNITURE = "furniture", "Furniture"
    ELECTRONICS = "electronics", "Electronics"
    BOOKS = "books", "Books"
    VEHICLE_WORKSHOP = "vehicle_workshop", "Vehicle workshop"
    MAINTENANCE = "maintenance", "Maintenance"
    OTHER = "other", "Other"


class Supplier(TenantOwnedModel):
    """A vendor. Library and transport share this register through `services.py`."""

    name = models.CharField(max_length=150)
    contact_person = models.CharField(max_length=100, blank=True, default="")
    phone = models.CharField(max_length=30, blank=True, default="")
    email = models.EmailField(max_length=255, blank=True, default="")
    address = models.TextField(blank=True, default="")
    tax_no = models.CharField(max_length=50, blank=True, default="")
    categories = models.JSONField(null=True, blank=True, help_text="A list of `SupplierTag`.")
    status = models.CharField(
        max_length=10, choices=SupplierStatus.choices, default=SupplierStatus.ACTIVE
    )

    class Meta:
        db_table = "suppliers"
        ordering = ["name", "id"]
        constraints = [
            models.UniqueConstraint(
                "tenant",
                Lower("name"),
                name="suppliers_name_unique",
                condition=models.Q(deleted_at__isnull=True),
            ),
        ]

    def __str__(self) -> str:
        return self.name


class AssetCategory(TenantOwnedModel):
    """A node in the school's asset category tree."""

    name = models.CharField(max_length=100)
    parent = models.ForeignKey(
        "self", on_delete=models.PROTECT, null=True, blank=True, related_name="children"
    )
    depreciation_rate = models.DecimalField(
        max_digits=5, decimal_places=2, null=True, blank=True, help_text="Percent per year."
    )

    class Meta:
        db_table = "asset_categories"
        ordering = ["name", "id"]
        verbose_name_plural = "asset categories"
        constraints = [
            # `nulls_distinct=False`: two root categories of one name collide.
            models.UniqueConstraint(
                "tenant",
                "parent",
                Lower("name"),
                name="asset_categories_name_unique",
                condition=models.Q(deleted_at__isnull=True),
                nulls_distinct=False,
            ),
            models.CheckConstraint(
                condition=models.Q(depreciation_rate__gte=0) & models.Q(depreciation_rate__lte=100),
                name="asset_categories_depreciation_rate_range",
            ),
        ]

    def __str__(self) -> str:
        return self.name
