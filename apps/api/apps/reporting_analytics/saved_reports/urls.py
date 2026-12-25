"""Routes for `/saved-reports`. The actions come before the router's detail pattern."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.reporting_analytics.saved_reports.viewset import SavedReportViewSet

router = SimpleRouter(trailing_slash=False)
router.register("saved-reports", SavedReportViewSet, basename="saved-reports")

urlpatterns = [
    path(
        "saved-reports/role-options",
        SavedReportViewSet.as_view(
            {"get": "role_options"}, pagination_class=None, filter_backends=[]
        ),
        name="saved-reports-role-options",
    ),
    path(
        "saved-reports/<uuid:pk>:copy",
        SavedReportViewSet.as_view({"post": "copy"}),
        name="saved-reports-copy",
    ),
    path(
        "saved-reports/<uuid:pk>:run",
        SavedReportViewSet.as_view({"post": "run"}),
        name="saved-reports-run",
    ),
    *router.urls,
]
