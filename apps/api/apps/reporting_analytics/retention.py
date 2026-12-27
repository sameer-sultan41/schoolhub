"""Deleting the files of report exports and scheduled reports after their retention."""

from __future__ import annotations

import datetime
import logging
import uuid

from django.conf import settings
from django.utils import timezone

from apps.reporting_analytics.uploads import REPORT_DELIVERY, REPORT_EXPORT
from core.files.models import File
from core.files.services import delete_stored_file
from core.tenancy.context import tenant_atomic

logger = logging.getLogger(__name__)


def prune_school_files(tenant_id: uuid.UUID) -> int:
    """Delete the school's report files past `REPORT_FILE_RETENTION_DAYS`, each on its own.

    Found by purpose and age, so a file no job or delivery points to goes too.
    """
    cutoff = timezone.now() - datetime.timedelta(days=settings.REPORT_FILE_RETENTION_DAYS)
    with tenant_atomic(tenant_id):
        expired = list(
            File.objects.alive()
            .filter(purpose__in=(REPORT_EXPORT.key, REPORT_DELIVERY.key), created_at__lt=cutoff)
            .order_by("created_at", "pk")
            .values_list("pk", "storage_key")
        )
    deleted = 0
    for file_id, storage_key in expired:
        try:
            deleted += delete_stored_file(
                tenant_id=tenant_id, file_id=file_id, storage_key=storage_key
            )
        except Exception:
            logger.exception("Could not delete report file %s of tenant %s", file_id, tenant_id)
    return deleted
