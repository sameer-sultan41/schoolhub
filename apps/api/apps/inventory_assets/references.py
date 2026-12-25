"""Checks on the records a request names by id, shared by every resource of the module.

An unknown id, another school's and one out of the caller's reach get one 422 (ADR-0031).
"""

from __future__ import annotations

import uuid

from django.db.models import QuerySet
from django.http import Http404

from apps.inventory_assets.models import AssetCategory
from apps.school_organization.models import Campus
from apps.staff_management.models import EXITED_EMPLOYMENT_STATUSES, Staff
from core.api.exceptions import DomainRuleViolation
from core.rbac.permissions import RbacUser, scope_queryset
from core.tenancy.models import TenantOwnedModel

UNKNOWN_CATEGORY = "Choose an existing category."
UNKNOWN_CAMPUS = "Choose a campus you can use."
UNKNOWN_STAFF = "Choose an existing staff member."


def assert_category_usable(category_id: uuid.UUID) -> None:
    if not AssetCategory.objects.alive().filter(pk=category_id).exists():
        raise DomainRuleViolation({"asset_category_id": UNKNOWN_CATEGORY})


def assert_campus_usable(campus_id: uuid.UUID, *, user: RbacUser, permission: str) -> None:
    """An active campus the caller's role reaches; one out of reach answers as unknown."""
    campuses = Campus.objects.alive()
    assert_active_campus_in(
        scope_queryset(campuses, user, permission=permission, campus_field="id"), campus_id
    )


def assert_active_campus_in(campuses: QuerySet[Campus], campus_id: uuid.UUID) -> None:
    campus = campuses.filter(pk=campus_id).first()
    if campus is None:
        raise DomainRuleViolation({"campus_id": UNKNOWN_CAMPUS})
    if not campus.is_active:
        raise DomainRuleViolation({"campus_id": f"Campus '{campus.name}' is inactive."})


def assert_parent_reachable(
    parent: type[TenantOwnedModel], parent_id: uuid.UUID, *, user: RbacUser, permission: str
) -> None:
    """404 when the row whose children are listed is not one the caller may see.

    An empty list alone would not tell a parent without children from an unknown one.
    """
    parents = scope_queryset(parent.objects.alive(), user, permission=permission)
    if not parents.filter(pk=parent_id).exists():
        raise Http404


def lock_staff_if_exists(staff_id: uuid.UUID) -> Staff | None:
    """The locked staff row, whatever its status: `assert_can_receive` refuses a leaver."""
    return Staff.objects.alive().select_for_update(no_key=True).filter(pk=staff_id).first()


def lock_staff(staff_id: uuid.UUID, *, field: str = "staff_id") -> Staff:
    """`lock_staff_if_exists`, refusing an unknown id."""
    staff = lock_staff_if_exists(staff_id)
    if staff is None:
        raise DomainRuleViolation({field: UNKNOWN_STAFF})
    return staff


def assert_can_receive(staff: Staff, *, field: str = "staff_id") -> None:
    if staff.employment_status in EXITED_EMPLOYMENT_STATUSES:
        raise DomainRuleViolation({field: "This staff member has left the school."})
