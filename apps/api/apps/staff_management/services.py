"""Shared surface for the staff-management module.

Deliberately kept at the app root, unlike every other business rule in this
module (which now lives in one of the four resource packages —
``staff/``, ``designations/``, ``staff_qualifications/``, ``staff_documents/``
— see docs/03-modules/staff-management.md §20). Each function here is used
by more than one of those packages, or by another app entirely:

- ``resolve_tenant_staff_id`` — imported directly by
  ``apps.school_organization.services.resolve_tenant_staff_id`` (a lazy
  import there, to keep the dependency direction the module doc declares:
  staff-management depends on school-organization, not the reverse) to
  validate the ``head_staff_id``/``class_teacher_staff_id``/
  ``house_master_staff_id`` columns across several of that app's own
  resource packages.
- ``_tenant_settings`` — read by ``staff/services/numbering.py`` (the
  employee-number pattern) and ``staff_documents/services.py`` (the extra
  document-type allowlist).
- ``_verify_record`` — the generic verify-with-lock helper shared by
  ``staff_qualifications.verify_qualification`` and
  ``staff_documents.verify_document``, which both act on the same four
  audit fields (``verification_status``/``verified_by``/``verified_at``)
  and the same ``VerificationStatus`` enum.
- ``STAFF_SCOPE`` — ``StaffViewSet``'s record-scope settings, read by the
  nested staff routes and by ``apps/timetable/substitutions/viewset.py``'s
  candidate list (ADR-0013 keeps another app out of ``staff/viewset.py``).
- ``own_or_managed_staff`` and the ``*_MANAGERS`` keys — whose documents and qualifications
  a caller reaches, read by both resources and by hr_leave's staff history.
- ``lock_staff_by_user`` / ``assert_staff_active`` — for another app that opens something
  for a staff account (library membership) and must not race the person's exit.
- ``lock_staff_row`` — the lock ``:invite`` and the ``staff_roles/`` writes share.
- ``staff_account`` / ``login_state`` — the linked login, for ``staff/`` and ``staff_roles/``.
"""

from __future__ import annotations

import uuid
from typing import TYPE_CHECKING, Any

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from apps.staff_management.models import (
    EXITED_EMPLOYMENT_STATUSES,
    EmploymentStatus,
    Staff,
    VerificationStatus,
)
from core.api.exceptions import Conflict, DomainRuleViolation
from core.rbac.models import User
from core.rbac.permissions import (
    AnyOf,
    ScopeKwargs,
    effective_permission_keys,
    scope_queryset,
)

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable

    from django.db.models import QuerySet

    from core.rbac.permissions import RbacUser, SignedInUser

# `StaffViewSet`'s record-scope settings, declared once: the viewset sets its
# `scope_*` attributes from these, and every other read of a staff row (a nested
# parent, another app's staff list) passes them on.
STAFF_SCOPE: ScopeKwargs = {
    "own_field": "user_id",
    "campus_field": "campus_id",
    "campus_allows_null": False,
}

STAFF_VIEW = "staff.staff.view"
QUALIFICATION_VIEW = "staff.qualification.view"
DOCUMENT_VIEW = "staff.document.view"

# §4 gives the view and create keys to every staff member for their own record. Reaching a
# colleague's takes one of these as well.
QUALIFICATION_MANAGERS = AnyOf("staff.qualification.update", "staff.qualification.verify")
DOCUMENT_MANAGERS = AnyOf("staff.document.manage", "staff.document.verify", "staff.document.delete")


def managed_staff(user: RbacUser, *, keys: Iterable[str | AnyOf]) -> QuerySet[Staff]:
    """The live staff every one of ``keys`` reaches, each by its own role scope."""
    staff = Staff.objects.alive()
    for permission in keys:
        staff = scope_queryset(staff, user, permission=permission, **STAFF_SCOPE)
    return staff


def own_or_managed_staff(user: SignedInUser, *, keys: Iterable[str | AnyOf]) -> QuerySet[Staff]:
    """``managed_staff`` plus the caller's own row, whatever scope their roles carry."""
    managed = managed_staff(user, keys=keys)
    return Staff.objects.alive().filter(Q(user_id=user.pk) | Q(pk__in=managed.values("pk")))


def may_read_records_of(user: SignedInUser, staff: Staff, *, view: str, managers: AnyOf) -> bool:
    """Whether the documents or qualifications routes would show ``user`` this member's rows."""
    if view not in effective_permission_keys(user):
        return False
    reached = own_or_managed_staff(user, keys=(STAFF_VIEW, view, managers))
    return reached.filter(pk=staff.pk).exists()


