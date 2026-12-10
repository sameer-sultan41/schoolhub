"""`GET /api/v1/staff/{id}/history`: the staff history timeline (hr-leave.md §16).

The staff row must be reachable under `staff.staff.view` and under `hr.staff-history.view`,
each by its own role scope (ADR-0031 decision 3, L36); otherwise 404. Qualification and
document events are shown only when the caller also holds that record's own view key for
this staff member, so the timeline never discloses more than staff-management would.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.shortcuts import get_object_or_404
from drf_spectacular.utils import PolymorphicProxySerializer, extend_schema
from rest_framework.views import APIView

from apps.hr_leave.staff_history import services
from apps.hr_leave.staff_history.serializers import EVENT_SERIALIZERS
from apps.hr_leave.views import FEATURE, STAFF_PERMISSIONS
from apps.staff_management.models import Staff
from apps.staff_management.services import STAFF_SCOPE
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.rbac.permissions import holds_key_for, scope_queryset

if TYPE_CHECKING:
    from rest_framework.request import Request
    from rest_framework.response import Response

HISTORY_VIEW = "hr.staff-history.view"
STAFF_VIEW = "staff.staff.view"
QUALIFICATION_VIEW = "staff.qualification.view"
DOCUMENT_VIEW = "staff.document.view"


class StaffHistoryView(TenantScopedViewSetMixin, APIView):
    permission_classes = STAFF_PERMISSIONS
    # Informational: `HrModulesEnabled` in STAFF_PERMISSIONS enforces both module flags.
    required_feature = FEATURE
    required_permission = HISTORY_VIEW

    @extend_schema(
        summary="A staff member's history timeline, oldest first",
        responses=PolymorphicProxySerializer(
            component_name="StaffHistoryEvent",
            serializers=EVENT_SERIALIZERS,
            resource_type_field_name="kind",
            many=True,
        ),
    )
    def get(self, request: Request, pk) -> Response:
        user = request.user
        rows = scope_queryset(Staff.objects.alive(), user, permission=STAFF_VIEW, **STAFF_SCOPE)
        rows = scope_queryset(rows, user, permission=HISTORY_VIEW, **STAFF_SCOPE)
        staff = get_object_or_404(rows, pk=pk)

        kinds = set(services.KINDS)
        if not holds_key_for(user, QUALIFICATION_VIEW, staff, **STAFF_SCOPE):
            kinds.discard("qualification_added")
        if not holds_key_for(user, DOCUMENT_VIEW, staff, **STAFF_SCOPE):
            kinds.discard("document_added")
        events = services.timeline(staff, kinds=frozenset(kinds))
        # PolymorphicProxySerializer documents the events; this dict serializes them (ADR-0022).
        return ActionResponse.ok([EVENT_SERIALIZERS[event["kind"]](event).data for event in events])
