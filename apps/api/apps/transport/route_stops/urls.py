from django.urls import path

from apps.transport.route_stops.viewset import RouteStopViewSet

urlpatterns = [
    path(
        "routes/<uuid:route_pk>:reorder-stops",
        RouteStopViewSet.as_view({"post": "reorder"}),
        name="routes-reorder-stops",
    ),
    path(
        "routes/<uuid:route_pk>/route-stops",
        RouteStopViewSet.as_view({"get": "list", "post": "create"}),
        name="route-stops-list",
    ),
    path(
        "routes/<uuid:route_pk>/route-stops/<uuid:pk>",
        RouteStopViewSet.as_view(
            {"get": "retrieve", "patch": "partial_update", "delete": "destroy"}
        ),
        name="route-stops-detail",
    ),
]
