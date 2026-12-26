import type { ApiSchemas } from "@schoolhub/api-client";
import type { AuthenticatedUser, PermissionKey } from "@schoolhub/types";
import { uuid } from "@/data/factories";
import { fail, harnessError, ok, pagedList } from "../envelope";
import { pageOf } from "../list";
import type { MockModule } from "../router";
import { colonAction, fieldError, NOT_BLANK, REQUIRED, stepLevel } from "./attendance-mock-utils";
import { refusal } from "./attendance-register";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** Writable copies of the wire types: the stub decides steps in place, as the server does. */
export type StaffLeaveApprovalRecord = Mutable<ApiSchemas["StaffLeaveApproval"]>;
export type StaffLeaveRequestRecord = Omit<
  Mutable<ApiSchemas["StaffLeaveRequest"]>,
  "approvals"
> & {
  approvals: StaffLeaveApprovalRecord[];
};

/** The staff-leave service's and eligibility rule's sentences, copied verbatim (L5). */
export const STAFF_LEAVE_MESSAGES = {
  ownOrSubmitted: "An approver cannot decide their own leave request, or one they submitted (§11).",
  assignedElsewhere: "This step is assigned to someone else.",
  ownReassign: "You cannot reassign your own leave request.",
  inactiveAssignee: "Choose an active staff member of this school.",
  ownRevoke: "You cannot revoke your own leave request.",
  onlyApproved: "Only an approved request can be revoked; a pending one is cancelled.",
  noPendingStep: "This request has no pending approval step.",
  decided: (status: string) => `This request was already ${status}.`,
  moved: (level: number) => `This request has moved to step ${level}; reload it.`,
} as const;

/** One staff member who can sign in, as the `/staff` search answers them. */
export interface StaffAccount {
  id: string;
  user_id: string;
  first_name: string;
  last_name: string;
  employee_number: string;
}

export interface HrApprovalsOptions {
  user: AuthenticatedUser;
  requests: StaffLeaveRequestRecord[];
  /** The colleagues the reassignment picker finds. */
  accounts?: StaffAccount[];
}

/** A step of a staff request's chain, waiting on `assignee_user_id`. */
export function buildStaffLeaveStep(
  overrides: Partial<StaffLeaveApprovalRecord> = {},
): StaffLeaveApprovalRecord {
  return {
    id: uuid(),
    level: 1,
    step_kind: "reports_to",
    assignee_role_id: null,
    assignee_user_id: uuid(),
    assignee_name: "Farah Javed",
    approver_id: null,
    approver_name: null,
    decision: "pending",
    decided_at: null,
    note: null,
    ...overrides,
  };
}

/** A pending one-step staff request, filed by the staff member themselves. */
export function buildStaffLeaveRequest(
  overrides: Partial<StaffLeaveRequestRecord> = {},
): StaffLeaveRequestRecord {
  const userId = uuid();
  return {
    id: uuid(),
    staff_id: uuid(),
    staff_name: "Hina Aslam",
    employee_number: "EMP-0042",
    campus_id: uuid(),
    subject_user_id: userId,
    submitted_by: userId,
    submitted_by_name: "Hina Aslam",
    leave_type_id: uuid(),
    leave_type_name: "Casual leave",
    leave_balance_id: uuid(),
    start_date: "2026-12-14",
    end_date: "2026-12-16",
    day_part: "full",
    days_count: "3.0",
    reason: "Family wedding",
    attachment_file_id: null,
    status: "pending",
    current_approval_level: 1,
    decided_at: null,
    approvals: [buildStaffLeaveStep()],
    created_at: "2026-12-10T08:00:00Z",
    updated_at: "2026-12-10T08:00:00Z",
    ...overrides,
  };
}

/** The staff requests one test's server holds. */
export class HrApprovalsStore {
  readonly user: AuthenticatedUser;
  readonly requests: StaffLeaveRequestRecord[];
  readonly accounts: StaffAccount[];

  constructor(options: HrApprovalsOptions) {
    this.user = options.user;
    this.requests = options.requests;
    this.accounts = options.accounts ?? [];
  }

  request(id: string): StaffLeaveRequestRecord | undefined {
    return this.requests.find((row) => row.id === id);
  }

