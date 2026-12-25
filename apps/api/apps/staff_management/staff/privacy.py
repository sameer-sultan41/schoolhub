"""Who sees a staff member's personal fields (ADR-0061, module doc §4).

`staff.staff.view` is every staff member's key, so it opens the directory, not the HR file: a
field below is shown to the person themself and to whoever manages staff records for that row.
"""

from __future__ import annotations

from django.db.models import BooleanField, Case, Exists, OuterRef, QuerySet, Value, When

from apps.staff_management.models import Staff
from apps.staff_management.services import STAFF_SCOPE
from core.rbac.permissions import AnyOf, RbacUser, holds_key_for, scope_queryset

SENSITIVE_FIELDS = ("national_id", "date_of_birth", "address", "exit_reason")

#: Set in a serializer's context for an audit payload, which records what was really stored.
SHOW_SENSITIVE_FIELDS = "show_sensitive_fields"

#: The annotation a list carries, so the answer costs no query per row.
VISIBLE = "sensitive_fields_visible"


def with_sensitive_visibility(queryset: QuerySet[Staff], user: RbacUser) -> QuerySet[Staff]:
    """Each row with whether ``user`` may see its `SENSITIVE_FIELDS`."""
    managed = scope_queryset(
        Staff.objects.alive(),
        user,
        permission=AnyOf("staff.staff.create", "staff.staff.update", "staff.staff.delete"),
        **STAFF_SCOPE,
    )
    return queryset.annotate(
        **{
            VISIBLE: Case(
                When(user_id=user.pk if user else None, then=Value(True)),
                When(Exists(managed.filter(pk=OuterRef("pk"))), then=Value(True)),
                default=Value(False),
                output_field=BooleanField(),
            )
        }
    )


def sees_sensitive_fields(user: RbacUser, staff: Staff) -> bool:
    """The same answer for one row, read from its annotation when it has one."""
    annotated: bool | None = getattr(staff, VISIBLE, None)
    if annotated is not None:
        return annotated
    if user is None or not user.is_authenticated:
        return False
    if staff.user_id == user.pk:
        return True
    return holds_key_for(
        user,
        AnyOf("staff.staff.create", "staff.staff.update", "staff.staff.delete"),
        staff,
        **STAFF_SCOPE,
    )
