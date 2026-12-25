"""Who a background job runs as: the requester's account, module and key, read again at run time."""

from __future__ import annotations

import uuid

from apps.certificates_documents.features import CERTIFICATES_FEATURE
from core.rbac.models import User
from core.rbac.permissions import effective_permission_keys
from core.tenancy.features import is_feature_enabled

MODULE_OFF = "The certificates module is turned off."


class JobRefused(Exception):
    """The whole job may not run; `message` is shown to whoever follows the job."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


def requester(
    tenant_id: uuid.UUID, actor_id: uuid.UUID, *, permission: str, gone: str, not_allowed: str
) -> User:
    """The person who asked, if they may still sign in and still hold ``permission``.

    ``gone`` and ``not_allowed`` are the job's own messages. Call it with the tenant bound.
    """
    user = User.objects.filter(
        pk=actor_id, tenant_id=tenant_id, is_active=True, deleted_at__isnull=True
    ).first()
    if user is None:
        raise JobRefused(gone)
    if not is_feature_enabled(CERTIFICATES_FEATURE, tenant_id=tenant_id):
        raise JobRefused(MODULE_OFF)
    if permission not in effective_permission_keys(user):
        raise JobRefused(not_allowed)
    return user
