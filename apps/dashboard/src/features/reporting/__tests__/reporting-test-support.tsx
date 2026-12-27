import type { PermissionKey } from "@schoolhub/types";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ReportExportsProvider } from "@/components/reports/report-exports-provider";
import { ReportRunnerScreen } from "@/features/reporting/run/report-runner-screen";
import { ApiError, Services, type CatalogRun, type ReportDefinition } from "@/services";
import type { BackgroundJobRecord, JobStatus } from "@/services/modules/jobs/jobs-service";
import {
  byMethod,
  byMethodRun,
  EXPORT_JOB_ID,
} from "@/services/modules/reporting/catalog/__tests__/catalog-fixtures";
import { schoolSettingsRecord } from "@/services/modules/school-settings/__tests__/school-settings-fixtures";
import { mocked } from "@/test-fixtures/list-screen";
import { buildUser, renderWithProviders, setUrl } from "@/test-utils";

/** Shared setup for the reporting tests; each file keeps its own `jest.mock` calls (hoisting). */

export const fetchReports = mocked(Services.reportCatalog.fetchReports);
export const fetchReport = mocked(Services.reportCatalog.fetchReport);
export const fetchFilterOptions = mocked(Services.reportCatalog.fetchFilterOptions);
export const fetchFilterOption = mocked(Services.reportCatalog.fetchFilterOption);
export const runReport = mocked(Services.reportCatalog.runReport);
export const exportReport = mocked(Services.reportCatalog.exportReport);
export const fetchExportDownloadUrl = mocked(Services.reportCatalog.fetchExportDownloadUrl);
export const fetchJob = mocked(Services.jobs.fetchJob);
export const fetchCurrentUser = mocked(Services.auth.fetchCurrentUser);

const RUNNER: PermissionKey[] = ["reports.report.run", "school.settings.view"];

/** Everything a role that saves and schedules its own reports holds. */
export const SCHEDULER: PermissionKey[] = [
  ...RUNNER,
  "reports.report.export",
  "reports.saved-report.view",
  "reports.saved-report.create",
  "reports.saved-report.update",
  "reports.saved-report.delete",
  "reports.report-schedule.view",
  "reports.report-schedule.create",
  "reports.report-schedule.update",
  "reports.report-schedule.delete",
];

export function asUser(permissions: PermissionKey[]) {
  fetchCurrentUser.mockResolvedValue(buildUser(permissions));
}

/** The `beforeEach` of the reporting tests: a viewer at a Karachi school, on `url`. */
export function stubReporting(url: string) {
  jest.clearAllMocks();
  setUrl(url);
  fetchCurrentUser.mockResolvedValue(buildUser(RUNNER));
  mocked(Services.schoolSettings.fetchSchoolSettings).mockResolvedValue(schoolSettingsRecord());
  fetchReport.mockResolvedValue(byMethod());
  fetchFilterOptions.mockResolvedValue([]);
  fetchFilterOption.mockResolvedValue(null);
  runReport.mockResolvedValue(byMethodRun());
}

export function stubReport(definition: ReportDefinition, run?: CatalogRun) {
  fetchReport.mockResolvedValue(definition);
  if (run) runReport.mockResolvedValue(run);
}

export function refusal(
  status: number,
  code: string,
  details: { field: string; issue: string }[] = [],
  message = "Refused.",
) {
  return new ApiError({ code, message, status, url: "/reports", details });
}

/** An export job at `status`; a succeeded one names its file, as the server does. */
export function exportJob(status: JobStatus): BackgroundJobRecord {
  return {
    id: EXPORT_JOB_ID,
    job_type: "reporting.report-export",
    created_at: "2026-12-20T09:00:00Z",
    started_at: "2026-12-20T09:00:01Z",
    status,
    progress: status === "succeeded" ? 100 : 40,
    result:
      status === "succeeded"
        ? { result_file_id: "77777777-7777-4777-8777-777777777777", rows: 2, format: "csv" }
        : null,
    error: null,
  };
}

/** Presses the browser's Back, from the last `history.pushState`. */
export async function goBack() {
  await act(async () => {
    const isBack = new Promise((resolve) => {
      window.addEventListener("popstate", resolve, { once: true });
    });
    window.history.back();
    await isBack;
  });
}

/** The runner as its page renders it: keyed by the report, inside the layout's exports. */
export function Runner({ reportKey }: { reportKey: string }) {
  return (
    <ReportExportsProvider>
      <ReportRunnerScreen key={reportKey} reportKey={reportKey} />
    </ReportExportsProvider>
  );
}

export function renderRunner(reportKey = "fees.collection-by-method") {
  renderWithProviders(<Runner reportKey={reportKey} />);
  return userEvent.setup();
}

/** The report's table, once it has run. */
export function findReportTable() {
  return screen.findByRole("table");
}
