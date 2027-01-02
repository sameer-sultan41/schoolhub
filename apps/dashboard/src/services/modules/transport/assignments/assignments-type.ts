import type { ApiSchemas } from "@schoolhub/api-client";

/** One student's ride on a route for a session, or a request for one. */
export type AssignmentRecord = ApiSchemas["TransportAssignment"];
export type AssignmentStatus = ApiSchemas["TransportAssignmentStatusEnum"];

/** Where a ride stands on a day: an `ended` one still runs until its last day ("ending"), and an
 * `active` one may not have started ("upcoming"). */
export type RideState = AssignmentStatus | "ending" | "upcoming";

/** One page of rides, narrowed by search and filters. */
export type AssignmentsQuery = {
  page?: number;
  pageSize?: number;
  ordering?: string;
  search?: string;
  status?: AssignmentStatus;
  /** `YYYY-MM-DD`: only who rides on that day, whatever the status. */
  ridingOn?: string;
  routeId?: string;
  academicSessionId?: string;
};

/** `:assign-transport`. A null drop stop is the pickup stop; `replace` ends the current ride. */
export type AssignTransportInput = ApiSchemas["AssignTransport"];
export type BulkAssignInput = ApiSchemas["BulkAssignTransport"];
/** What happened to one student of a bulk run, with a `code` when refused. */
export type BulkAssignResult = ApiSchemas["BulkAssignOutcome"];
/** What `:copy-riders` would do with each rider of a route, before anyone is copied. */
export type CopyRidersPreview = ApiSchemas["CopyRidersPreview"];
export type CopyRiderCheck = ApiSchemas["CopyRiderCheck"];
export type CopyRidersInput = ApiSchemas["CopyRiders"];
/** The preview's question. With no `start_date` the server picks the first day. */
export type CopyRidersQuery = Omit<CopyRidersInput, "student_ids" | "start_date"> & {
  start_date?: string;
};
export type BulkAssignOutcome = ApiSchemas["TransportBulkOutcomeEnum"];
export type BulkAssignRefusal = ApiSchemas["TransportRefusalEnum"];
