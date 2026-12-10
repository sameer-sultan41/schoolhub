import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shapes (ADR-0017). */
export type StaffLeaveRequestRecord = ApiSchemas["StaffLeaveRequest"];
export type StaffLeaveApprovalRecord = ApiSchemas["StaffLeaveApproval"];
export type StaffLeaveBulkOutcomeRecord = ApiSchemas["StaffLeaveBulkOutcome"];
export type StaffLeaveBulkApproveResult = ApiSchemas["StaffLeaveBulkApproveResult"];

export type StaffLeaveStatus = StaffLeaveRequestRecord["status"];
export type StaffLeaveBulkOutcome = StaffLeaveBulkOutcomeRecord["outcome"];

/** The two step decisions, each its own route (`:approve`, `:reject`). */
export type StaffLeaveDecision = "approve" | "reject";

/**
 * The request as `GET /staff-leave-requests/{id}` answers it. `coverage_risk` is the advisory
 * coverage warning an approver sees when `ai.hr-coverage-risk` is on (hr-leave PR D); it is not
 * in the generated contract yet, so it is read as `unknown` and narrowed by `toCoverageRisk`.
 */
export type StaffLeaveRequestDetail = StaffLeaveRequestRecord & { coverage_risk?: unknown };

/** The coverage warning, as the detail sheet shows it. */
export interface StaffLeaveCoverageRisk {
  /** The busiest day of the request. */
  day: string;
  staffTotal: number;
  awayIfApproved: number;
  belowThreshold: boolean;
}

/** One page of the approvals queue. */
export interface StaffLeavePageQuery {
  page?: number;
  pageSize?: number;
  ordering?: string;
  status?: StaffLeaveStatus;
  /** Only the requests whose current step the caller may decide. */
  awaitingMe?: boolean;
}

/** `:reassign`'s body: the new assignee of the current step, and why. */
export interface StaffLeaveReassignInput {
  assigneeUserId: string;
  reason: string;
}

/** `:decide-as-admin`'s body: the decision, and a required note saying why. */
export interface StaffLeaveAdminDecisionInput {
  approve: boolean;
  note: string;
}
