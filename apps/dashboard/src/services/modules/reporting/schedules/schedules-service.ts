import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toReportingListParams } from "@/services/shared/reporting-list";
import type {
  ReportRunQuery,
  ReportRunRecord,
  ReportScheduleCreateInput,
  ReportScheduleQuery,
  ReportScheduleRecord,
  ReportScheduleUpdateInput,
  ScheduleRecipientOptions,
} from "./schedules-type";

/** The report schedule API calls (`/report-schedules`), called as `Services.reportSchedules.*`. */

const paths = endpoints.reporting.schedules;

/** The caller's own schedules, or the whole school's for someone who oversees them. */
export async function fetchSchedulePage({
  mine,
  isActive,
  ...query
}: ReportScheduleQuery): Promise<Page<ReportScheduleRecord>> {
  return fetchPage<ReportScheduleRecord>(apiClient, paths.list, {
    query: { ...toReportingListParams(query), mine, is_active: isActive },
  });
}

export async function fetchSchedule(id: string): Promise<ReportScheduleRecord> {
  const { data } = await apiClient.get<ReportScheduleRecord>(paths.detail(id));
  return data;
}

/** Schedules the caller's own saved report; a full school is a 409 `schedule_limit_reached`. */
export async function createSchedule(
  input: ReportScheduleCreateInput,
): Promise<ReportScheduleRecord> {
  const { data } = await apiClient.post<ReportScheduleRecord>(paths.list, input);
  return data;
}

export async function updateSchedule(
  id: string,
  input: ReportScheduleUpdateInput,
): Promise<ReportScheduleRecord> {
  const { data } = await apiClient.patch<ReportScheduleRecord>(paths.detail(id), input);
  return data;
}

export async function deleteSchedule(id: string): Promise<void> {
  await apiClient.delete(paths.detail(id));
}

/** A 409 when it is already paused. */
export async function pauseSchedule(id: string): Promise<ReportScheduleRecord> {
  const { data } = await apiClient.post<ReportScheduleRecord>(paths.pause(id));
  return data;
}

/** A 409 when it is not paused, or the school has its most active schedules. */
export async function resumeSchedule(id: string): Promise<ReportScheduleRecord> {
  const { data } = await apiClient.post<ReportScheduleRecord>(paths.resume(id));
  return data;
}

/** A schedule's past runs, newest first. */
export async function fetchRunPage(
  id: string,
  query: ReportRunQuery,
): Promise<Page<ReportRunRecord>> {
  return fetchPage<ReportRunRecord>(apiClient, paths.runs(id), {
    query: toReportingListParams(query),
  });
}

/** The active staff and staff roles a schedule can send to, by search. */
export async function fetchRecipientOptions(search: string): Promise<ScheduleRecipientOptions> {
  const { data } = await apiClient.get<ScheduleRecipientOptions>(paths.recipientOptions, {
    query: { search: search === "" ? undefined : search },
  });
  return data;
}
