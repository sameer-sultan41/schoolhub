import {
  exportReport,
  fetchExportUrl,
  fetchReport,
  fetchStudentStatement,
} from "./finance-reports-service";

export const FinanceReportsService = {
  fetchExportUrl,
  fetchReport,
  exportReport,
  fetchStudentStatement,
};

export type {
  FinanceReportDates,
  FinanceReportFormValues,
  FinanceReportGroupBy,
  FinanceReportKind,
  FinanceReportKindFields,
  FinanceReportQuery,
  FinanceReportRow,
  FinanceReportRowOf,
  FinanceReportRun,
  ReportFormat,
  StudentStatement,
  StudentStatementEntry,
} from "./finance-reports-type";
