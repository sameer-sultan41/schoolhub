"""Models for the inventory-assets module.

Columns: docs/05-database/entities/library-transport-inventory.md. The module's settings live in
`TenantSettings.inventory`.
"""

from __future__ import annotations

from decimal import Decimal

from django.db import models
from django.db.models.functions import Floor, Lower, Upper
from django.utils import timezone

from core.tenancy.models import AppendOnlyTenantModel, TenantOwnedModel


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
    purchase_order = models.ForeignKey(
        "PurchaseOrder",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="assets",
        help_text="The order it was received on.",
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


class StockItemStatus(models.TextChoices):
    ACTIVE = "active", "Active"
    INACTIVE = "inactive", "Inactive"


class StockItem(TenantOwnedModel):
    """A consumable kept on one campus; each campus that stocks it has its own row."""

    name = models.CharField(max_length=150)
    sku = models.CharField(max_length=50, blank=True, default="")
    asset_category = models.ForeignKey(
        AssetCategory, on_delete=models.PROTECT, null=True, blank=True, related_name="stock_items"
    )
    unit = models.CharField(max_length=20, help_text="For example pcs, box, ream or liter.")
    campus = models.ForeignKey(
        # Named, not "+": the campus delete guard never sees a hidden relation.
        "school_organization.Campus",
        on_delete=models.PROTECT,
        related_name="stock_items",
    )
    storage_location = models.CharField(max_length=100, blank=True, default="")
    reorder_level = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    # Written by `stock_movements/services.py` only (ADR-0048).
    current_quantity = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    unit_cost = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True, help_text="Moving average."
    )
    status = models.CharField(
        max_length=10, choices=StockItemStatus.choices, default=StockItemStatus.ACTIVE
    )

    class Meta:
        db_table = "stock_items"
        ordering = ["name", "id"]
        constraints = [
            models.UniqueConstraint(
                "tenant",
                "campus",
                Upper("sku"),
                name="stock_items_sku_unique",
                condition=~models.Q(sku=""),
            ),
            models.CheckConstraint(
                condition=models.Q(current_quantity__gte=0, reorder_level__gte=0)
                & (models.Q(unit_cost__isnull=True) | models.Q(unit_cost__gte=0)),
                name="stock_items_amounts_not_negative",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "campus"], name="stock_items_campus_idx"),
            models.Index(
                fields=["tenant"],
                name="stock_items_reorder_idx",
                condition=models.Q(current_quantity__lte=models.F("reorder_level")),
            ),
        ]

    def __str__(self) -> str:
        return self.name


class StockMovementType(models.TextChoices):
    PURCHASE_IN = "purchase_in", "Purchase in"
    ISSUE_OUT = "issue_out", "Issue out"
    RETURN_IN = "return_in", "Return in"
    ADJUSTMENT = "adjustment", "Adjustment"
    TRANSFER_IN = "transfer_in", "Transfer in"
    TRANSFER_OUT = "transfer_out", "Transfer out"
    WRITE_OFF = "write_off", "Write off"


# An adjustment is in neither: it can go both ways.
INCOMING_MOVEMENT_TYPES = (
    StockMovementType.PURCHASE_IN,
    StockMovementType.RETURN_IN,
    StockMovementType.TRANSFER_IN,
)
OUTGOING_MOVEMENT_TYPES = (
    StockMovementType.ISSUE_OUT,
    StockMovementType.TRANSFER_OUT,
    StockMovementType.WRITE_OFF,
)


