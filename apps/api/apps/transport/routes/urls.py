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
    *router.urls,
]
