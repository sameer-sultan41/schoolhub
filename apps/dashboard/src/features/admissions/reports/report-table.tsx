"use client";

import { useTranslations } from "next-intl";

import { ReportGrid, type ReportGridPaging } from "@/components/reports/report-grid";
import { enumLabel } from "@/lib/enum-label";
import type { AdmissionReportRun } from "@/services";
import { useReportColumns } from "./report-columns";
import { REPORT_KIND_LABEL_KEY } from "./report-labels";

export interface ReportTableProps extends ReportGridPaging {
  report: AdmissionReportRun;
}

/**
 * An inline report's rows, with its kind's columns. `report.kind` narrows the rows, so each
 * kind's columns read only the fields its rows carry. The grid is the shared `ReportGrid`.
 */
export function ReportTable({ report, ...paging }: ReportTableProps) {
  const t = useTranslations("admissions");
  const columns = useReportColumns();
  const grid = {
    ...paging,
    title: enumLabel(t, REPORT_KIND_LABEL_KEY, report.kind),
    emptyDescription: t("reports.emptyDescription"),
  };

  switch (report.kind) {
    case "funnel":
      return <ReportGrid rows={report.rows} columns={columns.funnel} {...grid} />;
    case "campaign-performance":
      return <ReportGrid rows={report.rows} columns={columns["campaign-performance"]} {...grid} />;
    case "lead-pipeline":
      return <ReportGrid rows={report.rows} columns={columns["lead-pipeline"]} {...grid} />;
    case "application-register":
      return <ReportGrid rows={report.rows} columns={columns["application-register"]} {...grid} />;
    case "interview-outcomes":
      return <ReportGrid rows={report.rows} columns={columns["interview-outcomes"]} {...grid} />;
    case "waitlist":
      return <ReportGrid rows={report.rows} columns={columns.waitlist} {...grid} />;
  }
}
