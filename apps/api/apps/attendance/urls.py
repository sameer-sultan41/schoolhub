"""Routes for the attendance module — attendance.md §16.

Explicit ``path()`` entries come before ``*router.urls`` so a colon-action is not
swallowed by the router's detail pattern (``attendance-corrections/<pk>`` matches
``<uuid>:approve`` quite happily otherwise), matching every other module.

``student-attendance:bulk-mark`` is a colon-action on the *collection*, not on a
detail route: a register is submitted for a section and a date, not for one row.
It is declared before the router registers ``student-attendance`` so the literal
path wins over the list route.
"""

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.attendance.views import (
    AttendanceCorrectionViewSet,
    AttendanceImportViewSet,
    AttendanceReportDownloadViewSet,
    AttendanceReportView,
    AttendanceSettingsView,
    LateRegisterViewSet,
    LeaveRequestViewSet,
    StaffAttendanceViewSet,
    StudentAttendanceViewSet,
)

router = SimpleRouter(trailing_slash=False)
router.register("student-attendance", StudentAttendanceViewSet, basename="student-attendance")
router.register(
    "attendance-corrections", AttendanceCorrectionViewSet, basename="attendance-corrections"
)
router.register("late-registers", LateRegisterViewSet, basename="late-registers")
router.register("leave-requests", LeaveRequestViewSet, basename="leave-requests")
router.register("staff-attendance", StaffAttendanceViewSet, basename="staff-attendance")

urlpatterns = [
    path("attendance-settings", AttendanceSettingsView.as_view(), name="attendance-settings"),
    path(
        "student-attendance-imports",
        AttendanceImportViewSet.as_view({"post": "create"}),
        name="student-attendance-imports",
    ),
    path(
        "reports/attendance-summary",
        AttendanceReportView.as_view(),
        name="attendance-report-summary",
    ),
    path(
        "attendance-report-exports/<uuid:pk>:download",
        AttendanceReportDownloadViewSet.as_view({"post": "download"}),
        name="attendance-report-exports-download",
    ),
    path(
        "student-attendance:bulk-mark",
        # A plain array of rows: without these the viewset's cursor pagination would
        # make drf-spectacular document the response as a page.
        StudentAttendanceViewSet.as_view(
            {"post": "bulk_mark"}, pagination_class=None, filter_backends=[]
        ),
        name="student-attendance-bulk-mark",
    ),
    # Before the router's `student-attendance/<pk>` detail route, or "register"
    # and "my-registers" would be parsed as primary keys. Unpaginated by design.
    path(
        "student-attendance/register",
        StudentAttendanceViewSet.as_view(
            {"get": "register"}, pagination_class=None, filter_backends=[]
        ),
        name="student-attendance-register",
    ),
    path(
        "student-attendance/my-registers",
        StudentAttendanceViewSet.as_view(
            {"get": "my_registers"}, pagination_class=None, filter_backends=[]
        ),
        name="student-attendance-my-registers",
    ),
    # Before the router's `staff-attendance/<pk>` detail route, for the same reason.
    path(
        "staff-attendance/register",
        StaffAttendanceViewSet.as_view(
            {"get": "register"}, pagination_class=None, filter_backends=[]
        ),
        name="staff-attendance-register",
    ),
    path(
        "attendance-corrections/<uuid:pk>:approve",
        AttendanceCorrectionViewSet.as_view({"post": "approve"}),
        name="attendance-corrections-approve",
    ),
    path(
        "attendance-corrections/<uuid:pk>:reject",
        AttendanceCorrectionViewSet.as_view({"post": "reject"}),
        name="attendance-corrections-reject",
    ),
    path(
        "late-registers/<uuid:pk>:approve",
        LateRegisterViewSet.as_view({"post": "approve"}),
        name="late-registers-approve",
    ),
    path(
        "late-registers/<uuid:pk>:reject",
        LateRegisterViewSet.as_view({"post": "reject"}),
        name="late-registers-reject",
    ),
    path(
        "late-registers/<uuid:pk>:cancel",
        LateRegisterViewSet.as_view({"post": "cancel"}),
        name="late-registers-cancel",
    ),
    path(
        "leave-requests/<uuid:pk>:approve",
        LeaveRequestViewSet.as_view({"post": "approve"}),
        name="leave-requests-approve",
    ),
    path(
        "leave-requests/<uuid:pk>:reject",
        LeaveRequestViewSet.as_view({"post": "reject"}),
        name="leave-requests-reject",
    ),
    path(
        "staff-attendance/<uuid:pk>:check-out",
        StaffAttendanceViewSet.as_view({"post": "check_out"}),
        name="staff-attendance-check-out",
    ),
    path(
        "leave-requests/<uuid:pk>:cancel",
        LeaveRequestViewSet.as_view({"post": "cancel"}),
        name="leave-requests-cancel",
    ),
    path(
        "leave-requests/<uuid:pk>/attachment:download",
        LeaveRequestViewSet.as_view({"post": "download_attachment"}),
        name="leave-requests-attachment-download",
    ),
    *router.urls,
]
