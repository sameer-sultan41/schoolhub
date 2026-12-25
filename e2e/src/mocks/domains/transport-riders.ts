import type { ApiSchemas } from "@schoolhub/api-client";
import { ORG_IDS, uuid } from "@/data/factories";
import { fail, harnessError, noContent, ok, type MockResponse } from "../envelope";
import type { MockModule, MockRequest } from "../router";
import { colonAction } from "./attendance-mock-utils";
import { refusal } from "./attendance-register";
import type { Student } from "./students";
import { type ListRules, listPage } from "./transport";
import type { RouteRecord, RouteStopRecord, TransportStore } from "./transport-store";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export type RideRecord = Mutable<ApiSchemas["TransportAssignment"]>;
type AssignBody = ApiSchemas["AssignTransport"];
type Refusal = Extract<ApiSchemas["TransportRefusalEnum"], "already_riding" | "route_full">;

/** The assignment services' own sentences, copied verbatim (L5). */
export const RIDE_MESSAGES = {
  already_riding:
    "This student already has a ride or a request for this session. Replace or end it first.",
  route_full: "Every seat on this route is taken.",
  notPending: "This request has already been decided.",
  ownRequest: "Someone other than the person who asked must decide this request.",
  notRunning: "Only an active ride can be ended. An ended one can only be cut shorter.",
  endBeforeStart: "The last day cannot be before the first.",
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Today plus `days`, as the dashboard reckons it (UTC). */
export const isoDay = (days = 0) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const nameOf = (student: Student) => `${student.first_name} ${student.last_name}`;

/** An open-ended ride of `student` from `stop` and back, by `transport-manager`'s hand. */
export function buildRide(
  student: Student,
  route: RouteRecord,
  stop: RouteStopRecord,
  overrides: Partial<RideRecord> = {},
): RideRecord {
  return {
    id: uuid(),
    student_id: student.id,
    student_name: nameOf(student),
    admission_number: student.admission_number,
    route_id: route.id,
    route_name: route.name,
    route_shift: route.shift ?? "both",
    pickup_stop_id: stop.id,
    pickup_stop_name: stop.name,
    pickup_time: stop.pickup_time ?? null,
    drop_stop_id: null,
    drop_stop_name: stop.name,
    drop_time: stop.drop_time ?? null,
    academic_session_id: ORG_IDS.currentSession,
    start_date: "2026-04-01",
    end_date: null,
    status: "active",
    replaces_id: null,
    activated_at: "2026-04-01T08:00:00Z",
    decided_at: null,
    decision_note: "",
    created_by: "transport-manager",
    created_at: "2026-04-01T08:00:00Z",
    updated_at: "2026-04-01T08:00:00Z",
    ...overrides,
  };
}

export interface RidersOptions {
  transport: TransportStore;
  students: Student[];
  rides?: RideRecord[];
  requireApproval?: boolean;
  /** The signed-in user, who may not decide their own request. */
  actorId: string;
}

const RIDE_LIST: ListRules<RideRecord> = {
  filters: {
    status: "status",
    route_id: "route_id",
    student_id: "student_id",
    stop_id: "pickup_stop_id",
    academic_session_id: "academic_session_id",
  },
  search: ["student_name", "admission_number", "route_name"],
  orderings: ["start_date", "end_date", "status", "created_at"],
  defaultOrdering: "-start_date",
};

const ridesOn = (ride: RideRecord, day: string) =>
  (ride.status === "active" || ride.status === "ended") &&
  ride.start_date <= day &&
  (ride.end_date === null || ride.end_date >= day);

/**
 * Students' rides: the list, assigning one student or many, `:end`, `:approve`, `:reject` and
 * delete, with the seat count each keeps on its route, and `/transport-settings`. Register it
 * after `studentsModule`: it takes over that module's student actions. Whether the server agrees
 * is the Django suite's job (`apps/transport/assignments/`).
 */
export function transportRidersModule(options: RidersOptions): MockModule {
  const { transport, students, actorId } = options;
  const rides = options.rides ?? [];
  const requireApproval = options.requireApproval ?? false;

  const openRide = (studentId: string, sessionId: string) =>
    rides.find(
      (ride) =>
        ride.student_id === studentId &&
        ride.academic_session_id === sessionId &&
        (ride.status === "active" || ride.status === "pending"),
    );
  const dayBefore = (day: string) =>
    new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);

  /** The ride made, or why this student cannot have it. */
  function place(student: Student, body: AssignBody): RideRecord | Refusal {
    const route = transport.routes.find((row) => row.id === body.route_id);
    const stop = transport.stops.find((row) => row.id === body.pickup_stop_id);
    const drop = transport.stops.find((row) => row.id === body.drop_stop_id) ?? stop;
    if (!route || !stop || !drop) throw new Error("The mock has no such route or stop.");
    const current = openRide(student.id, body.academic_session_id);
    if (current && !body.replace) return "already_riding";
    if (route.vehicle_capacity !== null && route.rider_count >= route.vehicle_capacity) {
      return "route_full";
    }
    if (current?.status === "pending") current.status = "rejected";
    else if (current && !requireApproval) {
      Object.assign(current, { status: "ended", end_date: dayBefore(body.start_date) });
    }
    const ride = buildRide(student, route, stop, {
      drop_stop_id: body.drop_stop_id ?? null,
      drop_stop_name: drop.name,
      drop_time: drop.drop_time ?? null,
      academic_session_id: body.academic_session_id,
      start_date: body.start_date,
      status: requireApproval ? "pending" : "active",
      replaces_id: requireApproval && current?.status === "active" ? current.id : null,
      created_by: actorId,
    });
    rides.push(ride);
    route.rider_count += 1;
    return ride;
  }

  function assign(request: MockRequest): MockResponse {
    const { id, action } = colonAction(request.params["studentAction"]);
    if (action !== "assign-transport") return harnessError(`No mock for the action ${action}`);
    const student = students.find((row) => row.id === id);
    if (!student) return fail(404, "Not found.");
    const placed = place(student, request.json() as AssignBody);
    if (placed === "already_riding") {
      return fail(409, RIDE_MESSAGES[placed], { code: "conflict" });
    }
    if (placed === "route_full") return refusal("route_id", RIDE_MESSAGES[placed]);
    return ok(placed, { status: 201 });
  }

  function bulkAssign(request: MockRequest): MockResponse {
    const { student_ids: ids, ...body } = request.json() as ApiSchemas["BulkAssignTransport"];
    const results = ids.map((studentId): ApiSchemas["BulkAssignOutcome"] => {
      const student = students.find((row) => row.id === studentId);
      const blank = { student_id: studentId, code: null, message: null, assignment_id: null };
      if (!student) return { ...blank, outcome: "not_found" };
      const placed = place(student, body);
      return typeof placed === "string"
        ? { ...blank, outcome: "refused", code: placed, message: RIDE_MESSAGES[placed] }
        : { ...blank, outcome: "assigned", assignment_id: placed.id };
    });
    return ok({ results });
  }

  function change(request: MockRequest): MockResponse {
    const { id, action } = colonAction(request.params["rideAction"]);
    const ride = rides.find((row) => row.id === id);
    if (!ride) return fail(404, "Not found.");
    if (action === "end") {
      const { end_date: day } = request.json() as ApiSchemas["EndAssignment"];
      if (ride.status !== "active" && !(ride.end_date !== null && day < ride.end_date)) {
        return fail(409, RIDE_MESSAGES.notRunning, { code: "conflict" });
      }
      if (day < ride.start_date) return refusal("end_date", RIDE_MESSAGES.endBeforeStart);
      return ok(Object.assign(ride, { status: "ended", end_date: day }));
    }
    if (action !== "approve" && action !== "reject") {
      return harnessError(`No mock for the action ${action}`);
    }
    if (ride.status !== "pending") {
      return fail(409, RIDE_MESSAGES.notPending, { code: "conflict" });
    }
    if (ride.created_by === actorId) return fail(403, RIDE_MESSAGES.ownRequest);
    if (action === "reject") {
      const { note } = request.json() as ApiSchemas["DecideAssignment"];
      return ok(Object.assign(ride, { status: "rejected", decision_note: note }));
    }
    const today = isoDay();
    ride.start_date = ride.start_date < today ? today : ride.start_date;
    ride.status = "active";
    const replaced = rides.find((row) => row.id === ride.replaces_id);
    if (replaced?.status === "active") {
      Object.assign(replaced, { status: "ended", end_date: dayBefore(ride.start_date) });
    }
    return ok(ride);
  }

  return (api) => {
    api.get("/transport-settings", () =>
      ok({
        part_month: "daily",
        require_approval: requireApproval,
        fee_head_id: null,
        default_expense_category_id: null,
        billing_starts_on: null,
      }),
    );
    api.get("/student-transport-assignments", ({ searchParams }) => {
      const params = new URLSearchParams(searchParams);
      const day = params.get("riding_on");
      params.delete("riding_on");
      return listPage(day ? rides.filter((ride) => ridesOn(ride, day)) : rides, params, RIDE_LIST);
    });
    api.post("/student-transport-assignments/:rideAction", change);
    api.post("/student-transport-assignments:bulkAction", bulkAssign);
    api.post("/students/:studentAction", assign);
    api.delete("/student-transport-assignments/:rideId", (request) => {
      const index = rides.findIndex((ride) => ride.id === request.params["rideId"]);
      if (index === -1) return fail(404, "Not found.");
      rides.splice(index, 1);
      return noContent();
    });
  };
}
