import type { ApiSchemas } from "@schoolhub/api-client";

/** One scheduled report sent to the caller, with its dates fixed. */
export type ReportDeliveryRecord = ApiSchemas["ReportDelivery"];
/** Whether its file can be downloaded, and if not, why. */
export type ReportFileState = ApiSchemas["ReportFileStateEnum"];
