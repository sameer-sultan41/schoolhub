"""What the two second-factor recovery commands share (ADR-0085).

``create_platform_admin`` finds a platform user, ``reset_school_user_mfa`` a school's; from there
a reset or an unlock is the same. Whoever runs one has checked who is asking.
"""

from __future__ import annotations

from django.core.management.base import BaseCommand
from django.db import transaction

from core.audit.services import record_task_security_event
from core.rbac import mfa
from core.rbac.mfa_notices.services import MfaChange, notify_mfa_change
from core.rbac.models import User


def reset_second_factor(command: BaseCommand, user: User, *, next_sign_in: str) -> None:
    """Turn the factor off and end every session. ``next_sign_in`` says what happens then."""
    with transaction.atomic():
        mfa.reset_for_holder(user)
        record_task_security_event("auth.mfa.reset", tenant_id=user.tenant_id, resource_id=user.pk)
        notify_mfa_change(user, MfaChange.RESET)
    command.stdout.write(
        command.style.SUCCESS(
            f"Reset MFA for {user.email} and ended their sessions. {next_sign_in}"
        )
    )


def unlock_second_factor(command: BaseCommand, user: User) -> None:
    """Lift a lockout and keep the factor."""
    mfa.unlock(user)
    record_task_security_event("auth.mfa.unlocked", tenant_id=user.tenant_id, resource_id=user.pk)
    command.stdout.write(
        command.style.SUCCESS(
            f"Lifted the MFA lockout for {user.email}. Their factor is unchanged."
        )
    )
