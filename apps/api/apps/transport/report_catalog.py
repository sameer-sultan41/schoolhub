"""The transport reports in the reporting catalog (ADR-0053)."""

from __future__ import annotations

from collections.abc import Callable

from apps.transport.features import TRANSPORT_FEATURE
from apps.transport.maintenance.due import jobs_due
from apps.transport.models import VehicleStatus
from apps.transport.reports import builders
from apps.transport.reports.serializers import REPORT_ROW_SERIALIZERS
from apps.transport.scope import REPORT_EXPORT, REPORT_VIEW
from core.rbac.permissions import scope_queryset
from core.reports.registry import registry
from core.reports.tiles import TileContext, TileDefinition, TileValue, tiles
from core.reports.types import Column, FilterSpec, ReportContext, ReportDefinition, ReportRows

FEATURES = (TRANSPORT_FEATURE,)

CAMPUS = FilterSpec("campus", "reference", options="campus")


def _builder(kind: str) -> Callable[[ReportContext], ReportRows]:
    # The reconciliation sorts after it stops, so its own limit would keep no particular rows.
    cuts_unsorted = kind == builders.BILLING_RECONCILIATION

    def build(context: ReportContext) -> ReportRows:
        chosen = context.filters
        rows = builders.build_rows(
            kind,
            filters=builders.ReportFilters(
                start_date=chosen.get("start_date"),
                end_date=chosen.get("end_date"),
                on=chosen.get("as_of"),
                campus_id=chosen["campus"],
                status=chosen.get("status"),
            ),
            user=context.user,
            permission=context.scope_key,
            limit=None if cuts_unsorted else context.limit,
        )[: context.limit]
        shown = REPORT_ROW_SERIALIZERS[kind]([{**row, "kind": kind} for row in rows], many=True)
        return ReportRows(rows=[dict(row) for row in shown.data])

    return build


registry.register(
    ReportDefinition(
        key="transport.fleet-register",
        title=builders.TITLES[builders.FLEET_REGISTER],
        description="Every vehicle, with the dates its insurance and fitness papers expire.",
        features=FEATURES,
        view_key=REPORT_VIEW,
        export_key=REPORT_EXPORT,
        filters=(CAMPUS, FilterSpec("status", "enum", choices=tuple(VehicleStatus.values))),
        period="none",
        columns=(
            Column("registration_no", "text"),
            Column("vehicle_type", "enum"),
            Column("make_model", "text"),
            Column("capacity", "integer"),
            Column("campus_name", "text"),
            Column("ownership", "enum"),
            Column("status", "enum"),
            Column("insurance_expiry", "date"),
            Column("fitness_expiry", "date"),
        ),
        build=_builder(builders.FLEET_REGISTER),
    )
)

registry.register(
    ReportDefinition(
        key="transport.route-utilization",
        title=builders.TITLES[builders.ROUTE_UTILIZATION],
        description="How many seats each route has, and how many are taken on one day.",
        features=FEATURES,
        view_key=REPORT_VIEW,
        export_key=REPORT_EXPORT,
        filters=(CAMPUS,),
        period="as_of",
        columns=(
            Column("route_name", "text"),
            Column("campus_name", "text"),
            Column("shift", "enum"),
            Column("status", "enum"),
            Column("registration_no", "text"),
            Column("seats", "integer"),
            Column("seats_taken", "integer"),
            Column("seats_free", "integer"),
            Column("utilization_percent", "percent"),
        ),
        build=_builder(builders.ROUTE_UTILIZATION),
    )
)

registry.register(
    ReportDefinition(
        key="transport.maintenance-cost",
        title=builders.TITLES[builders.MAINTENANCE_COST],
        description="What each vehicle cost to maintain, per kilometer, and its days off the road.",
        features=FEATURES,
        view_key=REPORT_VIEW,
        export_key=REPORT_EXPORT,
        filters=(CAMPUS,),
        period="range",
        max_days=builders.MAX_REPORT_RANGE_DAYS,
        columns=(
            Column("registration_no", "text"),
            Column("campus_name", "text"),
            Column("jobs", "integer"),
            Column("cost", "money"),
            Column("tax_amount", "money"),
            Column("total", "money"),
            Column("distance_km", "integer"),
            Column("cost_per_km", "money"),
            Column("downtime_days", "integer"),
        ),
        build=_builder(builders.MAINTENANCE_COST),
    )
)

registry.register(
    ReportDefinition(
        key="transport.billing-reconciliation",
        title=builders.TITLES[builders.BILLING_RECONCILIATION],
        description=(
            "What each student's rides come to in each month the dates touch, "
            "against what was billed."
        ),
        features=FEATURES,
        view_key=REPORT_VIEW,
        export_key=REPORT_EXPORT,
        filters=(CAMPUS,),
        period="range",
        max_days=builders.MAX_REPORT_RANGE_DAYS,
        columns=(
            Column("admission_number", "text"),
            Column("student_name", "text"),
            Column("session_name", "text"),
            Column("month", "date"),
            Column("routes", "text"),
            Column("state", "enum"),
            Column("expected_amount", "money"),
            Column("invoiced_amount", "money"),
            Column("waived_amount", "money"),
            Column("unbilled_amount", "money"),
            Column("over_billed_amount", "money"),
        ),
        build=_builder(builders.BILLING_RECONCILIATION),
    )
)


def _maintenance_due(context: TileContext) -> TileValue:
    # As `VehicleMaintenanceViewSet`: work on a vehicle shared by every campus is everyone's.
    jobs = scope_queryset(
        jobs_due(by=context.today),
        context.user,
        permission=context.view_key,
        campus_field="vehicle__campus_id",
        campus_allows_null=True,
    )
    return {"maintenance_jobs_due": jobs.count()}


# No `report_period`: the costs are of work done, and no period of theirs holds the work due.
tiles.register(
    TileDefinition(
        key="transport.maintenance-due",
        title="Vehicle maintenance due",
        features=FEATURES,
        view_key=REPORT_VIEW,
        report_key="transport.maintenance-cost",
        figures=(Column("maintenance_jobs_due", "integer"),),
        value=_maintenance_due,
    )
)
