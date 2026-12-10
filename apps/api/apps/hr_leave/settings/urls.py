from django.urls import path

from apps.hr_leave.settings.viewset import HrSettingsView

urlpatterns = [
    path("hr-settings", HrSettingsView.as_view(), name="hr-settings"),
]