  step(request: StaffLeaveRequestRecord): StaffLeaveApprovalRecord | undefined {
    return request.approvals.find((step) => step.level === request.current_approval_level);
  }

  /** `step_refusal` for a named step: the submitter first, then the assignee. */
  refusalFor(request: StaffLeaveRequestRecord): string | null {
    if (request.submitted_by === this.user.id) return STAFF_LEAVE_MESSAGES.ownOrSubmitted;
    const step = this.step(request);
    if (step?.assignee_user_id && step.assignee_user_id !== this.user.id) {
      return STAFF_LEAVE_MESSAGES.assignedElsewhere;
    }
    return null;
  }

  /** Decides the current step; an approval moves on, or approves the last. */
  decide(request: StaffLeaveRequestRecord, approve: boolean, note: string | null): void {
    const step = this.step(request);
    if (!step) return;
    const now = new Date().toISOString();
    step.decision = approve ? "approved" : "rejected";
    step.approver_id = this.user.id;
    step.approver_name = this.user.full_name;
    step.decided_at = now;
    step.note = note;
    if (!approve) {
      request.status = "rejected";
      request.decided_at = now;
    } else if (request.approvals.some((row) => row.decision === "pending")) {
      request.current_approval_level += 1;
    } else {
      request.status = "approved";
      request.decided_at = now;
    }
  }
}

const has = (user: AuthenticatedUser, key: PermissionKey) => user.permissions.includes(key);

