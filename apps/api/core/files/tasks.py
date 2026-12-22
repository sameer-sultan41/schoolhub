"""The sweep for abandoned uploads.

A ``pending`` File counts toward the school's ``storage_gb`` quota from the moment its slot
is created (``services.create_upload``). Once its presigned URL or POST policy has expired,
nothing can upload to it any more, so a row still pending then is abandoned: soft-deleting it
takes it out of the usage counter, which sums alive files only, and its stored object is
deleted, since anything uploaded to a slot never confirmed has no record that serves it.
``CELERY_BEAT_SCHEDULE`` runs this every 15 minutes.

No AV scanner is wired up, so nothing here scans or quarantines a file; ADR-0043 records the
content checks deferred for public uploads.
"""

from __future__ import annotations

import datetime
import logging
import uuid

from celery import shared_task
from django.utils import timezone

from core.files.models import File, FileStatus
from core.files.storage import UPLOAD_EXPIRY_SECONDS, get_presigner
from core.tenancy.context import tenant_atomic
from core.tenancy.maintenance import for_each_tenant

logger = logging.getLogger(__name__)

# Past the presign expiry, so an upload still in flight when its policy lapses can finish.
PENDING_GRACE = datetime.timedelta(minutes=5)
# Per tenant per run; a backlog drains over later ticks.
SWEEP_BATCH_SIZE = 500


def expire_tenant_pending_uploads(tenant_id: uuid.UUID) -> int:
    """Soft-delete each expired pending upload and delete its object, one row per transaction.

    The soft-delete is conditional on the row still being pending, and the object delete runs
    inside the same transaction: if storage fails, the row rolls back to pending and the next
    tick retries it. No transaction is held across more than one storage call.
    """
    cutoff = timezone.now() - datetime.timedelta(seconds=UPLOAD_EXPIRY_SECONDS) - PENDING_GRACE
    with tenant_atomic(tenant_id):
        expired = list(
            File.objects.filter(
                status=FileStatus.PENDING, created_at__lt=cutoff, deleted_at__isnull=True
            )
            .order_by("created_at", "pk")
            .values_list("pk", "storage_key")[:SWEEP_BATCH_SIZE]
        )

    presigner = get_presigner()
    swept = 0
    for pk, storage_key in expired:
        try:
            with tenant_atomic(tenant_id):
                now = timezone.now()
                if File.objects.filter(
                    pk=pk, status=FileStatus.PENDING, deleted_at__isnull=True
                ).update(deleted_at=now, updated_at=now):
                    presigner.delete(storage_key=storage_key)
                    swept += 1
        except Exception:
            logger.exception("Could not expire pending upload %s for tenant %s", pk, tenant_id)
    return swept


@shared_task
def expire_pending_uploads() -> dict[str, int]:
    return for_each_tenant(expire_tenant_pending_uploads, job="files-expire-pending", atomic=False)
