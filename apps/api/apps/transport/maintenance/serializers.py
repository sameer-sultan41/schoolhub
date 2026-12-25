"""Serializers for `/vehicle-maintenance`. Shape only: the rules live in `services.py`."""

from __future__ import annotations

from decimal import Decimal
from functools import cached_property

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.fees_finance.models import ExpenseCategory, PaymentMethod
from apps.transport.fields import AliveRowField
from apps.transport.maintenance.services import shows_suppliers
from apps.transport.models import Vehicle, VehicleMaintenance
from apps.transport.routes.serializers import ReachableVehicleField

# Ten years, and the largest value an integer column holds.
MAX_REPEAT_MONTHS = 120
MAX_ODOMETER_KM = 2_147_483_647


class MaintenanceVehicleField(ReachableVehicleField):
    """On an update only the job's own vehicle is accepted: a job never moves to another."""

    def get_queryset(self):
        job = getattr(self.parent, "instance", None)
        if isinstance(job, VehicleMaintenance):
            return Vehicle.objects.filter(pk=job.vehicle_id)
        return super().get_queryset()


class VehicleMaintenanceSerializer(serializers.ModelSerializer):
    vehicle_id = MaintenanceVehicleField(source="vehicle", pk_field=serializers.UUIDField())
    vehicle_registration_no = serializers.CharField(
        source="vehicle.registration_no", read_only=True
    )
    supplier_id = serializers.UUIDField(
        allow_null=True,
        required=False,
        help_text="The workshop. Null while the inventory module is off, and then a null keeps it.",
    )
    supplier_name = serializers.CharField(
        source="supplier.name", read_only=True, allow_null=True, default=None
    )
    repeat_months = serializers.IntegerField(
        min_value=1, max_value=MAX_REPEAT_MONTHS, allow_null=True, required=False
    )
    payment_method = serializers.SerializerMethodField(help_text="Null until a cost is recorded.")

    class Meta:
        model = VehicleMaintenance
        fields = (
            "id",
            "vehicle_id",
            "vehicle_registration_no",
            "maintenance_type",
            "description",
            "supplier_id",
            "supplier_name",
            "scheduled_on",
            "performed_on",
            "down_from",
            "down_until",
            "odometer_km",
            "cost",
            "tax_amount",
            "expense_category_id",
            "payment_method",
            "expense_id",
            "repeat_months",
            "next_due_on",
            "status",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id",
            "performed_on",
            "down_from",
            "down_until",
            "odometer_km",
            "cost",
            "tax_amount",
            "expense_category_id",
            "expense_id",
            "next_due_on",
            "status",
            "created_at",
            "updated_at",
        )

    @cached_property
    def _shows_suppliers(self) -> bool:
        return shows_suppliers(self.context["request"].tenant.pk)

    def to_representation(self, instance: VehicleMaintenance) -> dict:
        body = super().to_representation(instance)
        if not self._shows_suppliers:
            body["supplier_id"] = body["supplier_name"] = None
        return body

    @extend_schema_field(serializers.ChoiceField(choices=PaymentMethod.choices, allow_null=True))
    def get_payment_method(self, job: VehicleMaintenance) -> str | None:
        return job.payment_method or None


class StartMaintenanceSerializer(serializers.Serializer):
    """`POST /vehicle-maintenance/{id}:start`."""

    down_from = serializers.DateField(
        required=False, help_text="First day off the road; today when left out."
    )


class CompleteMaintenanceSerializer(serializers.Serializer):
    """`POST /vehicle-maintenance/{id}:complete`.

    With a cost and fees-finance on, the category (or its default in the settings), the
    payment method and the tax are required.
    """

    performed_on = serializers.DateField(required=False, help_text="Today when left out.")
    down_from = serializers.DateField(required=False)
    down_until = serializers.DateField(
        required=False, help_text="Last day off the road; the day of the work when left out."
    )
    odometer_km = serializers.IntegerField(min_value=0, max_value=MAX_ODOMETER_KM, required=False)
    cost = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        min_value=Decimal("0"),
        required=False,
        help_text="Net of tax.",
    )
    tax_amount = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal("0"), required=False
    )
    expense_category_id = AliveRowField(
        queryset=ExpenseCategory.objects,
        source="expense_category",
        pk_field=serializers.UUIDField(),
        required=False,
    )
    payment_method = serializers.ChoiceField(choices=PaymentMethod.choices, required=False)


class CorrectOdometerSerializer(serializers.Serializer):
    """`POST /vehicle-maintenance/{id}:correct-odometer`."""

    odometer_km = serializers.IntegerField(min_value=0, max_value=MAX_ODOMETER_KM)
