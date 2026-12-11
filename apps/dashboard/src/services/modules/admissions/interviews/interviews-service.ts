import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toInterviewQueryParams } from "./interviews-helper";
import type {
  InterviewQuery,
  InterviewRecord,
  RecordInterviewResultInput,
  RescheduleInterviewInput,
  ScheduleInterviewInput,
} from "./interviews-type";

/** The interviews API calls (`/interviews`), reached through `Services.interviews.*`. */

const paths = endpoints.admissions.interviews;

export async function fetchInterviewPage(
  query: InterviewQuery = {},
): Promise<Page<InterviewRecord>> {
  return fetchPage<InterviewRecord>(apiClient, paths.list, {
    query: toInterviewQueryParams(query),
  });
}

export async function fetchInterview(id: string): Promise<InterviewRecord> {
  const { data } = await apiClient.get<InterviewRecord>(paths.detail(id));
  return data;
}

export async function scheduleInterview(input: ScheduleInterviewInput): Promise<InterviewRecord> {
  const { data } = await apiClient.post<InterviewRecord>(paths.list, input);
  return data;
}

export async function rescheduleInterview(
  id: string,
  input: RescheduleInterviewInput,
): Promise<InterviewRecord> {
  const { data } = await apiClient.post<InterviewRecord>(paths.reschedule(id), input);
  return data;
}

export async function recordInterviewResult(
  id: string,
  input: RecordInterviewResultInput,
): Promise<InterviewRecord> {
  const { data } = await apiClient.post<InterviewRecord>(paths.recordResult(id), input);
  return data;
}

export async function cancelInterview(id: string): Promise<InterviewRecord> {
  const { data } = await apiClient.post<InterviewRecord>(paths.cancel(id));
  return data;
}
