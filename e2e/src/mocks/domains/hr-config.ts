import type { ApiSchemas } from "@schoolhub/api-client";
import type { AuthenticatedUser } from "@schoolhub/types";
import { uuid } from "@/data/factories";
import { fail, harnessError, ok, pagedList } from "../envelope";
import { cursorPageOf, pageOf } from "../list";
import type { MockModule } from "../router";
import type { LeaveTypeRecord } from "./attendance-approvals-store";
import { colonAction, fieldError, NOT_BLANK, REQUIRED } from "./attendance-mock-utils";
import { refusal } from "./attendance-register";
import type { JobStub } from "./jobs";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export type LeaveBalanceRecord = Mutable<ApiSchemas["LeaveBalance"]>;
export type LeaveBalanceAdjustmentRecord = ApiSchemas["LeaveBalanceAdjustment"];
export type HrSettingsRecord = Mutable<ApiSchemas["HrSettings"]>;
export type LeavePolicyRecord = ApiSchemas["LeavePolicy"];
export type ApproverRoleRecord = ApiSchemas["ApproverRole"];

/** `leave_balances/services.py::adjust_balance`'s refusal, copied verbatim (L5). */
export const OWN_BALANCE_MESSAGE = "You cannot adjust your own leave balance.";

/** The id `:year-close` answers with; `jobsModule` serves its polls. */
export const YEAR_CLOSE_JOB_ID = "year-close-job";

/** A year close that found no next academic session (`year_close.py::NO_NEXT_SESSION`). */
export const YEAR_CLOSE_DEFERRED: JobStub = {
  status: "succeeded",
  progress: 100,
  result: {
    closed: 0,
    carried_total: "0",
    deferred_reason: "no_next_session",
    failed: 0,
    overdrawn: [],
  },
};

