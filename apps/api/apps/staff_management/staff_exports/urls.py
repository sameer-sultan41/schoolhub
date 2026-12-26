"""Routes for a finished staff export's file (module doc §16)."""

from django.urls import path

from apps.staff_management.staff_exports.viewset import StaffExportDownloadViewSet

urlpatterns = [
    path(
        "staff-exports/<uuid:pk>:download",
        StaffExportDownloadViewSet.as_view({"post": "download"}),
        name="staff-exports-download",
    ),
]
