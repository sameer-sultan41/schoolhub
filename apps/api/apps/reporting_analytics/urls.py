"""Routes for the reporting module (module doc §16). Each resource declares its own."""

from django.urls import include, path

urlpatterns = [
    path("", include("apps.reporting_analytics.catalog.urls")),
]
