"""The per-action module gate of `/leave-types` (decision 11).

The route is portal-readable and shared by two modules: a student-only type is attendance's,
a type staff can use (`staff` or `both`) is HR's. Reads need only `module.attendance`, which
the viewset's `required_feature` enforces; this class adds what a write needs on top.
"""

from __future__ import annotations

from rest_framework import permissions

from apps.attendance.models import LeaveAppliesTo
from apps.hr_leave.features import ATTENDANCE_FEATURE, HR_FEATURE
from core.api.exceptions import ModuleDisabled
from core.tenancy.features import is_feature_enabled

WRITE_ACTIONS = frozenset({"create", "update", "partial_update", "destroy"})


def feature_for(applies_to: object) -> str:
    """The module that owns a leave type with this `applies_to`."""
    return ATTENDANCE_FEATURE if applies_to == LeaveAppliesTo.STUDENT else HR_FEATURE


class LeaveTypeWriteFeature(permissions.BasePermission):
    """A write needs `module.attendance` for a student type, `module.hr` otherwise.

    Judged on both the stored and the requested `applies_to`: switching a student type to
    `both` is an HR change, and so is editing a type that already serves staff. A create
    without `applies_to` gets the model default (`both`), so it needs HR. Denies with 403
    `module_disabled`, as `RequiresModuleFeature` does.
    """

    message = "This module is not enabled for your school."

    def has_permission(self, request, view) -> bool:
        if getattr(view, "action", None) not in WRITE_ACTIONS:
            return True
        if getattr(request, "tenant", None) is None:
            return False
        if view.action == "create":
            self._require(request, self._requested(request, default=LeaveAppliesTo.BOTH))
        return True

    def has_object_permission(self, request, view, obj) -> bool:
        if getattr(view, "action", None) not in WRITE_ACTIONS:
            return True
        self._require(request, obj.applies_to)
        if view.action != "destroy":
            self._require(request, self._requested(request, default=obj.applies_to))
        return True

    @staticmethod
    def _requested(request, *, default: object) -> object:
        data = request.data
        return data.get("applies_to", default) if hasattr(data, "get") else default

    @staticmethod
    def _require(request, applies_to: object) -> None:
        if not is_feature_enabled(feature_for(applies_to), tenant_id=request.tenant.pk):
            raise ModuleDisabled()
