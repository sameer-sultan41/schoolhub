"""Routes for the transport module (module doc §16): includes each resource's own routes."""

from django.urls import include, path

urlpatterns = [
    path("", include("apps.transport.settings.urls")),
    path("", include("apps.transport.vehicles.urls")),
    path("", include("apps.transport.drivers.urls")),
    path("", include("apps.transport.route_stops.urls")),
    path("", include("apps.transport.routes.urls")),
    path("", include("apps.transport.assignments.urls")),
    path("", include("apps.transport.maintenance.urls")),
    path("", include("apps.transport.reports.urls")),
]
