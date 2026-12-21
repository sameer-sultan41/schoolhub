import type { ApiSchemas } from "@schoolhub/api-client";
import { uuid } from "@/data/factories";
import { fail, ok, type MockResponse } from "../envelope";
import { cursorPageOf, pageOf } from "../list";
import type { MockModule } from "../router";
import { colonAction } from "./attendance-mock-utils";
import { shiftIsoDate, todayUtc } from "./attendance-register-store";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** The generated shapes, writable here because this stub plays the server. */
export type StaffLeaveTypeRecord = Mutable<ApiSchemas["LeaveType"]>;
export type LeaveBalanceRecord = Mutable<ApiSchemas["LeaveBalance"]>;
export type StaffLeaveApprovalRecord = Mutable<ApiSchemas["StaffLeaveApproval"]>;
export type StaffLeaveRequestRecord = Omit<
  Mutable<ApiSchemas["StaffLeaveRequest"]>,
  "approvals"
> & {
  approvals: StaffLeaveApprovalRecord[];
};

/** The sentences `services.py` sends, copied verbatim (L5). */
export const HR_LEAVE_MESSAGES = {
  decided: (status: string) => `This request was already ${status}.`,
  started: "Leave can only be cancelled before it starts (§6).",
  needsAttachment: (type: string) => `'${type}' requires a supporting document.`,
};

const CREATED_AT = "2026-12-01T09:00:00Z";
/** The signed-in staff member's record id. */
export const HR_STAFF_ID = uuid();
/** That staff member's sign-in, the subject of their own requests. */
const HR_STAFF_USER_ID = uuid();
const MANAGER = { id: uuid(), name: "Imran Siddiqui" };
const SATURDAY = 6;
const SUNDAY = 0;

export function buildStaffLeaveType(
  overrides: Partial<StaffLeaveTypeRecord> = {},
): StaffLeaveTypeRecord {
  return {
    id: uuid(),
    name: "Annual leave",
    code: "AL",
    applies_to: "staff",
    is_paid: true,
    requires_attachment: false,
    max_consecutive_days: null,
    is_active: true,
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
    ...overrides,
  };
}

/** This leave year's balance of `type`: 12 days, none used. */
export function buildLeaveBalance(
  type: StaffLeaveTypeRecord,
  overrides: Partial<LeaveBalanceRecord> = {},
): LeaveBalanceRecord {
  const today = todayUtc();
  return {
    id: uuid(),
    staff_id: HR_STAFF_ID,
    staff_name: "Hina Khan",
    staff_user_id: HR_STAFF_USER_ID,
    leave_type_id: type.id,
    leave_type_name: type.name,
    leave_policy_id: uuid(),
    period_start: shiftIsoDate(today, -100),
    period_end: shiftIsoDate(today, 265),
    entitled_days: "12.0",
    carried_forward_days: "0.0",
    adjustment_days: "0.0",
    used_days: "0.0",
    pending_days: "0.0",
    available_days: 12,
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
    ...overrides,
  };
}

/** A pending request of `type`, waiting at the manager's step. */
export function buildStaffLeaveRequest(
  type: StaffLeaveTypeRecord,
  overrides: Partial<StaffLeaveRequestRecord> = {},
): StaffLeaveRequestRecord {
  const start = shiftIsoDate(todayUtc(), 14);
  return {
    id: uuid(),
    staff_id: HR_STAFF_ID,
    staff_name: "Hina Khan",
    employee_number: "EMP-0042",
    campus_id: uuid(),
    subject_user_id: HR_STAFF_USER_ID,
    submitted_by: uuid(),
    submitted_by_name: "Hina Khan",
    leave_type_id: type.id,
    leave_type_name: type.name,
    leave_balance_id: null,
    start_date: start,
    end_date: start,
    day_part: "full",
    days_count: "1.0",
    reason: "Family wedding",
    attachment_file_id: null,
    status: "pending",
    current_approval_level: 1,
    decided_at: null,
    approvals: [managerStep()],
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
    ...overrides,
  };
}

function managerStep(): StaffLeaveApprovalRecord {
  return {
    id: uuid(),
    level: 1,
    step_kind: "reports_to",
    assignee_role_id: null,
    assignee_user_id: MANAGER.id,
    assignee_name: MANAGER.name,
    approver_id: null,
    approver_name: null,
    decision: "pending",
    decided_at: null,
    note: null,
  };
}

/** Monday to Friday between two dates, inclusive: the stub's stand-in for
 * `leave_days_between`, which also drops the school's holidays. */
function workingDays(start: string, end: string): number {
  let count = 0;
  for (let day = start; day <= end; day = shiftIsoDate(day, 1)) {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (weekday !== SATURDAY && weekday !== SUNDAY) count += 1;
  }
  return count;
}

export interface HrLeaveOptions {
  types?: StaffLeaveTypeRecord[];
  balances?: LeaveBalanceRecord[];
  requests?: StaffLeaveRequestRecord[];
}

/** The server's state: the catalogue, the caller's balances and requests, and every body
 * `POST /staff-leave-requests` received. */
export class HrLeaveStore {
  types: StaffLeaveTypeRecord[];
  balances: LeaveBalanceRecord[];
  requests: StaffLeaveRequestRecord[];
  submissions: Record<string, unknown>[] = [];

