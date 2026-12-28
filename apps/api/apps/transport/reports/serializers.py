"""`/transport-reports/{kind}`: the query, the export body and one row serializer per kind.

Each row serializer mirrors its builder's dict field for field. `kind` is the discriminator the
view adds; `REPORT_ROW_SERIALIZERS` is the runtime dispatch (ADR-0022).
"""

from __future__ import annotations

import datetime

from rest_framework import serializers

from apps.transport.models import (
    RouteShift,
    RouteStatus,
    VehicleOwnership,
    VehicleStatus,
    VehicleType,
)
from apps.transport.reports import builders
from apps.transport.reports.reconciliation import ReconciliationState
from core.exports import tabular


class TransportReportQuerySerializer(serializers.Serializer):
    """The report's `kind` comes from the path, in `context["kind"]`."""

    start_date = serializers.DateField(
        required=False, help_text="Required for maintenance-cost and billing-reconciliation."
    )
    end_date = serializers.DateField(
        required=False,
        help_text=(
            "Required for maintenance-cost and billing-reconciliation, which covers every "
            "month the two dates touch."
        ),
    )
    on = serializers.DateField(
        required=False, help_text="route-utilization only: the day. Today when left out."
    )
    campus = serializers.UUIDField(
        required=False,
        help_text="The vehicle's or route's campus; the student's in billing-reconciliation.",
    )
    status = serializers.ChoiceField(
        choices=VehicleStatus.choices, required=False, help_text="fleet-register only."
    )

    def validate(self, attrs: dict) -> dict:
        start, end = attrs.get("start_date"), attrs.get("end_date")
        if self.context["kind"] in builders.PERIOD_KINDS:
            missing = [name for name in ("start_date", "end_date") if attrs.get(name) is None]
            if missing:
                raise serializers.ValidationError(dict.fromkeys(missing, "This field is required."))
        if start is not None and end is not None:
            if end < start:
                raise serializers.ValidationError({"end_date": "The range ends before it starts."})
            if (end - start).days + 1 > builders.MAX_REPORT_RANGE_DAYS:
                raise serializers.ValidationError(
                    {
                        "end_date": (
                            f"The range may span at most {builders.MAX_REPORT_RANGE_DAYS} days."
                        )
                    }
                )
        return attrs

    def filters(self) -> builders.ReportFilters:
        data = self.validated_data
        return builders.ReportFilters(
            start_date=data.get("start_date"),
            end_date=data.get("end_date"),
            on=data.get("on"),
            campus_id=data.get("campus"),
            status=data.get("status"),
        )


class BillRidersSerializer(serializers.Serializer):
    month = serializers.DateField(help_text="Any day in the month to bill.")
    campus = serializers.UUIDField(required=False, help_text="The students' campus.")

    def validate_month(self, value: datetime.date) -> datetime.date:
        return value.replace(day=1)


class RidersToBillSerializer(serializers.Serializer):
    riders = serializers.IntegerField(help_text="Students the bulk action would bill.")
    no_fee_structure = serializers.IntegerField(
        help_text="Riders it leaves out: no active fee structure covers their class and campus."
    )
    no_price = serializers.IntegerField(
        help_text="Riders it leaves out: a ride of theirs has no price."
    )


class TransportReportExportSerializer(TransportReportQuerySerializer):
    """`POST /transport-reports/{kind}:export`: the same filters, and the file format."""

    format = serializers.ChoiceField(
        choices=[(key, key) for key in tabular.FORMATS], required=False, default="csv"
    )


def _report_kind(kind: str) -> serializers.ChoiceField:
    """A one-value choice, so the schema names each row type's `kind`."""
    return serializers.ChoiceField(choices=[(kind, kind)], read_only=True)


def _money(**options) -> serializers.DecimalField:
    return serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True, **options)


