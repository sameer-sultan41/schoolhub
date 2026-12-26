"""Celery tasks for the transport module."""

from __future__ import annotations

import uuid

from celery import shared_task

from core.tenancy.tasks import TenantAwareTask


@shared_task(base=TenantAwareTask)
def send_ride_confirmations(*, tenant_id: str, assignment_ids: list[str]) -> None:
    """`transport.assignment-confirmed`, queued on commit once rides are active."""
    from apps.transport.notifications import notify_confirmed

    notify_confirmed(
        tenant_id=uuid.UUID(tenant_id), assignment_ids=[uuid.UUID(pk) for pk in assignment_ids]
    )
