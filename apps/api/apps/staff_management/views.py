"""Shared view-layer surface for the staff-management module.

Deliberately kept at the app root — see ``services.py``'s module docstring
for the general shape of this rule. These classes are shared by
the resource packages (``staff/``, ``designations/``,
``staff_qualifications/``, ``staff_documents/``, ``staff_roles/`` — docs/03-modules/
staff-management.md §20):

- ``_StaffModuleViewSetMixin`` adds ``DenyRestrictedPrincipals`` on top of
  the base tenant-scoped permission stack — this module was its first real
  consumer (previously zero call sites anywhere in the codebase): students
  and guardians must never reach a staff endpoint, even via a hypothetical
  custom role that somehow carries a ``staff.*`` key. Every viewset in every
  package subclasses it.
- ``_StaffRecordMixin`` decides whose rows the ``staff_qualifications`` and
  ``staff_documents`` routes reach (a person's own, or a colleague's for a
  manager), and resolves the parent staff record of their nested routes.
- ``_NestedUnderStaffMixin`` resolves the parent of ``staff/{staff_pk}/roles``, an
  administrative route: only its keys' scopes reach a row, the caller's own included.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.http import Http404
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import NotFound
from rest_framework.permissions import IsAuthenticated

from apps.staff_management.models import Staff
from apps.staff_management.services import STAFF_VIEW, managed_staff, own_or_managed_staff
from core.api.permissions import RequiresModuleFeature
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.files.services import get_download_url, servable_file
from core.rbac.permissions import (
    AnyOf,
    DenyRestrictedPrincipals,
    HasPermissionKey,
    route_permission,
)

if TYPE_CHECKING:
    from django.db.models import QuerySet
    from rest_framework.request import Request
    from rest_framework.response import Response

    from core.files.models import File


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


class _StaffRecordMixin(_StaffModuleViewSetMixin):
    """A resource kept per staff member: their own, and a colleague's under ``managers``.

    Replaces the base mixin's record scope: the view and create keys go to every staff member
    for their own record, so their scope says nothing about whose rows may be read.
    """

    if TYPE_CHECKING:
        request: Request
        kwargs: dict[str, str]
        action: str

    managers: AnyOf
    scope_campus_field = "staff__campus_id"
    # Changing, verifying and deleting are for managers, on their own record too.
    own_record_actions = frozenset({"list", "retrieve", "create", "download"})

    def reachable_staff(self) -> QuerySet[Staff]:
        """The staff members whose records this action may touch."""
        view_key = self.scope_read_declaration()
        assert view_key is not None  # every viewset here declares `required_permission`
        keys = (STAFF_VIEW, view_key, route_permission(self.request, self), self.managers)
        if self.action in self.own_record_actions:
            return own_or_managed_staff(self.request.user, keys=keys)
        return managed_staff(self.request.user, keys=keys)

    def get_staff(self) -> Staff:
        """The parent of a nested route; one out of reach is a 404, as a foreign id is."""
        return get_object_or_404(self.reachable_staff(), pk=self.kwargs["staff_pk"])

    def signed_link(self, file: File | None) -> Response:
        """The `:download` answer for a record's own file; 404 when it cannot be served."""
        file = servable_file(file)
        if file is None:
            raise NotFound("This file is not available.")
        response = ActionResponse.ok({"download_url": get_download_url(file)})
        # The link works for whoever holds it.
        response["Cache-Control"] = "no-store"
        return response


class _NestedUnderStaffMixin(_StaffModuleViewSetMixin):
    """The parent staff record of an administrative nested route (``staff_roles/``)."""

    if TYPE_CHECKING:
        request: Request
        kwargs: dict[str, str]

    def get_staff(self) -> Staff:
        """Scoped by `/staff`' own view key, then by this route's key; out of reach is a 404."""
        keys = (STAFF_VIEW, route_permission(self.request, self))
        try:
            return get_object_or_404(
                managed_staff(self.request.user, keys=keys), pk=self.kwargs["staff_pk"]
            )
        except (ValueError, TypeError) as exc:
            raise Http404 from exc
