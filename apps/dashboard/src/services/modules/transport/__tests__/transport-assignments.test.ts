import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import type { AcademicSessionSummary } from "@/services";
import {
  assignmentRecord,
  ROUTE_ID,
  routeRecord,
  routeStop,
  SESSION_ID,
  STUDENT_ID,
} from "@/test-fixtures/transport";

import {
  buildAssignInput,
  canChangeRoute,
  canSetLastDay,
  defaultCopyRiders,
  defaultLastDay,
  monthlyFee,
  rideState,
  rideToFormValues,
  seatsLeft,
  sessionsAfter,
  toAssignmentFilters,
} from "../assignments/assignments-helper";
import { createRideFormSchema } from "../assignments/assignments.schema";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockDelete = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: jest.fn(),
      delete: mockDelete,
      refresh: jest.fn(),
    })),
  };
});

const TODAY = "2026-12-25";
const session = (id: string, end_date: string, status: AcademicSessionSummary["status"]) => ({
  id,
  name: id,
  status,
  is_current: status === "active",
  end_date,
});
const LAST = session("last", "2026-03-31", "closed");
const CURRENT = session("current", "2027-03-31", "active");
const NEXT = session("next", "2028-03-31", "planned");
const AFTER_NEXT = session("after-next", "2029-03-31", "planned");
const NO_FILTERS = { status: "", route: "", session: "" };

describe("the ride services", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const page = { pagination: { page: 1, page_size: 25, total_count: 0, total_pages: 1 } };
    mockGet.mockResolvedValue({ data: [], meta: page });
    mockPost.mockResolvedValue({ data: {} });
    mockDelete.mockResolvedValue({ data: null });
  });

  it("reads the list with each filter under the API's own name", async () => {
    const service = await import("../assignments/assignments-service");

    await service.fetchAssignmentPage({
      page: 2,
      pageSize: 25,
      search: "ayesha",
      ordering: "-start_date",
      status: "pending",
      ridingOn: TODAY,
      routeId: "r1",
      academicSessionId: "s1",
    });

    expect(mockGet).toHaveBeenCalledWith("/student-transport-assignments", {
      query: {
        page: 2,
        page_size: 25,
        search: "ayesha",
        ordering: "-start_date",
        status: "pending",
        riding_on: TODAY,
        route_id: "r1",
        academic_session_id: "s1",
      },
    });
  });

  it("assigns one student under the student, and many through the bulk action", async () => {
    const service = await import("../assignments/assignments-service");
    const input = buildAssignInput(rideToFormValues({ today: TODAY, sessionId: SESSION_ID }));
    mockPost.mockResolvedValueOnce({ data: {} }).mockResolvedValueOnce({ data: { results: [] } });

    await service.assignTransport("st1", input);
    await expect(service.bulkAssignTransport({ ...input, student_ids: ["st1"] })).resolves.toEqual(
      [],
    );

    expect(mockPost).toHaveBeenNthCalledWith(1, "/students/st1:assign-transport", input);
    expect(mockPost).toHaveBeenNthCalledWith(2, "/student-transport-assignments:bulk-assign", {
      ...input,
      student_ids: ["st1"],
    });
  });

  it("ends, approves, rejects and deletes a ride by its own path", async () => {
    const service = await import("../assignments/assignments-service");

    await service.endAssignment("a1", TODAY);
    await service.approveAssignment("a1");
    await service.rejectAssignment("a1", "No seat");
    await service.deleteAssignment("a1");

    const path = "/student-transport-assignments/a1";
    expect(mockPost).toHaveBeenCalledWith(`${path}:end`, { end_date: TODAY });
    expect(mockPost).toHaveBeenCalledWith(`${path}:approve`, {});
    expect(mockPost).toHaveBeenCalledWith(`${path}:reject`, { note: "No seat" });
    expect(mockDelete).toHaveBeenCalledWith(path);
  });

  it("reads only active routes for a ride", async () => {
    const service = await import("../routes/routes-service");

    await service.fetchActiveRoutes();

    expect(mockGet).toHaveBeenCalledWith(
      "/routes",
      expect.objectContaining({
        query: expect.objectContaining({ status: "active", page_size: 100 }) as unknown,
      }),
    );
  });
});

