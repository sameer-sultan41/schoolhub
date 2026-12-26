"""Shared view-layer surface for the staff-management module.

Deliberately kept at the app root — see ``services.py``'s module docstring
for the general shape of this rule. Both classes here are used by the
resource packages (``staff/``, ``designations/``, ``staff_qualifications/``,
``staff_documents/``, ``staff_roles/`` — docs/03-modules/
staff-management.md §20):

- ``_StaffModuleViewSetMixin`` adds ``DenyRestrictedPrincipals`` on top of
  the base tenant-scoped permission stack — this module was its first real
  consumer (previously zero call sites anywhere in the codebase): students
  and guardians must never reach a staff endpoint, even via a hypothetical
  custom role that somehow carries a ``staff.*`` key. Every viewset in every
  package subclasses it.
- ``_NestedUnderStaffMixin`` resolves the parent staff record from the URL
  for the nested routes (``staff/{staff_pk}/qualifications``,
  ``staff/{staff_pk}/documents`` and ``staff/{staff_pk}/roles``), which live in the
  ``staff_qualifications``/``staff_documents``/``staff_roles`` packages —
  mirrors student_management's ``_NestedUnderStudentMixin`` exactly,
  including the malformed-UUID-is-a-404 handling.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db.models import Q
from django.http import Http404
from django.shortcuts import get_object_or_404
from rest_framework.permissions import IsAuthenticated

if TYPE_CHECKING:
    from rest_framework.request import Request

from apps.staff_management.models import Staff
from apps.staff_management.services import STAFF_SCOPE
from core.api.permissions import RequiresModuleFeature
from core.api.viewsets import TenantScopedViewSetMixin
from core.rbac.permissions import DenyRestrictedPrincipals, HasPermissionKey


class _StaffModuleViewSetMixin(TenantScopedViewSetMixin):
    """Adds ``DenyRestrictedPrincipals`` to the base tenant-scoped stack — see

    this module's docstring for why every staff endpoint needs it.
    """

    permission_classes = [
        IsAuthenticated,
        RequiresModuleFeature,
        HasPermissionKey,
        DenyRestrictedPrincipals,
    ]


class _NestedUnderStaffMixin:
    """Resolves the parent staff record from the URL — mirrors

    student_management's ``_NestedUnderStudentMixin`` exactly, including the
    malformed-UUID-is-a-404 handling.
    """

    if TYPE_CHECKING:
        request: Request
        kwargs: dict[str, str]

    #: Whether a person always reaches their own row, whatever their scope (§4: every staff
    #: member views and adds their own qualifications and documents). An administrative route
    #: turns it off, so its key's scope alone decides.
    own_row_in_reach = True

    def get_staff(self) -> Staff:
        from core.rbac.permissions import own_or_wider_scope, route_permission

        # Scoped by `/staff`' own view key, then by this route's key, as
        # `get_student` is.
        user = self.request.user
        own = Q(user_id=user.pk) if self.own_row_in_reach else Q(pk__in=[])
        queryset = Staff.objects.alive()
        for permission in ("staff.staff.view", route_permission(self.request, self)):
            queryset = own_or_wider_scope(queryset, user, own=own, wider=permission, **STAFF_SCOPE)
        try:
            return get_object_or_404(queryset, pk=self.kwargs["staff_pk"])
        except (ValueError, TypeError) as exc:
            raise Http404 from exc
