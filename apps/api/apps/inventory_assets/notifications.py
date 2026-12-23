"""Notification triggers and platform default templates (inventory-assets.md §12)."""

from __future__ import annotations

from core.notifications.catalog import registry as catalog
from core.notifications.models import NotificationCategory, NotificationChannel
from core.notifications.templates import registry as templates

ASSET_ASSIGNMENT = "inventory.asset-assignment"
ASSET_FAULT = "inventory.asset-fault"
WARRANTY_EXPIRY = "inventory.asset-warranty-expiry"
OVERDUE_RETURN = "inventory.asset-overdue-return"
MAINTENANCE_DUE = "inventory.asset-maintenance-due"
STOCK_REORDER = "inventory.stock-reorder-alert"
ADJUSTMENT_REQUEST = "inventory.stock-adjustment-request"
ADJUSTMENT_DECISION = "inventory.stock-adjustment-decision"
STOCK_REQUEST_SUBMITTED = "inventory.stock-request-submitted"
STOCK_REQUEST_TO_ISSUE = "inventory.stock-request-to-issue"
STOCK_REQUEST_DECISION = "inventory.stock-request-decision"
STOCK_REQUEST_ISSUED = "inventory.stock-request-issued"
STOCK_AUDIT_CLOSED = "inventory.stock-audit-closed"
PO_APPROVAL_REQUEST = "inventory.po-approval-request"
PO_DECISION = "inventory.po-decision"

_ASSIGNMENT_VARS = {"asset.count"}
_FAULT_VARS = {"asset.tag"}
# `asset.tags` lists the first few only, so a large digest stays readable.
_DIGEST_VARS = {"asset.count", "asset.tags"}
_REORDER_VARS = {"item.name", "item.quantity", "item.reorder_level", "item.unit"}
_ADJUSTMENT_VARS = {"adjustment.quantity", "adjustment.status", "item.name", "item.unit"}
_REQUEST_VARS = {"campus.name", "request.item_count", "request.status"}
_AUDIT_VARS = {"audit.adjustment_count", "campus.name"}
_PO_VARS = {"order.number", "order.status", "order.supplier", "order.total"}

