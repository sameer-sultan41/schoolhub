import type { AuthenticatedUser } from "@schoolhub/types";

import { canDecidePending, isViewer, statusFilterValue } from "@/lib/approval-queue";
import { copyMappedFields } from "@/lib/helpers";
import type { LeaveTypeRecord } from "@/services/modules/leave-requests/leave-requests-type";
import {
  BULK_OUTCOMES_DECIDED,
  STAFF_LEAVE_CANCELLABLE_STATUSES,
  STAFF_LEAVE_QUERY_FIELDS,
  STAFF_LEAVE_STATUS_APPROVED,
  STUDENT_ONLY,
} from "./staff-leave-requests-constant";
import type {
  StaffLeaveApprovalRecord,
  StaffLeaveBulkItem,
  StaffLeaveBulkOutcomeRecord,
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

/**
 * Whether taking approved leave back is offered, to a holder of `hr.leave-request.manage`: never
 * on one's own leave. Unlike a decision, the person who filed it for someone else may.
 */
export function canRevokeStaffLeave(
  request: StaffLeaveRequestRecord,
  user: AuthenticatedUser | undefined,
  canManage: boolean,
): boolean {
  if (user === undefined || !canManage) return false;
  return request.status === STAFF_LEAVE_STATUS_APPROVED && request.subject_user_id !== user.id;
}

/** Whether a bulk item's current step was approved (`approved`, or `pending` at its next step). */
export function isBulkItemDecided(result: StaffLeaveBulkOutcomeRecord): boolean {
  return BULK_OUTCOMES_DECIDED.includes(result.outcome);
}

/** The `:bulk-approve` items: each selected request with the step level its row showed. */
export function toStaffLeaveBulkItems(
  requests: readonly Pick<StaffLeaveRequestRecord, "id" | "current_approval_level">[],
): StaffLeaveBulkItem[] {
  return requests.map((request) => ({ id: request.id, level: request.current_approval_level }));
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
 * the school's date, as the server's is). The server checks both again, and the key.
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
