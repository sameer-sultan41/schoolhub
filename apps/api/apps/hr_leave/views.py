"""Shared view-layer pieces for the hr_leave resource packages.

Defined once, here, as `apps.timetable.views` does; never import `apps.attendance.views`
for them (ADR-0013). Contents:

- ``FEATURE`` and ``STAFF_PERMISSIONS`` — the ``required_feature`` and ``permission_classes``
  every hr viewset declares.
- ``HrModulesEnabled`` — the two-flag gate. HR runs on attendance's leave tables and register,
  and core has no hook that runs when a module is turned on, so a school that enabled HR
  without attendance would reach routes that cannot work. Every hr route therefore needs both
  flags, except ``/leave-types``, which is portal-readable and gates its own writes per
  ``applies_to`` (it never uses this class).
"""

from rest_framework import permissions

from apps.hr_leave.features import ATTENDANCE_FEATURE, HR_FEATURE
from core.api.exceptions import ModuleDisabled
from core.rbac.permissions import DenyRestrictedPrincipals, HasPermissionKey
from core.tenancy.features import is_feature_enabled

FEATURE = HR_FEATURE


class HrModulesEnabled(permissions.BasePermission):
    """Deny with 403 `module_disabled` unless both `module.hr` and `module.attendance` are on."""

    message = "This module is not enabled for your school."

    def has_permission(self, request, view) -> bool:
        tenant = getattr(request, "tenant", None)
        if tenant is None:
            # No tenant bound: fail closed rather than resolve a flag with none.
            return False
        for key in (HR_FEATURE, ATTENDANCE_FEATURE):
            if not is_feature_enabled(key, tenant_id=tenant.pk):
                raise ModuleDisabled()
        return True


STAFF_PERMISSIONS = [
    permissions.IsAuthenticated,
    HrModulesEnabled,
    HasPermissionKey,
    DenyRestrictedPrincipals,
]
