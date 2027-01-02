"""`:reset-mfa`: a colleague turns off a staff member's two-factor sign-in (ADR-0085)."""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from rest_framework.exceptions import APIException

from apps.staff_management.models import Staff
from apps.staff_management.services import STAFF_VIEW, managed_staff
from apps.staff_management.staff_roles.services import account_to_manage
from core.api.exceptions import Conflict
from core.rbac import mfa
from core.rbac.mfa_notices.services import MfaChange, notify_mfa_change
from core.rbac.role_assignments import assert_covers_held_roles

if TYPE_CHECKING:
    from core.rbac.models import User
    from core.rbac.permissions import SignedInUser

RESET_MFA_KEY = "staff.staff.update"


class OwnMfaReset(Conflict):
    default_detail = "Turn off your own two-step sign-in from your account page."
    default_code = "own_mfa_reset"


def account_to_reset(staff: Staff, *, actor: SignedInUser) -> User:
    """The login ``actor`` may reset, or the refusal.

    The factor is looked at last, so a refusal never says whether an account ``actor`` may not
    reset has one.
    """
    if staff.user_id == actor.pk:
        raise OwnMfaReset()
    user = account_to_manage(staff, no_account="This staff member has no account yet.")
    assert_covers_held_roles(
        user,
        actor=actor,
        refusal="This account holds a role with permissions you don't hold yourself, so you "
        "can't reset its two-step sign-in.",
    )
    if not user.mfa_enabled:
        raise mfa.MfaNotEnabled()
    return user


def may_reset_mfa(staff: Staff, *, actor: SignedInUser) -> bool:
    """Whether `:reset-mfa` would let ``actor`` reset this staff member."""
    reached = managed_staff(actor, keys=(STAFF_VIEW, RESET_MFA_KEY))
    if not reached.filter(pk=staff.pk).exists():
        return False
    try:
        account_to_reset(staff, actor=actor)
    except APIException:
        return False
    return True


@transaction.atomic
def reset_staff_mfa(staff: Staff, *, actor: SignedInUser) -> User:
    """Turn the factor off, end every session and tell the person. The caller locks the row."""
    user = account_to_reset(staff, actor=actor)
    mfa.reset_for_holder(user)
    notify_mfa_change(user, MfaChange.RESET)
    return user
