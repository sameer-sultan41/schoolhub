"""The names shown for `users(id)` values."""

from __future__ import annotations

import uuid
from collections.abc import Collection

from core.rbac.models import User


def user_names(user_ids: Collection[uuid.UUID]) -> dict[uuid.UUID, str | None]:
    """First and last name for each id, in one query; None for an unknown or nameless user.

    Never `get_full_name`: it falls back to the email, which the reader may not be allowed to see.
    """
    names: dict[uuid.UUID, str | None] = dict.fromkeys(user_ids)
    if names:
        users = User.objects.filter(pk__in=names).only("id", "first_name", "last_name")
        for user in users:
            names[user.pk] = f"{user.first_name} {user.last_name}".strip() or None
    return names
