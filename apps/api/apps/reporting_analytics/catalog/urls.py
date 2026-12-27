"""Routes for `/reports` and `/reports/{key}`.

A catalog key always has a dot, so these never match the older `/reports/finance-summary` and
`/reports/admissions-*` routes. Actions come before the detail route.
"""

from django.urls import path, register_converter

from apps.reporting_analytics.catalog.viewset import (
    ReportDetailView,
    ReportFilterOptionsView,
    ReportListView,
    ReportRunView,
)
from apps.reporting_analytics.converters import ReportKeyConverter

register_converter(ReportKeyConverter, "report_key")

urlpatterns = [
    path("reports", ReportListView.as_view(), name="report-list"),
    path("reports/<report_key:key>:run", ReportRunView.as_view(), name="report-run"),
    path(
        "reports/<report_key:key>/filter-options",
        ReportFilterOptionsView.as_view(),
        name="report-filter-options",
    ),
    path("reports/<report_key:key>", ReportDetailView.as_view(), name="report-detail"),
]
