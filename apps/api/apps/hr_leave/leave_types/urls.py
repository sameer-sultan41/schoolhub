"""Routes for `/leave-types` (module doc §16)."""

from rest_framework.routers import SimpleRouter

from apps.hr_leave.leave_types.viewset import LeaveTypeViewSet

router = SimpleRouter(trailing_slash=False)
router.register("leave-types", LeaveTypeViewSet, basename="leave-types")

urlpatterns = router.urls