catalog.register(
    ASSET_ASSIGNMENT,
    template_code=ASSET_ASSIGNMENT,
    category=NotificationCategory.INVENTORY,
    # Push has no adapter yet: it records `skipped`, as in the communication module.
    channels={NotificationChannel.IN_APP, NotificationChannel.PUSH},
    variables=_ASSIGNMENT_VARS,
    description="Assets were assigned to a staff member.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.PUSH):
    templates.register(
        ASSET_ASSIGNMENT,
        channel=_channel,
        subject="School assets assigned to you",
        body="Number of school assets newly assigned to you: {{ asset.count }}.",
        variables=_ASSIGNMENT_VARS,
    )

catalog.register(
    ASSET_FAULT,
    template_code=ASSET_FAULT,
    category=NotificationCategory.INVENTORY,
    channels={NotificationChannel.IN_APP, NotificationChannel.PUSH},
    variables=_FAULT_VARS,
    description="A staff member reported a fault on an asset they hold.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.PUSH):
    templates.register(
        ASSET_FAULT,
        channel=_channel,
        subject="Asset fault reported",
        body="A fault was reported on asset {{ asset.tag }}. It is out of service until repaired.",
        variables=_FAULT_VARS,
    )

catalog.register(
    WARRANTY_EXPIRY,
    template_code=WARRANTY_EXPIRY,
    category=NotificationCategory.INVENTORY,
    channels={NotificationChannel.IN_APP, NotificationChannel.EMAIL},
    variables=_DIGEST_VARS,
    description="Assets of a campus have a warranty ending within 30 days.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        WARRANTY_EXPIRY,
        channel=_channel,
        subject="Asset warranties ending soon",
        body="Assets with a warranty ending within 30 days: {{ asset.count }} ({{ asset.tags }}).",
        variables=_DIGEST_VARS,
    )

catalog.register(
    OVERDUE_RETURN,
    template_code=OVERDUE_RETURN,
    category=NotificationCategory.INVENTORY,
    channels={NotificationChannel.IN_APP, NotificationChannel.PUSH},
    variables=_DIGEST_VARS,
    description="Assigned assets were not returned by their due date.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.PUSH):
    templates.register(
        OVERDUE_RETURN,
        channel=_channel,
        subject="Asset returns overdue",
        body="Assets past their return date: {{ asset.count }} ({{ asset.tags }}).",
        variables=_DIGEST_VARS,
    )

catalog.register(
    MAINTENANCE_DUE,
    template_code=MAINTENANCE_DUE,
    category=NotificationCategory.INVENTORY,
    channels={NotificationChannel.IN_APP},
    variables=_DIGEST_VARS,
    description="Assets of a campus are due their next maintenance.",
)
templates.register(
    MAINTENANCE_DUE,
    channel=NotificationChannel.IN_APP,
    subject="Asset maintenance due",
    body="Assets due for maintenance: {{ asset.count }} ({{ asset.tags }}).",
    variables=_DIGEST_VARS,
)

catalog.register(
    STOCK_REORDER,
    template_code=STOCK_REORDER,
    category=NotificationCategory.INVENTORY,
    channels={NotificationChannel.IN_APP, NotificationChannel.EMAIL},
    variables=_REORDER_VARS,
    description="A stock item fell to its reorder level.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        STOCK_REORDER,
        channel=_channel,
        subject="Stock to reorder",
        body=(
            "{{ item.name }} is at its reorder level: {{ item.quantity }} {{ item.unit }} left, "
            "reorder level {{ item.reorder_level }}."
        ),
        variables=_REORDER_VARS,
    )

catalog.register(
    ADJUSTMENT_REQUEST,
    template_code=ADJUSTMENT_REQUEST,
    category=NotificationCategory.INVENTORY,
    channels={NotificationChannel.IN_APP, NotificationChannel.EMAIL},
    variables=_ADJUSTMENT_VARS,
    description="A stock adjustment or write-off is waiting for approval.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        ADJUSTMENT_REQUEST,
        channel=_channel,
        subject="Stock adjustment to approve",
        body=(
            "{{ item.name }}: a change of {{ adjustment.quantity }} {{ item.unit }} "
            "is waiting for approval."
        ),
        variables=_ADJUSTMENT_VARS,
    )

catalog.register(
    ADJUSTMENT_DECISION,
    template_code=ADJUSTMENT_DECISION,
    category=NotificationCategory.INVENTORY,
    channels={NotificationChannel.IN_APP, NotificationChannel.PUSH},
    variables=_ADJUSTMENT_VARS,
    description="A stock adjustment or write-off was approved or rejected.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.PUSH):
    templates.register(
        ADJUSTMENT_DECISION,
        channel=_channel,
        subject="Stock adjustment decided",
        body=(
            "{{ item.name }}: the change of {{ adjustment.quantity }} {{ item.unit }} "
            "was {{ adjustment.status }}."
        ),
        variables=_ADJUSTMENT_VARS,
    )

catalog.register(
    STOCK_REQUEST_SUBMITTED,
    template_code=STOCK_REQUEST_SUBMITTED,
    category=NotificationCategory.INVENTORY,
    channels={NotificationChannel.IN_APP, NotificationChannel.EMAIL},
    variables=_REQUEST_VARS,
    description="A staff request for stock is waiting for approval.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        STOCK_REQUEST_SUBMITTED,
        channel=_channel,
        subject="Stock request to approve",
        body=(
            "A request for stock at {{ campus.name }} is waiting for approval. "
            "Items: {{ request.item_count }}."
        ),
        variables=_REQUEST_VARS,
    )

catalog.register(
    STOCK_REQUEST_TO_ISSUE,
    template_code=STOCK_REQUEST_TO_ISSUE,
    category=NotificationCategory.INVENTORY,
    channels={NotificationChannel.IN_APP, NotificationChannel.EMAIL},
    variables=_REQUEST_VARS,
    description="A staff request for stock can be issued.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        STOCK_REQUEST_TO_ISSUE,
        channel=_channel,
        subject="Stock request to issue",
        body=(
            "A request for stock at {{ campus.name }} is ready to issue. "
            "Items: {{ request.item_count }}."
        ),
        variables=_REQUEST_VARS,
    )

catalog.register(
    STOCK_REQUEST_DECISION,
    template_code=STOCK_REQUEST_DECISION,
    category=NotificationCategory.INVENTORY,
    channels={NotificationChannel.IN_APP, NotificationChannel.PUSH},
    variables=_REQUEST_VARS,
    description="A staff request for stock was approved or rejected.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.PUSH):
    templates.register(
        STOCK_REQUEST_DECISION,
        channel=_channel,
        subject="Stock request decided",
        body="Your request for stock at {{ campus.name }} was {{ request.status }}.",
        variables=_REQUEST_VARS,
    )

catalog.register(
    STOCK_REQUEST_ISSUED,
    template_code=STOCK_REQUEST_ISSUED,
    category=NotificationCategory.INVENTORY,
    channels={NotificationChannel.IN_APP, NotificationChannel.PUSH},
    variables=_REQUEST_VARS,
    description="Items of a staff request for stock were issued.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.PUSH):
    templates.register(
        STOCK_REQUEST_ISSUED,
        channel=_channel,
        subject="Stock issued to you",
        body="Your request for stock at {{ campus.name }} is now {{ request.status }}.",
        variables=_REQUEST_VARS,
    )

catalog.register(
    STOCK_AUDIT_CLOSED,
    template_code=STOCK_AUDIT_CLOSED,
    category=NotificationCategory.INVENTORY,
    channels={NotificationChannel.IN_APP, NotificationChannel.EMAIL},
    variables=_AUDIT_VARS,
    description="A closed stock audit raised adjustments that are waiting for approval.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        STOCK_AUDIT_CLOSED,
        channel=_channel,
        subject="Stock audit differences to approve",
        body=(
            "A stock audit at {{ campus.name }} found differences. "
            "Adjustments waiting for approval: {{ audit.adjustment_count }}."
        ),
        variables=_AUDIT_VARS,
    )

catalog.register(
    PO_APPROVAL_REQUEST,
    template_code=PO_APPROVAL_REQUEST,
    category=NotificationCategory.INVENTORY,
    channels={NotificationChannel.IN_APP, NotificationChannel.EMAIL},
    variables=_PO_VARS,
    description="A purchase order is waiting for the recipient's approval.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        PO_APPROVAL_REQUEST,
        channel=_channel,
        subject="Purchase order to approve",
        body=(
            "Purchase order {{ order.number }} to {{ order.supplier }}, "
            "total {{ order.total }}, is {{ order.status }}."
        ),
        variables=_PO_VARS,
    )

catalog.register(
    PO_DECISION,
    template_code=PO_DECISION,
    category=NotificationCategory.INVENTORY,
    channels={NotificationChannel.IN_APP, NotificationChannel.EMAIL},
    variables=_PO_VARS,
    description="A purchase order was approved, or rejected and returned to draft.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        PO_DECISION,
        channel=_channel,
        subject="Purchase order decision",
        body=(
            "Purchase order {{ order.number }} to {{ order.supplier }}, "
            "total {{ order.total }}, was {{ order.status }}."
        ),
        variables=_PO_VARS,
    )
