import type { AuthenticatedUser } from "@schoolhub/types";

import { canDecidePending, isViewer, statusFilterValue } from "@/lib/approval-queue";
import { copyMappedFields } from "@/lib/helpers";
import type { LeaveTypeRecord } from "@/services/modules/leave-requests/leave-requests-type";
import {
  BULK_OUTCOMES_DECIDED,
  STAFF_LEAVE_CANCELLABLE_STATUSES,
  STAFF_LEAVE_QUERY_FIELDS,
  STUDENT_ONLY,
} from "./staff-leave-requests-constant";
import type {
  StaffLeaveApprovalRecord,
  StaffLeaveBulkOutcomeRecord,
  StaffLeaveCoverageRisk,
  StaffLeaveCreateInput,
  StaffLeavePageQuery,
  StaffLeaveRequestRecord,
  StaffLeaveStatus,
} from "./staff-leave-requests-type";

/** The staff-leave-requests module's pure helpers. */

/** The list's query string: only the filters given are sent, `mine` as text. */
export function toStaffLeaveQueryParams(
  query: StaffLeavePageQuery,
): Record<string, string | number | boolean | undefined> {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    STAFF_LEAVE_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  if (query.mine !== undefined) params["mine"] = String(query.mine);
  return params as Record<string, string | number | boolean | undefined>;
}

/** Whether `user` filed the request or is its subject: the server refuses both every decision. */
export function isOwnStaffLeave(
  request: StaffLeaveRequestRecord,
  user: AuthenticatedUser | undefined,
): boolean {
  return staffLeaveSelfIds(request).some((id) => isViewer(id, user));
}

/** The users who may never decide the request: its submitter and its subject (when linked). */
export function staffLeaveSelfIds(request: StaffLeaveRequestRecord): string[] {
  return request.subject_user_id
    ? [request.submitted_by, request.subject_user_id]
    : [request.submitted_by];
}

/**
 * Whether Reassign and Decide as administrator are offered: a pending request the viewer neither
 * filed nor is the subject of, to a holder of `hr.leave-request.manage`. The server also refuses
 * a second step by one person, which the record cannot show.
 */
export function canOverrideStaffLeave(
  request: StaffLeaveRequestRecord,
  user: AuthenticatedUser | undefined,
  canManage: boolean,
): boolean {
  return canDecidePending(request, user, canManage) && !isOwnStaffLeave(request, user);
}

/** The step the request waits on, or `undefined` once it is decided. */
export function currentStaffLeaveStep(
  request: StaffLeaveRequestRecord,
): StaffLeaveApprovalRecord | undefined {
  return request.approvals.find((step) => step.level === request.current_approval_level);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The detail's `coverage_risk` when it has the shape the sheet reads; `null` otherwise, so a
 * request without one (the flag off, or a caller who is not an approver) shows nothing. */
export function toCoverageRisk(value: unknown): StaffLeaveCoverageRisk | null {
  if (!isRecord(value)) return null;
  const { day, staff_total, away_if_approved, below_threshold } = value;
  if (
    typeof day !== "string" ||
    typeof staff_total !== "number" ||
    typeof away_if_approved !== "number" ||
    typeof below_threshold !== "boolean"
  ) {
    return null;
  }
  return {
    day,
    staffTotal: staff_total,
    awayIfApproved: away_if_approved,
    belowThreshold: below_threshold,
  };
}

/** Whether a bulk item's current step was approved (`approved`, or `pending` at its next step). */
export function isBulkItemDecided(result: StaffLeaveBulkOutcomeRecord): boolean {
  return BULK_OUTCOMES_DECIDED.includes(result.outcome);
}

/** The submit body for oneself: no `staff_id`, and no attachment key when there is none. */
export function toStaffLeaveBody(input: StaffLeaveCreateInput): Record<string, string> {
  return {
    leave_type_id: input.leaveTypeId,
    start_date: input.startDate,
    end_date: input.endDate,
    day_part: input.dayPart,
    reason: input.reason,
    ...(input.attachmentFileId ? { attachment_file_id: input.attachmentFileId } : {}),
  };
}

/** The status filter -> `status`: `all` is no filter. */
export function statusFilterToStaffStatus(value: string): StaffLeaveStatus | undefined {
  return statusFilterValue(value) as StaffLeaveStatus | undefined;
}

/**
 * Whether `:cancel` is offered: a pending or approved request that has not started (`today` is
 * the server's UTC date, `todayIsoDate`). The server checks both again, and the key.
 */
export function isCancellable(request: StaffLeaveRequestRecord, today: string): boolean {
  return STAFF_LEAVE_CANCELLABLE_STATUSES.includes(request.status) && request.start_date > today;
}

/** The step a pending request waits on, or `null` once it is decided. */
export function currentStep(request: StaffLeaveRequestRecord): StaffLeaveApprovalRecord | null {
  if (request.status !== "pending") return null;
  return request.approvals.find((step) => step.level === request.current_approval_level) ?? null;
}

/** Whether a staff request may name `type`: a staff or both-audience type. */
export function isStaffApplicable(type: Pick<LeaveTypeRecord, "applies_to">): boolean {
  return type.applies_to !== STUDENT_ONLY;
}
