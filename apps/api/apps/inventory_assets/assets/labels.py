"""A printable sheet of asset labels: QR code, tag and name (inventory-assets.md §20)."""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Sequence

from apps.inventory_assets.models import Asset
from core.files.models import File
from core.files.services import servable_file
from core.jobs.models import BackgroundJob, JobStatus
from core.rbac.permissions import RbacUser, scope_queryset

VIEW_KEY = "inventory.asset.view"
UPDATE_KEY = "inventory.asset.update"
LABELS_JOB = "assets.print-labels"


def printable_assets(asset_ids: Iterable[uuid.UUID], *, user: RbacUser) -> list[Asset]:
    """Those of ``asset_ids`` the user may both see and edit, as the asset endpoints decide."""
    assets = Asset.objects.alive().filter(pk__in=list(asset_ids))
    for key in (VIEW_KEY, UPDATE_KEY):
        assets = scope_queryset(assets, user, permission=key)
    return list(assets.order_by("asset_tag", "id"))


def render_labels_pdf(assets: Sequence[Asset]) -> bytes:
    """One label per asset, three to a row. The QR code holds the tag and nothing else."""
    import base64
    import io

    import qrcode

    from core.documents import html as document_html
    from core.documents import render_pdf

    labels = []
    for asset in assets:
        buffer = io.BytesIO()
        qrcode.make(asset.asset_tag).save(buffer, format="PNG")
        qr_code = "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode()
        labels.append(
            '<div class="label">'
            f'<img src="{document_html.attr(qr_code)}" alt="" />'
            f'<p class="tag">{document_html.text(asset.asset_tag)}</p>'
            f"<p>{document_html.text(asset.name)}</p>"
            "</div>"
        )
    # Joined without spaces: one between two inline blocks would push the third to a new row.
    return render_pdf(
        f"""
        <html>
          <head>
            <style>
              @page {{ size: A4; margin: 10mm; }}
              body {{ margin: 0; font-family: sans-serif; font-size: 8pt; }}
              .label {{
                display: inline-block;
                box-sizing: border-box;
                width: 63mm;
                height: 34mm;
                padding: 3mm;
                overflow: hidden;
                vertical-align: top;
                break-inside: avoid;
                border: 0.2mm dashed #999;
              }}
              .label img {{ float: left; width: 26mm; height: 26mm; margin-right: 2mm; }}
              .label p {{ margin: 0 0 1mm; overflow-wrap: anywhere; }}
              .label .tag {{ font-weight: bold; font-size: 10pt; }}
            </style>
          </head>
          <body>{"".join(labels)}</body>
        </html>
        """
    )


def label_sheet(*, job_id: uuid.UUID, owner_id: uuid.UUID) -> File | None:
    """The PDF of a finished label job ``owner_id`` started; anyone else's is not found."""
    job = BackgroundJob.objects.filter(
        pk=job_id, job_type=LABELS_JOB, created_by=owner_id, status=JobStatus.SUCCEEDED
    ).first()
    if job is None:
        return None
    return servable_file(File.objects.filter(pk=(job.result or {}).get("result_file_id")).first())