export function buildLeaveBalance(overrides: Partial<LeaveBalanceRecord> = {}): LeaveBalanceRecord {
  return {
    id: uuid(),
    staff_id: uuid(),
    staff_name: "Hina Aslam",
    staff_user_id: uuid(),
    leave_type_id: uuid(),
    leave_type_name: "Annual leave",
    leave_policy_id: uuid(),
    period_start: "2026-01-01",
    period_end: "2026-12-31",
    entitled_days: "12.0",
    carried_forward_days: "0.0",
    adjustment_days: "0.0",
    used_days: "2.0",
    pending_days: "0.0",
    available_days: 10,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

export function buildHrSettings(overrides: Partial<HrSettingsRecord> = {}): HrSettingsRecord {
  return {
    leave_year: { basis: "fiscal", start_month: 7 },
    default_leave_approval_chain: [{ kind: "any" }],
    escalation_days: 3,
    coverage_min_ratio: 0.5,
    anomaly_rules: {},
    leave_year_locked: false,
    ...overrides,
  };
}

export interface HrConfigOptions {
  user: AuthenticatedUser;
  balances?: LeaveBalanceRecord[];
  settings?: HrSettingsRecord;
  policies?: LeavePolicyRecord[];
  leaveTypes?: LeaveTypeRecord[];
  roles?: ApproverRoleRecord[];
}

/** The balances, adjustments, settings and policies one test's server holds. */
export class HrConfigStore {
  readonly user: AuthenticatedUser;
  readonly balances: LeaveBalanceRecord[];
  readonly adjustments = new Map<string, LeaveBalanceAdjustmentRecord[]>();
  settings: HrSettingsRecord;
  /** The listed policies: the given ones, then each one created. */
  readonly policies: unknown[];
  readonly leaveTypes: LeaveTypeRecord[];
  readonly roles: ApproverRoleRecord[];
  /** Each `POST /leave-policies` body, in order. */
  readonly createdPolicies: Record<string, unknown>[] = [];

  constructor(options: HrConfigOptions) {
    this.user = options.user;
    this.balances = options.balances ?? [];
    this.settings = options.settings ?? buildHrSettings();
    this.policies = [...(options.policies ?? [])];
    this.leaveTypes = options.leaveTypes ?? [];
    this.roles = options.roles ?? [];
  }

  /** `:adjust` as the service applies it: the delta moves `adjustment_days` and `available_days`,
   * and the audit log gains the newest entry. */
  adjust(balance: LeaveBalanceRecord, delta: string, reason: string): void {
    const before = Number(balance.adjustment_days ?? "0");
    const after = before + Number(delta);
    balance.adjustment_days = after.toFixed(1);
    balance.available_days += Number(delta);
    const history = this.adjustments.get(balance.id) ?? [];
    history.unshift({
      id: uuid(),
      created_at: new Date().toISOString(),
      actor_id: this.user.id,
      actor_name: this.user.full_name,
      delta: Number(delta).toFixed(1),
      reason,
      adjustment_days_before: before.toFixed(1),
      adjustment_days_after: after.toFixed(1),
      entitled_days_before: balance.entitled_days,
      entitled_days_after: balance.entitled_days,
    });
    this.adjustments.set(balance.id, history);
  }
}

function text(body: Record<string, unknown>, field: string): string | null {
  const value = body[field];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/**
 * HR's configuration screens: `/leave-balances` (page-numbered, as are its adjustments and the
 * policies; `/leave-types` is cursor-paged) with `:adjust` refusing a blank
 * reason and the viewer's own balance, `/{id}/adjustments` newest first, `:year-close` starting
 * `YEAR_CLOSE_JOB_ID`, `GET/PATCH /hr-settings`, `/leave-policies` with `approver-roles`, and the
 * pickers' reference data. Whether the server agrees is the Django suite's job
 * (`apps/hr_leave/leave_balances/tests/`, `leave_policies/tests/`).
 */
export function hrConfigModule(store: HrConfigStore): MockModule {
  return (api) => {
    api.get("/leave-types", (request) => cursorPageOf(store.leaveTypes, request.searchParams));
    // The policy form's applicability choices; `/campuses` comes from the home module.
    api.get("/departments", () => pagedList([]));
    api.get("/designations", () => pagedList([]));

    api.get("/leave-balances", (request) => pageOf(store.balances, request.searchParams));

    api.get("/leave-balances/:id/adjustments", (request) => {
      const id = request.params["id"] ?? "";
      if (!store.balances.some((row) => row.id === id)) return fail(404, "Not found.");
      return pageOf(store.adjustments.get(id) ?? [], request.searchParams);
    });

    api.post("/leave-balances:year-close", (request) => {
      const body = (request.json() as Record<string, unknown> | null) ?? {};
      if (!text(body, "year_end")) return fieldError("year_end", REQUIRED);
      return ok({ job_id: YEAR_CLOSE_JOB_ID, status: "queued" }, { status: 202 });
    });

    api.post("/leave-balances/:action", (request) => {
      const { id, action } = colonAction(request.params["action"]);
      if (action !== "adjust") return harnessError(`No mock for leave balance :${action ?? ""}`);
      const balance = store.balances.find((row) => row.id === id);
      if (!balance) return fail(404, "Not found.");
      const body = (request.json() as Record<string, unknown> | null) ?? {};
      const reason = text(body, "reason");
      if (!reason) return fieldError("reason", "reason" in body ? NOT_BLANK : REQUIRED);
      if (balance.staff_user_id === store.user.id) return refusal("delta", OWN_BALANCE_MESSAGE);
      store.adjust(balance, String(body["delta"]), reason);
      return ok(balance);
    });

    api.get("/hr-settings", () => ok(store.settings));

    api.patch("/hr-settings", (request) => {
      const body = (request.json() as Partial<HrSettingsRecord> | null) ?? {};
      store.settings = { ...store.settings, ...body };
      return ok(store.settings);
    });

    api.get("/leave-policies/approver-roles", (request) =>
      pageOf(store.roles, request.searchParams),
    );

    api.get("/leave-policies", (request) => pageOf(store.policies, request.searchParams));

    api.post("/leave-policies", (request) => {
      const body = (request.json() as Record<string, unknown> | null) ?? {};
      store.createdPolicies.push(body);
      const leaveType = store.leaveTypes.find((row) => row.id === body["leave_type_id"]);
      const created: Record<string, unknown> = {
        id: uuid(),
        leave_type_name: leaveType?.name ?? "",
        effective_approval_chain:
          body["approval_chain"] ?? store.settings.default_leave_approval_chain,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...body,
      };
      store.policies.push(created);
      return ok(created, { status: 201 });
    });
  };
}
