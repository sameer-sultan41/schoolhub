import type { QueryParams } from "@schoolhub/api-client";

import { copyMappedFields } from "@/lib/helpers";
import { LOCKED_SESSION_STATUSES } from "@/services/modules/school-organization/school-organization-constant";
import type { AcademicSessionSummary } from "@/services/modules/school-organization/school-organization-type";
import type { RouteStopRecord } from "@/services/modules/transport/route-stops/route-stops-type";
import type { RouteRecord } from "@/services/modules/transport/routes/routes-type";
import { addIsoDays, blankToNull, enumFilter } from "@/services/shared/transport";
import { ASSIGNMENT_STATUSES, ASSIGNMENTS_QUERY_FIELDS } from "./assignments-constant";
import type {
  AssignmentRecord,
  AssignmentsQuery,
  AssignTransportInput,
  RideState,
} from "./assignments-type";
import type { CopyRidersFormValues, RideFormValues } from "./assignments.schema";

/** The assignments module's pure helpers. */

/** The list's query string: only the filters given are sent. */
export function toAssignmentsQueryParams(query: AssignmentsQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    ASSIGNMENTS_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}

/** The URL's filter values as the query's. With no status chosen the list is who rides on `today`:
 * `status=active` would leave out a rider whose last day is still to come. */
export function toAssignmentFilters(
  filters: { status: string; route: string; session: string },
  today: string,
) {
  return {
    status: enumFilter(ASSIGNMENT_STATUSES, filters.status),
    ridingOn: filters.status === "" ? today : undefined,
    routeId: filters.route || undefined,
    academicSessionId: filters.session || undefined,
  };
}

/** `sessionEnd` is the last day of the ride's session, past which nobody rides. */
export function rideState(ride: AssignmentRecord, today: string, sessionEnd?: string): RideState {
  if (ride.status === "active" && sessionEnd !== undefined && sessionEnd < today) return "ended";
  if (ride.status === "active" && ride.start_date > today) return "upcoming";
  if (ride.status === "ended" && ride.end_date !== null && ride.end_date >= today) return "ending";
  return ride.status;
}

/** Only an open ride or request can be replaced; an ended one is followed by a new assignment. */
export const canChangeRoute = (ride: AssignmentRecord) =>
  ride.status === "active" || ride.status === "pending";

/** Whether `:end` applies: an active ride, or an ended one with days left to cut. */
export const canSetLastDay = (ride: AssignmentRecord, today: string) =>
  ride.status === "active" ||
  (rideState(ride, today) === "ending" && ride.end_date !== ride.start_date);

const later = (a: string, b: string) => (a > b ? a : b);

/** Today, or the nearest day `:end` accepts: within the ride and its session. */
export function defaultLastDay(ride: AssignmentRecord, today: string, sessionEnd?: string): string {
  const end = ride.end_date;
  const day = end !== null && end <= today ? addIsoDays(end, -1) : today;
  return later(ride.start_date, sessionEnd !== undefined && sessionEnd < day ? sessionEnd : day);
}

/** The first day a replacement may start: the server wants it after the running ride's first. */
function replacementStart(ride: AssignmentRecord, today: string): string {
  return later(today, ride.status === "active" ? addIsoDays(ride.start_date, 1) : ride.start_date);
}

/** The form's starting values: a new ride from today, or a change of `ride`. */
export function rideToFormValues({
  today,
  sessionId,
  ride,
}: {
  today: string;
  sessionId: string;
  ride?: AssignmentRecord;
}): RideFormValues {
  if (!ride) {
    return {
      student_ids: [],
      route_id: "",
      pickup_stop_id: "",
      drop_stop_id: "",
      academic_session_id: sessionId,
      start_date: today,
      replace: false,
    };
  }
  return {
    student_ids: [ride.student_id],
    route_id: ride.route_id,
    pickup_stop_id: ride.pickup_stop_id,
    drop_stop_id: ride.drop_stop_id ?? "",
    academic_session_id: ride.academic_session_id,
    start_date: replacementStart(ride, today),
    replace: true,
  };
}

export function buildAssignInput(values: RideFormValues): AssignTransportInput {
  const { student_ids: _students, ...ride } = values;
  return { ...ride, drop_stop_id: blankToNull(ride.drop_stop_id) };
}

export interface MonthlyFee {
  amount: string;
  source: "stop" | "route";
}

/** What the ride is charged a month: the pickup stop's fee, else the route's, else none set. */
export function monthlyFee(
  route: RouteRecord,
  pickupStop: RouteStopRecord | undefined,
): MonthlyFee | null {
  if (pickupStop?.fee_amount) return { amount: pickupStop.fee_amount, source: "stop" };
  if (route.default_fee_amount) return { amount: route.default_fee_amount, source: "route" };
  return null;
}

/** Seats free on the route's busiest day from today; `null` when no vehicle limits it. */
export function seatsLeft(route: RouteRecord): number | null {
  return route.vehicle_capacity === null
    ? null
    : Math.max(0, route.vehicle_capacity - route.rider_count);
}

/** The open sessions after `sourceId`'s, soonest first: where its riders can be copied to. */
export function sessionsAfter(
  sessions: readonly AcademicSessionSummary[],
  sourceId: string,
): AcademicSessionSummary[] {
  const source = sessions.find((session) => session.id === sourceId);
  if (!source) return [];
  return sessions
    .filter(
      (session) =>
        session.end_date > source.end_date && !LOCKED_SESSION_STATUSES.includes(session.status),
    )
    .sort((a, b) => a.end_date.localeCompare(b.end_date));
}

/** The copy most likely wanted: from the current session to the next or, before a next one exists,
 * from the last session to the current. No first day: the server gives it. */
export function defaultCopyRiders(
  sessions: readonly AcademicSessionSummary[],
): CopyRidersFormValues {
  const current = sessions.find((session) => session.is_current);
  const previous = sessions
    .filter((session) => current !== undefined && session.end_date < current.end_date)
    .sort((a, b) => b.end_date.localeCompare(a.end_date))[0];
  for (const source of [current, previous]) {
    if (!source) continue;
    const next = sessionsAfter(sessions, source.id)[0];
    if (next) {
      return { source_session_id: source.id, academic_session_id: next.id, start_date: "" };
    }
  }
  return { source_session_id: current?.id ?? "", academic_session_id: "", start_date: "" };
}
