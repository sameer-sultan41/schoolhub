"use client";

import { useTranslations } from "next-intl";

import {
  ReportGrid,
  type ReportGridPaging,
  type ReportGridProps,
} from "@/components/reports/report-grid";
import { enumLabel } from "@/lib/enum-label";
import type { LibraryReportRun } from "@/services";
import { useLibraryReportColumns } from "./library-report-columns";
import { REPORT_KIND_LABEL_KEY } from "./library-report-labels";

export interface LibraryReportTableProps extends ReportGridPaging {
  report: LibraryReportRun;
  serverPages: ReportGridProps<object>["serverPages"];
}

/** One page of a report's rows, with its kind's columns: `report.kind` narrows the rows. */
export function LibraryReportTable({ report, ...paging }: LibraryReportTableProps) {
  const t = useTranslations("library");
  const columns = useLibraryReportColumns();
  const grid = {
    ...paging,
    title: enumLabel(t, REPORT_KIND_LABEL_KEY, report.kind),
    emptyDescription: t("reports.emptyDescription"),
  };

  switch (report.kind) {
    case "circulation":
      return <ReportGrid rows={report.rows} columns={columns.circulation} {...grid} />;
    case "overdue":
      return <ReportGrid rows={report.rows} columns={columns.overdue} {...grid} />;
    case "utilization":
      return <ReportGrid rows={report.rows} columns={columns.utilization} {...grid} />;
    case "stock-audit":
      return <ReportGrid rows={report.rows} columns={columns["stock-audit"]} {...grid} />;
  }
}
