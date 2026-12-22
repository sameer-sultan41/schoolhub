import type { ApiSchemas } from "@schoolhub/api-client";

import type { AdmissionsListQuery } from "@/services/shared/admissions";

/** The generated wire shapes (ADR-0017). An interview moves only through its actions. */
export type InterviewRecord = ApiSchemas["Interview"];
/** What the list and detail reads return: the record plus the actions the server still admits
 * (`allowed_actions`). An action's own response is the plain record. */
export type InterviewRow = ApiSchemas["InterviewWithActions"];
export type InterviewStatus = ApiSchemas["InterviewStatusEnum"];
export type InterviewMode = ApiSchemas["ModeEnum"];
export type InterviewRecommendation = ApiSchemas["RecommendationEnum"];
export type ScheduleInterviewInput = ApiSchemas["ScheduleInterview"];
export type RescheduleInterviewInput = ApiSchemas["RescheduleInterview"];
export type RecordInterviewResultInput = ApiSchemas["RecordResult"];

/** `GET /interviews` filters. */
export interface InterviewQuery extends AdmissionsListQuery {
  status?: InterviewStatus;
  applicationId?: string;
  interviewerId?: string;
  /** `YYYY-MM-DD`. */
  date?: string;
}
