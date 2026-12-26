"""Routes for `/inventory/reports` and `/inventory/report-exports`.

One path per kind, so an unknown kind is a 404 and each path has its own contract.
"""

from __future__ import annotations

from django.urls import path

from apps.inventory_assets.reports.viewset import (
    EXPORT_VIEWS,
    REPORT_VIEWS,
    InventoryReportExportFileView,
)

urlpatterns = [
    *(
        path(f"inventory/reports/{kind}", view.as_view(), name=f"inventory-reports-{kind}")
        for kind, view in REPORT_VIEWS.items()
    ),
    *(
        path(
            f"inventory/reports/{kind}:export",
            view.as_view(),
            name=f"inventory-reports-{kind}-export",
        )
        for kind, view in EXPORT_VIEWS.items()
    ),
    path(
        "inventory/report-exports/<uuid:job_id>/file",
        InventoryReportExportFileView.as_view(),
        name="inventory-report-exports-file",
    ),
]
