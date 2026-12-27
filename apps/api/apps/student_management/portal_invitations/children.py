"""The children shown beside each guardian on the review list."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from django.db.models import QuerySet

from apps.student_management.guardians.services import GUARDIAN_SCOPE
from apps.student_management.models import (
    EnrollmentStatus,
    Guardian,
    Student,
    StudentEnrollment,
)
from apps.student_management.portal_invitations.review import opened_child_ids, review_version
from apps.student_management.services import STUDENT_SCOPE
from core.rbac.permissions import scope_queryset

INVITE_KEY = "students.portal-account.invite"
GUARDIAN_VIEW_KEY = "students.guardian.view"


@dataclass(frozen=True)
class Child:
    id: uuid.UUID
    name: str
    class_name: str | None
    section_name: str | None


def reachable_students(user: Any) -> QuerySet[Student]:
    """Students within the record scope of both keys the review list needs."""
    students = Student.objects.alive()
    for permission in (GUARDIAN_VIEW_KEY, INVITE_KEY):
        students = scope_queryset(students, user, permission=permission, **STUDENT_SCOPE)
    return students


def reachable_guardians(user: Any) -> QuerySet[Guardian]:
    """Guardians the review list shows `user`. The campus scope joins children, so the ids are
    matched rather than the joined rows, which would repeat and cannot be locked."""
    scoped = Guardian.objects.alive()
    for permission in (GUARDIAN_VIEW_KEY, INVITE_KEY):
        scoped = scope_queryset(scoped, user, permission=permission, **GUARDIAN_SCOPE)
    return Guardian.objects.filter(pk__in=scoped.order_by().values("pk"))


def attach_children(guardians: Sequence[Guardian], *, reachable: QuerySet[Student]) -> None:
    """Set `children`, `has_other_children` and `version` on one page of guardians.

    A child outside `reachable` is reported only as existing, since the invitation opens
    that record too.
    """
    opened = opened_child_ids([guardian.pk for guardian in guardians])
    student_ids = {student_id for ids in opened.values() for student_id in ids}
    placed = {
        enrollment.student_id: enrollment
        for enrollment in StudentEnrollment.objects.alive()
        .filter(student_id__in=student_ids, status=EnrollmentStatus.ACTIVE)
        .select_related("school_class", "section")
        # The last one wins, so the newest: the enrollment `with_active_class` reads.
        .order_by("enrollment_date", "-pk")
    }
    shown: dict[uuid.UUID, Child] = {}
    for student in reachable.filter(pk__in=student_ids):
        enrollment = placed.get(student.pk)
        shown[student.pk] = Child(
            id=student.pk,
            name=student.full_name,
            class_name=enrollment.school_class.name if enrollment else None,
            section_name=enrollment.section.name if enrollment else None,
        )
    for guardian in guardians:
        ids = opened.get(guardian.pk, [])
        row: Any = guardian
        row.children = sorted(
            (shown[pk] for pk in ids if pk in shown), key=lambda child: (child.name, str(child.id))
        )
        row.has_other_children = any(pk not in shown for pk in ids)
        row.version = review_version(guardian, child_ids=ids)
