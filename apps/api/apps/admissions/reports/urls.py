"""Routes for `/reports/admissions-<kind>` (module doc §13, §16).

One path per kind, so an unknown kind is a 404 and each path has its own contract.
"""

from __future__ import annotations

from django.urls import path

from apps.admissions.reports.viewset import REPORT_VIEWS, AdmissionReportExportDownloadView

urlpatterns = [
    *(
        path(f"reports/admissions-{kind}", view.as_view(), name=f"reports-admissions-{kind}")
        for kind, view in REPORT_VIEWS.items()
    ),
    path(
        "reports/admissions-exports/<uuid:job_id>:download",
        AdmissionReportExportDownloadView.as_view(),
        name="reports-admissions-exports-download",
    ),
]
