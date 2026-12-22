"""Contact and owner rules shared by enquiries and leads.

Both resources dedupe on a phone and name a staff owner (`handled_by`, `assigned_to`)
as a bare `users(id)`, so the two checks live here once.
"""

from __future__ import annotations

import uuid

from rest_framework.exceptions import ValidationError

from core.contacts.phones import normalize_phone

EMPTY_PHONE = "Enter a phone number with at least one digit."


def required_phone(raw: str, *, field: str = "phone") -> str:
    """``raw`` normalized (`core.contacts.phones`); 400 on ``field`` when nothing is left.

    A punctuation-only number would otherwise store as "" and match every other blank.
    """
    phone = normalize_phone(raw)
    if not phone:
        raise ValidationError({field: EMPTY_PHONE})
    return phone


def assert_staff_user(user_id: uuid.UUID | None, *, tenant_id: uuid.UUID, field: str) -> None:
    """An owner must be an active, live user of this school; 400 on ``field`` otherwise."""
    if user_id is None:
        return
    from core.rbac.models import User

    exists = User.objects.filter(
        pk=user_id, tenant_id=tenant_id, is_active=True, deleted_at__isnull=True
    ).exists()
    if not exists:
        raise ValidationError({field: "Not an active staff user of this school."})
