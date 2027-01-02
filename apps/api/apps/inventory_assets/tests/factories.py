"""Factories and helpers for the inventory-assets tests, plus the shared ones they build on."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal

import factory
from django.utils import timezone

from apps.fees_finance.models import ExpenseCategory, LedgerAccountType
from apps.fees_finance.tests.factories import ExpenseCategoryFactory, LedgerAccountFactory
from apps.inventory_assets.models import (
    APPROVED_STATUSES,
    ORDERED_STATUSES,
    Asset,
    AssetAssignment,
    AssetCategory,
    AssetMaintenance,
    AssetStatus,
    AssigneeType,
    AssignmentStatus,
    MaintenanceStatus,
    MaintenanceType,
    PurchaseInvoice,
    PurchaseOrder,
    PurchaseOrderItem,
    PurchaseOrderItemType,
    PurchaseOrderStatus,
    ReturnCondition,
    StockAdjustment,
    StockAdjustmentKind,
    StockAudit,
    StockAuditItem,
    StockAuditStatus,
    StockItem,
    StockMovementType,
    StockRequest,
    StockRequestItem,
    StockRequestStatus,
    Supplier,
)
from apps.inventory_assets.stock_movements.services import post_movement
from apps.inventory_assets.uploads import ASSET_PHOTO, PURCHASE_INVOICE
from apps.school_organization.models import Campus
from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
    grant_default_role,
)
from apps.staff_management.models import Staff
from apps.staff_management.tests.factories import StaffFactory
from apps.timetable.models import Room
from apps.timetable.tests.factories import RoomFactory, disable_feature, enable_feature
from core.files.models import File
from core.files.tests.factories import FileFactory
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

__all__ = [
    "AssetCategoryFactory",
    "AssetFactory",
    "CampusFactory",
    "RoomFactory",
    "StaffFactory",
    "StockItemFactory",
    "SupplierFactory",
    "TenantFactory",
    "UserFactory",
    "asset",
    "asset_category",
    "asset_photo",
    "assignment",
    "authenticate",
    "campus",
    "configure_inventory",
    "disable_feature",
    "disposed_asset",
    "enable_feature",
    "expense_category",
    "finished_repair",
    "grant",
    "grant_default_role",
    "invoice_file",
    "maintenance",
    "purchase_invoice",
    "purchase_order",
    "repair_in_progress",
    "returned_assignment",
    "room",
    "staff_member",
    "stock_adjustment",
    "stock_audit",
    "stock_item",
    "stock_request",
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


class StockItemFactory(factory.django.DjangoModelFactory):
    """Pass ``campus``. The row holds no stock; `stock_item` adds it through the ledger."""

    class Meta:
        model = StockItem

    name = factory.Sequence(lambda n: f"Stock item {n}")
    unit = "pcs"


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


def stock_item(tenant, *, quantity=None, unit_cost=None, **fields) -> StockItem:
    """A stock item holding ``quantity``; its own new campus unless ``campus`` is given."""
    with tenant_context(tenant.id):
        if "campus" not in fields:
            fields["campus"] = CampusFactory(tenant=tenant)
        item = StockItemFactory(tenant=tenant, **fields)
        if quantity is not None:
            post_movement(
                item_id=item.pk,
                movement_type=StockMovementType.ADJUSTMENT,
                increase=True,
                quantity=Decimal(quantity),
                unit_price=None if unit_cost is None else Decimal(unit_cost),
                reason="Opening balance",
                actor_id=uuid.uuid4(),
                is_opening=True,
            )
            item.refresh_from_db()
        return item


def stock_adjustment(tenant, **fields) -> StockAdjustment:
    """A pending request of some other user to take 3 of 10 out, unless the fields say more."""
    if "stock_item" not in fields:
        fields["stock_item"] = stock_item(tenant, quantity=10)
    values = {
        "kind": StockAdjustmentKind.ADJUSTMENT,
        "quantity_delta": Decimal(-3),
        "reason": "Counted again",
        "requested_by": uuid.uuid4(),
    }
    with tenant_context(tenant.id):
        return StockAdjustment.objects.create(tenant=tenant, **(values | fields))


def stock_audit(tenant, *, lines=None, **fields) -> StockAudit:
    """An open audit of 10 uncounted pieces, unless the fields say more.

    ``lines`` is a list of (stock item, counted quantity or None); a counted line expects the
    balance of now. An ended status brings its end.
    """
    if lines is None:
        lines = [(stock_item(tenant, quantity=10), None)]
    if fields.get("status") in (StockAuditStatus.CLOSED, StockAuditStatus.CANCELED):
        fields = {"closed_by": uuid.uuid4(), "closed_at": timezone.now()} | fields
    with tenant_context(tenant.id):
        if "campus" not in fields:
            fields["campus"] = lines[0][0].campus
        audit = StockAudit.objects.create(tenant=tenant, **fields)
        for item, counted in lines:
            count = {}
            if counted is not None:
                item.refresh_from_db()
                count = {
                    "expected_quantity": item.current_quantity,
                    "counted_quantity": Decimal(counted),
                    "counted_at": timezone.now(),
                }
            StockAuditItem.objects.create(
                tenant=tenant, stock_audit=audit, stock_item=item, **count
            )
    return audit


def stock_request(tenant, *, lines=None, **fields) -> StockRequest:
    """A submitted request of a new staff member for 4 of 10, unless the fields say more.

    ``lines`` is a list of (stock item, quantity). A decided status brings its decision.
    """
    if lines is None:
        lines = [(stock_item(tenant, quantity=10), 4)]
    if "campus" not in fields:
        with tenant_context(tenant.id):
            fields["campus"] = lines[0][0].campus
    if "requested_by_staff" not in fields:
        fields["requested_by_staff"] = staff_member(tenant, campus=fields["campus"])
    if fields.get("status") in (StockRequestStatus.APPROVED, StockRequestStatus.REJECTED):
        fields = {"decided_by": uuid.uuid4(), "decided_at": timezone.now()} | fields
    if fields.get("status") == StockRequestStatus.REJECTED:
        fields = {"decision_note": "Not this term"} | fields
    with tenant_context(tenant.id):
        request = StockRequest.objects.create(tenant=tenant, **fields)
        for item, quantity in lines:
            StockRequestItem.objects.create(
                tenant=tenant, stock_request=request, stock_item=item, quantity=Decimal(quantity)
            )
    return request


def order_state(status: str) -> dict:
    """Every field an order's status decides, as the services leave them.

    A canceled order here was canceled as a draft.
    """
    submitted = status == PurchaseOrderStatus.PENDING_APPROVAL or status in APPROVED_STATUSES
    approved, ordered = status in APPROVED_STATUSES, status in ORDERED_STATUSES
    now = timezone.now()
    return {
        "status": status,
        "submitted_by": uuid.uuid4() if submitted else None,
        "submitted_at": now if submitted else None,
        "approval_tier": None,
        "auto_approved": False,
        "approved_by": uuid.uuid4() if approved else None,
        "approved_at": now if approved else None,
        "order_date": now.date() if ordered else None,
        "ordered_at": now if ordered else None,
        "cancel_reason": "No longer needed" if status == PurchaseOrderStatus.CANCELED else "",
        "closed_short_reason": (
            "The rest never came" if status == PurchaseOrderStatus.CLOSED_SHORT else ""
        ),
    }


def purchase_order(tenant, *, lines=None, **fields) -> PurchaseOrder:
    """A draft for 10 of a new stock item at 2.50 each, unless the fields say more.

    ``lines`` is a list of `PurchaseOrderItem` fields; the totals follow from them. A status
    brings the fields it needs.
    """
    if "status" in fields:
        fields = order_state(fields["status"]) | fields
    if lines is None:
        place = {"campus": fields["campus"]} if "campus" in fields else {}
        lines = [{"stock_item": stock_item(tenant, **place)}]
    with tenant_context(tenant.id):
        if "campus" not in fields:
            held = [line["stock_item"].campus for line in lines if "stock_item" in line]
            fields["campus"] = held[0] if held else CampusFactory(tenant=tenant)
        if "supplier" not in fields:
            fields["supplier"] = SupplierFactory(tenant=tenant)
        fields.setdefault("po_no", f"TEST-{uuid.uuid4().hex[:12]}")
        rows = []
        for line_no, line in enumerate(lines, start=1):
            of_stock = "stock_item" in line
            kind = PurchaseOrderItemType.STOCK_ITEM if of_stock else PurchaseOrderItemType.ASSET
            values: dict = {"item_type": kind, "quantity": 10, "unit_price": "2.50"} | line
            values["quantity"] = Decimal(values["quantity"])
            values["unit_price"] = Decimal(values["unit_price"])
            total = values["quantity"] * values["unit_price"]
            rows.append({"line_no": line_no, "line_total": total} | values)
        subtotal = sum((row["line_total"] for row in rows), Decimal(0))
        total_amount = subtotal + Decimal(fields.get("tax_amount", 0))
        order = PurchaseOrder.objects.create(
            tenant=tenant, subtotal=subtotal, total_amount=total_amount, **fields
        )
        for row in rows:
            PurchaseOrderItem.objects.create(tenant=tenant, purchase_order=order, **row)
    return order


def purchase_invoice(tenant, **fields) -> PurchaseInvoice:
    """A bill of 10.00 without an expense, for a new received order, unless the fields say more."""
    if "purchase_order" not in fields:
        lines = [{"stock_item": stock_item(tenant), "received_quantity": 10}]
        fields["purchase_order"] = purchase_order(
            tenant, lines=lines, status=PurchaseOrderStatus.RECEIVED
        )
    values = {
        "supplier": fields["purchase_order"].supplier,
        "invoice_no": f"BILL-{uuid.uuid4().hex[:12]}",
        "invoice_date": datetime.date(2026, 6, 1),
        "amount": Decimal("10.00"),
    }
    with tenant_context(tenant.id):
        return PurchaseInvoice.objects.create(tenant=tenant, **(values | fields))


def staff_member(tenant, **fields) -> Staff:
    """An active staff member without a user account; on a new campus unless one is given."""
    with tenant_context(tenant.id):
        if "campus" not in fields:
            fields["campus"] = CampusFactory(tenant=tenant)
        return StaffFactory(tenant=tenant, **fields)


def room(tenant, **fields) -> Room:
    with tenant_context(tenant.id):
        if "campus" not in fields:
            fields["campus"] = CampusFactory(tenant=tenant)
        return RoomFactory(tenant=tenant, **fields)


def assignment(tenant, **fields) -> AssetAssignment:
    """An active assignment of a new assigned asset to new staff, unless the fields say more."""
    if "asset" not in fields:
        fields["asset"] = asset(tenant, status=AssetStatus.ASSIGNED)
    if "room" in fields:
        fields = {"assignee_type": AssigneeType.ROOM} | fields
    elif "staff" not in fields:
        fields["staff"] = staff_member(tenant, campus=fields["asset"].campus)
    values = {"assignee_type": AssigneeType.STAFF, "assigned_on": datetime.date(2026, 6, 1)}
    with tenant_context(tenant.id):
        return AssetAssignment.objects.create(tenant=tenant, **(values | fields))


def returned_assignment(tenant, **fields) -> AssetAssignment:
    """A closed assignment; its asset is back in store."""
    details = {
        "status": AssignmentStatus.RETURNED,
        "returned_on": datetime.date(2026, 6, 10),
        "condition_on_return": ReturnCondition.GOOD,
    }
    if "asset" not in fields:
        fields["asset"] = asset(tenant)
    return assignment(tenant, **(details | fields))


def maintenance(tenant, **fields) -> AssetMaintenance:
    """A scheduled repair of a new asset in store, unless the fields say more."""
    if "asset" not in fields:
        fields["asset"] = asset(tenant)
    values = {"maintenance_type": MaintenanceType.REPAIR} | fields
    with tenant_context(tenant.id):
        return AssetMaintenance.objects.create(tenant=tenant, **values)


def repair_in_progress(tenant, **fields) -> AssetMaintenance:
    """A started repair; its asset is out of service unless ``asset`` is given."""
    if "asset" not in fields:
        fields["asset"] = asset(tenant, status=AssetStatus.UNDER_MAINTENANCE)
    details = {"status": MaintenanceStatus.IN_PROGRESS, "started_at": timezone.now()}
    return maintenance(tenant, **(details | fields))


def finished_repair(tenant, **fields) -> AssetMaintenance:
    """A completed repair, with no expense recorded; its asset is back in store."""
    details = {
        "status": MaintenanceStatus.COMPLETED,
        "performed_on": datetime.date(2026, 6, 1),
        "finished_at": timezone.now(),
    }
    return maintenance(tenant, **(details | fields))


def asset_photo(tenant, **fields) -> File:
    """A confirmed upload usable as an asset photo."""
    values = {"purpose": ASSET_PHOTO.key, "mime_type": "image/jpeg"} | fields
    with tenant_context(tenant.id):
        return FileFactory(tenant=tenant, **values)


def configure_inventory(tenant, **keys) -> None:
    """Merge ``keys`` into the school's stored inventory settings, unvalidated."""
    with tenant_context(tenant.id):
        row, _ = TenantSettings.objects.get_or_create(tenant=tenant)
    store_inventory(tenant, {**row.inventory, **keys})


def store_inventory(tenant, stored: object) -> None:
    """Replace the school's stored inventory settings by any JSON value."""
    with tenant_context(tenant.id):
        row, _ = TenantSettings.objects.get_or_create(tenant=tenant)
        row.inventory = stored
        row.save(update_fields=["inventory", "updated_at"])


def invoice_file(uploader, **fields) -> File:
    """A supplier's invoice ``uploader`` has uploaded and confirmed."""
    values = {"purpose": PURCHASE_INVOICE.key, "created_by": uploader.pk} | fields
    with tenant_context(uploader.tenant_id):
        return FileFactory(tenant=uploader.tenant, **values)


def expense_category(tenant, **fields) -> ExpenseCategory:
    with tenant_context(tenant.id):
        account = LedgerAccountFactory(tenant=tenant, account_type=LedgerAccountType.EXPENSE)
        return ExpenseCategoryFactory(tenant=tenant, ledger_account=account, **fields)
