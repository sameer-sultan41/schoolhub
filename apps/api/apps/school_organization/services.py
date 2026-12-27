"""Shared surface for school-organization: cross-app and cross-package logic.

This file is not a leftover — it is a deliberate part of the layout. Unlike
communication's fully-split `services.py` (which had no consumers outside
that app), several functions here are imported directly by other apps:

- `assert_session_writable` — `apps/attendance/services.py`,
  `apps/academics/services.py`, `apps/student_management/services.py`,
  `apps/timetable/services.py`
- `map_subject_to_class` — `apps/academics/curriculum/viewset.py`
- `assert_class_subject_mapping_valid` — `map_subject_to_class` and the curriculum PATCH path
  in `apps/academics/curriculum/viewset.py`
- `assert_section_capacity` (and its helpers `section_seats_remaining`,
  `assert_capacity_not_below_occupancy`, kept alongside it rather than split
  across files for the same capacity concern) — `apps/student_management/
  services.py`
- `SECTION_SCOPE` — `SectionViewSet`'s record-scope settings, read by
  `apps/student_management/views.py` for a check on a section row (ADR-0013
  keeps another app out of `sections/viewset.py`)
- `lock_settings_row` — re-exported (the `as` alias marks it explicit) from `tenant_settings.py` for
  `apps/attendance/services.py`, which merges its keys into the same
  `tenant_settings.academic` under the same row lock, and for
  `apps/platform_admin/onboarding/services.py`, which merges `tenant_settings.onboarding`,
  `apps/library/settings/services.py`, which merges `tenant_settings.library`, and
  `apps/inventory_assets/settings/services.py`, which merges `tenant_settings.inventory`
- `term_coverage_errors` — re-exported from `academic_sessions/services/validate.py`, where it
  sits beside the activation check that calls it, for
  `apps/platform_admin/onboarding/services.py`: the wizard's session step uses the activation
  check's term rule on its own, through this entry point (ADR-0013) rather than the package
- `term_on`, `last_term_before`, `session_on` — `apps/reporting_analytics/catalog/periods.py`,
  which turns "this term" and "last term" into dates

Moving them into a resource package would mean editing import lines in
other apps for a purely internal reorganization — a bigger, riskier blast
radius than this module's own size justifies. `_live_dependents` stays here
too, alongside `assert_deletable`, for a narrower reason: `apps/academics/
tests/test_api.py` patches it by name via
`mock.patch.object(school_services, "_live_dependents", ...)`, which pins it
to this exact module.

`is_valid_timezone` and `resolve_tenant_staff_id` stay here because they are
shared by several sibling packages inside this app (timezone validation by
`campuses/` and `school_settings/`; staff-id resolution by `campuses/`,
`departments/`, `sections/` and `houses/`) with no single package that owns
them.

This is this file's final shape: every ViewSet/APIView that used to live in
the flat `views.py` (`campuses`, `departments`, `academic_sessions`, `terms`,
`classes`, `sections`, `subjects`, `houses`, `school_settings`,
`holiday_calendar`) now has its own package, and `views.py` itself holds only
`BlockingDestroyMixin` — see that file's own docstring. The finished layout
and the reasoning behind it are documented in
`docs/03-modules/school-organization.md` §20, following the precedent
`communication.md` §20 sets for the same layout (adopted independently on
`apps/communication`, in parallel with this module).
"""

from __future__ import annotations

import datetime
import functools
import uuid
import zoneinfo
from collections.abc import Iterable

from django.db.models import QuerySet

# A redundant alias marks the re-export as deliberate (see the docstring above).
from apps.school_organization.academic_sessions.services.validate import (
    term_coverage_errors as term_coverage_errors,
)
from apps.school_organization.models import (
    AcademicSession,
    Campus,
    Class,
    ClassSubject,
    Section,
    SessionStatus,
    Subject,
    Term,
)
from apps.school_organization.tenant_settings import lock_settings_row as lock_settings_row
from core.api.exceptions import Conflict, DomainRuleViolation
from core.rbac.permissions import ScopeKwargs
from core.tenancy.context import tenant_atomic

# Sessions in these states reject every write from transactional modules (§11).
# Shared with `academic_sessions/services/activate.py`, which checks the same
# states when activating a session — not private, since it is read from
# outside this module. `close.py` checks `status != ACTIVE` directly instead,
# since closing only ever applies to an active session.
LOCKED_SESSION_STATES = frozenset({SessionStatus.CLOSED, SessionStatus.ARCHIVED})

