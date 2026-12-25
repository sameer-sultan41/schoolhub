import { fetchLibraryExportUrl } from "@/services/shared/library-export";
import { exportReport, fetchReport } from "./reports-service";

export const LibraryReportsService = {
  fetchReport,
  exportReport,
  fetchExportUrl: fetchLibraryExportUrl,
};
export type {
  LibraryAgeingBucket,
  LibraryPersonType,
  LibraryReportFormValues,
  LibraryReportKind,
  LibraryReportKindFields,
  LibraryReportQuery,
  LibraryReportRowOf,
  LibraryReportRun,
  LibraryReportTotalsOf,
  LibraryUtilizationView,
} from "./reports-type";
