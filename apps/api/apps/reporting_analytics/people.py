"""The staff accounts and roles a report can be shared with or sent to.

`users`, `roles` and `user_roles` have no RLS policy, so the tenant filters here are what keeps
another school's people and roles out.
"""

from __future__ import annotations

import uuid
from collections.abc import Collection

from django.db.models import Q, QuerySet

from core.rbac.models import Role, User, UserRole
from core.rbac.permissions import live_restricted_role_assignments


def staff_accounts(tenant_id: uuid.UUID) -> QuerySet[User]:
    """The school's active accounts, without students and guardians."""
    return User.objects.filter(
        tenant_id=tenant_id, is_active=True, deleted_at__isnull=True
    ).exclude(pk__in=live_restricted_role_assignments().values("user_id"))


def staff_roles(tenant_id: uuid.UUID) -> QuerySet[Role]:
    """The school's own live roles and the default ones: never platform, student or guardian."""
    return Role.objects.filter(
        Q(tenant_id=tenant_id) | Q(tenant__isnull=True),
        deleted_at__isnull=True,
        is_platform=False,
        is_restricted_principal=False,
    )


def live_assignments() -> QuerySet[UserRole]:
    return UserRole.objects.filter(deleted_at__isnull=True, role__deleted_at__isnull=True)


def role_names(role_ids: Collection[uuid.UUID]) -> dict[uuid.UUID, str]:
    """The names of roles already checked by `staff_roles`, in one query."""
    if not role_ids:
        return {}
    return dict(Role.objects.filter(pk__in=role_ids).values_list("pk", "name"))
