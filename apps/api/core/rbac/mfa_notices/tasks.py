"""The two-factor change email, on the ``transactional`` queue (``core.rbac.*.tasks.*``)."""

from __future__ import annotations

import uuid

from celery import shared_task

from core.rbac.auth_emails import MAX_EMAIL_RETRIES, TRANSIENT_EMAIL_ERRORS
from core.rbac.mfa_notices import services
from core.tenancy.tasks import TenantAwareTask


@shared_task(
    base=TenantAwareTask,
    bind=True,
    autoretry_for=TRANSIENT_EMAIL_ERRORS,
    max_retries=MAX_EMAIL_RETRIES,
    retry_backoff=True,
)
def send_mfa_change_email(self, *, tenant_id: str, user_id: str, change: str) -> bool:
    return services.deliver_mfa_change(
        tenant_id=uuid.UUID(tenant_id),
        user_id=uuid.UUID(user_id),
        change=services.MfaChange(change),
    )
