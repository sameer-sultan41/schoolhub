import type { ApiClient, ApiSchemas } from "@schoolhub/api-client";

/** Deletes `client`'s own saved report called `name`, if there is one, and its schedules first: the
 * API keeps a report that a schedule sends. */
export async function deleteSavedReport(client: ApiClient, name: string): Promise<void> {
  const saved = await client.get<ApiSchemas["SavedReport"][]>("/saved-reports", {
    query: { search: name },
  });
  for (const report of saved.data) {
    if (report.name !== name || !report.is_own) continue;
    const schedules = await client.get<ApiSchemas["ReportSchedule"][]>("/report-schedules", {
      query: { saved_report_id: report.id },
    });
    for (const schedule of schedules.data) {
      await client.delete(`/report-schedules/${schedule.id}`);
    }
    await client.delete(`/saved-reports/${report.id}`);
  }
}
