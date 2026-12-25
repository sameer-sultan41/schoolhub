"use client";

import { useTranslations } from "next-intl";

import { ReportGrid, type ReportGridPaging } from "@/components/reports/report-grid";
import type { InlineTransportReport } from "@/services";
import { transportRowsOfKind } from "@/services/modules/transport/reports/transport-reports-helper";
import { useTransportReportColumns } from "./transport-report-columns";

export interface TransportReportTableProps extends ReportGridPaging {
  report: InlineTransportReport;
}

/** An inline report's rows, narrowed on `row.kind`, in the shared `ReportGrid`. */
export function TransportReportTable({ report, ...paging }: TransportReportTableProps) {
  const t = useTranslations("transport.reports");
  const columns = useTransportReportColumns();
  const { kind, rows } = report;
  const grid = {
    ...paging,
    title: t(`kinds.${kind}`),
    emptyDescription: t("emptyDescription"),
  };

  switch (kind) {
    case "fleet-register":
      return (
        <ReportGrid rows={transportRowsOfKind(rows, kind)} columns={columns[kind]} {...grid} />
      );
    case "route-utilization":
      return (
        <ReportGrid rows={transportRowsOfKind(rows, kind)} columns={columns[kind]} {...grid} />
      );
    case "maintenance-cost":
      return (
        <ReportGrid rows={transportRowsOfKind(rows, kind)} columns={columns[kind]} {...grid} />
      );
    case "billing-reconciliation":
      return (
        <ReportGrid rows={transportRowsOfKind(rows, kind)} columns={columns[kind]} {...grid} />
      );
  }
}
