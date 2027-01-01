"""Serializers for `/routes`. Shape only: the rules live in the services."""

from __future__ import annotations

from decimal import Decimal

from django.db.models import Q
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.school_organization.models import Campus
from apps.transport.fields import AliveRowField, ReachableRowField
from apps.transport.models import Driver, Route, TripShift, Vehicle
from apps.transport.routes.allocation import RouteWarning, UncoveredReason
from apps.transport.routes.delays import MAX_DELAY_MINUTES, MIN_DELAY_MINUTES, DelayReason
from apps.transport.scope import reachable_drivers, reachable_vehicles


def _full_name(driver: Driver | None) -> str | None:
    if driver is None:
        return None
    return f"{driver.staff.first_name} {driver.staff.last_name}".strip()


class RouteSerializer(serializers.ModelSerializer):
    campus_id = AliveRowField(
        queryset=Campus.objects, source="campus", allow_null=True, required=False
    )
    default_fee_amount = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal("0"), allow_null=True, required=False
    )
    vehicle_registration_no = serializers.CharField(
        source="vehicle.registration_no", read_only=True, allow_null=True, default=None
    )
    vehicle_capacity = serializers.IntegerField(
        source="vehicle.capacity", read_only=True, allow_null=True, default=None
    )
    rider_count = serializers.SerializerMethodField(
        help_text="Seats taken on the route's busiest day from today, requests included."
    )
    driver_name = serializers.SerializerMethodField()
    attendant_name = serializers.SerializerMethodField()
    uncovered_reasons = serializers.SerializerMethodField(
        help_text="Why the route cannot run today as allocated; empty when it can. A reader who "
        "may not see the driver's record gets `driver_unavailable` for any reason about the driver."
    )
    warnings = serializers.SerializerMethodField(
        help_text="Expired papers of the route's vehicle. These alone do not stop it running."
    )

    class Meta:
        model = Route
        fields = (
            "id",
            "name",
            "code",
            "campus_id",
            "shift",
            "default_fee_amount",
            "status",
            "vehicle_id",
            "vehicle_registration_no",
            "vehicle_capacity",
            "rider_count",
            "driver_id",
            "driver_name",
            "attendant_id",
            "attendant_name",
            "uncovered_reasons",
            "warnings",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id",
            "vehicle_id",
            "driver_id",
            "attendant_id",
            "created_at",
            "updated_at",
        )

    def get_rider_count(self, route: Route) -> int:
        # The viewset counts the whole page in one query.
        count: int = self.context.get("riders", {}).get(route.pk, 0)
        return count

    def get_driver_name(self, route: Route) -> str | None:
        return _full_name(route.driver)

    def get_attendant_name(self, route: Route) -> str | None:
        return _full_name(route.attendant)

    @extend_schema_field(
        serializers.ListField(child=serializers.ChoiceField(choices=UncoveredReason.choices))
    )
    def get_uncovered_reasons(self, route: Route) -> list[str]:
        # The viewset works them out for the whole page in one query.
        found: list[str] = self.context.get("uncovered", {}).get(route.pk, [])
        return found

    @extend_schema_field(
        serializers.ListField(child=serializers.ChoiceField(choices=RouteWarning.choices))
    )
    def get_warnings(self, route: Route) -> list[str]:
        found: list[str] = self.context.get("route_warnings", {}).get(route.pk, [])
        return found


class ReachableVehicleField(ReachableRowField):
    model = Vehicle

    def reachable(self, user):
        return reachable_vehicles(user)


class ReachableDriverField(ReachableRowField):
    model = Driver

    def reachable(self, user):
        return reachable_drivers(user).select_related("staff")


class KeepsItsRowMixin:
    """A slot also takes back the row it already holds, which the caller may be unable to read.

    The view passes the route as context.
    """

    def get_queryset(self):
        reached = super().get_queryset()
        route = self.context.get("route")
        held = getattr(route, f"{self.source}_id", None)
        if held is None:
            return reached
        return self.model.objects.filter(Q(pk__in=reached.values("pk")) | Q(pk=held))


class VehicleSlotField(KeepsItsRowMixin, ReachableVehicleField):
    pass


class DriverSlotField(KeepsItsRowMixin, ReachableDriverField):
    pass


class AllocateRouteSerializer(serializers.Serializer):
    """`POST /routes/{id}:allocate`. Null clears a slot; a slot left out stays as it is."""

    vehicle_id = VehicleSlotField(
        source="vehicle", pk_field=serializers.UUIDField(), allow_null=True, required=False
    )
    driver_id = DriverSlotField(
        source="driver", pk_field=serializers.UUIDField(), allow_null=True, required=False
    )
    attendant_id = DriverSlotField(
        source="attendant", pk_field=serializers.UUIDField(), allow_null=True, required=False
    )


class ReportDelaySerializer(serializers.Serializer):
    """`POST /routes/{id}:report-delay`."""

    shift = serializers.ChoiceField(choices=TripShift.choices)
    minutes = serializers.IntegerField(min_value=MIN_DELAY_MINUTES, max_value=MAX_DELAY_MINUTES)
    reason = serializers.ChoiceField(choices=DelayReason.choices)


class DelayReportedSerializer(serializers.Serializer):
    riders = serializers.IntegerField(
        read_only=True, help_text="Students riding today; their families are being told."
    )


class ManifestQuerySerializer(serializers.Serializer):
    """`GET /routes/{id}/manifest`."""

    shift = serializers.ChoiceField(choices=TripShift.choices)
    date = serializers.DateField(
        required=False,
        help_text="Today when left out. The route's driver and attendant may ask for today only.",
    )
    format = serializers.ChoiceField(choices=["json", "pdf"], default="json")


class ManifestRowSerializer(serializers.Serializer):
    student_name = serializers.CharField(read_only=True)
    class_name = serializers.CharField(read_only=True, allow_null=True)
    section_name = serializers.CharField(read_only=True, allow_null=True)
    stop_name = serializers.CharField(read_only=True)
    time = serializers.TimeField(read_only=True, allow_null=True)
    emergency_phone = serializers.CharField(read_only=True, allow_null=True)


class ManifestSerializer(serializers.Serializer):
    route_id = serializers.UUIDField(read_only=True)
    route_name = serializers.CharField(read_only=True)
    date = serializers.DateField(read_only=True)
    shift = serializers.ChoiceField(choices=TripShift.choices, read_only=True)
    riders = ManifestRowSerializer(many=True, read_only=True)
