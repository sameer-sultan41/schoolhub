"""Contact details and staff owners shared by enquiries and leads.

Both resources dedupe on a phone number and name a staff owner (`handled_by`,
`assigned_to`) as a bare `users(id)`, so the two rules live here once.
"""

from __future__ import annotations

import re
import uuid

from rest_framework.exceptions import ValidationError

# Spaces, dots, hyphens and brackets people type into a number; a leading `+` stays.
_PHONE_PUNCTUATION = re.compile(r"[\s.()\-]")


def normalize_phone(phone: str) -> str:
    """The number as stored and compared, so "+92 300-1234567" matches "+923001234567"."""
    return _PHONE_PUNCTUATION.sub("", phone)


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
