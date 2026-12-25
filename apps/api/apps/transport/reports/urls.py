from django.urls import path

from apps.transport.reports.viewset import TransportReportExportView, TransportReportView

urlpatterns = [
    path("transport-reports/<slug:kind>", TransportReportView.as_view(), name="transport-report"),
    path(
        "transport-reports/<slug:kind>:export",
        TransportReportExportView.as_view(),
        name="transport-report-export",
    ),
]
