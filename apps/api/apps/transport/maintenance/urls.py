from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.transport.maintenance.viewset import (
    MaintenanceExpenseCategoriesView,
    VehicleMaintenanceViewSet,
)

router = SimpleRouter(trailing_slash=False)
router.register("vehicle-maintenance", VehicleMaintenanceViewSet, basename="vehicle-maintenance")

# Before the router, whose detail pattern would take these for a primary key.
urlpatterns = [
    path(
        "vehicle-maintenance/expense-categories",
        MaintenanceExpenseCategoriesView.as_view(),
        name="vehicle-maintenance-expense-categories",
    ),
    path(
        "vehicle-maintenance/<uuid:pk>:start",
        VehicleMaintenanceViewSet.as_view({"post": "start"}),
        name="vehicle-maintenance-start",
    ),
    path(
        "vehicle-maintenance/<uuid:pk>:complete",
        VehicleMaintenanceViewSet.as_view({"post": "complete"}),
        name="vehicle-maintenance-complete",
    ),
    path(
        "vehicle-maintenance/<uuid:pk>:cancel",
        VehicleMaintenanceViewSet.as_view({"post": "cancel"}),
        name="vehicle-maintenance-cancel",
    ),
    path(
        "vehicle-maintenance/<uuid:pk>:correct-odometer",
        VehicleMaintenanceViewSet.as_view({"post": "correct_odometer"}),
        name="vehicle-maintenance-correct-odometer",
    ),
    *router.urls,
]