def lock_staff_by_user(user_id: uuid.UUID) -> Staff | None:
    """This account's live staff row, locked until the caller's transaction ends, or None."""
    return Staff.objects.alive().select_for_update().filter(user_id=user_id).first()


def lock_staff_row(staff_id: uuid.UUID) -> None:
    """Take turns with `:invite` and `:exit` on this row. Read it again afterwards (L203)."""
    Staff.objects.select_for_update(no_key=True).filter(pk=staff_id).first()


def staff_account(staff: Staff) -> User | None:
    """The staff member's live login in their own school; `users` has no RLS."""
    if staff.user_id is None:
        return None
    return User.objects.filter(
        pk=staff.user_id, tenant_id=staff.tenant_id, deleted_at__isnull=True
    ).first()


def login_state(staff: Staff) -> dict[str, Any]:
    """The linked account and the address it signs in with, for an audit row."""
    user = staff_account(staff)
    return {"user_id": staff.user_id, "login_email": user.email if user else None}


def assert_staff_active(staff: Staff) -> None:
    """Neither the staff member has exited nor their account is switched off."""
    if staff.employment_status in EXITED_EMPLOYMENT_STATUSES:
        left = staff.employment_status
        if left == EmploymentStatus.TERMINATED:
            left = "been terminated"
        raise DomainRuleViolation({"non_field": f"Staff member has {left}."})
    if (
        staff.user_id is None
        or not User.objects.filter(
            pk=staff.user_id, tenant_id=staff.tenant_id, is_active=True, deleted_at__isnull=True
        ).exists()
    ):
        raise DomainRuleViolation({"non_field": "This staff member's account is not active."})


def resolve_tenant_staff_id(
    *, staff_id: uuid.UUID | None, tenant_id: uuid.UUID
) -> uuid.UUID | None:
    """Tenant-checked resolution of a ``*_staff_id`` reference from another module.

    Used by several of school-organization's resource-package serializers
    (``campuses/``, ``departments/``, ``sections/``, ``houses/``) to validate
    ``head_staff_id`` / ``class_teacher_staff_id`` / ``house_master_staff_id``
    — those columns are
    plain UUIDs for the same cross-tenant-leak reason ``Staff.user_id`` is (see
    the model docstring), and previously had no ownership check at all.
    Imported lazily by the caller to avoid a hard import-time dependency in the
    other direction from the one docs/03-modules declares (staff-management
    depends on school-organization, not the reverse).
    """
    if staff_id is None:
        return None
    exists = (
        Staff.objects.alive()
        .filter(pk=staff_id, tenant_id=tenant_id, employment_status=EmploymentStatus.ACTIVE)
        .exists()
    )
    if not exists:
        raise DomainRuleViolation(
            {"non_field": "No active staff member with this id exists for your school."}
        )
    return staff_id


def _tenant_settings(tenant_id: uuid.UUID) -> dict:
    from core.tenancy.models import TenantSettings

    row = TenantSettings.all_tenants.filter(tenant_id=tenant_id).first()
    return (row.hr or {}) if row else {}


@transaction.atomic
def _verify_record(
    *,
    instance,
    decision: str,
    actor_id: uuid.UUID,
    label: str,
    check: Callable[[Any], None] | None = None,
):
    """Accept or reject a verification_status/verified_by/verified_at record.

    Generic over StaffQualification and StaffDocument — both expose the same
    four audit fields and the same VerificationStatus enum.

    Re-fetches with select_for_update() rather than trusting the caller's already-read
    `instance`: without a lock, two concurrent :verify calls on the same row could both
    read PENDING, both pass the guard below, and race to overwrite each other's decision
    with no error surfaced to either caller. The second call now blocks until the first
    commits, then sees the real (already-decided) status.

    ``check`` may refuse the decision; it gets the locked row.
    """
    locked = type(instance).objects.select_for_update().get(pk=instance.pk)
    if locked.verification_status != VerificationStatus.PENDING:
        raise Conflict(f"This {label} was already {locked.verification_status}.")
    if check is not None:
        check(locked)
    locked.verification_status = decision
    locked.verified_by = actor_id
    locked.verified_at = timezone.now()
    locked.updated_by = actor_id
    locked.save(
        update_fields=[
            "verification_status",
            "verified_by",
            "verified_at",
            "updated_by",
            "updated_at",
        ]
    )
    return locked
