import type { PermissionKey } from "@schoolhub/types";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ApiError, Services, type HrReportKind } from "@/services";
import type { BackgroundJobRecord, JobStatus } from "@/services/modules/jobs/jobs-service";
import {
  HR_CAMPUS_ID,
  HR_FILE_ID,
  HR_JOB_ID,
  hrAnomalies,
} from "@/services/modules/hr-reports/__tests__/hr-reports-fixtures";
import { mocked } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithProviders, setUrl } from "@/test-utils";

import { HrReportsScreen } from "../hr-reports-screen";

/** Shared setup for the HR report tests; each file keeps its own `jest.mock` calls (hoisting). */

export const runHrReport = mocked(Services.hrReports.runHrReport);
export const exportHrReport = mocked(Services.hrReports.exportHrReport);
export const summarizeHrReport = mocked(Services.hrReports.summarizeHrReport);
export const fetchHrAnomalies = mocked(Services.hrReports.fetchHrAnomalies);
export const fetchJob = mocked(Services.jobs.fetchJob);
export const fetchFileDownloadUrl = mocked(Services.jobs.fetchFileDownloadUrl);

export const VIEW: PermissionKey = "hr.report.view";
export const EXPORT: PermissionKey = "hr.report.export";
export const SUMMARIZE: PermissionKey = "hr.report.summarize";

/** A link that names a leave register for November, so it runs on arrival. */
export const REGISTER_LINK = "/hr/reports/leave-register?from=2026-11-01&to=2026-11-30";

/** Signs in with `hr.report.view` plus `keys`. */
export function asUser(...keys: PermissionKey[]) {
  mocked(Services.auth.fetchCurrentUser).mockResolvedValue(buildUser([VIEW, ...keys]));
}

/** The 403 a school with the feature off answers (`core/api/exceptions.py` `ModuleDisabled`). */
export function moduleDisabled(url: string) {
  return new ApiError({ code: "module_disabled", message: "Disabled", status: 403, url });
}

/** An export job at `status`; a succeeded one carries the file. */
export function hrReportJob(status: JobStatus): BackgroundJobRecord {
  return {
    id: HR_JOB_ID,
    job_type: "hr-leave.report-export",
    created_at: "2026-12-20T09:00:00Z",
    started_at: "2026-12-20T09:00:01Z",
    status,
    progress: status === "succeeded" ? 100 : 40,
    result:
      status === "succeeded" ? { result_file_id: HR_FILE_ID, rows: 2400, format: "csv" } : null,
    error: null,
  };
}

/** The `beforeEach` of every HR report test: a viewer on `url`, anomalies with one flag. */
export function stubHrReportServices(url = REGISTER_LINK) {
  jest.clearAllMocks();
  setUrl(url);
  asUser();
  mocked(Services.dashboard.fetchCampuses).mockResolvedValue([
    { id: HR_CAMPUS_ID, name: "Main campus" },
  ]);
  mocked(Services.dashboard.fetchDepartments).mockResolvedValue([]);
  mocked(Services.dashboard.fetchDesignations).mockResolvedValue([]);
  mocked(Services.leaveRequests.fetchLeaveTypes).mockResolvedValue([]);
  fetchHrAnomalies.mockResolvedValue(hrAnomalies());
}

export async function renderHrReports(kind: HrReportKind = "leave-register") {
  renderWithProviders(
    <>
      <UserLoaded />
      <HrReportsScreen kind={kind} />
    </>,
  );
  await screen.findByText(USER_LOADED);
  return userEvent.setup();
}
