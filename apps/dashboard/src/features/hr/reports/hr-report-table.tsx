"use client";

import { useTranslations } from "next-intl";

import { ReportGrid, type ReportGridPaging } from "@/components/reports/report-grid";
import type { InlineHrReport } from "@/services";
import { hrRowsOfKind } from "@/services/modules/hr-reports/hr-reports-helper";
import { useHrReportColumns } from "./hr-report-columns";

export interface HrReportTableProps extends ReportGridPaging {
  report: InlineHrReport;
}

/** An inline HR report's rows, narrowed on `row.kind`, in the shared `ReportGrid`. */
export function HrReportTable({ report, ...paging }: HrReportTableProps) {
  const t = useTranslations("hr.reports");
  const columns = useHrReportColumns();
  const { rows } = report;
  const grid = {
    ...paging,
    title: t(`kinds.${report.kind}`),
    emptyDescription: t("emptyDescription"),
  };

  switch (report.kind) {
    case "leave-register":
      return (
        <ReportGrid
          rows={hrRowsOfKind(rows, "leave-register")}
          columns={columns["leave-register"]}
          {...grid}
        />
      );
    case "leave-balance":
      return (
        <ReportGrid
          rows={hrRowsOfKind(rows, "leave-balance")}
          columns={columns["leave-balance"]}
          {...grid}
        />
      );
    case "absence-calendar":
      return (
        <ReportGrid
          rows={hrRowsOfKind(rows, "absence-calendar")}
          columns={columns["absence-calendar"]}
          {...grid}
        />
      );
    case "attendance-exceptions":
      return (
        <ReportGrid
          rows={hrRowsOfKind(rows, "attendance-exceptions")}
          columns={columns["attendance-exceptions"]}
          {...grid}
        />
      );
    case "lop":
      return <ReportGrid rows={hrRowsOfKind(rows, "lop")} columns={columns.lop} {...grid} />;
    case "staff-history":
      return (
        <ReportGrid
          rows={hrRowsOfKind(rows, "staff-history")}
          columns={columns["staff-history"]}
          {...grid}
        />
      );
  }
}
