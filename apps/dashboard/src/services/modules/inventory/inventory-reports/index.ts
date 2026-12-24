import { exportReport, fetchExportDownloadUrl, fetchReport } from "./inventory-reports-service";

export const InventoryReportsService = {
  fetchReport,
  exportReport,
  fetchExportDownloadUrl,
};
export type {
  InventoryReportFormValues,
  InventoryReportKind,
  InventoryReportKindFields,
  InventoryReportQuery,
  InventoryReportRowOf,
  InventoryReportRun,
  ProcurementOrderStatus,
} from "./inventory-reports-type";
