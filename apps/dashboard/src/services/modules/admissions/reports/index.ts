import { exportReport, fetchExportDownloadUrl, fetchReport } from "./reports-service";

export const AdmissionReportsService = {
  fetchReport,
  exportReport,
  fetchExportDownloadUrl,
};
export type {
  AdmissionReportFormValues,
  AdmissionReportKind,
  AdmissionReportKindFields,
  AdmissionReportQuery,
  AdmissionReportRowOf,
  AdmissionReportRun,
} from "./reports-type";
