import type { QueryParams } from "@schoolhub/api-client";

import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import type { InterviewQuery } from "./interviews-type";

/** The interviews' pure helpers. */

export function toInterviewQueryParams(query: InterviewQuery): QueryParams {
  return toAdmissionsQueryParams(query, {
    status: query.status,
    application: query.applicationId,
    interviewer: query.interviewerId,
    date: query.date,
  });
}
