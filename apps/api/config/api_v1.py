"""Version 1 route table.

One include per module app. Adding a module means adding one line here and one
entry to MODULE_APPS in settings — nothing else in config/ changes.
"""

from django.urls import include, path

urlpatterns = [
    path("", include("core.rbac.urls")),
    path("", include("core.files.urls")),
    path("", include("core.jobs.urls")),
    path("", include("core.notifications.urls")),
    path("", include("core.ai.urls")),
    path("", include("apps.school_organization.urls")),
    # Before students: that router's `students/{pk}` also matches `students/{id}:invoice-charges`.
    path("", include("apps.fees_finance.urls")),
    # Before students: that router's `students/{pk}` also matches `students/{id}:assign-transport`.
    path("", include("apps.transport.urls")),
    path("", include("apps.student_management.urls")),
    path("", include("apps.staff_management.urls")),
    path("", include("apps.academics.urls")),
    path("", include("apps.timetable.urls")),
    path("", include("apps.attendance.urls")),
    path("", include("apps.hr_leave.urls")),
    path("", include("apps.examinations.urls")),
    path("", include("apps.communication.urls")),
    path("", include("apps.parent_portal.urls")),
    path("", include("apps.website_cms.urls")),
    path("", include("apps.certificates_documents.urls")),
    path("", include("apps.admissions.urls")),
    path("", include("apps.library.urls")),
    path("", include("apps.inventory_assets.urls")),
    path("", include("apps.reporting_analytics.urls")),
    path("", include("apps.transport.urls")),
    # platform_admin's tenant-facing routes: onboarding, the school's subscription, the
    # impersonation handoff.
    path("", include("apps.platform_admin.tenant_urls")),
    # The platform console: platform users only (ADR-0036).
    path("platform/", include("apps.platform_admin.urls")),
]
