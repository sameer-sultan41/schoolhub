import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shapes (ADR-0017): one event, discriminated on `kind`. */
export type StaffHistoryEvent = ApiSchemas["StaffHistoryEvent"];
export type StaffHistoryEventKind = StaffHistoryEvent["kind"];
/** The `staff-history` report's row: the same event as `{date, event, detail}`. */
export type StaffHistoryReportRow = ApiSchemas["StaffHistoryReportRow"];
