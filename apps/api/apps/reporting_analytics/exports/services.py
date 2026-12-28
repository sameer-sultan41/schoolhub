"""Report exports: queueing one, making its file, and what its audit rows say."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal
from typing import TYPE_CHECKING, Any

from django.conf import settings
from django.db.models import Count, Q
from django.utils import timezone
from django.utils.text import slugify
from rest_framework import status
from rest_framework.exceptions import PermissionDenied

from apps.reporting_analytics.catalog.engine import (
    ReportConfig,
    ReportRun,
    freeze_config,
    parse_stored_config,
    run_report,
)
from apps.reporting_analytics.tasks import export_report_task
from apps.reporting_analytics.uploads import REPORT_EXPORT
from core.api.exceptions import CodedAPIException, DomainRuleViolation, ModuleDisabled
from core.exports import tabular
from core.files.services import create_ready_file
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.services import create_job, enqueue_job
from core.rbac.models import User
from core.reports.access import assert_can_run
from core.reports.registry import registry
from core.tenancy.context import tenant_atomic
from core.tenancy.locks import AdvisoryLockNamespace, advisory_xact_lock
from core.tenancy.models import Tenant

if TYPE_CHECKING:
    from core.reports.types import ColumnKind, ReportDefinition

EXPORT_JOB = "reports.export"

OWN_LIMIT_REACHED = "You have too many exports being made. Try again when one is ready."
SCHOOL_LIMIT_REACHED = "Your school has too many exports being made. Try again when one is ready."

NOT_ALLOWED = "The person who asked for this report may no longer export it."
MODULE_OFF = "This report's module is turned off."
REPORT_GONE = "This report is no longer available."
FILTERS_GONE = "A filter of this report can no longer be used. Choose the filters again."
CANNOT_BE_MADE = "This report cannot be made for these filters and dates. Choose others."


class TooManyExports(CodedAPIException):
    status_code = status.HTTP_429_TOO_MANY_REQUESTS
    default_detail = SCHOOL_LIMIT_REACHED
    default_code = "too_many_exports"


class ExportRefused(Exception):
    """The job may not make its file; ``message`` is shown to the person who asked."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


def lock_exports(tenant_id: uuid.UUID) -> None:
    """Make the school's other export requests wait until this transaction ends."""
    advisory_xact_lock(AdvisoryLockNamespace.REPORT_LIMITS, tenant_id)


def _assert_within_limits(*, tenant_id: uuid.UUID, user: User) -> None:
    lock_exports(tenant_id)
    since = timezone.now() - datetime.timedelta(seconds=settings.REPORT_EXPORT_COUNTED_SECONDS)
    unfinished = BackgroundJob.objects.filter(
        job_type=EXPORT_JOB,
        status__in=(JobStatus.QUEUED, JobStatus.RUNNING),
        created_at__gte=since,
    ).aggregate(school=Count("pk"), own=Count("pk", filter=Q(created_by=user.pk)))
    if unfinished["own"] >= settings.REPORT_EXPORTS_PER_PERSON:
        raise TooManyExports(OWN_LIMIT_REACHED)
    if unfinished["school"] >= settings.REPORT_EXPORTS_PER_SCHOOL:
        raise TooManyExports(SCHOOL_LIMIT_REACHED)


def assert_format_offered(definition: ReportDefinition, fmt: str) -> None:
    if fmt not in definition.formats:
        raise DomainRuleViolation({"format": "This report cannot be exported in this format."})


def queue_export(
    *,
    definition: ReportDefinition,
    user: User,
    tenant: Tenant,
    config: ReportConfig,
    fmt: str,
    on: datetime.date,
) -> BackgroundJob:
    """Queue the export of ``config``, its named period read from ``on`` and fixed to dates.

    Call it in a transaction, after `assert_can_run` and `parse_config` in ``export`` mode. Raises
    `TooManyExports` past the limits.
    """
    assert_format_offered(definition, fmt)
    frozen = freeze_config(definition, config, on=on, tenant=tenant)
    _assert_within_limits(tenant_id=tenant.pk, user=user)
    job = create_job(
        tenant_id=tenant.pk,
        job_type=EXPORT_JOB,
        payload={"report": definition.key, "format": fmt, **frozen},
        actor_id=user.pk,
    )
    enqueue_job(job=job, task=export_report_task)
    return job


