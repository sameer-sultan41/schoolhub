"""Telling the holder of a school account that their two-factor sign-in changed (ADR-0085)."""

from __future__ import annotations

import uuid

from django.db import models, transaction

from core.rbac.auth_emails import MFA_DISABLED, MFA_ENABLED, MFA_RESET, send_auth_email
from core.rbac.models import User
from core.tenancy.context import tenant_atomic
from core.tenancy.models import Tenant


class MfaChange(models.TextChoices):
    ENABLED = "enabled"
    DISABLED = "disabled"
    RESET = "reset"


_TEMPLATES = {
    MfaChange.ENABLED: MFA_ENABLED,
    MfaChange.DISABLED: MFA_DISABLED,
    MfaChange.RESET: MFA_RESET,
}


def notify_mfa_change(user: User, change: MfaChange) -> None:
    """Queue the email once this commits. A platform operator, who has no school, gets none."""
    from core.rbac.mfa_notices.tasks import send_mfa_change_email

    if user.tenant_id is None:
        return
    tenant_id, user_id = str(user.tenant_id), str(user.pk)
    transaction.on_commit(
        lambda: send_mfa_change_email.delay(
            tenant_id=tenant_id, user_id=user_id, change=change.value
        )
    )


def deliver_mfa_change(*, tenant_id: uuid.UUID, user_id: uuid.UUID, change: MfaChange) -> bool:
    with tenant_atomic(tenant_id):
        tenant = Tenant.objects.get(pk=tenant_id)
        user = User.objects.filter(tenant_id=tenant_id, pk=user_id, deleted_at__isnull=True).first()
    if user is None:
        return False
    send_auth_email(
        _TEMPLATES[change],
        to=user.email,
        context={"name": user.get_full_name(), "school_name": tenant.name},
    )
    return True