class FleetRegisterRowSerializer(serializers.Serializer):
    kind = _report_kind(builders.FLEET_REGISTER)
    vehicle_id = serializers.UUIDField(read_only=True)
    registration_no = serializers.CharField(read_only=True)
    vehicle_type = serializers.ChoiceField(choices=VehicleType.choices, read_only=True)
    make_model = serializers.CharField(read_only=True, allow_blank=True)
    capacity = serializers.IntegerField(read_only=True)
    campus_name = serializers.CharField(
        read_only=True, allow_null=True, help_text="Null: shared by every campus."
    )
    ownership = serializers.ChoiceField(choices=VehicleOwnership.choices, read_only=True)
    status = serializers.ChoiceField(choices=VehicleStatus.choices, read_only=True)
    insurance_expiry = serializers.DateField(read_only=True, allow_null=True)
    fitness_expiry = serializers.DateField(read_only=True, allow_null=True)


class RouteUtilizationRowSerializer(serializers.Serializer):
    kind = _report_kind(builders.ROUTE_UTILIZATION)
    route_id = serializers.UUIDField(read_only=True)
    route_name = serializers.CharField(read_only=True)
    campus_name = serializers.CharField(
        read_only=True, allow_null=True, help_text="Null: shared by every campus."
    )
    shift = serializers.ChoiceField(choices=RouteShift.choices, read_only=True)
    status = serializers.ChoiceField(choices=RouteStatus.choices, read_only=True)
    registration_no = serializers.CharField(read_only=True, allow_null=True)
    seats = serializers.IntegerField(
        read_only=True, allow_null=True, help_text="Null: the route has no vehicle."
    )
    seats_taken = serializers.IntegerField(
        read_only=True, help_text="Riders on the day, requests included."
    )
    seats_free = serializers.IntegerField(read_only=True, allow_null=True)
    utilization_percent = serializers.DecimalField(
        max_digits=7, decimal_places=1, read_only=True, allow_null=True
    )


class VehicleMaintenanceCostRowSerializer(serializers.Serializer):
    kind = _report_kind(builders.MAINTENANCE_COST)
    vehicle_id = serializers.UUIDField(read_only=True)
    registration_no = serializers.CharField(read_only=True)
    campus_name = serializers.CharField(
        read_only=True, allow_null=True, help_text="Null: shared by every campus."
    )
    jobs = serializers.IntegerField(read_only=True, help_text="Work completed in the period.")
    cost = _money(help_text="Net of tax.")
    tax_amount = _money()
    total = _money()
    distance_km = serializers.IntegerField(
        read_only=True,
        allow_null=True,
        help_text="Between the period's first and last readings; null with fewer than two.",
    )
    cost_per_km = _money(allow_null=True, help_text="`total` over `distance_km`.")
    downtime_days = serializers.IntegerField(read_only=True)


class BillingReconciliationRowSerializer(serializers.Serializer):
    kind = _report_kind(builders.BILLING_RECONCILIATION)
    student_id = serializers.UUIDField(read_only=True)
    admission_number = serializers.CharField(read_only=True)
    student_name = serializers.CharField(read_only=True)
    session_name = serializers.CharField(read_only=True)
    month = serializers.DateField(read_only=True, help_text="First of the month.")
    routes = serializers.CharField(read_only=True, help_text="Comma-separated route names.")
    state = serializers.ChoiceField(choices=ReconciliationState.choices, read_only=True)
    expected_amount = _money(
        help_text=(
            "What the month's rides come to, before discounts. Leaves out rides with no price."
        )
    )
    invoiced_amount = _money(help_text="Transport charges on live invoices, before discounts.")
    waived_amount = _money()
    unbilled_amount = _money()
    over_billed_amount = _money(allow_null=True, help_text="Null: a ride has no price yet.")


REPORT_ROW_SERIALIZERS: dict[str, type[serializers.Serializer]] = {
    builders.FLEET_REGISTER: FleetRegisterRowSerializer,
    builders.ROUTE_UTILIZATION: RouteUtilizationRowSerializer,
    builders.MAINTENANCE_COST: VehicleMaintenanceCostRowSerializer,
    builders.BILLING_RECONCILIATION: BillingReconciliationRowSerializer,
}