def _covered(run: ReportRun) -> str:
    """The date or period of a run's rows, or nothing for a report without one."""
    if "as_of" in run.filters:
        return f"{run.filters['as_of']}"
    if "start_date" in run.filters:
        return f"{run.filters['start_date']} to {run.filters['end_date']}"
    return ""


def _file_value(kind: ColumnKind, value: Any) -> Any:
    """Yes or No for a boolean, and a number for the text a serializer made of one.

    A number left as text would get an apostrophe when negative, and a SUM would skip it.
    """
    if kind == "boolean" and value is not None:
        return "Yes" if value else "No"
    if kind in ("decimal", "money", "percent") and isinstance(value, str):
        return Decimal(value)
    return value


def _file_rows(run: ReportRun) -> list[dict[str, Any]]:
    return [
        {column.key: _file_value(column.kind, row[column.key]) for column in run.columns}
        for row in run.rows
    ]


def build_file(run: ReportRun, *, definition: ReportDefinition, fmt: str) -> tuple[bytes, str, str]:
    """``run``'s rows as a file: its bytes, MIME type and extension.

    The headers are the column keys in declared order, also when there are no rows. Raises
    `tabular.ReportTooLargeForFormat` for a PDF over `tabular.PDF_ROW_LIMIT` rows.
    """
    return tabular.render_columns(
        _file_rows(run),
        columns=[column.key for column in run.columns],
        fmt=fmt,
        title=", ".join(filter(None, (definition.title, _covered(run)))),
    )


def file_name(run: ReportRun, *, definition: ReportDefinition, extension: str) -> str:
    """``library-circulation-2026-01-01-to-2026-01-31.csv``."""
    stem = slugify(f"{definition.key.replace('.', '-')} {_covered(run)}")
    return f"{stem}.{extension}"


def _run_again(job: BackgroundJob, *, actor_id: uuid.UUID) -> tuple[ReportDefinition, ReportRun]:
    """The job's report, run as its requester is allowed to now. Call it with the tenant bound."""
    try:
        definition = registry.get(job.payload["report"])
    except LookupError:
        raise ExportRefused(REPORT_GONE) from None
    user = User.objects.filter(pk=actor_id).first()
    if user is None:
        raise ExportRefused(NOT_ALLOWED)
    tenant = Tenant.objects.get(pk=job.tenant_id)
    try:
        assert_can_run(user=user, tenant_id=tenant.pk, definition=definition, mode="export")
        config = parse_stored_config(definition, job.payload, user=user, mode="export")
    except PermissionDenied:
        raise ExportRefused(NOT_ALLOWED) from None
    except ModuleDisabled:
        raise ExportRefused(MODULE_OFF) from None
    except DomainRuleViolation:
        raise ExportRefused(FILTERS_GONE) from None
    try:
        run = run_report(
            definition=definition,
            user=user,
            tenant=tenant,
            config=config,
            # Not read: the job's period is already dates.
            on=tenant.local_date(),
            mode="export",
            limit=None,
        )
    except DomainRuleViolation:
        # Its text is for a form's field, which nobody sees here.
        raise ExportRefused(CANNOT_BE_MADE) from None
    return definition, run


def run_export(job: BackgroundJob, *, actor_id: uuid.UUID) -> dict[str, Any]:
    """Make and store the job's file. Raises `ExportRefused` when it may not be made."""
    fmt = job.payload["format"]
    with tenant_atomic(job.tenant_id):
        definition, run = _run_again(job, actor_id=actor_id)
    try:
        data, mime_type, extension = build_file(run, definition=definition, fmt=fmt)
    except tabular.ReportTooLargeForFormat as exc:
        raise ExportRefused(str(exc)) from exc
    file = create_ready_file(
        tenant_id=job.tenant_id,
        purpose=REPORT_EXPORT.key,
        original_name=file_name(run, definition=definition, extension=extension),
        mime_type=mime_type,
        data=data,
        actor_id=actor_id,
    )
    return {"result_file_id": str(file.pk), "rows": len(run.rows), "format": fmt}


def audit_details(job: BackgroundJob) -> dict[str, Any]:
    """What an audit row says about an export; ``rows`` only once its file is made."""
    details = {name: job.payload[name] for name in ("report", "format", "filters", "period")}
    return details | ({"rows": job.result["rows"]} if job.result else {})
