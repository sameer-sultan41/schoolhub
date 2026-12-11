"""Routes for `/leave-policies` (module doc §16)."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.hr_leave.leave_policies.viewset import LeavePolicyViewSet

router = SimpleRouter(trailing_slash=False)
router.register("leave-policies", LeavePolicyViewSet, basename="leave-policies")

# Before the router, whose detail pattern would read `approver-roles` as a primary key.
urlpatterns = [
    path(
        "leave-policies/approver-roles",
        LeavePolicyViewSet.as_view({"get": "approver_roles"}),
        name="leave-policies-approver-roles",
    ),
    *router.urls,
]
