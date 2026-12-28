"""Filters of the guardian review list."""

from __future__ import annotations

import uuid

import django_filters
from django.db.models import Exists, OuterRef, QuerySet

from apps.student_management.models import (
    EnrollmentStatus,
    Guardian,
    Student,
    StudentEnrollment,
    StudentGuardian,
)
from apps.student_management.portal_invitations.children import reachable_students
from apps.student_management.portal_invitations.review import InviteProblem, InviteState


class GuardianPlacementFilterSet(django_filters.FilterSet):
    """Where a child is. The summary uses these alone, so it counts every state."""

    # Applied together in `filter_queryset`, so that one child satisfies all of them.
    campus_id = django_filters.UUIDFilter(method="noop")
    class_id = django_filters.UUIDFilter(method="noop")
    section_id = django_filters.UUIDFilter(method="noop")

    class Meta:
        model = Guardian
        fields = ["campus_id", "class_id", "section_id"]

    def noop(self, queryset: QuerySet, name: str, value: uuid.UUID) -> QuerySet:
        return queryset

    def filter_queryset(self, queryset: QuerySet) -> QuerySet:
        queryset = super().filter_queryset(queryset)
        cleaned = self.form.cleaned_data
        students = Student.objects.alive()
        if campus_id := cleaned.get("campus_id"):
            students = students.filter(campus_id=campus_id)
        placement = {
            field: cleaned[name]
            for name, field in (("class_id", "school_class_id"), ("section_id", "section_id"))
            if cleaned.get(name)
        }
        if placement:
            students = students.filter(
                Exists(
                    StudentEnrollment.objects.alive().filter(
                        student_id=OuterRef("pk"), status=EnrollmentStatus.ACTIVE, **placement
                    )
                )
            )
        if not campus_id and not placement:
            return queryset
        # Only children the caller can reach: a match on another would reveal their class.
        students = students.filter(pk__in=reachable_students(self.request.user).values("pk"))
        links = StudentGuardian.objects.alive().filter(
            guardian_id=OuterRef("pk"), student_id__in=students.values("pk")
        )
        return queryset.filter(Exists(links))


class GuardianInvitationFilterSet(GuardianPlacementFilterSet):
    state = django_filters.ChoiceFilter(field_name="invite_state", choices=InviteState.choices)
    problem = django_filters.ChoiceFilter(
        field_name="invite_problem", choices=InviteProblem.choices
    )

    class Meta(GuardianPlacementFilterSet.Meta):
        fields = ["state", "problem", *GuardianPlacementFilterSet.Meta.fields]
