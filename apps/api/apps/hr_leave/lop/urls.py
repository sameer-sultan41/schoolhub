"""Routes for `/lop-summary` (module doc §16)."""

from django.urls import path

from apps.hr_leave.lop.view import LopSummaryView

urlpatterns = [
    path("lop-summary", LopSummaryView.as_view(), name="lop-summary"),
]
