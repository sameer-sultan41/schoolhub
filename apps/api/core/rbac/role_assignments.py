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


def grantable_scopes(actor: RbacUser, keys: Collection[str]) -> list[AssignableScope]:
    """The scopes at which ``actor`` may give a role holding ``keys``.

    `campus` alone means only at a campus every one of the keys reaches.
    """
    grants = scope_grants(actor)
    if _covers(grants, keys, RecordScope.ALL, None):
        return list(AssignableScope)
    campuses = {
        ref
        for key in keys
        for ref in grants.get(key, {}).get(RecordScope.CAMPUS, ())
        if ref is not None
    }
    if any(_covers(grants, keys, RecordScope.CAMPUS, campus) for campus in campuses):
        return [AssignableScope.CAMPUS]
    return []


def may_manage(assignment: UserRole, *, actor: RbacUser) -> bool:
    """Whether ``actor`` could give this role at the scope it is held at, so may take it away.

    Reads `role.permissions` from a prefetch when there is one.
    """
    keys = [permission.key for permission in assignment.role.permissions.all()]
    return _covers(scope_grants(actor), keys, assignment.scope, assignment.scope_ref)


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
    _assert_may_grant(actor, role, scope, campus_id, verb="give")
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
        _assert_may_grant(actor, assignment.role, *held_or_new, verb="change")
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
    _assert_may_grant(actor, assignment.role, assignment.scope, assignment.scope_ref, verb="remove")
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


def _assert_may_grant(
    actor: RbacUser, role: Role, scope: str, campus_id: uuid.UUID | None, *, verb: str
) -> None:
    """Nobody gives, changes or takes away more than they hold themselves (lesson L42)."""
    keys = role.permissions.values_list("key", flat=True)
    if not _covers(scope_grants(actor), list(keys), scope, campus_id):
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
