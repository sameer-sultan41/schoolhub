"""Routes for the hr_leave module (module doc §16).

Pure aggregator: every resource declares its own routes in its own package's ``urls.py``,
this file just includes them.
"""

from django.urls import include, path

urlpatterns = [
    path("", include("apps.hr_leave.settings.urls")),
    path("", include("apps.hr_leave.leave_types.urls")),
    path("", include("apps.hr_leave.leave_policies.urls")),
    path("", include("apps.hr_leave.leave_balances.urls")),
    path("", include("apps.hr_leave.leave_requests.urls")),
    path("", include("apps.hr_leave.analytics.urls")),
    path("", include("apps.hr_leave.lop.urls")),
    path("", include("apps.hr_leave.staff_history.urls")),
    path("", include("apps.hr_leave.reports.urls")),
]
