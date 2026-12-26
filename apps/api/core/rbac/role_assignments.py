"""Giving a school's staff their roles, each with a record scope (ADR-0061).

The only code that gives, changes or takes away a single staff role, used by staff `:invite` and
the staff role endpoints. An exit and school provisioning write their own rows. `users`, `roles`
and `user_roles` carry no RLS, so every query here names the school.
Rows are saved and deleted one by one: `core.rbac.signals` then evicts the holder's caches.
"""

from __future__ import annotations

import uuid
from collections.abc import Collection

from django.db import models, transaction
from django.db.models import Q, QuerySet
from rest_framework.exceptions import PermissionDenied

from core.api.exceptions import Conflict, DomainRuleViolation
from core.rbac.models import RecordScope, Role, User, UserRole
from core.rbac.permissions import RbacUser, ScopeGrants, scope_grants
from core.rbac.roles import SCHOOL_OWNER

#: Shared default roles that a holder of one of `DELEGATING_ROLES` may give, change and take away
#: without holding their keys (ADR-0061): schools hire teachers through their office. Neither may
#: ever manage staff records, or its holder could hand it on.
DELEGATED_ROLES = ("teacher", "class_teacher")
DELEGATING_ROLES = ("school_admin", "hr_staff")


class AssignableScope(models.TextChoices):
    """The record scopes a school may give a staff role at; `own` is the portal's."""

    ALL = "all", "Whole school"
    CAMPUS = "campus", "One campus"
    ASSIGNED = "assigned", "Assigned classes and people"


class RoleAlreadyAssigned(Conflict):
    default_detail = "This person already holds this role with this scope."
    default_code = "role_already_assigned"


class OwnLastRole(Conflict):
    default_detail = "You can't remove your own last role."
    default_code = "own_last_role"


class LastSchoolOwner(Conflict):
    default_detail = (
        "A school needs at least one active owner. Give the role to someone else first."
    )
    default_code = "last_school_owner"


def assignable_roles(tenant_id: uuid.UUID) -> QuerySet[Role]:
    """Live staff roles this school may use: its own and the shared defaults."""
    return _school_roles(tenant_id).filter(is_restricted_principal=False)


def live_assignments(user: User) -> QuerySet[UserRole]:
    """The staff roles ``user`` holds; a portal role is never one of them."""
    return UserRole.objects.filter(
        user_id=user.pk,
        user__tenant_id=user.tenant_id,
        deleted_at__isnull=True,
        role__deleted_at__isnull=True,
        role__is_restricted_principal=False,
    ).select_related("role")


def grantable_scopes(actor: RbacUser, role: Role) -> list[AssignableScope]:
    """The scopes at which ``actor`` may give ``role`` to somebody else.

    `campus` alone means only at a campus the actor's own reach covers.
    """
    keys = _role_keys(role)
    grants = scope_grants(actor)
    delegated = _delegated_reach(actor, role)
    if _covers(grants, keys, RecordScope.ALL, None) or (RecordScope.ALL, None) in delegated:
        return list(AssignableScope)
    campuses = {
        ref
        for key in keys
        for ref in grants.get(key, {}).get(RecordScope.CAMPUS, ())
        if ref is not None
    }
    if delegated or any(_covers(grants, keys, RecordScope.CAMPUS, ref) for ref in campuses):
        return [AssignableScope.CAMPUS]
    return []


def may_manage(assignment: UserRole, *, actor: RbacUser) -> bool:
    """Whether ``actor`` could give this role at the scope it is held at, so may take it away."""
    return _may_grant(
        actor,
        assignment.role,
        assignment.scope,
        assignment.scope_ref,
        holder_id=assignment.user_id,
    )


@transaction.atomic
def assign_role(
    *,
    user: User,
    role_id: uuid.UUID,
    scope: str,
    campus_id: uuid.UUID | None,
    actor: RbacUser,
    role_field: str = "role_id",
    keep_existing: bool = False,
) -> UserRole:
    """Give ``user`` a role at ``scope``. The caller holds a lock that serialises this user.

    422 for a role this school doesn't have, 403 for a portal role or one the actor may not
    give at this scope. The same role, scope and campus twice is a 409, or a no-op with
    ``keep_existing``; the database can't refuse it, because a NULL `scope_ref` is distinct.
    """
    role = _school_roles(user.tenant_id).filter(pk=role_id).first()
    if role is None:
        raise DomainRuleViolation({role_field: "This role does not exist for your school."})
    if role.is_restricted_principal:
        raise PermissionDenied("A student or guardian role can't be given to a staff member.")
    _assert_may_grant(actor, role, scope, campus_id, holder_id=user.pk, verb="give")
    existing = _same_grant(user, role.pk, scope, campus_id).first()
    if existing is not None:
        if keep_existing:
            return existing
        raise RoleAlreadyAssigned()
    actor_id = actor.pk if actor else None
    return UserRole.objects.create(
        user=user,
        role=role,
        tenant_id=user.tenant_id,
        scope=scope,
        scope_ref=campus_id,
        created_by=actor_id,
        updated_by=actor_id,
    )


@transaction.atomic
def change_role_scope(
    assignment: UserRole, *, scope: str, campus_id: uuid.UUID | None, actor: RbacUser
) -> UserRole:
    """Move an assignment to another scope. The actor must be able to give both the old and new."""
    for held_or_new in ((assignment.scope, assignment.scope_ref), (scope, campus_id)):
        _assert_may_grant(
            actor, assignment.role, *held_or_new, holder_id=assignment.user_id, verb="change"
        )
    if (assignment.scope, assignment.scope_ref) == (scope, campus_id):
        return assignment
    same = _same_grant(assignment.user, assignment.role_id, scope, campus_id)
    if same.exclude(pk=assignment.pk).exists():
        raise RoleAlreadyAssigned()
    _assert_owner_remains(assignment)
    assignment.scope = scope
    assignment.scope_ref = campus_id
    assignment.updated_by = actor.pk if actor else None
    assignment.save(update_fields=["scope", "scope_ref", "updated_by", "updated_at"])
    return assignment


