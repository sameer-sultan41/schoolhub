"""The school's own structure as choices for report filters, in any module's report."""

from __future__ import annotations

from typing import Any

from django.db.models import QuerySet

from apps.school_organization.models import AcademicSession, Campus, Class, Section
from apps.school_organization.services import SECTION_SCOPE
from core.rbac.models import User
from core.rbac.permissions import RbacUser, scope_queryset
from core.reports import options


def _campuses(user: User, permission: str) -> QuerySet[Any]:
    rows = scope_queryset(Campus.objects.alive(), user, permission=permission, campus_field="id")
    return rows.order_by("name", "pk")


def _class_teacher_sections(rows: QuerySet[Any], user: RbacUser) -> QuerySet[Any]:
    # Lazy: staff-management depends on this app (see `services.resolve_tenant_staff_id`).
    from apps.staff_management.models import EmploymentStatus, Staff

    if user is None:
        return rows.none()
    staff = Staff.objects.alive().filter(user_id=user.pk, employment_status=EmploymentStatus.ACTIVE)
    return rows.filter(class_teacher_staff_id__in=staff.values("pk"))


def _class_teacher_classes(rows: QuerySet[Any], user: RbacUser) -> QuerySet[Any]:
    sections = _class_teacher_sections(Section.objects.alive(), user)
    return rows.filter(pk__in=sections.values("school_class_id"))


def _classes(user: User, permission: str) -> QuerySet[Any]:
    rows = scope_queryset(
        Class.objects.alive(),
        user,
        permission=permission,
        campus_field=None,
        assigned_filter=_class_teacher_classes,
    )
    return rows.order_by("level", "pk")


def _sessions(user: User, permission: str) -> QuerySet[Any]:
    rows = scope_queryset(
        AcademicSession.objects.alive(),
        user,
        permission=permission,
        campus_field=None,
        # A school year belongs to every teacher.
        assigned_filter=lambda rows, user: rows,
    )
    return rows.order_by("-start_date", "pk")


def _sections(user: User, permission: str) -> QuerySet[Any]:
    rows = scope_queryset(
        Section.objects.alive(),
        user,
        permission=permission,
        assigned_filter=_class_teacher_sections,
        **SECTION_SCOPE,
    )
    return rows.select_related("school_class", "campus").order_by(
        "school_class__level", "name", "campus__name", "pk"
    )


def _section_label(section: Section) -> str:
    return f"{section.school_class.name} {section.name} ({section.campus.name})"


options.register_queryset(
    "campus", _campuses, label=lambda row: row.name, search_fields=("name", "code")
)
options.register_queryset(
    "class", _classes, label=lambda row: row.name, search_fields=("name", "code")
)
options.register_queryset(
    "section",
    _sections,
    label=_section_label,
    search_fields=("school_class__name", "name", "campus__name"),
)
options.register_queryset("session", _sessions, label=lambda row: row.name, search_fields=("name",))
