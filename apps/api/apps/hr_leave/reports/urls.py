"""Routes for `/hr-reports/{kind}`, its `:export` and its `:summarize` (module doc §16)."""

from django.db import transaction
from django.urls import path

from apps.hr_leave.reports.summary_view import HrReportSummaryView
from apps.hr_leave.reports.viewset import HrReportExportView, HrReportView

urlpatterns = [
    path("hr-reports/<slug:kind>", HrReportView.as_view(), name="hr-report"),
    path("hr-reports/<slug:kind>:export", HrReportExportView.as_view(), name="hr-report-export"),
    # The gateway calls the provider with no transaction open (`summary_view`).
    path(
        "hr-reports/<slug:kind>:summarize",
        transaction.non_atomic_requests(HrReportSummaryView.as_view()),
        name="hr-report-summarize",
    ),
]
