from rest_framework.routers import SimpleRouter

from apps.transport.drivers.viewset import DriverViewSet

router = SimpleRouter(trailing_slash=False)
router.register("drivers", DriverViewSet, basename="drivers")

urlpatterns = [*router.urls]
