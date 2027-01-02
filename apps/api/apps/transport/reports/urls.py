from django.urls import path

from apps.transport.reports.viewset import (
    BillRidersView,
    TransportReportDownloadView,
    TransportReportExportView,
    TransportReportView,
)

urlpatterns = [
    path("transport-reports/<slug:kind>", TransportReportView.as_view(), name="transport-report"),
    path(
        "transport-reports/<slug:kind>:export",
        TransportReportExportView.as_view(),
        name="transport-report-export",
    ),
    path(
        "transport-reports/billing-reconciliation:bill-now",
        BillRidersView.as_view(),
        name="transport-report-bill-now",
    ),
    path(
        "transport-reports/exports/<uuid:job_id>:download",
        TransportReportDownloadView.as_view(),
        name="transport-report-download",
    ),
]
