import { exportReport, fetchExportUrl, runReport } from "./exam-reports-service";

export const ExamReportsService = {
  runReport,
  exportReport,
  fetchExportUrl,
};

export type {
  ExamInlineReport,
  ExamQueuedReport,
  ExamReportFormValues,
  ExamReportKind,
  ExamReportQuery,
  ExamReportRow,
  ExamReportRowOf,
  ExamReportRun,
} from "./exam-reports-type";
