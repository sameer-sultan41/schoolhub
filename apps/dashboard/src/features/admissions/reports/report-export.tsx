"use client";

import { ReportExportButtons } from "@/components/reports/report-export-buttons";
import { Services, type AdmissionReportQuery } from "@/services";
import { ADMISSION_REPORTS_QUERY_MODULE } from "@/services/modules/admissions/reports/reports-constant";
import { admissionReportFilename } from "@/services/modules/admissions/reports/reports-helper";

/**
 * Export CSV, XLSX and PDF of `query`: each queues a job, and the finished file is fetched from
 * the admissions export route, which serves only the job's requester.
 */
export function AdmissionReportExport({ query }: { query: AdmissionReportQuery }) {
  return (
    <ReportExportButtons
      module={ADMISSION_REPORTS_QUERY_MODULE}
      report={query}
      start={(format) => Services.admissionReports.exportReport(query, format)}
      filenameFor={(format) => admissionReportFilename(query, format)}
      fetchDownloadUrl={({ jobId }) => Services.admissionReports.fetchExportDownloadUrl(jobId)}
    />
  );
}
