"""Serializers for `/drivers`. Shape only: the rules live in `services.py`."""

from __future__ import annotations

from rest_framework import serializers

from apps.staff_management.models import Staff
from apps.staff_management.services import STAFF_SCOPE
from apps.transport.models import Driver
from core.rbac.permissions import scope_queryset


class ReachableStaffField(serializers.PrimaryKeyRelatedField):
    """A staff member the caller may read; anyone else's id "does not exist" (ADR-0031).

    On an update only the record's own staff member is accepted: it never changes hands.
    """

    def get_queryset(self):
        driver = getattr(self.parent, "instance", None)
        if isinstance(driver, Driver):
            return Staff.objects.filter(pk=driver.staff_id)
        request = self.context.get("request")
        if request is None:
            return Staff.objects.none()
        return scope_queryset(
            Staff.objects.alive(), request.user, permission="staff.staff.view", **STAFF_SCOPE
        )


class DriverSerializer(serializers.ModelSerializer):
    staff_id = ReachableStaffField(source="staff")
    staff_name = serializers.SerializerMethodField()
    employee_number = serializers.CharField(source="staff.employee_number", read_only=True)
    campus_id = serializers.UUIDField(source="staff.campus_id", read_only=True)

    class Meta:
        model = Driver
        fields = (
            "id",
            "staff_id",
            "staff_name",
            "employee_number",
            "campus_id",
            "transport_role",
            "license_no",
            "license_type",
            "license_expiry",
            "verification_date",
            "status",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")

    def get_staff_name(self, driver: Driver) -> str:
        return f"{driver.staff.first_name} {driver.staff.last_name}".strip()
