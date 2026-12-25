"use client";

import { useTranslations } from "next-intl";

import { ReportGrid, type ReportGridPaging } from "@/components/reports/report-grid";
import type { InlineCertificateReport } from "@/services";
import { useCertificateReportColumns } from "./certificate-report-columns";

export interface CertificateReportTableProps extends ReportGridPaging {
  report: InlineCertificateReport;
}

/** A report's rows with its own columns, in the shared `ReportGrid`. */
export function CertificateReportTable({ report, ...paging }: CertificateReportTableProps) {
  const t = useTranslations("certificates.reports");
  const columns = useCertificateReportColumns();
  const grid = {
    ...paging,
    title: t(`kinds.${report.kind}`),
    emptyDescription: t(`empty.${report.kind}`),
  };

  switch (report.kind) {
    case "issuance":
      return <ReportGrid rows={report.rows} columns={columns.issuance} {...grid} />;
    case "pending-ageing":
      return <ReportGrid rows={report.rows} columns={columns["pending-ageing"]} {...grid} />;
    case "revocations":
      return <ReportGrid rows={report.rows} columns={columns.revocations} {...grid} />;
    case "template-usage":
      return <ReportGrid rows={report.rows} columns={columns["template-usage"]} {...grid} />;
  }
}
