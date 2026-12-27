"""Retention for finished background jobs.

`BackgroundJob` rows are a client-facing progress resource (`GET /jobs/{id}`),
not a permanent record: once a job has finished and its poller has read the
outcome, the row is only holding a payload. `payload` in particular can carry
the base64 of an uploaded import file (see apps/*/views.py's import actions), so
these rows are the largest thing in the table and the most worth reclaiming.

Queued and running jobs are never pruned regardless of age — a job stuck in
`running` is an incident to investigate, and deleting the evidence would hide it.

An uploaded import file is personal data, so it goes sooner: after `STALE_IMPORT_AFTER` it is
removed from the payload, and an import that never finished is marked failed. Its row then stays
for `RETENTION`, like any finished job's.
"""

from __future__ import annotations

import datetime
import uuid

from celery import shared_task
from django.db.models import F, Func, JSONField, TextField, Value
from django.db.models.functions import Cast
from django.utils import timezone

from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.services import IMPORT_FILE_KEY, IMPORT_FILE_TAKEN_KEY
from core.tenancy.maintenance import for_each_tenant

# Long enough that a user who kicked off an export on Friday can still fetch it
# on Monday; the result File it points at has its own lifecycle and is untouched.
RETENTION = datetime.timedelta(days=30)

TERMINAL_STATUSES = (JobStatus.SUCCEEDED, JobStatus.FAILED)

# Far longer than any import runs, so a live job never loses its file.
STALE_IMPORT_AFTER = datetime.timedelta(hours=24)
STALE_IMPORT_MESSAGE = "The import stopped before it finished. Upload the file again."


def prune_tenant(tenant_id: uuid.UUID) -> int:
    cutoff = timezone.now() - RETENTION
    deleted, _ = BackgroundJob.objects.filter(
        status__in=TERMINAL_STATUSES, finished_at__lt=cutoff
    ).delete()
    return deleted


def clear_stale_import_files(tenant_id: uuid.UUID) -> int:
    """Remove import files older than `STALE_IMPORT_AFTER`; fail imports unfinished by then."""
    now = timezone.now()
    old = BackgroundJob.objects.filter(created_at__lt=now - STALE_IMPORT_AFTER)
    # In SQL (`payload - key`), so no file is loaded to be thrown away.
    without_file = Func(
        F("payload"),
        Cast(Value(IMPORT_FILE_KEY), TextField()),
        template="(%(expressions)s)",
        arg_joiner=" - ",
        output_field=JSONField(),
    )
    failed = (
        old.filter(payload__has_any_keys=[IMPORT_FILE_KEY, IMPORT_FILE_TAKEN_KEY])
        .exclude(status__in=TERMINAL_STATUSES)
        .update(
            status=JobStatus.FAILED,
            error=STALE_IMPORT_MESSAGE,
            finished_at=now,
            payload=without_file,
            updated_at=now,
        )
    )
    cleared = old.filter(payload__has_key=IMPORT_FILE_KEY).update(
        payload=without_file, updated_at=now
    )
    return failed + cleared


def _sweep_tenant(tenant_id: uuid.UUID) -> int:
    return prune_tenant(tenant_id) + clear_stale_import_files(tenant_id)


@shared_task
def prune_background_jobs() -> dict[str, int]:
    return for_each_tenant(_sweep_tenant, job="background-job-prune")
