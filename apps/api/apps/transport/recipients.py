"""Who hears about transport: families who can open the ride, and staff who can open the record."""

from __future__ import annotations

import uuid
from collections.abc import Collection

from apps.student_management.models import Student, StudentGuardian
from core.notifications.services import Recipient
from core.rbac.models import User
from core.rbac.permissions import holders_reaching_campus
from core.tenancy.context import require_current_tenant_id


def rider_recipients(*, student_ids: Collection[uuid.UUID]) -> dict[uuid.UUID, list[Recipient]]:
    """Per student, their own account and each guardian's who has portal access and receives
    communications for them. Active accounts only, each once. One query.
    """
    active_users = User.objects.filter(
        tenant_id=require_current_tenant_id(), is_active=True, deleted_at__isnull=True
    ).values("pk")
    own = (
        Student.objects.alive()
        .filter(pk__in=student_ids, user_id__in=active_users)
        .order_by()
        .values_list("pk", "user_id")
    )
    guardians = (
        StudentGuardian.objects.alive()
        .filter(
            student_id__in=student_ids,
            has_portal_access=True,
            receives_communications=True,
            guardian__deleted_at__isnull=True,
            guardian__user_id__in=active_users,
        )
        .order_by()
        .values_list("student_id", "guardian__user_id")
    )
    found: dict[uuid.UUID, list[Recipient]] = {student_id: [] for student_id in student_ids}
    # `union` brings the model's default ordering back, by columns that are not selected.
    for student_id, user_id in sorted(own.union(guardians).order_by()):
        found[student_id].append(Recipient(user_id=user_id))
    return found


def staff_recipients(
    *keys: str, campus_id: uuid.UUID | None, exclude: uuid.UUID | None = None
) -> list[Recipient]:
    """Staff who hold every one of ``keys`` over a record on ``campus_id``.

    A record shared by all campuses is for roles that cover the whole school.
    """
    tenant_id = require_current_tenant_id()
    reached = [
        set(holders_reaching_campus(key, tenant_id=tenant_id, campus_id=campus_id)) for key in keys
    ]
    return [
        Recipient(user_id=user_id) for user_id in sorted(set.intersection(*reached) - {exclude})
    ]