  constructor(options: HrLeaveOptions = {}) {
    this.types = options.types ?? [buildStaffLeaveType()];
    const [first] = this.types;
    this.balances = options.balances ?? (first ? [buildLeaveBalance(first)] : []);
    this.requests = options.requests ?? [];
  }
}

interface StaffLeaveBody {
  staff_id?: string | null;
  leave_type_id?: string;
  start_date?: string;
  end_date?: string;
  day_part?: "full" | "first_half" | "second_half";
  reason?: string;
  attachment_file_id?: string | null;
}

/**
 * The stub serves only the caller's own rows, so a read without `mine=true` would pass here and
 * show a manager's or HR's wider set against the real API (L135): refuse it loudly instead.
 */
const NOT_MINE = "The stub serves My leave's reads only: send mine=true.";

function asksForOwn(searchParams: URLSearchParams): boolean {
  return searchParams.get("mine") === "true";
}

/** A DomainRuleViolation naming its field, as the services send it. */
function refused(field: string, issue: string): MockResponse {
  return fail(422, issue, { code: "domain_rule_violation", details: [{ field, issue }] });
}

/** `-start_date` (the viewset's default) or `start_date`. */
function sortRequests(rows: StaffLeaveRequestRecord[], ordering: string | null) {
  const ascending = ordering === "start_date";
  return [...rows].sort((a, b) =>
    ascending ? a.start_date.localeCompare(b.start_date) : b.start_date.localeCompare(a.start_date),
  );
}

/**
 * A staff member's own leave: `GET /leave-types`, `GET /leave-balances`,
 * `GET /staff-leave-requests` (status and type filters, ordering, pages), `POST
 * /staff-leave-requests` and `POST /staff-leave-requests/{id}:cancel`, for `store`.
 *
 * The submission counts weekdays as `days_count` and refuses a type that needs a document
 * without one; a new request is pending at the manager's step and holds its days on the
 * balance. `:cancel` follows `cancel_leave_request`: a rejected or cancelled request is a 409,
 * one on or after its start a 422, and the hold is released. Whether the caller sees only their
 * own rows is the Django suite's job.
 */
export function hrLeaveModule(store: HrLeaveStore): MockModule {
  return (api) => {
    api.get("/leave-types", (request) => cursorPageOf(store.types, request.searchParams));

    api.get("/leave-balances", (request) => {
      if (!asksForOwn(request.searchParams)) return fail(400, NOT_MINE);
      return pageOf(store.balances, request.searchParams);
    });

    api.get("/staff-leave-requests", (request) => {
      if (!asksForOwn(request.searchParams)) return fail(400, NOT_MINE);
      const status = request.searchParams.get("status");
      const type = request.searchParams.get("leave_type");
      const rows = store.requests.filter(
        (row) => (!status || row.status === status) && (!type || row.leave_type_id === type),
      );
      return pageOf(sortRequests(rows, request.searchParams.get("ordering")), request.searchParams);
    });

    api.post("/staff-leave-requests", (request) => {
      const body = request.json() as StaffLeaveBody;
      store.submissions.push({ ...body });
      const type = store.types.find((candidate) => candidate.id === body.leave_type_id);
      if (!type) return refused("leave_type_id", "Invalid pk - object does not exist.");
      if (type.requires_attachment && !body.attachment_file_id) {
        return refused("attachment_file_id", HR_LEAVE_MESSAGES.needsAttachment(type.name));
      }
      const start = body.start_date ?? "";
      const end = body.end_date ?? "";
      const dayPart = body.day_part ?? "full";
      const days = dayPart === "full" ? workingDays(start, end) : 0.5;
      const created = buildStaffLeaveRequest(type, {
        start_date: start,
        end_date: end,
        day_part: dayPart,
        reason: body.reason ?? "",
        days_count: days.toFixed(1),
        attachment_file_id: body.attachment_file_id ?? null,
      });
      store.requests.push(created);
      const balance = store.balances.find((row) => row.leave_type_id === type.id);
      if (balance) {
        balance.pending_days = (Number(balance.pending_days) + days).toFixed(1);
        balance.available_days -= days;
      }
      return ok(created, { status: 201 });
    });

    api.post("/staff-leave-requests/:requestAction", (request) => {
      const { id, action } = colonAction(request.params["requestAction"]);
      const row = store.requests.find((candidate) => candidate.id === id);
      if (action !== "cancel" || !row) return fail(404, "Not found.");
      if (row.status === "rejected" || row.status === "cancelled") {
        return fail(409, HR_LEAVE_MESSAGES.decided(row.status));
      }
      if (row.start_date <= todayUtc()) return refused("start_date", HR_LEAVE_MESSAGES.started);
      const wasApproved = row.status === "approved";
      row.status = "cancelled";
      const balance = store.balances.find(
        (candidate) => candidate.leave_type_id === row.leave_type_id,
      );
      if (balance) {
        // An approved request's days were used; a pending one's only held.
        const days = Number(row.days_count);
        if (wasApproved) balance.used_days = (Number(balance.used_days) - days).toFixed(1);
        else balance.pending_days = (Number(balance.pending_days) - days).toFixed(1);
        balance.available_days += days;
      }
      return ok(row);
    });
  };
}
