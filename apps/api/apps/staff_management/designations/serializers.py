"""`DesignationSerializer` — the tenant-defined designation catalog."""

from __future__ import annotations

from rest_framework import serializers

from apps.staff_management.models import Designation
from apps.staff_management.serializers import READ_ONLY_FIELDS


class DesignationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Designation
        fields = (
            "id",
            "name",
            "code",
            "description",
            "level",
            "is_active",
            "created_at",
            "updated_at",
        )
        read_only_fields = READ_ONLY_FIELDS
        extra_kwargs = {"level": {"min_value": 1}}
