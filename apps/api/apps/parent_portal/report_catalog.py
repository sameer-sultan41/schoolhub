"""The parent-engagement report in the reporting catalog (ADR-0053)."""

from __future__ import annotations

from apps.communication.features import FEATURE as COMMUNICATION_FEATURE
from apps.parent_portal.engagement import parent_engagement
from apps.parent_portal.features import FEATURE
from core.reports.registry import registry
from core.reports.types import (
    ChartSpec,
    Column,
    FilterSpec,
    ReportContext,
    ReportDefinition,
    ReportRows,
)


def _build(context: ReportContext) -> ReportRows:
    chosen = context.filters
    rows = parent_engagement(
        user=context.user,
        permission=context.scope_key,
        tenant=context.tenant,
        start_date=chosen["start_date"],
        end_date=chosen["end_date"],
        campus_id=chosen["campus"],
        class_id=chosen["class"],
        limit=context.limit,
    )
    return ReportRows(rows=rows)


registry.register(
    ReportDefinition(
        key="engagement.parent-engagement",
        title="Parent engagement",
        description=(
            "How many guardians in each class use the parent portal, and how many of the notices "
            "sent to them in the period they have read. A notice counts as read once it is "
            "acknowledged or opened from the notifications list, not when it is only opened on "
            "the Notices page. Only guardians who can sign in now are counted, so an invited one "
            "counts from when they accept. Sign-ins are as of today, whatever the period, and "
            "count only from when SchoolHub began to record them."
        ),
        features=(FEATURE, "module.students", COMMUNICATION_FEATURE),
        # Registered by `apps/reporting_analytics`: the portal has no staff keys of its own.
        view_key="reports.parent-engagement.view",
        export_key="reports.parent-engagement.export",
        filters=(
            FilterSpec("campus", "reference", options="campus"),
            FilterSpec("class", "reference", options="class"),
        ),
        period="range",
        columns=(
            Column("class_name", "text"),
            Column("guardians_with_access", "integer"),
            Column("signed_in_since_recorded", "integer"),
            Column("signed_in_last_30_days", "integer"),
            Column("notices_sent", "integer"),
            Column("notices_read", "integer"),
            Column("read_rate", "percent"),
        ),
        chart=ChartSpec("bar", "class_name", ("read_rate",)),
        build=_build,
    )
)
