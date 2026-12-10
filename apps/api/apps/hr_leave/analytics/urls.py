from django.urls import path

from apps.hr_leave.analytics.viewset import HrAnomaliesView

urlpatterns = [
    path("hr-anomalies", HrAnomaliesView.as_view(), name="hr-anomalies"),
]
