import type { ApiSchemas } from "@schoolhub/api-client";
import type { ReportingListQuery } from "@/services/shared/reporting-list";

/** A schedule as the API returns it. */
export type ReportScheduleRecord = ApiSchemas["ReportSchedule"];
export type ReportScheduleFrequency = ApiSchemas["ReportScheduleFrequencyEnum"];
export type ReportSchedulePausedReason = ApiSchemas["ReportSchedulePausedReasonEnum"];
export type ReportScheduleCreateInput = ApiSchemas["ReportScheduleCreate"];
export type ReportScheduleUpdateInput = ApiSchemas["PatchedReportScheduleUpdate"];
export type ScheduleRecipientOptions = ApiSchemas["ScheduleRecipientOptions"];

export type ReportScheduleQuery = ReportingListQuery & {
  /** True for the caller's own, false for other people's, unset for both. */
  mine?: boolean;
  isActive?: boolean;
};

/** One time a schedule was due, with the result for each recipient. */
export type ReportRunRecord = ApiSchemas["ReportScheduleRun"];
export type ReportRunStatus = ApiSchemas["ReportScheduleRunStatusEnum"];
export type ReportDeliveryStatus = ApiSchemas["ReportDeliveryStatusEnum"];
/** Why a run or one delivery was skipped or failed. */
export type ReportResultReason = ApiSchemas["ReportResultReasonEnum"];
export type ReportRunQuery = ReportingListQuery;
