"""`GET/PATCH /api/v1/hr-settings`: the HR keys of `tenant_settings.hr`, typed.

The `AttendanceSettingsView` pattern: a projection that writes only its own keys, under the
row lock, and merges nested dicts. Read under `school.settings.view`, as every settings
projection is. A write takes `school.settings.update` or `hr.settings.update` (HR's own
fields); a write that touches `leave_year` needs `school.settings.update`, because the leave
year is the school's calendar, set once.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.hr_leave.settings import services
from apps.hr_leave.settings.serializers import HrSettingsSerializer, HrSettingsUpdateSerializer
from apps.hr_leave.views import FEATURE, STAFF_PERMISSIONS
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.permissions import AnyOf, effective_permission_keys

if TYPE_CHECKING:
    from rest_framework.request import Request


def _as_stored(changes: dict) -> dict:
    """The validated changes as stored JSON: UUIDs become strings, ordered dicts plain dicts."""
    out = dict(changes)
    if "leave_year" in out:
        out["leave_year"] = dict(out["leave_year"])
    if out.get(services.CHAIN_KEY):
        out[services.CHAIN_KEY] = [
            {key: str(value) for key, value in step.items()} for step in out[services.CHAIN_KEY]
        ]
    if "anomaly_rules" in out:
        rules = dict(out["anomaly_rules"])
        if "sick_leave_type_ids" in rules:
            rules["sick_leave_type_ids"] = [str(pk) for pk in rules["sick_leave_type_ids"]]
        out["anomaly_rules"] = rules
    return out


SCHOOL_SETTINGS_UPDATE = "school.settings.update"
LEAVE_YEAR_NEEDS_SCHOOL_KEY = (
    "Changing the leave year needs the school settings permission (school.settings.update)."
)


class HrSettingsView(TenantScopedViewSetMixin, APIView):
    permission_classes = STAFF_PERMISSIONS
    # Informational: `HrModulesEnabled` in STAFF_PERMISSIONS enforces both module flags.
    required_feature = FEATURE
    required_permission = "school.settings.view"
    required_permission_map = {"patch": AnyOf(SCHOOL_SETTINGS_UPDATE, "hr.settings.update")}
    serializer_class = HrSettingsSerializer

    @extend_schema(summary="Read the HR settings", responses={200: HrSettingsSerializer})
    def get(self, request: Request) -> Response:
        return ActionResponse.ok(services.settings_payload(services.hr_settings()))

    @extend_schema(
        summary="Change the HR settings",
        request=HrSettingsUpdateSerializer,
        responses={200: HrSettingsSerializer},
    )
    def patch(self, request: Request) -> Response:
        if services.LEAVE_YEAR_KEY in request.data and SCHOOL_SETTINGS_UPDATE not in (
            effective_permission_keys(request.user)
        ):
            raise PermissionDenied(LEAVE_YEAR_NEEDS_SCHOOL_KEY)
        body = HrSettingsUpdateSerializer(
            data=request.data, context={"tenant_id": request.tenant.pk}
        )
        body.is_valid(raise_exception=True)

        with transaction.atomic():
            row, before, after = services.update_hr_settings(
                tenant_id=request.tenant.pk,
                changes=_as_stored(body.validated_data),
                actor_id=request.user.pk,
            )

        record_audit(
            request,
            "update",
            row,
            before=services.settings_payload(services.hr_settings_from(before)),
            after=services.settings_payload(services.hr_settings_from(after)),
        )
        return ActionResponse.ok(
            services.settings_payload(services.hr_settings_from(after)),
            message="HR settings updated.",
        )
