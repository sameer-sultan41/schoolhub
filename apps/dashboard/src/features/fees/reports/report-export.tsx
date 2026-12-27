"use client";

import { useTranslations } from "next-intl";

import { ReportExportButtons } from "@/components/reports/report-export-buttons";
import { Services, type FinanceReportQuery } from "@/services";
import {
  FINANCE_REPORT_KIND_FIELDS,
  FINANCE_REPORTS_QUERY_MODULE,
} from "@/services/modules/finance-reports/finance-reports-constant";
import { financeReportFilename } from "@/services/modules/finance-reports/finance-reports-helper";

/** Export CSV, XLSX and PDF of `query`. The label has only the dates the report's kind uses. */
export function FinanceReportExport({ query }: { query: FinanceReportQuery }) {
  const t = useTranslations("fees.reports");
  const { dates } = FINANCE_REPORT_KIND_FIELDS[query.kind];

  return (
    <ReportExportButtons
      module={FINANCE_REPORTS_QUERY_MODULE}
      report={query}
      label={{
        title: t(`kinds.${query.kind}`),
        from: dates === "range" ? query.dateFrom : undefined,
        to: dates === "none" ? undefined : query.dateTo,
      }}
      start={(format) => Services.financeReports.exportReport(query, format)}
      fetchDownloadUrl={({ jobId }) => Services.financeReports.fetchExportUrl(jobId)}
      filenameFor={(format) => financeReportFilename(query, format)}
    />
  );
}
