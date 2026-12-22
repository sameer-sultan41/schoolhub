"""Notification triggers and platform default templates (inventory-assets.md §12)."""

from __future__ import annotations

from core.notifications.catalog import registry as catalog
from core.notifications.models import NotificationCategory, NotificationChannel
from core.notifications.templates import registry as templates

ASSET_ASSIGNMENT = "inventory.asset-assignment"
ASSET_FAULT = "inventory.asset-fault"

_ASSIGNMENT_VARS = {"asset.count"}
_FAULT_VARS = {"asset.tag"}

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
