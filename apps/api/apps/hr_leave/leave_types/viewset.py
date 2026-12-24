"""`/leave-types`: the catalogue, read by anyone who works with leave, written by HR.

The route moved here from attendance so one module owns it (decision 11). It stays readable
by the portal roles that submit student leave, so it uses the portal-readable permission
classes and never `HrModulesEnabled`: a school with HR off still lists types for a guardian.

- **Reads** need `module.attendance` and a key of someone who works with leave: a student
  leave requester's or approver's, or an HR one.
- **Writes** need `hr.leave-type.create/.update/.delete`, and a module flag chosen per
  `applies_to` (`permissions.LeaveTypeWriteFeature`).
"""

from __future__ import annotations

from rest_framework.permissions import IsAuthenticated

from apps.attendance.models import LeaveType
from apps.hr_leave.features import ATTENDANCE_FEATURE
from apps.hr_leave.leave_types import services
from apps.hr_leave.leave_types.filters import LeaveTypeFilterSet
from apps.hr_leave.leave_types.permissions import LeaveTypeWriteFeature
from apps.hr_leave.leave_types.serializers import LeaveTypeSerializer
from core.api.permissions import RequiresModuleFeature
from core.api.viewsets import TenantModelViewSet
from core.rbac.permissions import AnyOf, HasPermissionKey

# Students and guardians reach the read side, so `DenyRestrictedPrincipals` is absent; the
# keys on the write side are held by staff roles only.
LEAVE_TYPE_PERMISSIONS = [
    IsAuthenticated,
    RequiresModuleFeature,
    HasPermissionKey,
    LeaveTypeWriteFeature,
]


class LeaveTypeViewSet(TenantModelViewSet):
    permission_classes = LEAVE_TYPE_PERMISSIONS
    queryset = LeaveType.objects
    serializer_class = LeaveTypeSerializer
    filterset_class = LeaveTypeFilterSet
    search_fields = ["name", "code"]
    ordering_fields = ["name", "code"]
    # School-wide configuration with no campus dimension, like `/classes`. Left at the mixin's
    # `campus_id` default, a campus-scoped caller would get a `FieldError` (no such column).
    scope_campus_field = None
    # Reads and writes alike: the leave tables are attendance's, so attendance must be on.
    # The per-action gate adds HR for a type that serves staff.
    required_feature = ATTENDANCE_FEATURE
    # Never a `.view` key: `AnyOf` is for routes two kinds of caller share, and the contract
    # test refuses one that lists a read key. These are the keys of everyone who read the
    # catalogue under `attendance.leave-request.view`: requesters, approvers and school_admin.
    required_permission = AnyOf(
        "attendance.leave-request.create",
        "attendance.leave-request.approve",
        "hr.leave-request.create",
        "hr.leave-type.create",
    )
    required_permission_map = {
        "create": "hr.leave-type.create",
        "update": "hr.leave-type.update",
        "partial_update": "hr.leave-type.update",
        "destroy": "hr.leave-type.delete",
    }
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        """Reference data has no owner, so record scope does not apply to it.

        `scope_queryset` falls through to `.none()` for an `own`-scoped principal when the
        model defines no `filter_owned_by_user`: right for a record, wrong for a catalogue.
        A guardian reads the list at `own` scope and must see every type, or the submission
        form has none to choose from and nothing errors.
        """
        return self.queryset.alive()

    def perform_destroy(self, instance) -> None:
        services.assert_deletable(instance)
        super().perform_destroy(instance)