# `SectionViewSet`'s record-scope settings, declared once: the viewset sets its
# `scope_*` attributes from these, and a check on a section row in another app
# passes them to `holds_key_for`.
SECTION_SCOPE: ScopeKwargs = {
    "own_field": None,
    "campus_field": "campus_id",
    "campus_allows_null": False,
}


@functools.cache
def _iana_timezones() -> frozenset[str]:
    """Cached: available_timezones() walks the tzdata tree on every call."""
    return frozenset(zoneinfo.available_timezones())


def is_valid_timezone(name: str) -> bool:
    """True when ``name`` is an IANA identifier. No country is assumed (§11)."""
    return name in _iana_timezones()


def campuses_by_code(codes: Iterable[str], *, tenant_id: uuid.UUID) -> dict[str, Campus]:
    """The live campuses with these codes, keyed by code, in one query.

    For bulk importers, which resolve a file's campuses once rather than per row. A
    code with no live campus is simply absent from the result.
    """
    with tenant_atomic(tenant_id):
        return {
            campus.code: campus for campus in Campus.objects.alive().filter(code__in=set(codes))
        }


def term_on(day: datetime.date, *, tenant_id: uuid.UUID) -> Term | None:
    """The live term ``day`` falls in; None in a break between terms."""
    return _live_terms(tenant_id).filter(start_date__lte=day, end_date__gte=day).first()


def last_term_before(day: datetime.date, *, tenant_id: uuid.UUID) -> Term | None:
    """The live term that ended most recently before ``day``, in any session."""
    return _live_terms(tenant_id).filter(end_date__lt=day).order_by("-end_date", "pk").first()


def term_ends_from(day: datetime.date, *, tenant_id: uuid.UUID) -> list[datetime.date]:
    """The last days of the live terms that end on ``day`` or later, each once, in order."""
    ends = _live_terms(tenant_id).filter(end_date__gte=day).order_by("end_date")
    return list(ends.values_list("end_date", flat=True).distinct())


def _live_terms(tenant_id: uuid.UUID) -> QuerySet[Term]:
    return Term.objects.alive().filter(tenant_id=tenant_id, academic_session__deleted_at=None)


def session_on(day: datetime.date, *, tenant_id: uuid.UUID) -> AcademicSession | None:
    """The live session ``day`` falls in."""
    return (
        AcademicSession.objects.alive()
        .filter(tenant_id=tenant_id, start_date__lte=day, end_date__gte=day)
        .first()
    )


def assert_session_writable(session: AcademicSession) -> None:
    """Guard for any write scoped to a session. Closed/archived sessions are read-only."""
    if session.status in LOCKED_SESSION_STATES:
        raise DomainRuleViolation(
            f"Academic session '{session.name}' is {session.status} and cannot be modified."
        )


def section_seats_remaining(section: Section, *, occupied: int) -> int | None:
    """Free seats, or None when the section is uncapped.

    ``occupied`` is passed in rather than counted here because student_enrollments
    is owned by the student-management module; this module must not reach into it.
    """
    if section.capacity is None:
        return None
    return section.capacity - occupied


def assert_section_capacity(section: Section, *, occupied: int, incoming: int = 1) -> None:
    """Reject an enrollment that would push a section past its capacity (§6, §11)."""
    remaining = section_seats_remaining(section, occupied=occupied)
    if remaining is not None and incoming > remaining:
        raise DomainRuleViolation(
            f"Section '{section.name}' has {max(remaining, 0)} seat(s) left; {incoming} requested."
        )


def assert_capacity_not_below_occupancy(section: Section, *, occupied: int) -> None:
    """A capacity cut may not strand students who are already enrolled."""
    if section.capacity is not None and section.capacity < occupied:
        raise DomainRuleViolation(
            f"Capacity {section.capacity} is below the {occupied} student(s) already enrolled."
        )


def can_map_to_curriculum(*, school_class: Class, subject: Subject) -> bool:
    """§11: a curriculum row needs an active class and an active subject.

    The one place the rule lives, so the raising check below and the clone's skip agree.
    """
    return school_class.is_active and subject.is_active


