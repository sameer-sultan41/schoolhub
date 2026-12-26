from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.transport.vehicles.viewset import VehicleViewSet

router = SimpleRouter(trailing_slash=False)
router.register("vehicles", VehicleViewSet, basename="vehicles")

# Before the router, whose detail pattern would take `<uuid>:retire` for a primary key.
urlpatterns = [
    path(
        "vehicles/<uuid:pk>:retire",
        VehicleViewSet.as_view({"post": "retire"}),
        name="vehicles-retire",
    ),
    path(
        "vehicles/<uuid:pk>/registration-file:download",
        VehicleViewSet.as_view({"get": "download_registration"}),
        name="vehicles-registration-file-download",
    ),
    path(
        "vehicles/<uuid:pk>/insurance-file:download",
        VehicleViewSet.as_view({"get": "download_insurance"}),
        name="vehicles-insurance-file-download",
    ),
    *router.urls,
]
