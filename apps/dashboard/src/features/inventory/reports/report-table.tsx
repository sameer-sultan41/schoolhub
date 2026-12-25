"use client";

import { useTranslations } from "next-intl";

import { ReportGrid, type ReportGridPaging } from "@/components/reports/report-grid";
import { enumLabel } from "@/lib/enum-label";
import type { InventoryReportRun } from "@/services";
import { useReportColumns } from "./report-columns";
import { REPORT_KIND_LABEL_KEY } from "./report-labels";

export interface ReportTableProps extends ReportGridPaging {
  report: InventoryReportRun;
}

/** An inline report's rows with its kind's columns, in the shared `ReportGrid`. `report.kind`
 * narrows the rows, so each kind's columns read only the fields its rows carry. */
export function ReportTable({ report, ...paging }: ReportTableProps) {
  const t = useTranslations("inventory");
  const columns = useReportColumns();
  const grid = {
    ...paging,
    title: enumLabel(t, REPORT_KIND_LABEL_KEY, report.kind),
    emptyDescription: t("reports.emptyDescription"),
  };

  switch (report.kind) {
    case "asset-register":
      return <ReportGrid rows={report.rows} columns={columns["asset-register"]} {...grid} />;
    case "stock-valuation":
      return <ReportGrid rows={report.rows} columns={columns["stock-valuation"]} {...grid} />;
    case "stock-consumption":
      return <ReportGrid rows={report.rows} columns={columns["stock-consumption"]} {...grid} />;
    case "procurement":
      return <ReportGrid rows={report.rows} columns={columns.procurement} {...grid} />;
    case "procurement-spend":
      return <ReportGrid rows={report.rows} columns={columns["procurement-spend"]} {...grid} />;
    case "audit-variance":
      return <ReportGrid rows={report.rows} columns={columns["audit-variance"]} {...grid} />;
    case "maintenance-cost":
      return <ReportGrid rows={report.rows} columns={columns["maintenance-cost"]} {...grid} />;
  }
}
