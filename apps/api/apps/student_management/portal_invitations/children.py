"""The children shown beside each guardian on the review list."""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Any

from django.db.models import QuerySet

from apps.student_management.guardians.services import GUARDIAN_SCOPE
from apps.student_management.models import (
    EnrollmentStatus,
    Guardian,
    Student,
    StudentEnrollment,
    StudentGuardian,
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
    has_portal_access: bool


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


def with_other_children(
    opened: Mapping[uuid.UUID, Sequence[uuid.UUID]], *, reachable: QuerySet[Student]
) -> set[uuid.UUID]:
    """The guardians whose account opens a child outside `reachable`."""
    student_ids = {student_id for ids in opened.values() for student_id in ids}
    seen = set(reachable.filter(pk__in=student_ids).values_list("pk", flat=True))
    return {guardian_id for guardian_id, ids in opened.items() if not seen.issuperset(ids)}


def attach_children(guardians: Sequence[Guardian], *, reachable: QuerySet[Student]) -> None:
    """Set `children`, `has_other_children` and `version` on one page of guardians.

    A child outside `reachable` is reported only as existing, when the invitation opens that
    record too. A child with portal access off is shown, so that staff can turn it on.
    """
    opened = opened_child_ids([guardian.pk for guardian in guardians])
    closed: dict[uuid.UUID, list[uuid.UUID]] = defaultdict(list)
    for guardian_id, student_id in (
        StudentGuardian.objects.alive()
        .filter(guardian_id__in=[guardian.pk for guardian in guardians], has_portal_access=False)
        .values_list("guardian_id", "student_id")
    ):
        closed[guardian_id].append(student_id)
    student_ids = {
        student_id for links in (opened, closed) for ids in links.values() for student_id in ids
    }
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
            has_portal_access=True,
        )
    for guardian in guardians:
        ids = opened.get(guardian.pk, [])
        row: Any = guardian
        children = [shown[pk] for pk in ids if pk in shown]
        children += [
            replace(shown[pk], has_portal_access=False)
            for pk in closed.get(guardian.pk, [])
            if pk in shown
        ]
        row.children = sorted(children, key=lambda child: (child.name, str(child.id)))
        row.has_other_children = any(pk not in shown for pk in ids)
        row.version = review_version(guardian, child_ids=ids)
