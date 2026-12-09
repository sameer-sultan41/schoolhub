"""The sweep for abandoned uploads.

A ``pending`` File counts toward the school's ``storage_gb`` quota from the moment its slot
is created (``services.create_upload``). Once its presigned URL or POST policy has expired,
nothing can upload to it any more, so a row still pending then is abandoned: soft-deleting it
takes it out of the usage counter, which sums alive files only. ``CELERY_BEAT_SCHEDULE`` runs
this every 15 minutes.

No AV scanner is wired up, so nothing here scans or quarantines a file; ADR-0043 records the
content checks deferred for public uploads.
"""

from __future__ import annotations

import datetime
import uuid

from celery import shared_task
from django.utils import timezone

from core.files.models import File, FileStatus
from core.files.storage import UPLOAD_EXPIRY_SECONDS
from core.tenancy.maintenance import for_each_tenant

# Past the presign expiry, so an upload still in flight when its policy lapses can finish.
PENDING_GRACE = datetime.timedelta(minutes=5)


def expire_tenant_pending_uploads(tenant_id: uuid.UUID) -> int:
    now = timezone.now()
    cutoff = now - datetime.timedelta(seconds=UPLOAD_EXPIRY_SECONDS) - PENDING_GRACE
    return File.objects.filter(
        status=FileStatus.PENDING, created_at__lt=cutoff, deleted_at__isnull=True
    ).update(deleted_at=now, updated_at=now)


@shared_task
def expire_pending_uploads() -> dict[str, int]:
    return for_each_tenant(expire_tenant_pending_uploads, job="files-expire-pending")
