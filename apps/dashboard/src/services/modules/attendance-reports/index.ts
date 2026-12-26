import { exportReport, fetchExportUrl, runReport } from "./attendance-reports-service";

export const AttendanceReportsService = {
  runReport,
  exportReport,
  fetchExportUrl,
};

export type {
  AttendanceReportRow,
  InlineReport,
  QueuedReport,
  ReportFormat,
  ReportFormValues,
  ReportKind,
  ReportKindFields,
  ReportQuery,
  ReportRowOf,
  ReportRun,
} from "./attendance-reports-type";
