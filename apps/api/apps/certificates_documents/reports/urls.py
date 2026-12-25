"""Routes for `/certificate-reports/{report}` (module doc §13)."""

from django.urls import path

from apps.certificates_documents.reports import viewset

urlpatterns = [
    path(
        "certificate-reports/issuance",
        viewset.IssuanceReportView.as_view(),
        name="certificate-report-issuance",
    ),
    path(
        "certificate-reports/issuance:export",
        viewset.IssuanceReportExportView.as_view(),
        name="certificate-report-issuance-export",
    ),
    path(
        "certificate-reports/issuance/exports/<uuid:job_id>:download",
        viewset.IssuanceReportDownloadView.as_view(),
        name="certificate-report-issuance-download",
    ),
    path(
        "certificate-reports/pending-ageing",
        viewset.PendingAgeingReportView.as_view(),
        name="certificate-report-pending-ageing",
    ),
    path(
        "certificate-reports/pending-ageing:export",
        viewset.PendingAgeingReportExportView.as_view(),
        name="certificate-report-pending-ageing-export",
    ),
    path(
        "certificate-reports/pending-ageing/exports/<uuid:job_id>:download",
        viewset.PendingAgeingReportDownloadView.as_view(),
        name="certificate-report-pending-ageing-download",
    ),
    path(
        "certificate-reports/revocations",
        viewset.RevocationReportView.as_view(),
        name="certificate-report-revocations",
    ),
    path(
        "certificate-reports/revocations:export",
        viewset.RevocationReportExportView.as_view(),
        name="certificate-report-revocations-export",
    ),
    path(
        "certificate-reports/revocations/exports/<uuid:job_id>:download",
        viewset.RevocationReportDownloadView.as_view(),
        name="certificate-report-revocations-download",
    ),
    path(
        "certificate-reports/template-usage",
        viewset.TemplateUsageReportView.as_view(),
        name="certificate-report-template-usage",
    ),
    path(
        "certificate-reports/template-usage:export",
        viewset.TemplateUsageReportExportView.as_view(),
        name="certificate-report-template-usage-export",
    ),
    path(
        "certificate-reports/template-usage/exports/<uuid:job_id>:download",
        viewset.TemplateUsageReportDownloadView.as_view(),
        name="certificate-report-template-usage-download",
    ),
]