describe("the ride filters", () => {
  it("shows a day's riders by date, never by status", () => {
    expect(toAssignmentFilters(NO_FILTERS, TODAY)).toMatchObject({
      ridingOn: TODAY,
      status: undefined,
    });
  });

  it("drops the day for a status, and both for every ride", () => {
    expect(toAssignmentFilters({ ...NO_FILTERS, status: "pending" }, TODAY)).toMatchObject({
      ridingOn: undefined,
      status: "pending",
    });
    expect(toAssignmentFilters({ ...NO_FILTERS, status: "any" }, TODAY)).toMatchObject({
      ridingOn: undefined,
      status: undefined,
    });
  });
});

describe("a ride's rules", () => {
  it.each([
    ["an open ride", {}, "active", true, true],
    ["a ride that starts later", { start_date: "2027-01-04" }, "upcoming", true, true],
    [
      "an ended ride with days to run",
      { status: "ended", end_date: "2026-12-31" },
      "ending",
      false,
      true,
    ],
    [
      "a one-day ride, which cannot be cut shorter",
      { status: "ended", start_date: TODAY, end_date: TODAY },
      "ending",
      false,
      false,
    ],
    ["an ended ride", { status: "ended", end_date: "2026-12-24" }, "ended", false, false],
    ["a request", { status: "pending" }, "pending", true, false],
    ["a rejected request", { status: "rejected" }, "rejected", false, false],
  ] as const)("reads %s", (_case, overrides, state, changes, ends) => {
    const ride = assignmentRecord(overrides);

    expect(rideState(ride, TODAY)).toBe(state);
    expect(canChangeRoute(ride)).toBe(changes);
    expect(canSetLastDay(ride, TODAY)).toBe(ends);
  });

  it("ends an open ride with its session", () => {
    const ride = assignmentRecord();

    expect(rideState(ride, TODAY, TODAY)).toBe("active");
    expect(rideState(ride, TODAY, "2026-12-24")).toBe("ended");
    // A request is still there to decide.
    expect(rideState(assignmentRecord({ status: "pending" }), TODAY, "2026-12-24")).toBe("pending");
  });

  it("offers a last day the server can take", () => {
    expect(defaultLastDay(assignmentRecord(), TODAY)).toBe(TODAY);
    expect(defaultLastDay(assignmentRecord({ start_date: "2027-01-04" }), TODAY)).toBe(
      "2027-01-04",
    );
    // An ended ride can only be cut shorter.
    expect(defaultLastDay(assignmentRecord({ status: "ended", end_date: TODAY }), TODAY)).toBe(
      "2026-12-24",
    );
    // No ride outlasts its session.
    expect(defaultLastDay(assignmentRecord(), TODAY, "2026-12-20")).toBe("2026-12-20");
    expect(defaultLastDay(assignmentRecord(), TODAY, "2027-03-31")).toBe(TODAY);
  });

  it("starts a replacement after the ride it replaces", () => {
    const start = (ride: Parameters<typeof assignmentRecord>[0]) =>
      rideToFormValues({ today: TODAY, sessionId: "", ride: assignmentRecord(ride) }).start_date;

    expect(start({})).toBe(TODAY);
    expect(start({ start_date: TODAY })).toBe("2026-12-26");
    expect(start({ status: "pending", start_date: "2027-01-04" })).toBe("2027-01-04");
  });

  it("sends the same stop for the way home as null, and a change as a replacement", () => {
    const ride = assignmentRecord();
    const values = rideToFormValues({ today: TODAY, sessionId: "other", ride });

    expect(buildAssignInput(values)).toEqual({
      route_id: ROUTE_ID,
      pickup_stop_id: ride.pickup_stop_id,
      drop_stop_id: null,
      academic_session_id: SESSION_ID,
      start_date: TODAY,
      replace: true,
    });
    expect(values.student_ids).toEqual([STUDENT_ID]);
  });

  it("charges the stop's fee, else the route's, else none", () => {
    const route = routeRecord({ default_fee_amount: "3500.00" });

    expect(monthlyFee(route, routeStop(1, "A", { fee_amount: "0.00" }))).toEqual({
      amount: "0.00",
      source: "stop",
    });
    expect(monthlyFee(route, routeStop(1, "A"))).toEqual({ amount: "3500.00", source: "route" });
    expect(monthlyFee(routeRecord({ default_fee_amount: null }), routeStop(1, "A"))).toBeNull();
  });

  it("counts the seats left, never below none, and no limit without a vehicle", () => {
    expect(seatsLeft(routeRecord({ vehicle_capacity: 40, rider_count: 12 }))).toBe(28);
    expect(seatsLeft(routeRecord({ vehicle_capacity: 4, rider_count: 5 }))).toBe(0);
    expect(seatsLeft(routeRecord({ vehicle_capacity: null }))).toBeNull();
  });
});