class StockMovement(AppendOnlyTenantModel):
    """One change of a stock item's balance. A correction is another movement."""

    stock_item = models.ForeignKey(StockItem, on_delete=models.PROTECT, related_name="movements")
    movement_type = models.CharField(max_length=15, choices=StockMovementType.choices)
    quantity = models.DecimalField(max_digits=12, decimal_places=2)
    quantity_delta = models.DecimalField(max_digits=12, decimal_places=2)
    unit_cost = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True, help_text="Price of this movement."
    )
    average_cost_after = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    balance_after = models.DecimalField(max_digits=12, decimal_places=2)
    transfer_id = models.UUIDField(
        null=True, blank=True, help_text="Shared by the two rows of a transfer."
    )
    issued_to_staff = models.ForeignKey(
        "staff_management.Staff",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
        help_text="Who received an issue, or brought a return back.",
    )
    purchase_order_item = models.ForeignKey(
        "PurchaseOrderItem",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
        # Deleting a draft line would lock this append-only table to check a constraint.
        db_constraint=False,
        help_text="The order line a purchase was received on.",
    )
    reference = models.CharField(max_length=150, blank=True, default="")
    reason = models.TextField(blank=True, default="")
    # `db_default`: the release running during the migration does not send it.
    is_opening = models.BooleanField(
        default=False,
        db_default=False,
        help_text="The opening balance, or a correction of its cost.",
    )
    # Blank for the postings no client request makes; the unique key skips those.
    request_key = models.CharField(max_length=80, blank=True, default="")
    # Read from the clock under the item's lock, so it follows the order of the balances.
    moved_at = models.DateTimeField()

    class Meta:
        db_table = "stock_movements"
        ordering = ["-moved_at", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "request_key", "stock_item", "movement_type"],
                name="stock_movements_request_key_unique",
                condition=~models.Q(request_key=""),
            ),
            models.CheckConstraint(
                condition=models.Q(quantity__gt=0, balance_after__gte=0),
                name="stock_movements_quantity_positive",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    movement_type__in=(*INCOMING_MOVEMENT_TYPES, StockMovementType.ADJUSTMENT),
                    quantity_delta=models.F("quantity"),
                )
                | models.Q(
                    movement_type__in=(*OUTGOING_MOVEMENT_TYPES, StockMovementType.ADJUSTMENT),
                    quantity_delta=-models.F("quantity"),
                ),
                name="stock_movements_delta_matches_type",
            ),
            models.CheckConstraint(
                condition=models.Q(purchase_order_item__isnull=True)
                | models.Q(movement_type=StockMovementType.PURCHASE_IN),
                name="stock_movements_purchase_line_type",
            ),
            models.CheckConstraint(
                condition=models.Q(is_opening=False)
                | models.Q(movement_type=StockMovementType.ADJUSTMENT),
                name="stock_movements_opening_type",
            ),
        ]
        indexes = [
            models.Index(
                fields=["tenant", "stock_item", "-moved_at"], name="stock_movements_item_idx"
            ),
            models.Index(fields=["tenant", "movement_type"], name="stock_movements_type_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.stock_item_id} {self.movement_type} {self.quantity_delta}"


class StockAdjustmentKind(models.TextChoices):
    ADJUSTMENT = "adjustment", "Adjustment"
    WRITE_OFF = "write_off", "Write off"


class StockAdjustmentStatus(models.TextChoices):
    PENDING = "pending", "Pending"
    APPROVED = "approved", "Approved"
    REJECTED = "rejected", "Rejected"


class StockAdjustment(TenantOwnedModel):
    """A requested change of a stock balance; its movement is posted when another user approves."""

    stock_item = models.ForeignKey(StockItem, on_delete=models.PROTECT, related_name="adjustments")
    kind = models.CharField(max_length=15, choices=StockAdjustmentKind.choices)
    quantity_delta = models.DecimalField(max_digits=12, decimal_places=2)
    reason = models.TextField(blank=True, default="")
    status = models.CharField(
        max_length=10, choices=StockAdjustmentStatus.choices, default=StockAdjustmentStatus.PENDING
    )
    requested_by = models.UUIDField(help_text="users(id).")
    decided_by = models.UUIDField(null=True, blank=True, help_text="users(id).")
    decided_at = models.DateTimeField(null=True, blank=True)
    decision_note = models.TextField(blank=True, default="")
    # No database constraint: its check locks the movement, which an append-only table refuses.
    movement = models.OneToOneField(
        StockMovement,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
        db_constraint=False,
    )
    # The stock audit whose close raised it.
    stock_audit = models.ForeignKey(
        "StockAudit", on_delete=models.PROTECT, null=True, blank=True, related_name="adjustments"
    )

    class Meta:
        db_table = "stock_adjustments"
        ordering = ["-created_at", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "stock_audit", "stock_item"],
                condition=models.Q(stock_audit__isnull=False),
                name="stock_adjustments_audit_item_unique",
            ),
            models.CheckConstraint(
                condition=~models.Q(quantity_delta=0), name="stock_adjustments_delta_not_zero"
            ),
            models.CheckConstraint(
                condition=~models.Q(kind=StockAdjustmentKind.WRITE_OFF)
                | models.Q(quantity_delta__lt=0),
                name="stock_adjustments_write_off_reduces",
            ),
            models.CheckConstraint(
                condition=models.Q(reason__regex=r"\S"), name="stock_adjustments_reason_not_blank"
            ),
            models.CheckConstraint(
                condition=models.Q(decided_by__isnull=True)
                | ~models.Q(decided_by=models.F("requested_by")),
                name="stock_adjustments_two_people",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    status=StockAdjustmentStatus.PENDING,
                    decided_by__isnull=True,
                    decided_at__isnull=True,
                    decision_note="",
                    movement__isnull=True,
                )
                | models.Q(
                    status=StockAdjustmentStatus.APPROVED,
                    decided_by__isnull=False,
                    decided_at__isnull=False,
                    movement__isnull=False,
                )
                | models.Q(
                    status=StockAdjustmentStatus.REJECTED,
                    decided_by__isnull=False,
                    decided_at__isnull=False,
                    decision_note__regex=r"\S",
                    movement__isnull=True,
                ),
                name="stock_adjustments_decision_complete",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "status"], name="stock_adjustments_status_idx"),
            models.Index(fields=["tenant", "stock_item"], name="stock_adjustments_item_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.stock_item_id} {self.kind} {self.quantity_delta} {self.status}"


class StockRequestStatus(models.TextChoices):
    SUBMITTED = "submitted", "Submitted"
    APPROVED = "approved", "Approved"
    REJECTED = "rejected", "Rejected"
    PARTIALLY_ISSUED = "partially_issued", "Partially issued"
    ISSUED = "issued", "Issued"
    CANCELED = "canceled", "Canceled"


# Something may still be issued on these.
OPEN_REQUEST_STATUSES = (
    StockRequestStatus.SUBMITTED,
    StockRequestStatus.APPROVED,
    StockRequestStatus.PARTIALLY_ISSUED,
)


class StockRequest(TenantOwnedModel):
    """A staff member's request for consumables from the store of one campus."""

    requested_by_staff = models.ForeignKey(
        "staff_management.Staff", on_delete=models.PROTECT, related_name="+"
    )
    campus = models.ForeignKey(
        # Named, not "+": the campus delete guard never sees a hidden relation.
        "school_organization.Campus",
        on_delete=models.PROTECT,
        related_name="stock_requests",
    )
    needed_by = models.DateField(null=True, blank=True)
    purpose = models.TextField(blank=True, default="")
    status = models.CharField(
        max_length=20, choices=StockRequestStatus.choices, default=StockRequestStatus.SUBMITTED
    )
    decided_by = models.UUIDField(null=True, blank=True, help_text="users(id).")
    decided_at = models.DateTimeField(null=True, blank=True)
    decision_note = models.TextField(blank=True, default="")

    class Meta:
        db_table = "stock_requests"
        ordering = ["-created_at", "id"]
        constraints = [
            # Issued and canceled requests carry a decision only if the school required one.
            models.CheckConstraint(
                condition=models.Q(
                    status__in=[
                        StockRequestStatus.SUBMITTED,
                        StockRequestStatus.PARTIALLY_ISSUED,
                        StockRequestStatus.ISSUED,
                        StockRequestStatus.CANCELED,
                    ],
                    decided_by__isnull=True,
                    decided_at__isnull=True,
                    decision_note="",
                )
                | models.Q(
                    status__in=[
                        StockRequestStatus.APPROVED,
                        StockRequestStatus.PARTIALLY_ISSUED,
                        StockRequestStatus.ISSUED,
                        StockRequestStatus.CANCELED,
                    ],
                    decided_by__isnull=False,
                    decided_at__isnull=False,
                    decision_note="",
                )
                | models.Q(
                    status=StockRequestStatus.REJECTED,
                    decided_by__isnull=False,
                    decided_at__isnull=False,
                    decision_note__regex=r"\S",
                ),
                name="stock_requests_decision_complete",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "campus", "status"], name="stock_requests_campus_idx"),
            models.Index(fields=["tenant", "requested_by_staff"], name="stock_requests_staff_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.requested_by_staff_id} {self.status}"


class StockRequestItem(TenantOwnedModel):
    """One stock item on a request, and how much of it was handed over."""

    stock_request = models.ForeignKey(StockRequest, on_delete=models.PROTECT, related_name="items")
    stock_item = models.ForeignKey(StockItem, on_delete=models.PROTECT, related_name="+")
    quantity = models.DecimalField(max_digits=12, decimal_places=2)
    issued_quantity = models.DecimalField(max_digits=12, decimal_places=2, default=0)

    class Meta:
        db_table = "stock_request_items"
        ordering = ["created_at", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "stock_request", "stock_item"],
                name="stock_request_items_item_unique",
            ),
            models.CheckConstraint(
                condition=models.Q(quantity__gt=0), name="stock_request_items_quantity_positive"
            ),
            models.CheckConstraint(
                condition=models.Q(
                    issued_quantity__gte=0, issued_quantity__lte=models.F("quantity")
                ),
                name="stock_request_items_issued_within",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "stock_request"], name="stock_request_items_req_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.stock_item_id} {self.issued_quantity}/{self.quantity}"


class StockAuditStatus(models.TextChoices):
    COUNTING = "counting", "Counting"
    CLOSED = "closed", "Closed"
    CANCELED = "canceled", "Canceled"


class StockAudit(TenantOwnedModel):
    """A physical count of the stock of one campus, or of one asset category there."""

    campus = models.ForeignKey(
        # Named, not "+": the campus delete guard never sees a hidden relation.
        "school_organization.Campus",
        on_delete=models.PROTECT,
        related_name="stock_audits",
    )
    asset_category = models.ForeignKey(
        AssetCategory, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    status = models.CharField(
        max_length=10, choices=StockAuditStatus.choices, default=StockAuditStatus.COUNTING
    )
    started_at = models.DateTimeField(default=timezone.now)
    closed_at = models.DateTimeField(null=True, blank=True)
    closed_by = models.UUIDField(null=True, blank=True, help_text="users(id).")

    class Meta:
        db_table = "stock_audits"
        ordering = ["-started_at", "id"]
        constraints = [
            # `nulls_distinct=False`: two open audits of every category collide.
            models.UniqueConstraint(
                fields=["tenant", "campus", "asset_category"],
                condition=models.Q(status=StockAuditStatus.COUNTING),
                nulls_distinct=False,
                name="stock_audits_one_open",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    status=StockAuditStatus.COUNTING,
                    closed_at__isnull=True,
                    closed_by__isnull=True,
                )
                | models.Q(
                    status__in=[StockAuditStatus.CLOSED, StockAuditStatus.CANCELED],
                    closed_at__isnull=False,
                    closed_by__isnull=False,
                ),
                name="stock_audits_closing_complete",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "campus", "status"], name="stock_audits_campus_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.campus_id} {self.started_at:%Y-%m-%d} {self.status}"


class StockAuditItem(TenantOwnedModel):
    """One stock item on the count sheet of an audit."""

    stock_audit = models.ForeignKey(StockAudit, on_delete=models.PROTECT, related_name="items")
    stock_item = models.ForeignKey(StockItem, on_delete=models.PROTECT, related_name="+")
    # The balance when the count was entered, so later movements are not part of the variance.
    expected_quantity = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    counted_quantity = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    counted_at = models.DateTimeField(null=True, blank=True)
    note = models.TextField(blank=True, default="")

    class Meta:
        db_table = "stock_audit_items"
        ordering = ["created_at", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "stock_audit", "stock_item"],
                name="stock_audit_items_item_unique",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    expected_quantity__isnull=True,
                    counted_quantity__isnull=True,
                    counted_at__isnull=True,
                )
                | models.Q(
                    expected_quantity__isnull=False,
                    counted_quantity__isnull=False,
                    counted_at__isnull=False,
                ),
                name="stock_audit_items_count_complete",
            ),
            models.CheckConstraint(
                condition=models.Q(counted_quantity__gte=0),
                name="stock_audit_items_counted_not_negative",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "stock_item"], name="stock_audit_items_item_idx"),
        ]

    @property
    def variance(self) -> Decimal | None:
        """What was counted above (or, negative, below) the balance; None until counted."""
        if self.counted_quantity is None or self.expected_quantity is None:
            return None
        return self.counted_quantity - self.expected_quantity

    def __str__(self) -> str:
        return f"{self.stock_item_id} {self.counted_quantity}/{self.expected_quantity}"


