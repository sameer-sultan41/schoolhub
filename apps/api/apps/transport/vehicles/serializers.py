"""Serializers for `/vehicles`. Shape only: the rules live in `services.py`."""

from __future__ import annotations

from rest_framework import serializers

from apps.school_organization.models import Campus
from apps.transport.fields import AliveRowField
from apps.transport.models import Vehicle
from core.files.models import File


class VehicleSerializer(serializers.ModelSerializer):
    capacity = serializers.IntegerField(min_value=1, max_value=32767)
    campus_id = AliveRowField(
        queryset=Campus.objects, source="campus", allow_null=True, required=False
    )
    registration_file_id = AliveRowField(
        queryset=File.objects, source="registration_file", allow_null=True, required=False
    )
    insurance_file_id = AliveRowField(
        queryset=File.objects, source="insurance_file", allow_null=True, required=False
    )

    class Meta:
        model = Vehicle
        fields = (
            "id",
            "registration_no",
            "vehicle_type",
            "make_model",
            "capacity",
            "campus_id",
            "ownership",
            "insurance_expiry",
            "fitness_expiry",
            "registration_file_id",
            "insurance_file_id",
            "gps_device_id",
            "status",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "status", "created_at", "updated_at")