@transaction.atomic
def remove_role(assignment: UserRole, *, actor: RbacUser) -> None:
    """Take a role away. A hard delete, as an exit's is; the audit row keeps what it was."""
    _assert_may_grant(
        actor,
        assignment.role,
        assignment.scope,
        assignment.scope_ref,
        holder_id=assignment.user_id,
        verb="remove",
    )
    others = live_assignments(assignment.user).exclude(pk=assignment.pk)
    if actor and assignment.user_id == actor.pk and not others.exists():
        raise OwnLastRole()
    _assert_owner_remains(assignment)
    UserRole.objects.filter(pk=assignment.pk).delete()


def assert_covers_held_roles(user: User, *, actor: RbacUser) -> None:
    """403 unless ``actor`` could give every role ``user`` holds.

    For an action that hands the account to whoever the actor chooses, such as sending a pending
    account's invitation to another address: otherwise it would be a way around `assign_role`.
    """
    for held in live_assignments(user).prefetch_related("role__permissions"):
        if not may_manage(held, actor=actor):
            raise PermissionDenied(
                "This account holds a role with permissions you don't hold yourself, so you "
                "can't send its invitation to another address."
            )


def _school_roles(tenant_id: uuid.UUID | None) -> QuerySet[Role]:
    return Role.objects.filter(
        Q(tenant_id=tenant_id) | Q(tenant__isnull=True),
        deleted_at__isnull=True,
        is_platform=False,
    )


def _same_grant(
    user: User, role_id: uuid.UUID, scope: str, campus_id: uuid.UUID | None
) -> QuerySet[UserRole]:
    return live_assignments(user).filter(role_id=role_id, scope=scope, scope_ref=campus_id)


def _covers(
    grants: ScopeGrants, keys: Collection[str], scope: str, campus_id: uuid.UUID | None
) -> bool:
    """Whether ``grants`` hold every key at least as widely as ``scope`` would give it.

    Only `all` covers `assigned`: what is assigned to the new holder can be at any campus.
    """
    for key in keys:
        held = grants.get(key, {})
        if RecordScope.ALL in held:
            continue
        if scope != RecordScope.CAMPUS or campus_id is None:
            return False
        if campus_id not in held.get(RecordScope.CAMPUS, ()):
            return False
    return True


def _role_keys(role: Role) -> list[str]:
    """Read from a prefetch when there is one."""
    return [permission.key for permission in role.permissions.all()]


def _delegated_reach(actor: RbacUser, role: Role) -> set[tuple[str, uuid.UUID | None]]:
    """Where ``actor`` may give ``role`` without holding its keys: `(all, None)` or campuses.

    Only between shared default roles (no tenant), whose keys no school can change: a school's
    own role that reuses a slug neither gives this right nor is given by it. At `assigned` a
    delegating role reaches nothing here. One query, and only for a delegated role.
    """
    if not (actor and actor.is_authenticated and _is_shared_default(role)):
        return set()
    if role.slug not in DELEGATED_ROLES:
        return set()
    held = live_assignments(actor).filter(
        role__tenant__isnull=True,
        role__is_default=True,
        role__is_platform=False,
        role__slug__in=DELEGATING_ROLES,
    )
    return {
        (scope, ref)
        for scope, ref in held.values_list("scope", "scope_ref")
        if scope == RecordScope.ALL or (scope == RecordScope.CAMPUS and ref is not None)
    }


def _is_shared_default(role: Role) -> bool:
    return role.tenant_id is None and role.is_default and not role.is_platform


def _may_grant(
    actor: RbacUser,
    role: Role,
    scope: str,
    campus_id: uuid.UUID | None,
    *,
    holder_id: uuid.UUID,
) -> bool:
    """The one rule for giving, changing or taking away ``role``, held by ``holder_id``.

    Nobody handles more than they hold themselves (lesson L42), except a delegated role, which
    is never handled for oneself: that would be raising one's own access.
    """
    if _covers(scope_grants(actor), _role_keys(role), scope, campus_id):
        return True
    if actor is None or holder_id == actor.pk:
        return False
    reach = _delegated_reach(actor, role)
    if (RecordScope.ALL, None) in reach:
        return True
    return scope == RecordScope.CAMPUS and (scope, campus_id) in reach


def _assert_may_grant(
    actor: RbacUser,
    role: Role,
    scope: str,
    campus_id: uuid.UUID | None,
    *,
    holder_id: uuid.UUID,
    verb: str,
) -> None:
    if not _may_grant(actor, role, scope, campus_id, holder_id=holder_id):
        raise PermissionDenied(f"You can't {verb} a role with permissions you don't hold yourself.")


def _assert_owner_remains(assignment: UserRole) -> None:
    """Refuse to take the school's last active, school-wide owner.

    Every owner assignment is locked in one order, so two owners removing each other take
    turns; the second then reads what the first left.
    """
    if assignment.role.slug != SCHOOL_OWNER or assignment.scope != RecordScope.ALL:
        return
    owners = UserRole.objects.filter(
        role__slug=SCHOOL_OWNER,
        role__deleted_at__isnull=True,
        user__tenant_id=assignment.user.tenant_id,
        deleted_at__isnull=True,
        scope=RecordScope.ALL,
    )
    list(owners.select_for_update(of=("self",)).order_by("pk"))
    others = owners.exclude(pk=assignment.pk)
    if not others.filter(user__is_active=True, user__deleted_at__isnull=True).exists():
        raise LastSchoolOwner()
