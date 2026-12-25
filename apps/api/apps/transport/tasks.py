"""Celery tasks for the transport module."""

from __future__ import annotations

import datetime
import uuid

from celery import shared_task

from core.tenancy.maintenance import for_each_tenant
from core.tenancy.tasks import TenantAwareTask


@shared_task(base=TenantAwareTask)
def send_ride_confirmations(*, tenant_id: str, assignment_ids: list[str]) -> None:
    """`transport.assignment-confirmed`, queued on commit once rides are active."""
    from apps.transport.notifications import notify_confirmed

    notify_confirmed(
        tenant_id=uuid.UUID(tenant_id), assignment_ids=[uuid.UUID(pk) for pk in assignment_ids]
    )


@shared_task(base=TenantAwareTask)
def send_delay_notices(
    *,
    tenant_id: str,
    route_id: str,
    report_id: str,
    on: str,
    shift: str,
    minutes: int,
    reason: str,
) -> None:
    """`transport.trip-alert` for one reported delay."""
    from apps.transport.models import TripShift
    from apps.transport.notifications import notify_delay
    from apps.transport.routes.delays import DelayReason

    notify_delay(
        tenant_id=uuid.UUID(tenant_id),
        route_id=uuid.UUID(route_id),
        report_id=uuid.UUID(report_id),
        on=datetime.date.fromisoformat(on),
        shift=TripShift(shift).label.lower(),
        minutes=minutes,
        reason=DelayReason(reason).label,
    )


@shared_task
def transport_daily_notices() -> dict[str, int]:
    """Daily: expiring papers, maintenance due and uncovered routes, in every school."""
    from apps.transport.reminders import send_daily_notices

    return for_each_tenant(send_daily_notices, job="transport-daily-notices")
