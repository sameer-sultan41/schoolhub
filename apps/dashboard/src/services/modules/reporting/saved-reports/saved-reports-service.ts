import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toReportingListParams } from "@/services/shared/reporting-list";
import type { ReportOption } from "@/services/modules/reporting/catalog/catalog-type";
import type {
  SavedReportCreateInput,
  SavedReportQuery,
  SavedReportRecord,
  SavedReportUpdateInput,
} from "./saved-reports-type";

/** The saved report API calls (`/saved-reports`), called as `Services.savedReports.*`. */

const paths = endpoints.reporting.savedReports;

/** The caller's own reports and those shared with them, of the reports they can run now. */
export async function fetchSavedReportPage({
  mine,
  ...query
}: SavedReportQuery): Promise<Page<SavedReportRecord>> {
  return fetchPage<SavedReportRecord>(apiClient, paths.list, {
    query: { ...toReportingListParams(query), mine },
  });
}

export async function createSavedReport(input: SavedReportCreateInput): Promise<SavedReportRecord> {
  const { data } = await apiClient.post<SavedReportRecord>(paths.list, input);
  return data;
}

export async function updateSavedReport(
  id: string,
  input: SavedReportUpdateInput,
): Promise<SavedReportRecord> {
  const { data } = await apiClient.patch<SavedReportRecord>(paths.detail(id), input);
  return data;
}

/** A private copy of the caller's own. The server numbers its name when they already have one. */
export async function copySavedReport(id: string): Promise<SavedReportRecord> {
  const { data } = await apiClient.post<SavedReportRecord>(paths.copy(id), {});
  return data;
}

/** Deletes a report. One that a schedule sends is a 409, a paused schedule included. */
export async function deleteSavedReport(id: string): Promise<void> {
  await apiClient.delete(paths.detail(id));
}

/** The staff roles a report can be shared with. */
export async function fetchSharingRoles(): Promise<ReportOption[]> {
  const { data } = await apiClient.get<ReportOption[]>(paths.roleOptions);
  return data;
}
