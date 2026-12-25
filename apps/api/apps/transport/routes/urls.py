from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.transport.routes.viewset import RouteViewSet

router = SimpleRouter(trailing_slash=False)
router.register("routes", RouteViewSet, basename="routes")

urlpatterns = [
    path(
        "routes/<uuid:pk>:allocate",
        RouteViewSet.as_view({"post": "allocate"}),
        name="routes-allocate",
    ),
    path(
        "routes/<uuid:pk>:report-delay",
        RouteViewSet.as_view({"post": "report_delay"}),
        name="routes-report-delay",
    ),
    path(
        "routes/<uuid:pk>/manifest",
        # Its `shift` picks a run; the list filter of that name would hide a route that runs both.
        RouteViewSet.as_view({"get": "manifest"}, filter_backends=[]),
        name="routes-manifest",
    ),
    *router.urls,
]
