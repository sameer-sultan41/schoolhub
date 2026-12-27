"""Routes for `/dashboards/home`."""

from django.urls import path

from apps.reporting_analytics.dashboards.viewset import HomeTileListView, HomeTileValueView

urlpatterns = [
    path("dashboards/home", HomeTileListView.as_view(), name="dashboard-home"),
    path(
        "dashboards/home/tiles/<report_key:key>",
        HomeTileValueView.as_view(),
        name="dashboard-home-tile",
    ),
]
