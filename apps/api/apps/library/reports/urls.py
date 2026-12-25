"""Routes for `/library-reports` (module doc §13, §16)."""

from django.urls import path

from apps.library.reports import viewset as views

urlpatterns = [
    path(
        "library-reports/circulation:export",
        views.CirculationExportView.as_view(),
        name="library-reports-circulation-export",
    ),
    path(
        "library-reports/overdue:export",
        views.OverdueExportView.as_view(),
        name="library-reports-overdue-export",
    ),
    path(
        "library-reports/utilization:export",
        views.UtilizationExportView.as_view(),
        name="library-reports-utilization-export",
    ),
    path(
        "library-reports/stock-audit:export",
        views.StockAuditExportView.as_view(),
        name="library-reports-stock-audit-export",
    ),
    path(
        "library-reports/circulation",
        views.CirculationReportView.as_view(),
        name="library-reports-circulation",
    ),
    path(
        "library-reports/overdue",
        views.OverdueReportView.as_view(),
        name="library-reports-overdue",
    ),
    path(
        "library-reports/utilization",
        views.UtilizationReportView.as_view(),
        name="library-reports-utilization",
    ),
    path(
        "library-reports/stock-audit",
        views.StockAuditReportView.as_view(),
        name="library-reports-stock-audit",
    ),
]
