import type { AuthenticatedUser } from "@schoolhub/types";

import { canDecidePending, isViewer } from "@/lib/approval-queue";
import { copyMappedFields } from "@/lib/helpers";
import { BULK_OUTCOMES_DECIDED, STAFF_LEAVE_QUERY_FIELDS } from "./staff-leave-requests-constant";
import type {
  StaffLeaveApprovalRecord,
  StaffLeaveBulkOutcomeRecord,
  StaffLeaveCoverageRisk,
  StaffLeavePageQuery,
  StaffLeaveRequestRecord,
} from "./staff-leave-requests-type";

/** The staff-leave-requests module's pure helpers. */

export function toStaffLeaveQueryParams(
  query: StaffLeavePageQuery,
): Record<string, string | number | boolean | undefined> {
  const params: Record<string, unknown> = {};
  copyMappedFields(query, STAFF_LEAVE_QUERY_FIELDS, (value) => value !== undefined, params);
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
