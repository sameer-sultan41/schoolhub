"""The bulk invitation's background job. `student_management/tasks.py` exposes it to Celery."""

from __future__ import annotations

import logging
import uuid

from celery import shared_task

from apps.student_management.portal_invitations.send import (
    SendingStopped,
    Tally,
    send_all,
    without_text,
)
from core.jobs.services import claim_queued_job, mark_failed, mark_succeeded
from core.tenancy.tasks import TenantAwareTask

logger = logging.getLogger(__name__)

SENDING_FAILED = (
    "Sending stopped because of a problem on our side. Invitations already sent are kept; "
    "select the rest and send again."
)


@shared_task(base=TenantAwareTask, bind=True)
def send_portal_invitations_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """`POST /guardian-invitations:bulk-send`. Each guardian commits on their own."""
    job = claim_queued_job(tenant_id=uuid.UUID(tenant_id), job_id=job_id)
    if job is None:
        return
    tally = Tally(total=len(job.payload["guardians"]))
    try:
        send_all(job, actor_id=uuid.UUID(actor_id), tally=tally)
        mark_succeeded(job=job, result=tally.report())
    except SendingStopped as stop:
        mark_failed(job=job, error=stop.message, result=tally.report())
    except Exception as failure:
        logger.exception("portal invitations %s failed", job_id, exc_info=without_text(failure))
        mark_failed(job=job, error=SENDING_FAILED, result=tally.report())
