import {
  exportReport,
  fetchExportDownloadUrl,
  fetchFilterOption,
  fetchFilterOptions,
  fetchReport,
  fetchReports,
  runReport,
} from "./catalog-service";

export const ReportCatalogService = {
  fetchReports,
  fetchReport,
  fetchFilterOption,
  fetchFilterOptions,
  runReport,
  exportReport,
  fetchExportDownloadUrl,
};
export type {
  CatalogFormValues,
  CatalogRun,
  ReportArea,
  ReportColumn,
  ReportColumnKey,
  ReportComparisonName,
  ReportConfig,
  ReportDefinition,
  ReportFilterDefinition,
  ReportFormIssue,
  ReportFormIssues,
  ReportKey,
  ReportOption,
  ReportPeriodName,
  ReportPeriodValues,
  ReportRow,
} from "./catalog-type";