class PurchaseOrderStatus(models.TextChoices):
    DRAFT = "draft", "Draft"
    PENDING_APPROVAL = "pending_approval", "Pending approval"
    APPROVED = "approved", "Approved"
    ORDERED = "ordered", "Ordered"
    PARTIALLY_RECEIVED = "partially_received", "Partially received"
    RECEIVED = "received", "Received"
    CLOSED_SHORT = "closed_short", "Closed short"
    CANCELED = "canceled", "Canceled"


#: The statuses of an order the supplier has been sent and that was not canceled.
ORDERED_STATUSES = (
    PurchaseOrderStatus.ORDERED,
    PurchaseOrderStatus.PARTIALLY_RECEIVED,
    PurchaseOrderStatus.RECEIVED,
    PurchaseOrderStatus.CLOSED_SHORT,
)
APPROVED_STATUSES = (PurchaseOrderStatus.APPROVED, *ORDERED_STATUSES)
#: Something was received, so the supplier may bill for it.
BILLABLE_STATUSES = (
    PurchaseOrderStatus.PARTIALLY_RECEIVED,
    PurchaseOrderStatus.RECEIVED,
    PurchaseOrderStatus.CLOSED_SHORT,
)

#: Sent to the supplier and more may still arrive.
RECEIVABLE_STATUSES = (PurchaseOrderStatus.ORDERED, PurchaseOrderStatus.PARTIALLY_RECEIVED)

