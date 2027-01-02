"""`:invite` — creates or reuses a staff member's account and emails an invitation (ADR-0033)."""

from __future__ import annotations

import logging
import uuid
from typing import TYPE_CHECKING, TypedDict

from django.db import transaction

from apps.staff_management import notifications
from apps.staff_management.models import EXITED_EMPLOYMENT_STATUSES, Staff
from core.api.exceptions import Conflict, DomainRuleViolation
from core.rbac.invitations.exceptions import AlreadyActive, EmailInUse
from core.rbac.invitations.services import (
    assert_email_free,
    create_invitation,
    create_invited_user,
    readdress_pending_account,
)
from core.rbac.models import InvitationKind, User
from core.rbac.permissions import live_restricted_role_assignments
from core.rbac.role_assignments import assert_covers_held_roles, assign_role

if TYPE_CHECKING:
    from django.contrib.auth.base_user import AbstractBaseUser
    from django.contrib.auth.models import AnonymousUser

    type Actor = AbstractBaseUser | AnonymousUser

logger = logging.getLogger(__name__)


class RoleGrant(TypedDict):
    """One role to give, with its record scope."""

    role_id: uuid.UUID
    scope: str
    campus_id: uuid.UUID | None


def staff_invitation_eligible(user: User) -> bool:
    """The `staff` eligibility hook: the account's staff member has not exited."""
    return (
        Staff.objects.alive()
        .filter(user_id=user.pk)
        .exclude(employment_status__in=EXITED_EMPLOYMENT_STATUSES)
        .exists()
    )


@transaction.atomic
def invite_staff(*, staff: Staff, roles: list[RoleGrant], actor: Actor) -> Staff:
    """Create or reuse the staff member's account and send an invitation.

    The staff row is locked first, so two concurrent invites for one person run one after
    the other: the second sees the first's account and resends instead of creating a
    duplicate user.

    Each of ``roles`` must be one ``actor`` may give at its scope (`assign_role`), or nothing is
    assigned or sent. Otherwise ``staff.staff.update`` alone could mint a login stronger than the
    inviter's.

    - No account: create an inactive one with no usable password, assign ``roles``,
      link it and invite. An email already on another account here is a 409.
    - Inactive account, no usable password (invited, never accepted, including staff
      invited before invitations existed): resend, to ``Staff.email`` if it was corrected
      since (``readdress_pending_account``); a corrected address is a 403 when the account
      holds a role ``actor`` could not give. ``roles`` is ignored; they change at
      ``/staff/{id}/roles``.
    - Account that is a guardian's or student's login, or holds a restricted role: 409
      ``email_in_use``, nothing assigned.
    - Inactive account with a usable password (re-hired after an exit, which removed its
      roles): assign ``roles`` and invite again. Accepting sets a fresh password.
    - Active account: 409 ``already_active``.
    """
    actor_id = actor.pk
    staff = Staff.objects.select_for_update(no_key=True).get(pk=staff.pk)
    if staff.employment_status in EXITED_EMPLOYMENT_STATUSES:
        raise Conflict(f"This staff member has already exited ({staff.employment_status}).")

    user = None
    if staff.user_id is not None:
        user = User.objects.filter(
            pk=staff.user_id, tenant_id=staff.tenant_id, deleted_at__isnull=True
        ).first()

    if user is not None:
        if is_portal_login(user):
            # Someone else's guardian or student login, linked before `user_id` was
            # read-only: inviting would hand staff roles to a portal account.
            raise EmailInUse()
        if user.is_active:
            raise AlreadyActive()
        if user.has_usable_password():
            _assign_roles(user=user, roles=roles, actor=actor)
        else:
            # A blank address changes nothing: the link goes where the first one went.
            if (staff.email or "").strip() not in ("", user.email):
                assert_covers_held_roles(
                    user,
                    actor=actor,
                    refusal="This account holds a role with permissions you don't hold yourself, "
                    "so you can't send its invitation to another address.",
                )
            readdress_pending_account(user=user, email=staff.email)
        create_invitation(user=user, kind=InvitationKind.STAFF, actor_id=actor_id)
        return staff

    if not staff.email:
        raise DomainRuleViolation(
            {"non_field": "An email address is required to invite this staff member."}
        )
    assert_email_free(tenant_id=staff.tenant_id, email=staff.email)

    user = create_invited_user(
        tenant_id=staff.tenant_id,
        email=staff.email,
        first_name=staff.first_name,
        last_name=staff.last_name,
        phone=staff.phone,
    )
    _assign_roles(user=user, roles=roles, actor=actor)

    staff.user_id = user.pk
    staff.updated_by = actor_id
    staff.save(update_fields=["user_id", "updated_by", "updated_at"])

    create_invitation(user=user, kind=InvitationKind.STAFF, actor_id=actor_id)
    _notify_invited(staff=staff, user_id=user.pk)
    return staff


def is_portal_login(user: User) -> bool:
    """Whether ``user`` is a guardian's or student's login, or holds a restricted role."""
    from apps.student_management.models import Guardian, Student

    return (
        Guardian.objects.alive().filter(user_id=user.pk).exists()
        or Student.objects.alive().filter(user_id=user.pk).exists()
        or live_restricted_role_assignments().filter(user_id=user.pk).exists()
    )


def _assign_roles(*, user: User, roles: list[RoleGrant], actor: Actor) -> None:
    for index, grant in enumerate(roles):
        assign_role(
            user=user,
            role_id=grant["role_id"],
            scope=grant["scope"],
            campus_id=grant["campus_id"],
            actor=actor,
            role_field=f"roles.{index}.role_id",
            keep_existing=True,
        )


def _notify_invited(*, staff: Staff, user_id: uuid.UUID) -> None:
    """Emit `staff.invited`. Never lets a notification failure undo the invite.

    In-app only: the invitation email itself goes through `core.rbac.auth_emails`, never
    `notify()`, because a rendered link must not be persisted (ADR-0033). The account and
    its role assignments are the actual outcome of `:invite`, so a template or transport
    problem must not roll them back; this swallows and logs, savepointed for the same
    reason as `core.audit.services.record_audit`.
    """
    from core.notifications.services import Recipient, notify
    from core.tenancy.models import Tenant

    try:
        with transaction.atomic():
            notify(
                notifications.STAFF_INVITED,
                tenant_id=staff.tenant_id,
                recipients=[Recipient(user_id=user_id)],
                context={
                    "staff.first_name": staff.first_name,
                    "school.name": Tenant.objects.get(pk=staff.tenant_id).name,
                },
                source_type="staff",
                source_id=staff.pk,
            )
    except Exception:
        logger.exception("staff.invited notification failed for staff %s", staff.pk)
