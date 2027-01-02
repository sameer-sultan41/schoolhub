import { enumUrlFilter, UUID_URL_FILTER } from "@/services/shared/transport";
import type { AssignmentsQuery, AssignmentStatus } from "./assignments-type";

/** The assignments module's constants. */

export const ASSIGNMENTS_LIST_RESOURCE = "assignments";
/** The approval queue's own read of the pending requests. */
export const REQUESTS_LIST_RESOURCE = "assignment-requests";

/** The check a route's riders go through before they are copied to the next session. */
export const COPY_RIDERS_RESOURCE = "copy-riders";

/** Every status, keyed so the compiler checks the set against the generated enum. */
const STATUSES_SET: Record<AssignmentStatus, true> = {
  pending: true,
  active: true,
  ended: true,
  rejected: true,
};
export const ASSIGNMENT_STATUSES = Object.keys(STATUSES_SET) as AssignmentStatus[];
/** The status filter's choice for every ride; its default (`""`) is who rides today. */
export const ANY_RIDE = "any";

/** Column id -> `?ordering=` field (`StudentTransportAssignmentViewSet.ordering_fields`). */
export const ASSIGNMENTS_SORT_FIELD: Record<string, string> = {
  dates: "start_date",
  status: "status",
};
export const ASSIGNMENTS_SORTABLE_IDS = Object.keys(ASSIGNMENTS_SORT_FIELD);
export const ASSIGNMENTS_DEFAULT_SORTING = [{ id: "dates", desc: true }];
export const ASSIGNMENTS_URL_FILTERS = {
  status: enumUrlFilter([...ASSIGNMENT_STATUSES, ANY_RIDE]),
  route: UUID_URL_FILTER,
  session: UUID_URL_FILTER,
};

/** The oldest request first, and how many more each "Show more" reads. */
export const REQUESTS_ORDERING = "created_at";
export const REQUESTS_PAGE_SIZE = 25;
/** The API's largest page. Deciding the oldest brings in the rest. */
export const REQUESTS_MAX_SHOWN = 100;

/** `BULK_ASSIGN_MAX`, also the students list's largest page. */
export const BULK_ASSIGN_MAX = 100;
/** `StudentTransportAssignment.decision_note`. */
export const DECISION_NOTE_MAX = 300;

/** The fields a server error may name, shown under their input. */
export const RIDE_ERROR_FIELDS = [
  "student_ids",
  "route_id",
  "pickup_stop_id",
  "drop_stop_id",
  "academic_session_id",
  "start_date",
] as const;
/** The same for copying riders to the next session. */
export const COPY_RIDERS_ERROR_FIELDS = [
  "source_session_id",
  "academic_session_id",
  "start_date",
] as const;
/** The same for a change of route, whose student and session are fixed. */
export const CHANGE_ROUTE_ERROR_FIELDS = [
  "route_id",
  "pickup_stop_id",
  "drop_stop_id",
  "start_date",
] as const;

/** A camelCase query key and the list's query param for it. */
export const ASSIGNMENTS_QUERY_FIELDS: ReadonlyArray<readonly [keyof AssignmentsQuery, string]> = [
  ["page", "page"],
  ["pageSize", "page_size"],
  ["ordering", "ordering"],
  ["search", "search"],
  ["status", "status"],
  ["ridingOn", "riding_on"],
  ["routeId", "route_id"],
  ["academicSessionId", "academic_session_id"],
];
