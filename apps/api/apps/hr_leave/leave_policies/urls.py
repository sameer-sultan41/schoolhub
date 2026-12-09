"""Routes for `/leave-policies` (module doc §16)."""

from rest_framework.routers import SimpleRouter

from apps.hr_leave.leave_policies.viewset import LeavePolicyViewSet

router = SimpleRouter(trailing_slash=False)
router.register("leave-policies", LeavePolicyViewSet, basename="leave-policies")

urlpatterns = router.urls
