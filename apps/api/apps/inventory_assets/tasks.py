"""Celery tasks of the inventory-assets module: the imports, the label sheets, the report
exports and the daily notices.
"""

from __future__ import annotations

import base64
import logging
import uuid

from celery import shared_task
from django.utils.text import slugify

from apps.inventory_assets.assets.import_assets import AssetImporter
from apps.inventory_assets.assets.labels import printable_assets, render_labels_pdf
from apps.inventory_assets.daily_notices import send_daily_notices
from apps.inventory_assets.reports import services as reports
from apps.inventory_assets.reports.filters import InventoryReportFilters
from apps.inventory_assets.spreadsheet_imports import MAX_IMPORT_ROWS, RowImporter
from apps.inventory_assets.stock_items.import_stock_items import StockItemImporter
from apps.inventory_assets.uploads import ASSET_LABELS, REPORT_EXPORT
from core.documents import PdfTooLarge
from core.exports import tabular
from core.exports.scope import MISSING_SCOPE_PERMISSION, job_scope_permission
from core.files.services import create_ready_file
from core.imports.tabular import ImportFileError, parse_rows
from core.jobs.services import (
    claim_queued_job,
    mark_failed,
    mark_succeeded,
    update_progress_if_due,
)
from core.rbac.models import User
from core.tenancy.context import tenant_atomic
from core.tenancy.maintenance import for_each_tenant, operational_tenant_ids
from core.tenancy.tasks import TenantAwareTask

logger = logging.getLogger(__name__)

# Shown to the user, so they never carry an exception's own text.
IMPORT_FAILED = "The import stopped on an unexpected error. Rows already imported are kept."
LABELS_FAILED = "The labels could not be printed. Try again."
NOTHING_TO_PRINT = "None of these assets can be printed. Check that you can edit them."
TOO_MANY_LABELS = "The label sheet is too large. Choose fewer assets."
EXPORT_FAILED = "The report could not be exported. Try again."


def _run_import(importer: type[RowImporter], *, tenant_id: str, job_id: str, actor_id: str) -> None:
    job = claim_queued_job(tenant_id=uuid.UUID(tenant_id), job_id=job_id)
    if job is None:
        return
    try:
        rows = parse_rows(
            filename=job.payload["filename"],
            data=base64.b64decode(job.payload["content_base64"]),
            required_columns=importer.required_columns,
            max_rows=MAX_IMPORT_ROWS,
        )
        last_progress = 0

        def on_row(done: int) -> None:
            nonlocal last_progress
            last_progress = update_progress_if_due(
                job=job, done=done, total=len(rows), last_written=last_progress
            )

        tenant, actor = uuid.UUID(tenant_id), uuid.UUID(actor_id)
        result = importer(rows, tenant_id=tenant, actor_id=actor).run(on_row)
        mark_succeeded(job=job, result=result)
    except ImportFileError as exc:
        mark_failed(job=job, error=str(exc))
    except Exception:
        # Not raised again: the rows before it are committed, and the job says so.
        logger.exception("%s failed for job %s", job.job_type, job_id)
        mark_failed(job=job, error=IMPORT_FAILED)


@shared_task(base=TenantAwareTask, bind=True)
def import_assets_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    _run_import(AssetImporter, tenant_id=tenant_id, job_id=job_id, actor_id=actor_id)


@shared_task(base=TenantAwareTask, bind=True)
def import_stock_items_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    _run_import(StockItemImporter, tenant_id=tenant_id, job_id=job_id, actor_id=actor_id)


@shared_task(base=TenantAwareTask, bind=True)
def print_labels_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    job = claim_queued_job(tenant_id=uuid.UUID(tenant_id), job_id=job_id)
    if job is None:
        return
    try:
        asset_ids = [uuid.UUID(asset_id) for asset_id in job.payload["asset_ids"]]
        with tenant_atomic(uuid.UUID(tenant_id)):
            assets = printable_assets(asset_ids, user=User.objects.get(pk=actor_id))
        if not assets:
            mark_failed(job=job, error=NOTHING_TO_PRINT)
            return
        file = create_ready_file(
            tenant_id=uuid.UUID(tenant_id),
            purpose=ASSET_LABELS.key,
            original_name="asset-labels.pdf",
            mime_type="application/pdf",
            data=render_labels_pdf(assets),
            actor_id=uuid.UUID(actor_id),
        )
        mark_succeeded(
            job=job,
            result={
                "result_file_id": str(file.pk),
                "count": len(assets),
                "skipped": len(asset_ids) - len(assets),
            },
        )
    except PdfTooLarge:
        mark_failed(job=job, error=TOO_MANY_LABELS)
    except Exception:
        logger.exception("asset label printing failed for job %s", job_id)
        mark_failed(job=job, error=LABELS_FAILED)


@shared_task(base=TenantAwareTask, bind=True)
def export_report_task(self, *, tenant_id: str, job_id: str, actor_id: str) -> None:
    """The rows `GET` would return, built again under the key the request was admitted on."""
    tenant = uuid.UUID(tenant_id)
    job = claim_queued_job(tenant_id=tenant, job_id=job_id)
    if job is None:
        return
    permission = job_scope_permission(job.payload)
    if permission is None:
        mark_failed(job=job, error=MISSING_SCOPE_PERMISSION)
        return
    try:
        kind, fmt = job.payload["kind"], job.payload["format"]
        filters = InventoryReportFilters.from_payload(job.payload["filters"])
        with tenant_atomic(tenant):
            user = User.objects.get(pk=job.payload["requested_by"])
            rows = reports.build_report_rows(
                kind=kind, filters=filters, user=user, permission=permission
            )
            title = reports.export_title(kind, filters=filters, user=user, permission=permission)
        data, mime_type, extension = tabular.render(rows, fmt=fmt, title=title)
        file = create_ready_file(
            tenant_id=tenant,
            purpose=REPORT_EXPORT.key,
            original_name=f"{slugify(title, allow_unicode=True)}.{extension}",
            mime_type=mime_type,
            data=data,
            actor_id=uuid.UUID(actor_id),
        )
        mark_succeeded(
            job=job, result={"result_file_id": str(file.pk), "rows": len(rows), "format": fmt}
        )
    except tabular.ReportTooLargeForFormat as exc:
        mark_failed(job=job, error=str(exc))
    except Exception:
        logger.exception("inventory report export failed for job %s", job_id)
        mark_failed(job=job, error=EXPORT_FAILED)


@shared_task
def inventory_daily_notices() -> dict[str, int]:
    """Beat: warranties ending, overdue returns and maintenance due, once per date."""
    # Not atomic: each notice commits on its own, so a failed one does not undo the ones sent.
    return for_each_tenant(
        send_daily_notices,
        job="inventory_daily_notices",
        atomic=False,
        tenant_ids=operational_tenant_ids(),
    )
