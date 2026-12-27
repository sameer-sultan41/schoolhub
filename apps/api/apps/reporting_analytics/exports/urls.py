"""Routes for `/reports/{key}:export` and `/report-exports/{job_id}:download`."""

from django.urls import path

from apps.reporting_analytics.exports.viewset import ReportExportDownloadView, ReportExportView

urlpatterns = [
    path("reports/<report_key:key>:export", ReportExportView.as_view(), name="report-export"),
    path(
        "report-exports/<uuid:job_id>:download",
        ReportExportDownloadView.as_view(),
        name="report-export-download",
    ),
]
