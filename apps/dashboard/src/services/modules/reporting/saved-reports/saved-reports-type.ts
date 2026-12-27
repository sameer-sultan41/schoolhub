import type { ApiSchemas } from "@schoolhub/api-client";
import type { ReportingListQuery } from "@/services/shared/reporting-list";

/** A saved report as the API returns it. */
export type SavedReportRecord = ApiSchemas["SavedReport"];
export type SavedReportVisibility = ApiSchemas["ReportVisibilityEnum"];
export type SavedReportCreateInput = ApiSchemas["SavedReportCreate"];
export type SavedReportUpdateInput = ApiSchemas["PatchedSavedReportUpdate"];

export type SavedReportQuery = ReportingListQuery & {
  /** True for the caller's own, false for those shared with them, unset for both. */
  mine?: boolean;
};