/** A body's text field, `null` when absent or blank, as the serializer's `allow_blank` reads it. */
function text(body: Record<string, unknown>, field: string): string | null {
  const value = body[field];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** The refusal `assert_step_level` answers when the request moved past the level the user saw. */
function staleLevel(row: StaffLeaveRequestRecord, level: number): string | null {
  return row.current_approval_level === level
    ? null
    : STAFF_LEAVE_MESSAGES.moved(row.current_approval_level);
}

/**
 * `/staff-leave-requests` for the approvals queue: the list (`status`, `staff`, `awaiting_me`,
 * `ordering` by start date, page-numbered),
 * a detail read without `coverage_risk` (flag off), `:approve`/`:reject` under the step rule,
 * `:bulk-approve` with an outcome per item in `staff_id` order, and HR's `:reassign`,
 * `:decide-as-admin` and `:revoke`, each refusing in the service's order with its sentences (L5). Every decision
 * names the step `level` the user saw (`items[].level` in bulk); a request that moved on is a 409,
 * or a `refused` item. `/staff`
 * answers the reassignment picker's search. Whether the server agrees is the Django suite's job.
 */
export function hrApprovalsModule(store: HrApprovalsStore): MockModule {
  return (api) => {
    api.get("/staff-leave-requests", (request) => {
      const params = request.searchParams;
      const status = params.get("status");
      const staff = params.get("staff");
      const newestFirst = params.get("ordering") === "-start_date";
      const awaitingMe = params.get("awaiting_me") === "true";
      const matching = store.requests
        .filter((row) => !status || row.status === status)
        .filter((row) => !staff || row.staff_id === staff)
        .filter((row) => !awaitingMe || store.step(row)?.assignee_user_id === store.user.id)
        .sort((a, b) => a.start_date.localeCompare(b.start_date));
      if (newestFirst) matching.reverse();
      return pageOf(matching, params);
    });

    api.get("/staff-leave-requests/:id", (request) => {
      const found = store.request(request.params["id"] ?? "");
      return found ? ok(found) : fail(404, "Not found.");
    });

    api.post("/staff-leave-requests:bulk-approve", (request) => {
      const body =
        (request.json() as { items?: { id?: string; level?: unknown }[]; note?: string } | null) ??
        {};
      if (!body.items?.length) return fieldError("items", REQUIRED);
      if (body.items.some((item) => stepLevel(item.level) === null)) {
        return fieldError("items", REQUIRED);
      }
      const note = text(body, "note");
      const rows = body.items.map((item) => ({
        id: item.id ?? "",
        level: stepLevel(item.level) ?? 0,
        row: store.request(item.id ?? ""),
      }));
      rows.sort((a, b) => (a.row?.staff_id ?? "").localeCompare(b.row?.staff_id ?? ""));
      const results = rows.map(({ id, level, row }) => {
        if (!row) return { id, outcome: "not_found", code: "not_found", message: "Not found." };
        if (row.status !== "pending") {
          const message = STAFF_LEAVE_MESSAGES.decided(row.status);
          return { id, outcome: "refused", code: "conflict", message };
        }
        const stale = staleLevel(row, level);
        if (stale) return { id, outcome: "refused", code: "conflict", message: stale };
        const refused = store.refusalFor(row);
        if (refused)
          return { id, outcome: "refused", code: "domain_rule_violation", message: refused };
        store.decide(row, true, note);
        return { id, outcome: row.status, code: null, message: null };
      });
      return ok({ results });
    });

    api.post("/staff-leave-requests/:action", (request) => {
      const { id, action } = colonAction(request.params["action"]);
      const row = store.request(id);
      if (!row) return fail(404, "Not found.");
      const body = (request.json() as Record<string, unknown> | null) ?? {};
      const level = stepLevel(body["level"]);

      if (action === "approve" || action === "reject") {
        if (level === null) return fieldError("level", REQUIRED);
        if (row.status !== "pending") return fail(409, STAFF_LEAVE_MESSAGES.decided(row.status));
        const stale = staleLevel(row, level);
        if (stale) return fail(409, stale);
        const refused = store.refusalFor(row);
        if (refused) return refusal("approver_id", refused);
        store.decide(row, action === "approve", text(body, "note"));
        return ok(row);
      }

      if (action === "reassign" || action === "decide-as-admin") {
        if (!has(store.user, "hr.leave-request.manage")) {
          return fail(403, "You do not have permission to perform this action.");
        }
        const reasonField = action === "reassign" ? "reason" : "note";
        const reason = text(body, reasonField);
        // Reports the first missing field only; the API returns every field error at once.
        if (!reason) return fieldError(reasonField, reasonField in body ? NOT_BLANK : REQUIRED);
        if (level === null) return fieldError("level", REQUIRED);
        if (row.status !== "pending") return fail(409, STAFF_LEAVE_MESSAGES.decided(row.status));
        const stale = staleLevel(row, level);
        if (stale) return fail(409, stale);
        // The service checks the subject; this stub's requests are filed by their subject.
        if (action === "reassign" && row.submitted_by === store.user.id) {
          return refusal("assignee_user_id", STAFF_LEAVE_MESSAGES.ownReassign);
        }
        const step = store.step(row);
        if (!step) return fail(409, STAFF_LEAVE_MESSAGES.noPendingStep);
        if (action === "decide-as-admin") {
          store.decide(row, body["approve"] === true, reason);
          return ok(row);
        }
        const assignee = store.accounts.find((a) => a.user_id === body["assignee_user_id"]);
        if (!assignee) return refusal("assignee_user_id", STAFF_LEAVE_MESSAGES.inactiveAssignee);
        step.assignee_user_id = assignee.user_id;
        step.assignee_name = `${assignee.first_name} ${assignee.last_name}`;
        return ok(row);
      }

      if (action === "revoke") {
        if (!has(store.user, "hr.leave-request.manage")) {
          return fail(403, "You do not have permission to perform this action.");
        }
        if (!text(body, "reason")) {
          return fieldError("reason", "reason" in body ? NOT_BLANK : REQUIRED);
        }
        if (row.subject_user_id === store.user.id) {
          return refusal("reason", STAFF_LEAVE_MESSAGES.ownRevoke);
        }
        if (row.status === "rejected" || row.status === "cancelled") {
          return fail(409, STAFF_LEAVE_MESSAGES.decided(row.status));
        }
        if (row.status !== "approved") return refusal("status", STAFF_LEAVE_MESSAGES.onlyApproved);
        row.status = "cancelled";
        row.decided_at = new Date().toISOString();
        return ok(row);
      }

      return harnessError(`No mock for staff leave :${action ?? ""}`);
    });

    api.get("/staff", (request) => {
      const search = (request.searchParams.get("search") ?? "").toLowerCase();
      const matching = store.accounts.filter((account) =>
        `${account.first_name} ${account.last_name}`.toLowerCase().includes(search),
      );
      return pagedList(matching, { page_size: 20, total_count: matching.length });
    });
  };
}
