import { statusFilterValue } from "@/lib/approval-queue";
import { copyMappedFields } from "@/lib/helpers";
import type { LeaveTypeRecord } from "@/services/modules/leave-requests/leave-requests-type";
import {
  STAFF_LEAVE_CANCELLABLE_STATUSES,
  STAFF_LEAVE_QUERY_FIELDS,
  STUDENT_ONLY,
} from "./staff-leave-requests-constant";
import type {
  StaffLeaveApprovalRecord,
  StaffLeaveCreateInput,
  StaffLeavePageQuery,
  StaffLeaveRequestRecord,
  StaffLeaveStatus,
} from "./staff-leave-requests-type";

/** The staff leave requests module's pure helpers. */

export function toStaffLeaveQueryParams(
  query: StaffLeavePageQuery,
): Record<string, string | number | undefined> {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    STAFF_LEAVE_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  if (query.mine !== undefined) params["mine"] = String(query.mine);
  return params as Record<string, string | number | undefined>;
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
