import {
  exportHrReport,
  fetchExportUrl,
  fetchHrAnomalies,
  fetchLopSummary,
  runHrReport,
  summarizeHrReport,
} from "./hr-reports-service";

export const HrReportsService = {
  runHrReport,
  exportHrReport,
  fetchExportUrl,
  summarizeHrReport,
  fetchLopSummary,
  fetchHrAnomalies,
};

export type {
  HrAnomalies,
  HrAnomaliesQuery,
  HrAnomaly,
  HrAnomalyEvidence,
  HrAnomalyRule,
  HrReportFormValues,
  HrReportKind,
  HrReportKindFields,
  HrReportProblem,
  HrReportQuery,
  HrReportRow,
  HrReportRowOf,
  HrReportRun,
  HrReportSummary,
  HrReportSummaryResult,
  HrReportView,
  InlineHrReport,
  LopRow,
  LopSummaryQuery,
  QueuedHrReport,
} from "./hr-reports-type";
