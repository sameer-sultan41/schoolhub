"""Routes for `/hr-reports/{kind}` and its `:export` (module doc §16)."""

from django.urls import path

from apps.hr_leave.reports.viewset import HrReportExportView, HrReportView

urlpatterns = [
    path("hr-reports/<slug:kind>", HrReportView.as_view(), name="hr-report"),
    path("hr-reports/<slug:kind>:export", HrReportExportView.as_view(), name="hr-report-export"),
]
