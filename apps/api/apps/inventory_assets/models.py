"""Models for the inventory-assets module.

Columns: docs/05-database/entities/library-transport-inventory.md. The module's settings live in
`TenantSettings.inventory`.
"""

from __future__ import annotations

from django.db import models
from django.db.models.functions import Lower, Upper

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


class AssetStatus(models.TextChoices):
    IN_STORE = "in_store", "In store"
    ASSIGNED = "assigned", "Assigned"
    UNDER_MAINTENANCE = "under_maintenance", "Under maintenance"
    DISPOSED = "disposed", "Disposed"
    LOST = "lost", "Lost"


class AssetCondition(models.TextChoices):
    NEW = "new", "New"
    GOOD = "good", "Good"
    FAIR = "fair", "Fair"
    POOR = "poor", "Poor"
    BROKEN = "broken", "Broken"


class Asset(TenantOwnedModel):
    """One tagged item the school owns. `status` changes only through its own actions."""

    asset_tag = models.CharField(max_length=50)
    name = models.CharField(max_length=150)
    asset_category = models.ForeignKey(
        AssetCategory, on_delete=models.PROTECT, null=True, blank=True, related_name="assets"
    )
    serial_no = models.CharField(max_length=100, blank=True, default="")
    campus = models.ForeignKey(
        # Named, not "+": the campus delete guard never sees a hidden relation.
        "school_organization.Campus",
        on_delete=models.PROTECT,
        related_name="assets",
    )
    supplier = models.ForeignKey(
        Supplier, on_delete=models.PROTECT, null=True, blank=True, related_name="assets"
    )
    purchase_date = models.DateField(null=True, blank=True)
    purchase_cost = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    warranty_expiry = models.DateField(null=True, blank=True)
    # The date the last notice was sent for; a changed date is due a new notice.
    warranty_notified_for = models.DateField(null=True, blank=True)
    photo_file = models.ForeignKey(
        "files.File", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    condition = models.CharField(
        max_length=10, choices=AssetCondition.choices, default=AssetCondition.GOOD
    )
    status = models.CharField(
        max_length=20, choices=AssetStatus.choices, default=AssetStatus.IN_STORE
    )
    disposed_on = models.DateField(null=True, blank=True)
    disposed_by = models.UUIDField(null=True, blank=True, help_text="users(id).")
    disposal_reason = models.TextField(blank=True, default="")

    class Meta:
        db_table = "assets"
        ordering = ["asset_tag", "id"]
        constraints = [
            # Deleted rows count too: the tag may still be stuck on the item.
            models.UniqueConstraint("tenant", Upper("asset_tag"), name="assets_tag_unique"),
            models.CheckConstraint(
                condition=~models.Q(status=AssetStatus.DISPOSED)
                | (
                    models.Q(disposed_on__isnull=False)
                    & models.Q(disposed_by__isnull=False)
                    & ~models.Q(disposal_reason="")
                ),
                name="assets_disposed_has_details",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "status"], name="assets_tenant_status_idx"),
            models.Index(fields=["tenant", "asset_category"], name="assets_tenant_category_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.asset_tag} {self.name}"


class DisposalOutcome(models.TextChoices):
    """How an asset leaves the register; the values are those of `AssetStatus`."""

    DISPOSED = "disposed", "Disposed"
    LOST = "lost", "Lost"


class AssigneeType(models.TextChoices):
    STAFF = "staff", "Staff"
    ROOM = "room", "Room"


class AssignmentStatus(models.TextChoices):
    ACTIVE = "active", "Active"
    RETURNED = "returned", "Returned"


class ReturnCondition(models.TextChoices):
    """`AssetCondition` without `new`: a returned item has been used."""

    GOOD = "good", "Good"
    FAIR = "fair", "Fair"
    POOR = "poor", "Poor"
    BROKEN = "broken", "Broken"


class AssetAssignment(TenantOwnedModel):
    """One period of custody: an asset held by a staff member or a room."""

    asset = models.ForeignKey(Asset, on_delete=models.PROTECT, related_name="assignments")
    assignee_type = models.CharField(max_length=10, choices=AssigneeType.choices)
    staff = models.ForeignKey(
        "staff_management.Staff",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
    )
    room = models.ForeignKey(
        "timetable.Room", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    assigned_on = models.DateField()
    due_back_on = models.DateField(null=True, blank=True)
    overdue_notified_for = models.DateField(null=True, blank=True)
    returned_on = models.DateField(null=True, blank=True)
    condition_on_return = models.CharField(
        max_length=10, choices=ReturnCondition.choices, blank=True, default=""
    )
    status = models.CharField(
        max_length=10, choices=AssignmentStatus.choices, default=AssignmentStatus.ACTIVE
    )

    class Meta:
        db_table = "asset_assignments"
        ordering = ["-assigned_on", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "asset"],
                name="asset_assignments_active_unique",
                condition=models.Q(status=AssignmentStatus.ACTIVE),
            ),
            models.CheckConstraint(
                condition=models.Q(
                    assignee_type=AssigneeType.STAFF, staff__isnull=False, room__isnull=True
                )
                | models.Q(assignee_type=AssigneeType.ROOM, staff__isnull=True, room__isnull=False),
                name="asset_assignments_one_holder",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    status=AssignmentStatus.ACTIVE, returned_on__isnull=True, condition_on_return=""
                )
                | (
                    models.Q(status=AssignmentStatus.RETURNED, returned_on__isnull=False)
                    & ~models.Q(condition_on_return="")
                ),
                name="asset_assignments_return_matches_status",
            ),
            models.CheckConstraint(
                condition=models.Q(due_back_on__isnull=True)
                | models.Q(due_back_on__gte=models.F("assigned_on")),
                name="asset_assignments_due_after_assigned",
            ),
            models.CheckConstraint(
                condition=models.Q(returned_on__isnull=True)
                | models.Q(returned_on__gte=models.F("assigned_on")),
                name="asset_assignments_returned_after_assigned",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "staff"], name="asset_assign_tenant_staff_idx"),
            models.Index(fields=["tenant", "room"], name="asset_assign_tenant_room_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.asset_id} {self.assignee_type} {self.status}"

    @property
    def holder_name(self) -> str:
        if self.staff is not None:
            return self.staff.full_name
        return self.room.name if self.room is not None else ""


class MaintenanceType(models.TextChoices):
    REPAIR = "repair", "Repair"
    SERVICE = "service", "Service"
    INSPECTION = "inspection", "Inspection"
    CALIBRATION = "calibration", "Calibration"


class MaintenanceStatus(models.TextChoices):
    SCHEDULED = "scheduled", "Scheduled"
    IN_PROGRESS = "in_progress", "In progress"
    COMPLETED = "completed", "Completed"
    CANCELED = "canceled", "Canceled"


# While one of these is on an asset, the asset cannot leave the register.
OPEN_MAINTENANCE_STATUSES = (MaintenanceStatus.SCHEDULED, MaintenanceStatus.IN_PROGRESS)

# The school no longer has the asset: no maintenance, notices or missing details.
GONE_ASSET_STATUSES = (AssetStatus.DISPOSED, AssetStatus.LOST)


class AssetMaintenance(TenantOwnedModel):
    """One repair, service, inspection or calibration of an asset, and what it cost."""

    asset = models.ForeignKey(Asset, on_delete=models.PROTECT, related_name="maintenance")
    maintenance_type = models.CharField(max_length=15, choices=MaintenanceType.choices)
    description = models.TextField(blank=True, default="")
    scheduled_on = models.DateField(null=True, blank=True)
    performed_on = models.DateField(null=True, blank=True)
    next_due_on = models.DateField(null=True, blank=True)
    due_notified_for = models.DateField(null=True, blank=True)
    status = models.CharField(
        max_length=15, choices=MaintenanceStatus.choices, default=MaintenanceStatus.SCHEDULED
    )
    started_at = models.DateTimeField(null=True, blank=True)
    finished_at = models.DateTimeField(null=True, blank=True)
    completed_by = models.UUIDField(null=True, blank=True, help_text="users(id).")
    reported_by = models.UUIDField(null=True, blank=True, help_text="users(id).")
    fault_description = models.TextField(blank=True, default="")
    supplier = models.ForeignKey(
        Supplier,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="asset_maintenance",
    )
    # Net of tax, as `expenses.amount` is.
    cost = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    tax_amount = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    payment_method = models.CharField(
        max_length=20, blank=True, default="", help_text="One of finance's payment methods."
    )
    expense_category = models.ForeignKey(
        "fees_finance.ExpenseCategory",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
    )
    # The latest expense recorded for the cost; finance may have rejected it since.
    expense = models.ForeignKey(
        "fees_finance.Expense", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )

    class Meta:
        db_table = "asset_maintenance"
        ordering = ["-created_at", "id"]
        constraints = [
            models.CheckConstraint(
                condition=(models.Q(cost__isnull=True) | models.Q(cost__gte=0))
                & (models.Q(tax_amount__isnull=True) | models.Q(tax_amount__gte=0)),
                name="asset_maintenance_amounts_not_negative",
            ),
            models.CheckConstraint(
                condition=~models.Q(status=MaintenanceStatus.COMPLETED)
                | models.Q(performed_on__isnull=False, finished_at__isnull=False),
                name="asset_maintenance_completed_has_dates",
            ),
            models.CheckConstraint(
                condition=models.Q(next_due_on__isnull=True)
                | models.Q(performed_on__isnull=True)
                | models.Q(next_due_on__gt=models.F("performed_on")),
                name="asset_maintenance_due_after_performed",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "asset", "status"], name="maintenance_asset_status_idx"),
            models.Index(fields=["tenant", "next_due_on"], name="maintenance_next_due_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.asset_id} {self.maintenance_type} {self.status}"
