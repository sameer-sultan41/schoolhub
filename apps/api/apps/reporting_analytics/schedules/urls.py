"""Routes for `/report-schedules`. Named routes come before the router's detail pattern."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.reporting_analytics.schedules.viewset import ReportScheduleViewSet

router = SimpleRouter(trailing_slash=False)
router.register("report-schedules", ReportScheduleViewSet, basename="report-schedules")

urlpatterns = [
    path(
        "report-schedules/recipient-options",
        ReportScheduleViewSet.as_view(
            {"get": "recipient_options"}, pagination_class=None, filter_backends=[]
        ),
        name="report-schedules-recipient-options",
    ),
    path(
        "report-schedules/<uuid:pk>/runs",
        ReportScheduleViewSet.as_view({"get": "runs"}, filter_backends=[]),
        name="report-schedules-runs",
    ),
    path(
        "report-schedules/<uuid:pk>:pause",
        ReportScheduleViewSet.as_view({"post": "pause"}),
        name="report-schedules-pause",
    ),
    path(
        "report-schedules/<uuid:pk>:resume",
        ReportScheduleViewSet.as_view({"post": "resume"}),
        name="report-schedules-resume",
    ),
    *router.urls,
]
