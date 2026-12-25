"""What each report is made of. The routes and the export job both read it."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from rest_framework import serializers

from apps.library.exports.jobs import FINE_REPORT_EXPORT_JOB, REPORT_EXPORT_JOB
from apps.library.reports.filters import ReportFilters
from apps.library.reports.serializers import (
    CirculationRowSerializer,
    CirculationTotalsSerializer,
    OverdueRowSerializer,
    OverdueTotalsSerializer,
    StockAuditReportRowSerializer,
    StockAuditReportTotalsSerializer,
    UtilizationRowSerializer,
    UtilizationTotalsSerializer,
)
from apps.library.reports.services.circulation import circulation_report
from apps.library.reports.services.overdue import overdue_report
from apps.library.reports.services.scope import ReportResult, ReportScope
from apps.library.reports.services.stock_audits import stock_audit_report
from apps.library.reports.services.utilization import utilization_report
from apps.library.views import FINE_REPORT_VIEW, REPORT_VIEW


@dataclass(frozen=True)
class Report:
    kind: str
    title: str
    #: An export holds only rows this key also lets the caller read.
    view_key: str
    export_job: str
    build: Callable[[ReportScope], ReportResult]
    row_serializer: type[serializers.Serializer]
    totals_serializer: type[serializers.Serializer]

    def shown(self, rows: Any, filters: ReportFilters) -> list[dict[str, Any]]:
        """Rows as the API and the file both show them."""
        context = {"as_of": filters.as_of}
        return list(self.row_serializer(rows, many=True, context=context).data)


CIRCULATION = Report(
    kind="circulation",
    title="Library circulation",
    view_key=REPORT_VIEW,
    export_job=REPORT_EXPORT_JOB,
    build=circulation_report,
    row_serializer=CirculationRowSerializer,
    totals_serializer=CirculationTotalsSerializer,
)
OVERDUE = Report(
    kind="overdue",
    title="Overdue library books",
    view_key=FINE_REPORT_VIEW,
    export_job=FINE_REPORT_EXPORT_JOB,
    build=overdue_report,
    row_serializer=OverdueRowSerializer,
    totals_serializer=OverdueTotalsSerializer,
)
UTILIZATION = Report(
    kind="utilization",
    title="Library utilisation",
    view_key=REPORT_VIEW,
    export_job=REPORT_EXPORT_JOB,
    build=utilization_report,
    row_serializer=UtilizationRowSerializer,
    totals_serializer=UtilizationTotalsSerializer,
)
STOCK_AUDIT = Report(
    kind="stock-audit",
    title="Library stock audits",
    view_key=REPORT_VIEW,
    export_job=REPORT_EXPORT_JOB,
    build=stock_audit_report,
    row_serializer=StockAuditReportRowSerializer,
    totals_serializer=StockAuditReportTotalsSerializer,
)

REPORTS = {report.kind: report for report in (CIRCULATION, OVERDUE, UTILIZATION, STOCK_AUDIT)}
