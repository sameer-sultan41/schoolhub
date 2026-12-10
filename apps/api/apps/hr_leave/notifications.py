"""Notification triggers and platform default templates for hr_leave (hr-leave.md §12).

`hr.year-close` goes to the holders of `hr.leave-balance.update` (HR staff): the year was closed,
could not be (no next session yet), or left balances overdrawn that need an `:adjust`. The
notice carries counts and a link to the balances list, never staff names: every holder of the
key gets it, and a campus-scoped one must not learn of staff outside their scope.
"""

from __future__ import annotations

import logging
import uuid

from core.notifications.catalog import registry as catalog
from core.notifications.models import (
    Notification,
    NotificationCategory,
    NotificationChannel,
)
from core.notifications.services import Recipient, notify
from core.notifications.templates import registry as templates
from core.rbac.permissions import holders_of_permission
from core.tenancy.models import Tenant
from core.tenancy.urls import tenant_app_url

logger = logging.getLogger(__name__)

YEAR_CLOSE = "hr.year-close"
YEAR_CLOSE_SOURCE = "leave_year"
YEAR_CLOSE_RECIPIENT_KEY = "hr.leave-balance.update"
# The dashboard's HR balances list, where HR finds and adjusts them.
BALANCES_PATH = "/hr/balances"

_VARS = {"year_start", "year_end", "outcome", "balances_url"}

catalog.register(
    YEAR_CLOSE,
    template_code=YEAR_CLOSE,
    category=NotificationCategory.HR,
    channels={NotificationChannel.EMAIL},
    variables=_VARS,
    description="A leave year was closed, could not be, or left overdrawn balances.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        YEAR_CLOSE,
        channel=_channel,
        subject="Leave year {{ year_start }} to {{ year_end }}: year close",
        body="{{ outcome }} Review the balances: {{ balances_url }}",
        variables=_VARS,
    )


def notify_year_close(
    *,
    tenant_id: uuid.UUID,
    year_start: str,
    year_end: str,
    outcome: str,
    source_id: uuid.UUID,
    once: bool = False,
) -> int:
    """Tell HR staff; returns how many were notified.

    ``once`` skips the notice when one with the same ``source_id`` was already sent, so a
    daily sweep that meets the same unresolved problem does not repeat itself every night.
    The caller binds the tenant.
    """
    if (
        once
        and Notification.objects.filter(
            event_key=YEAR_CLOSE, source_type=YEAR_CLOSE_SOURCE, source_id=source_id
        ).exists()
    ):
        return 0
    user_ids = list(
        holders_of_permission(YEAR_CLOSE_RECIPIENT_KEY, tenant_id=tenant_id).values_list(
            "pk", flat=True
        )
    )
    if not user_ids:
        logger.warning("year close for tenant %s has no HR staff to tell", tenant_id)
        return 0
    notify(
        YEAR_CLOSE,
        tenant_id=tenant_id,
        recipients=[Recipient(user_id=user_id) for user_id in user_ids],
        context={
            "year_start": year_start,
            "year_end": year_end,
            "outcome": outcome,
            "balances_url": tenant_app_url(Tenant.objects.get(pk=tenant_id), BALANCES_PATH),
        },
        source_type=YEAR_CLOSE_SOURCE,
        source_id=source_id,
    )
    return len(user_ids)
