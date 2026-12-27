"""Routes for the reporting module (module doc §16). Each resource declares its own."""

from django.urls import include, path, register_converter

from apps.reporting_analytics.converters import ReportKeyConverter

# Before the includes below: the resources' routes use it.
register_converter(ReportKeyConverter, "report_key")

urlpatterns = [
    path("", include("apps.reporting_analytics.exports.urls")),
    path("", include("apps.reporting_analytics.catalog.urls")),
    path("", include("apps.reporting_analytics.saved_reports.urls")),
    path("", include("apps.reporting_analytics.schedules.urls")),
    path("", include("apps.reporting_analytics.deliveries.urls")),
    path("", include("apps.reporting_analytics.dashboards.urls")),
    path("", include("apps.reporting_analytics.ask.urls")),
]