#: Submitted and not over, so the units on its lines still count.
OPEN_STATUSES = (
    PurchaseOrderStatus.PENDING_APPROVAL,
    PurchaseOrderStatus.APPROVED,
    PurchaseOrderStatus.ORDERED,
    PurchaseOrderStatus.PARTIALLY_RECEIVED,
)

_NOT_APPROVED = models.Q(auto_approved=False, approved_by__isnull=True, approved_at__isnull=True)
_APPROVED_ONE_WAY = models.Q(approved_at__isnull=False) & (
    models.Q(auto_approved=True, approved_by__isnull=True)
    | models.Q(auto_approved=False, approved_by__isnull=False)
)


class PurchaseOrder(TenantOwnedModel):
    """An order to one supplier for goods received at one campus."""

    po_no = models.CharField(max_length=50)
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="+")
    campus = models.ForeignKey(
        # Named, not "+": the campus delete guard never sees a hidden relation.
        "school_organization.Campus",
        on_delete=models.PROTECT,
        related_name="purchase_orders",
    )
    expense_category = models.ForeignKey(
        "fees_finance.ExpenseCategory",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
        help_text="Where its invoices are booked.",
    )
    status = models.CharField(
        max_length=20, choices=PurchaseOrderStatus.choices, default=PurchaseOrderStatus.DRAFT
    )
    expected_date = models.DateField(null=True, blank=True)
    subtotal = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    tax_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    total_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    notes = models.TextField(blank=True, default="")
    submitted_by = models.UUIDField(null=True, blank=True, help_text="users(id).")
    submitted_at = models.DateTimeField(null=True, blank=True)
    approval_tier = models.JSONField(
        null=True, blank=True, help_text="The matching approval tier, copied at submission."
    )
    auto_approved = models.BooleanField(default=False)
    approved_by = models.UUIDField(null=True, blank=True, help_text="users(id).")
    approved_at = models.DateTimeField(null=True, blank=True)
    decision_note = models.TextField(blank=True, default="")
    order_date = models.DateField(null=True, blank=True)
    ordered_at = models.DateTimeField(null=True, blank=True)
    closed_short_reason = models.TextField(blank=True, default="")
    cancel_reason = models.TextField(blank=True, default="")

    class Meta:
        db_table = "purchase_orders"
        ordering = ["-created_at", "id"]
        constraints = [
            # Deleted rows count too: the number may be on a document the supplier holds.
            models.UniqueConstraint("tenant", Upper("po_no"), name="purchase_orders_no_unique"),
            models.CheckConstraint(
                condition=models.Q(
                    subtotal__gte=0,
                    tax_amount__gte=0,
                    total_amount=models.F("subtotal") + models.F("tax_amount"),
                ),
                name="purchase_orders_amounts_add_up",
            ),
            models.CheckConstraint(
                condition=models.Q(approved_by__isnull=True)
                | (
                    ~models.Q(approved_by=models.F("created_by"))
                    & ~models.Q(approved_by=models.F("submitted_by"))
                ),
                name="purchase_orders_not_self_approved",
            ),
            # A canceled order keeps what it had reached, so it may have a submission or not.
            models.CheckConstraint(
                condition=models.Q(status=PurchaseOrderStatus.CANCELED)
                | models.Q(
                    status=PurchaseOrderStatus.DRAFT,
                    submitted_by__isnull=True,
                    submitted_at__isnull=True,
                    approval_tier__isnull=True,
                )
                | models.Q(
                    status__in=(PurchaseOrderStatus.PENDING_APPROVAL, *APPROVED_STATUSES),
                    submitted_by__isnull=False,
                    submitted_at__isnull=False,
                ),
                name="purchase_orders_submission",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(
                        status__in=(
                            PurchaseOrderStatus.DRAFT,
                            PurchaseOrderStatus.PENDING_APPROVAL,
                            PurchaseOrderStatus.CANCELED,
                        )
                    )
                    & _NOT_APPROVED
                )
                | (
                    models.Q(status__in=(*APPROVED_STATUSES, PurchaseOrderStatus.CANCELED))
                    & _APPROVED_ONE_WAY
                ),
                name="purchase_orders_approval",
            ),
            models.CheckConstraint(
                condition=models.Q(status=PurchaseOrderStatus.CANCELED)
                | models.Q(
                    status__in=(
                        PurchaseOrderStatus.DRAFT,
                        PurchaseOrderStatus.PENDING_APPROVAL,
                        PurchaseOrderStatus.APPROVED,
                    ),
                    order_date__isnull=True,
                    ordered_at__isnull=True,
                )
                | models.Q(
                    status__in=ORDERED_STATUSES,
                    order_date__isnull=False,
                    ordered_at__isnull=False,
                ),
                name="purchase_orders_ordered",
            ),
            models.CheckConstraint(
                condition=models.Q(status=PurchaseOrderStatus.CANCELED, cancel_reason__regex=r"\S")
                | (~models.Q(status=PurchaseOrderStatus.CANCELED) & models.Q(cancel_reason="")),
                name="purchase_orders_cancel_reason",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    status=PurchaseOrderStatus.CLOSED_SHORT, closed_short_reason__regex=r"\S"
                )
                | (
                    ~models.Q(status=PurchaseOrderStatus.CLOSED_SHORT)
                    & models.Q(closed_short_reason="")
                ),
                name="purchase_orders_closed_short_reason",
            ),
        ]
        indexes = [
            models.Index(
                fields=["tenant", "supplier", "status"], name="purchase_orders_supplier_idx"
            ),
            models.Index(fields=["tenant", "campus", "status"], name="purchase_orders_campus_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.po_no} {self.status}"


class PurchaseOrderItemType(models.TextChoices):
    STOCK_ITEM = "stock_item", "Stock item"
    ASSET = "asset", "Asset"


#: Receiving an asset line creates one register entry per unit.
MAX_ASSET_LINE_QUANTITY = 200
#: One receipt registers its assets in one request, over all its lines.
MAX_RECEIPT_ASSETS = 500


class PurchaseOrderItem(TenantOwnedModel):
    """One line of an order: more of a stock item, or new assets of a category."""

    purchase_order = models.ForeignKey(
        PurchaseOrder, on_delete=models.PROTECT, related_name="lines"
    )
    line_no = models.PositiveSmallIntegerField()
    item_type = models.CharField(max_length=10, choices=PurchaseOrderItemType.choices)
    stock_item = models.ForeignKey(
        StockItem, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    asset_category = models.ForeignKey(
        AssetCategory, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    # The stock item's name and unit as they were when the order was submitted.
    item_name = models.CharField(max_length=150, blank=True, default="")
    item_unit = models.CharField(max_length=20, blank=True, default="")
    description = models.CharField(max_length=200, blank=True, default="")
    quantity = models.DecimalField(max_digits=12, decimal_places=2)
    unit_price = models.DecimalField(max_digits=12, decimal_places=2)
    line_total = models.DecimalField(max_digits=12, decimal_places=2)
    received_quantity = models.DecimalField(max_digits=12, decimal_places=2, default=0)

    class Meta:
        db_table = "purchase_order_items"
        ordering = ["line_no", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "purchase_order", "line_no"],
                name="purchase_order_items_no_unique",
            ),
            models.UniqueConstraint(
                fields=["tenant", "purchase_order", "stock_item"],
                name="purchase_order_items_stock_once",
                condition=models.Q(stock_item__isnull=False),
            ),
            models.CheckConstraint(
                condition=models.Q(
                    item_type=PurchaseOrderItemType.STOCK_ITEM,
                    stock_item__isnull=False,
                    asset_category__isnull=True,
                    description="",
                )
                | models.Q(
                    item_type=PurchaseOrderItemType.ASSET,
                    stock_item__isnull=True,
                    asset_category__isnull=False,
                    description__regex=r"\S",
                ),
                name="purchase_order_items_type_fields",
            ),
            models.CheckConstraint(
                condition=models.Q(quantity__gt=0, unit_price__gte=0, line_total__gte=0),
                name="purchase_order_items_amounts",
            ),
            models.CheckConstraint(
                condition=~models.Q(item_type=PurchaseOrderItemType.ASSET)
                | models.Q(quantity=Floor("quantity"), quantity__lte=MAX_ASSET_LINE_QUANTITY),
                name="purchase_order_items_asset_whole",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    received_quantity__gte=0, received_quantity__lte=models.F("quantity")
                ),
                name="purchase_order_items_received",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "stock_item"], name="purchase_order_items_stock_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.line_no} {self.item_type} {self.quantity}"

    @property
    def shown_item_name(self) -> str | None:
        """The name as submitted, or today's on a draft; None on an asset line."""
        return self.item_name or (self.stock_item.name if self.stock_item else None)

    @property
    def shown_item_unit(self) -> str | None:
        """The unit as submitted, or today's on a draft; None on an asset line."""
        return self.item_unit or (self.stock_item.unit if self.stock_item else None)


class PurchaseReceipt(AppendOnlyTenantModel):
    """One delivery against an order. Its key makes a repeated request record one receipt."""

    purchase_order = models.ForeignKey(
        PurchaseOrder, on_delete=models.PROTECT, related_name="receipts"
    )
    received_on = models.DateField()
    delivery_note_no = models.CharField(
        max_length=50, blank=True, default="", help_text="The supplier's delivery note."
    )
    idempotency_key = models.CharField(max_length=64)
    received_by = models.UUIDField(help_text="users(id).")

    class Meta:
        db_table = "purchase_receipts"
        ordering = ["-received_on", "-created_at", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "idempotency_key"], name="purchase_receipts_key_unique"
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "purchase_order"], name="purchase_receipts_order_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.purchase_order_id} {self.received_on}"


class PurchaseReceiptItem(AppendOnlyTenantModel):
    """How much of one order line a receipt brought."""

    # No database constraint: its check locks the receipt, which an append-only table refuses.
    purchase_receipt = models.ForeignKey(
        PurchaseReceipt, on_delete=models.PROTECT, related_name="lines", db_constraint=False
    )
    purchase_order_item = models.ForeignKey(
        PurchaseOrderItem,
        on_delete=models.PROTECT,
        related_name="receipt_lines",
        db_constraint=False,
    )
    quantity = models.DecimalField(max_digits=12, decimal_places=2)

    class Meta:
        db_table = "purchase_receipt_items"
        ordering = ["purchase_order_item__line_no", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "purchase_receipt", "purchase_order_item"],
                name="purchase_receipt_items_line_once",
            ),
            models.CheckConstraint(
                condition=models.Q(quantity__gt=0), name="purchase_receipt_items_quantity"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.purchase_order_item_id} {self.quantity}"


