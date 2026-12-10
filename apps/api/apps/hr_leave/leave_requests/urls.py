"""Routes for `/staff-leave-requests` (module doc §16, decision 13)."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.hr_leave.leave_requests.viewset import StaffLeaveRequestViewSet

router = SimpleRouter(trailing_slash=False)
router.register("staff-leave-requests", StaffLeaveRequestViewSet, basename="staff-leave-requests")

ROUTE = "staff-leave-requests"
DETAIL_ACTIONS = {
    "approve": "approve",
    "reject": "reject",
    "cancel": "cancel",
    "reassign": "reassign",
    "decide-as-admin": "decide_as_admin",
    "revoke": "revoke",
}

# Before the router, whose detail pattern would take `<uuid>:approve` for a primary key.
urlpatterns = [
    path(
        f"{ROUTE}:bulk-approve",
        StaffLeaveRequestViewSet.as_view({"post": "bulk_approve"}),
        name="staff-leave-requests-bulk-approve",
    ),
    *(
        path(
            f"{ROUTE}/<uuid:pk>:{suffix}",
            StaffLeaveRequestViewSet.as_view({"post": action}),
            name=f"staff-leave-requests-{suffix}",
        )
        for suffix, action in DETAIL_ACTIONS.items()
    ),
    path(
        f"{ROUTE}/<uuid:pk>/approvals",
        # A short, whole list: no paging and no list filters (DRF's per-action initkwargs).
        StaffLeaveRequestViewSet.as_view(
            {"get": "approvals"}, pagination_class=None, filter_backends=[]
        ),
        name="staff-leave-requests-approvals",
    ),
    path(
        f"{ROUTE}/<uuid:pk>/attachment:download",
        StaffLeaveRequestViewSet.as_view({"get": "download_attachment"}),
        name="staff-leave-requests-attachment-download",
    ),
    *router.urls,
]
