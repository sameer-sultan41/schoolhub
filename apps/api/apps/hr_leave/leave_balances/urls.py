"""Routes for `/leave-balances` (module doc §16)."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.hr_leave.leave_balances.viewset import LeaveBalanceViewSet

router = SimpleRouter(trailing_slash=False)
router.register("leave-balances", LeaveBalanceViewSet, basename="leave-balances")

# Before the router, whose detail pattern would take `<uuid>:adjust` for a primary key.
urlpatterns = [
    path(
        "leave-balances:year-close",
        LeaveBalanceViewSet.as_view({"post": "year_close"}),
        name="leave-balances-year-close",
    ),
    path(
        "leave-balances/<uuid:pk>:adjust",
        LeaveBalanceViewSet.as_view({"post": "adjust"}),
        name="leave-balances-adjust",
    ),
    path(
        "leave-balances/<uuid:pk>/adjustments",
        LeaveBalanceViewSet.as_view({"get": "adjustments"}),
        name="leave-balances-adjustments",
    ),
    *router.urls,
]
