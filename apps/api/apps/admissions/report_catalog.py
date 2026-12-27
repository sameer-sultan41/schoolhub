"""The admissions reports and campaigns in the reporting catalog (ADR-0053)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from django.db.models import QuerySet

from apps.admissions.models import AdmissionCampaign, EnquirySource
from apps.admissions.reports import services
from apps.admissions.reports.serializers import ROW_SERIALIZERS
from apps.admissions.views import FEATURE
from core.rbac.models import User
from core.rbac.permissions import scope_queryset
from core.reports import options
from core.reports.registry import registry
from core.reports.tiles import TileContext, TileDefinition, TileValue, tiles
from core.reports.types import (
    ChartSpec,
    Column,
    FilterSpec,
    ReportContext,
    ReportDefinition,
    ReportRows,
)

FEATURES = (FEATURE,)
REPORT_VIEW_KEY = "admissions.report.view"
REPORT_EXPORT_KEY = "admissions.report.export"

PLACEMENT = (
    FilterSpec("campaign", "reference", options="campaign"),
    FilterSpec("session", "reference", options="session"),
    FilterSpec("campus", "reference", options="campus"),
    FilterSpec("class", "reference", options="class"),
)
SOURCE = FilterSpec("source", "enum", choices=tuple(EnquirySource.values))


def _stage(kind: str) -> FilterSpec:
    return FilterSpec("stage", "enum", choices=services.STAGE_CHOICES[kind])


def _campaigns(user: User, permission: str) -> QuerySet[Any]:
    # A campaign without a campus is every campus's, as on `/admission-campaigns`.
    rows = scope_queryset(
        AdmissionCampaign.objects.alive(), user, permission=permission, campus_allows_null=True
    )
    return rows.select_related("academic_session", "campus").order_by("-start_date", "name", "pk")


def _campaign_label(campaign: AdmissionCampaign) -> str:
    # One name can repeat across sessions and campuses.
    place = "" if campaign.campus is None else f", {campaign.campus.name}"
    return f"{campaign.name} ({campaign.academic_session.name}{place})"


options.register_queryset(
    "campaign",
    _campaigns,
    label=_campaign_label,
    search_fields=("name", "academic_session__name", "campus__name"),
)


def _builder(kind: str) -> Callable[[ReportContext], ReportRows]:
    def build(context: ReportContext) -> ReportRows:
        chosen = context.filters
        rows = services.build_report_rows(
            kind=kind,
            filters=services.AdmissionReportFilters(
                timezone=context.tenant.timezone,
                campaign_id=chosen["campaign"],
                academic_session_id=chosen["session"],
                campus_id=chosen["campus"],
                class_id=chosen["class"],
                source=chosen.get("source"),
                stage=chosen.get("stage"),
                date_from=chosen.get("start_date"),
                date_to=chosen.get("end_date"),
            ),
            user=context.user,
            permission=context.scope_key,
            limit=context.limit,
        )
        return ReportRows(rows=ROW_SERIALIZERS[kind](rows, many=True).data)

    return build


registry.register(
    ReportDefinition(
        key="admissions.funnel",
        title="Admissions funnel",
        description="How many enquiries became leads, applications and enrolled students.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=(*PLACEMENT, SOURCE),
        period="range",
        columns=(
            Column("stage", "enum"),
            Column("count", "integer"),
            Column("conversion_rate", "percent"),
            Column("overall_rate", "percent"),
        ),
        chart=ChartSpec("bar", "stage", ("count",)),
        compare_on="stage",
        build=_builder(services.FUNNEL),
    )
)

registry.register(
    ReportDefinition(
        key="admissions.campaign-performance",
        title="Campaign performance",
        description="Each campaign's volumes, conversion and seats filled against its target.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=(*PLACEMENT, SOURCE),
        period="range",
        columns=(
            Column("campaign_name", "text"),
            Column("academic_session", "text"),
            Column("campus", "text"),
            Column("status", "enum"),
            Column("enquiries", "integer"),
            Column("leads", "integer"),
            Column("applications", "integer"),
            Column("interviewed", "integer"),
            Column("accepted", "integer"),
            Column("enrolled", "integer"),
            Column("conversion_rate", "percent"),
            Column("seats_target", "integer"),
            Column("seats_filled", "integer"),
            Column("seat_fill_rate", "percent"),
        ),
        build=_builder(services.CAMPAIGN_PERFORMANCE),
    )
)

registry.register(
    ReportDefinition(
        key="admissions.lead-pipeline",
        title="Lead pipeline",
        description="Leads by owner and stage, with the follow-ups that are overdue now.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=(*PLACEMENT, SOURCE, _stage(services.LEAD_PIPELINE)),
        period="range",
        columns=(
            Column("owner_name", "text"),
            Column("stage", "enum"),
            Column("leads", "integer"),
            Column("overdue_follow_ups", "integer"),
        ),
        build=_builder(services.LEAD_PIPELINE),
    )
)

registry.register(
    ReportDefinition(
        key="admissions.application-register",
        title="Application register",
        description="Every application with its documents, interview and decision.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        also_keys=(services.APPLICATION_VIEW_PERMISSION,),
        filters=(*PLACEMENT, SOURCE, _stage(services.APPLICATION_REGISTER)),
        period="range",
        columns=(
            Column("application_no", "text"),
            Column("applicant_name", "text"),
            Column("guardian_name", "text"),
            Column("guardian_phone", "text"),
            Column("campaign_name", "text"),
            Column("class_name", "text"),
            Column("campus", "text"),
            Column("status", "enum"),
            Column("submitted_at", "datetime"),
            Column("documents_verified", "integer"),
            Column("documents_pending", "integer"),
            Column("documents_rejected", "integer"),
            Column("interview_status", "enum"),
            Column("interview_score", "decimal"),
            Column("decision", "enum"),
            Column("decision_status", "enum"),
            Column("offer_expires_at", "datetime"),
        ),
        build=_builder(services.APPLICATION_REGISTER),
    )
)

registry.register(
    ReportDefinition(
        key="admissions.interview-outcomes",
        title="Interview outcomes",
        description="Each interviewer's interviews per day, with their results.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=PLACEMENT,
        period="range",
        columns=(
            Column("date", "date"),
            Column("interviewer_name", "text"),
            Column("scheduled", "integer"),
            Column("completed", "integer"),
            Column("no_show", "integer"),
            Column("canceled", "integer"),
            Column("recommended", "integer"),
            Column("average_score", "decimal"),
        ),
        build=_builder(services.INTERVIEW_OUTCOMES),
    )
)

registry.register(
    ReportDefinition(
        key="admissions.waitlist",
        title="Waitlist",
        description="The waitlist of each campaign and class in order, with lapsed offers.",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        export_key=REPORT_EXPORT_KEY,
        filters=PLACEMENT,
        period="none",
        columns=(
            Column("campaign_name", "text"),
            Column("class_name", "text"),
            Column("waitlist_position", "integer"),
            Column("application_no", "text"),
            Column("applicant_name", "text"),
            Column("waitlisted_at", "datetime"),
            Column("offers_lapsed_in_class", "integer"),
            Column("last_lapsed_offer_expired_at", "datetime"),
        ),
        build=_builder(services.WAITLIST),
    )
)


def _open_applications(context: TileContext) -> TileValue:
    count = services.open_application_count(user=context.user, permission=context.view_key)
    return {"open_applications": count}


tiles.register(
    TileDefinition(
        key="admissions.open-applications",
        title="Open applications",
        features=FEATURES,
        view_key=REPORT_VIEW_KEY,
        report_key="admissions.funnel",
        figures=(Column("open_applications", "integer"),),
        value=_open_applications,
    )
)