describe("the ride form", () => {
  it("needs a student, a route, a stop, a session and a valid day", () => {
    const schema = createRideFormSchema({
      required: "r",
      studentRequired: "st",
      tooMany: "max",
      dateInvalid: "d",
    });
    const values = rideToFormValues({ today: TODAY, sessionId: "" });

    const issues = schema.safeParse({ ...values, start_date: "2026-02-30" }).error?.issues;
    expect(issues?.map((issue) => [issue.path[0], issue.message])).toEqual([
      ["student_ids", "st"],
      ["route_id", "r"],
      ["pickup_stop_id", "r"],
      ["academic_session_id", "r"],
      ["start_date", "d"],
    ]);

    const crowd = Array.from({ length: 101 }, (_, index) => String(index));
    const filled = { ...values, route_id: "r", pickup_stop_id: "s", academic_session_id: "a" };
    const isValid = (student_ids: string[]) => schema.safeParse({ ...filled, student_ids }).success;
    expect([isValid(crowd.slice(1)), isValid(crowd)]).toEqual([true, false]);
  });
});

describe("copying riders to the next session", () => {
  it("checks and copies at the same address", async () => {
    const service = await import("../assignments/assignments-service");
    const query = {
      route_id: ROUTE_ID,
      source_session_id: LAST.id,
      academic_session_id: CURRENT.id,
      start_date: TODAY,
    };
    mockGet.mockResolvedValue({ data: { riders: [] } });
    mockPost.mockResolvedValue({ data: { results: ["one"] } });

    await expect(service.fetchCopyRidersPreview(query)).resolves.toEqual({ riders: [] });
    await expect(service.copyRiders({ ...query, student_ids: [STUDENT_ID] })).resolves.toEqual([
      "one",
    ]);

    const path = "/student-transport-assignments:copy-riders";
    expect(mockGet).toHaveBeenLastCalledWith(path, { query });
    expect(mockPost).toHaveBeenLastCalledWith(path, { ...query, student_ids: [STUDENT_ID] });
  });

  it("offers the open sessions after the chosen one, soonest first", () => {
    const sessions = [AFTER_NEXT, LAST, NEXT, CURRENT];

    expect(sessionsAfter(sessions, CURRENT.id)).toEqual([NEXT, AFTER_NEXT]);
    expect(sessionsAfter(sessions, LAST.id)).toEqual([CURRENT, NEXT, AFTER_NEXT]);
    expect(sessionsAfter([LAST, { ...CURRENT, status: "archived" }], LAST.id)).toEqual([]);
    expect(sessionsAfter(sessions, "")).toEqual([]);
  });

  it.each([
    ["from the current session to the next", [LAST, CURRENT, NEXT], CURRENT.id, NEXT.id],
    ["from the last session to the current one", [LAST, CURRENT], LAST.id, CURRENT.id],
    ["nowhere from the only session", [CURRENT], CURRENT.id, ""],
    ["nothing without a current session", [LAST, NEXT], "", ""],
  ])("starts with %s", (_case, sessions, source, target) => {
    expect(defaultCopyRiders(sessions)).toEqual({
      source_session_id: source,
      academic_session_id: target,
      start_date: "",
    });
  });
});
