"""What `/staff/{id}/roles` needs beyond `core.rbac.role_assignments`: the account, the audit."""

from __future__ import annotations

from typing import Any

from apps.staff_management.models import EXITED_EMPLOYMENT_STATUSES, Staff
from apps.staff_management.staff.services.invite import is_portal_login
from core.api.exceptions import Conflict, DomainRuleViolation
from core.audit.services import record_audit, record_security_event
from core.rbac.invitations.exceptions import EmailInUse
from core.rbac.models import User, UserRole
from core.rbac.role_assignments import live_assignments

# `record_audit` action -> the security event auth-and-rbac.md §4 asks for beside it.
_ROLE_EVENTS = {
    "create": "auth.role.assigned",
    "update": "auth.role.scope_changed",
    "delete": "auth.role.removed",
}


def staff_account(staff: Staff) -> User | None:
    """The staff member's live login in their own school; `users` has no RLS."""
    if staff.user_id is None:
        return None
    return User.objects.filter(
        pk=staff.user_id, tenant_id=staff.tenant_id, deleted_at__isnull=True
    ).first()


def account_for_role_change(staff: Staff) -> User:
    """The login whose roles may change, active or still invited; refused as `:invite` is."""
    if staff.employment_status in EXITED_EMPLOYMENT_STATUSES:
        raise Conflict(f"This staff member has already exited ({staff.employment_status}).")
    user = staff_account(staff)
    if user is None:
        raise DomainRuleViolation(
            {"non_field": "Send this staff member an invitation before giving them a role."}
        )
    if is_portal_login(user):
        raise EmailInUse()
    return user


def assignment_state(assignment: UserRole) -> dict[str, Any]:
    """What an audit row keeps of an assignment."""
    return {
        "user_id": assignment.user_id,
        "role_id": assignment.role_id,
        "role": assignment.role.slug,
        "scope": assignment.scope,
        "campus_id": assignment.scope_ref,
    }


def held_role_states(staff: Staff) -> list[dict[str, Any]]:
    user = staff_account(staff)
    if user is None:
        return []
    return [assignment_state(row) for row in live_assignments(user).order_by("created_at", "id")]


def record_role_change(
    request,
    action: str,
    assignment: UserRole,
    *,
    before: dict[str, Any] | None = None,
    after: dict[str, Any] | None = None,
) -> None:
    record_audit(request, action, assignment, before=before, after=after)
    record_security_event(request, _ROLE_EVENTS[action], before=before, after=after)
