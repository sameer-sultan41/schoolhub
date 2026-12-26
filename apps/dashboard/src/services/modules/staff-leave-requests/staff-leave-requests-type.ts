import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shapes (ADR-0017). */
export type StaffLeaveRequestRecord = ApiSchemas["StaffLeaveRequest"];
export type StaffLeaveApprovalRecord = ApiSchemas["StaffLeaveApproval"];
export type StaffLeaveBulkOutcomeRecord = ApiSchemas["StaffLeaveBulkOutcome"];
export type StaffLeaveBulkApproveResult = ApiSchemas["StaffLeaveBulkApproveResult"];
/** One `:bulk-approve` item: a request and the step level the user saw. */
export type StaffLeaveBulkItem = ApiSchemas["StaffLeaveBulkApproveItem"];
export type StaffLeaveAttachmentDownload = ApiSchemas["AttachmentDownload"];

export type StaffLeaveStatus = StaffLeaveRequestRecord["status"];
export type StaffLeaveBulkOutcome = StaffLeaveBulkOutcomeRecord["outcome"];
export type StaffLeaveStepKind = NonNullable<StaffLeaveApprovalRecord["step_kind"]>;
export type StaffLeaveDayPart = StaffLeaveRequestRecord["day_part"];

/** The two step decisions, each its own route (`:approve`, `:reject`). */
export type StaffLeaveDecision = "approve" | "reject";

/** The request as `GET /staff-leave-requests/{id}` answers it: with `coverage_risk`, the advisory
 * coverage warning an approver sees when `ai.hr-coverage-risk` is on. */
export type StaffLeaveRequestDetail = ApiSchemas["StaffLeaveRequestDetail"];
export type StaffLeaveCoverageRisk = ApiSchemas["CoverageRisk"];

/** One page of the staff leave list (hr-leave.md §16): the page fields plus its filters. A type,
 * not an interface, so it can be a query key's params (`search` is unused: the list has none). */
export type StaffLeavePageQuery = {
  page?: number;
  pageSize?: number;
  search?: string;
  ordering?: string;
  status?: StaffLeaveStatus;
  leaveTypeId?: string;
  /** Only this staff member's requests. */
  staffId?: string;
  /** Only the caller's own requests (`mine=true`), as My leave lists them. */
  mine?: boolean;
  /** Only the requests whose current step the caller may decide. */
  awaitingMe?: boolean;
};

/** A staff member's own submission: the wire body, minus what the server derives. */
export interface StaffLeaveCreateInput {
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  dayPart: StaffLeaveDayPart;
  reason: string;
  attachmentFileId?: string;
}

/** `:reassign`'s body: the step level HR saw, the new assignee of that step, and why. */
export interface StaffLeaveReassignInput {
  level: number;
  assigneeUserId: string;
  reason: string;
}

/** `:decide-as-admin`'s body: the step level HR saw, the decision, and a required note. */
export interface StaffLeaveAdminDecisionInput {
  level: number;
  approve: boolean;
  note: string;
}
