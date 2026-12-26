"""Serializers for `/routes/{id}/route-stops`."""

from __future__ import annotations

from decimal import Decimal

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.transport.models import RouteStop
from apps.transport.route_stops.services import StopWarning


class RouteStopSerializer(serializers.ModelSerializer):
    fee_amount = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal("0"), allow_null=True, required=False
    )
    latitude = serializers.DecimalField(
        max_digits=9,
        decimal_places=6,
        min_value=Decimal("-90"),
        max_value=Decimal("90"),
        allow_null=True,
        required=False,
    )
    longitude = serializers.DecimalField(
        max_digits=9,
        decimal_places=6,
        min_value=Decimal("-180"),
        max_value=Decimal("180"),
        allow_null=True,
        required=False,
    )
    warnings = serializers.SerializerMethodField(
        help_text="Times out of order along the route; advice, never a refusal."
    )

    class Meta:
        model = RouteStop
        fields = (
            "id",
            "route_id",
            "name",
            "sequence",
            "pickup_time",
            "drop_time",
            "latitude",
            "longitude",
            "fee_amount",
            "warnings",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "route_id", "sequence", "created_at", "updated_at")

    @extend_schema_field(
        serializers.ListField(child=serializers.ChoiceField(choices=StopWarning.choices))
    )
    def get_warnings(self, stop: RouteStop) -> list[str]:
        # The viewset works them out for the whole route: one stop alone has no order.
        found: list[str] = self.context.get("stop_warnings", {}).get(stop.pk, [])
        return found


class ReorderStopsSerializer(serializers.Serializer):
    stop_ids = serializers.ListField(
        child=serializers.UUIDField(), help_text="Every stop of the route, in the new order."
    )
