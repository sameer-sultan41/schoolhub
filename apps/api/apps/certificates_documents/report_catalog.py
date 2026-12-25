"""The certificate reports in the reporting catalog (ADR-0053).

The issuance register's `issued_by` filter is left out: the catalog has no list of people to
choose from.
"""

from __future__ import annotations

from collections.abc import Callable

from apps.certificates_documents.features import CERTIFICATES_FEATURE
from apps.certificates_documents.models import TemplateCategory
from apps.certificates_documents.reports import builders
from core.reports.registry import registry
from core.reports.tiles import TileContext, TileDefinition, TileValue, tiles
from core.reports.types import Column, FilterSpec, ReportContext, ReportDefinition, ReportRows

FEATURES = (CERTIFICATES_FEATURE,)


def _builder(kind: str) -> Callable[[ReportContext], ReportRows]:
    def build(context: ReportContext) -> ReportRows:
        chosen = context.filters
        rows = builders.build_rows(
            kind,
            filters=builders.ReportFilters(
                start_date=chosen.get("start_date"),
                end_date=chosen.get("end_date"),
                certificate_type=chosen.get("certificate_type"),
                class_id=chosen.get("class"),
                section_id=chosen.get("section"),
            ),
            user=context.user,
            tenant=context.tenant,
            limit=context.limit,
        )
        return ReportRows(rows=rows)

    return build


# Each report has one key, for reading and exporting alike; its builder scopes by that key.
registry.register(
    ReportDefinition(
        key="certificates.issuance",
        title=builders.REPORTS[builders.ISSUANCE].title,
        description="Every certificate issued in the period, with who issued it.",
        features=FEATURES,
        view_key=builders.REPORTS[builders.ISSUANCE].permission,
        export_key=builders.REPORTS[builders.ISSUANCE].permission,
        filters=(
            FilterSpec("certificate_type", "enum", choices=tuple(TemplateCategory.values)),
            FilterSpec("class", "reference", options="class"),
            FilterSpec("section", "reference", options="section"),
        ),
        period="range",
        max_days=builders.MAX_REPORT_RANGE_DAYS,
        columns=(
            Column("serial_number", "text"),
            Column("certificate_type", "enum"),
            Column("holder_name", "text"),
            Column("issued_on", "date"),
            # Already a name: the builder looks it up.
            Column("issued_by", "text"),
            Column("is_duplicate", "boolean"),
            Column("status", "enum"),
        ),
        build=_builder(builders.ISSUANCE),
    )
)

registry.register(
    ReportDefinition(
        key="certificates.pending-ageing",
        title=builders.REPORTS[builders.PENDING_AGEING].title,
        description="Documents waiting for approval today, longest waiting first.",
        features=FEATURES,
        view_key=builders.REPORTS[builders.PENDING_AGEING].permission,
        export_key=builders.REPORTS[builders.PENDING_AGEING].permission,
        filters=(),
        period="none",
        columns=(
            Column("template_name", "text"),
            Column("certificate_type", "enum"),
            Column("holder_name", "text"),
            Column("current_level", "integer"),
            Column("level_count", "integer"),
            Column("submitted_on", "date"),
            Column("days_waiting", "integer"),
        ),
        build=_builder(builders.PENDING_AGEING),
    )
)

registry.register(
    ReportDefinition(
        key="certificates.revocations",
        title=builders.REPORTS[builders.REVOCATIONS].title,
        description="Certificates revoked in the period, with who revoked them and why.",
        features=FEATURES,
        view_key=builders.REPORTS[builders.REVOCATIONS].permission,
        export_key=builders.REPORTS[builders.REVOCATIONS].permission,
        filters=(),
        period="range",
        max_days=builders.MAX_REPORT_RANGE_DAYS,
        columns=(
            Column("serial_number", "text"),
            Column("certificate_type", "enum"),
            Column("holder_name", "text"),
            Column("issued_on", "date"),
            Column("revoked_on", "date"),
            Column("revoked_by", "text"),
            Column("reason", "text"),
        ),
        build=_builder(builders.REVOCATIONS),
    )
)

registry.register(
    ReportDefinition(
        key="certificates.template-usage",
        title=builders.REPORTS[builders.TEMPLATE_USAGE].title,
        description="Documents made and issued from each template version in the period.",
        features=FEATURES,
        view_key=builders.REPORTS[builders.TEMPLATE_USAGE].permission,
        export_key=builders.REPORTS[builders.TEMPLATE_USAGE].permission,
        filters=(),
        period="range",
        max_days=builders.MAX_REPORT_RANGE_DAYS,
        columns=(
            Column("template_name", "text"),
            Column("template_code", "text"),
            Column("certificate_type", "enum"),
            Column("locale", "text"),
            Column("version", "integer"),
            Column("generated_count", "integer"),
            Column("issued_count", "integer"),
        ),
        build=_builder(builders.TEMPLATE_USAGE),
    )
)


def _pending(context: TileContext) -> TileValue:
    documents = builders.pending_documents(context.user, context.tenant)
    return {"pending_documents": documents.count()}


tiles.register(
    TileDefinition(
        key="certificates.pending",
        title="Certificates waiting for approval",
        features=FEATURES,
        view_key=builders.REPORTS[builders.PENDING_AGEING].permission,
        report_key="certificates.pending-ageing",
        figures=(Column("pending_documents", "integer"),),
        value=_pending,
    )
)