def assert_class_subject_mapping_valid(
    *,
    session: AcademicSession,
    school_class: Class,
    subject: Subject,
    campus: Campus | None,
    exclude_pk: uuid.UUID | None = None,
) -> None:
    """§11 identity rules for a curriculum row, shared by create and PATCH.

    Errors are keyed by field so a form can place them. `exclude_pk` lets a PATCH
    check for a duplicate without colliding with the row being edited.
    """
    assert_session_writable(session)
    if not can_map_to_curriculum(school_class=school_class, subject=subject):
        if not school_class.is_active:
            raise DomainRuleViolation({"class_id": f"Class '{school_class.name}' is inactive."})
        raise DomainRuleViolation({"subject_id": f"Subject '{subject.name}' is inactive."})
    duplicate = ClassSubject.objects.alive().filter(
        academic_session=session, school_class=school_class, subject=subject, campus=campus
    )
    if exclude_pk is not None:
        duplicate = duplicate.exclude(pk=exclude_pk)
    if duplicate.exists():
        raise Conflict(
            f"'{subject.name}' is already mapped to '{school_class.name}' for this session."
        )


def map_subject_to_class(
    *,
    session: AcademicSession,
    school_class: Class,
    subject: Subject,
    campus: Campus | None = None,
    is_elective: bool = False,
    elective_group: str | None = None,
    weekly_periods: int = 1,
    syllabus_file_id: uuid.UUID | None = None,
    term_plans: list | None = None,
    notes: str | None = None,
    actor_id: uuid.UUID,
    tenant_id: uuid.UUID,
) -> ClassSubject:
    """Add a subject to a class's curriculum for one session (§5.6)."""
    assert_class_subject_mapping_valid(
        session=session, school_class=school_class, subject=subject, campus=campus
    )
    if weekly_periods < 1:
        raise DomainRuleViolation("weekly_periods must be at least 1.")
    if is_elective and not elective_group:
        raise DomainRuleViolation("elective_group is required for an elective mapping.")

    return ClassSubject.objects.create(
        tenant_id=tenant_id,
        academic_session=session,
        school_class=school_class,
        subject=subject,
        campus=campus,
        is_elective=is_elective,
        elective_group=elective_group,
        weekly_periods=weekly_periods,
        syllabus_file_id=syllabus_file_id,
        term_plans=term_plans,
        notes=notes,
        created_by=actor_id,
        updated_by=actor_id,
    )


def _live_dependents(instance) -> list[str]:
    """Names of relations that still hold non-deleted rows pointing at ``instance``."""
    blocking: list[str] = []
    for relation in instance._meta.related_objects:
        related_model = relation.related_model
        manager = getattr(related_model, "objects", None)
        if manager is None:
            continue
        rows: QuerySet = manager.filter(**{relation.field.name: instance})
        if "deleted_at" in {field.name for field in related_model._meta.fields}:
            rows = rows.filter(deleted_at__isnull=True)
        if rows.exists():
            # str(): verbose_name_plural is a lazy proxy, which str.join rejects.
            blocking.append(str(related_model._meta.verbose_name_plural))
    return blocking


def assert_deletable(instance) -> None:
    """Block deletion while dependents exist — deactivate instead (§6, §11).

    Checked in Python as well as by the PROTECT foreign keys so the caller gets a
    422 naming the blocking relations rather than a bare integrity error.
    """
    blocking = _live_dependents(instance)
    if blocking:
        raise DomainRuleViolation(
            "Cannot delete while dependent records exist ("
            + ", ".join(sorted(blocking))
            + "). Deactivate it instead."
        )


def resolve_tenant_staff_id(
    *, staff_id: uuid.UUID | None, tenant_id: uuid.UUID
) -> uuid.UUID | None:
    """Tenant-checked resolution of `head_staff_id`/`class_teacher_staff_id`/

    `house_master_staff_id` — those columns are plain UUIDs (not ForeignKeys),
    for the same cross-tenant-leak reason `staff.user_id` is (see
    staff_management/models.py's docstring): a naive `PrimaryKeyRelatedField`
    would happily resolve another tenant's staff id.

    Delegates to `staff_management.services.resolve_tenant_staff_id`, imported
    lazily: this points school-organization at staff-management, which inverts
    the direction docs/03-modules declares (staff-management depends on
    school-organization, not the reverse) — the lazy import keeps that
    inversion from becoming a hard import-time coupling between the two apps.
    Degrades to a plain validation error, never an import error, if
    staff-management is ever absent from INSTALLED_APPS.
    """
    if staff_id is None:
        return None
    try:
        from apps.staff_management.services import (
            resolve_tenant_staff_id as _resolve,
        )
    except ImportError as exc:  # pragma: no cover - defensive, see docstring
        raise DomainRuleViolation({"non_field": "Staff references are unavailable."}) from exc
    return _resolve(staff_id=staff_id, tenant_id=tenant_id)
