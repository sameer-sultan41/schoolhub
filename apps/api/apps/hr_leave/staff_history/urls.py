"""Routes for `/staff/{id}/history` (module doc §16)."""

from django.urls import path

from apps.hr_leave.staff_history.view import StaffHistoryView

urlpatterns = [
    path("staff/<uuid:pk>/history", StaffHistoryView.as_view(), name="staff-history"),
]