class PurchaseInvoice(TenantOwnedModel):
    """A supplier's bill for goods received on an order; finance gets it as an expense."""

    purchase_order = models.ForeignKey(
        PurchaseOrder, on_delete=models.PROTECT, related_name="invoices"
    )
    # The order's supplier, copied so that the number can be unique per supplier.
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="+")
    invoice_no = models.CharField(max_length=50, help_text="The supplier's number.")
    invoice_date = models.DateField()
    # Net of tax, as `expenses.amount` is.
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    tax_amount = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0"))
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
    file = models.ForeignKey(
        "files.File", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    variance_note = models.TextField(blank=True, default="")
    # The latest expense recorded for the bill; finance may have rejected it since.
    expense = models.ForeignKey(
        "fees_finance.Expense", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )

    class Meta:
        db_table = "purchase_invoices"
        ordering = ["-invoice_date", "-created_at", "id"]
        constraints = [
            models.UniqueConstraint(
                "tenant",
                "supplier",
                Lower("invoice_no"),
                name="purchase_invoices_no_unique",
                condition=models.Q(deleted_at__isnull=True),
            ),
            models.CheckConstraint(
                condition=models.Q(amount__gt=0), name="purchase_invoices_amount"
            ),
            models.CheckConstraint(
                condition=models.Q(tax_amount__gte=0), name="purchase_invoices_tax_amount"
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "purchase_order"], name="purchase_invoices_order_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.invoice_no} {self.amount}"
