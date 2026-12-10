import type { Page } from "@schoolhub/types";

import { toDecisionBody } from "@/lib/approval-queue";
import { apiClient } from "@/lib/auth";
import { fetchApprovalPage, postApprovalDecision } from "@/services/approval-queue";
import { endpoints } from "@/services/endpoints";
import { STAFF_LEAVE_NOTE_FIELD } from "./staff-leave-requests-constant";
import { toStaffLeaveQueryParams } from "./staff-leave-requests-helper";
import type {
  StaffLeaveAdminDecisionInput,
  StaffLeaveBulkApproveResult,
  StaffLeaveBulkOutcomeRecord,
  StaffLeaveDecision,
  StaffLeavePageQuery,
  StaffLeaveReassignInput,
  StaffLeaveRequestDetail,
  StaffLeaveRequestRecord,
} from "./staff-leave-requests-type";

/** The staff leave approvals' API calls (`/staff-leave-requests`), reached through
 * `Services.staffLeaveRequests.*`. */

/** One page of staff leave requests: the caller's visible set, narrowed by the query. */
export async function fetchStaffLeavePage(
  query: StaffLeavePageQuery,
): Promise<Page<StaffLeaveRequestRecord>> {
  return fetchApprovalPage<StaffLeaveRequestRecord>(
    endpoints.staffLeaveRequests.list,
    toStaffLeaveQueryParams(query),
  );
}

/** One request, with the approver-only `coverage_risk` when the server adds it. */
export async function fetchStaffLeaveRequest(id: string): Promise<StaffLeaveRequestDetail> {
  const { data } = await apiClient.get<StaffLeaveRequestDetail>(
    endpoints.staffLeaveRequests.detail(id),
  );
  return data;
}

/** `:approve` or `:reject` the current step, with an optional note. A request already decided
 * is a 409; a step the caller may not take (their own, a second step) is a 422. */
export async function decideStaffLeave(
  id: string,
  action: StaffLeaveDecision,
  note?: string,
): Promise<StaffLeaveRequestRecord> {
  const { data } = await postApprovalDecision<StaffLeaveRequestRecord>(
    endpoints.staffLeaveRequests.action(id, action),
    STAFF_LEAVE_NOTE_FIELD,
    note,
  );
  return data;
}

/** Approves the current step of up to `STAFF_LEAVE_BULK_MAX` requests; each id answers with its
 * own outcome, so one refusal never fails the rest. */
export async function bulkApproveStaffLeave(
  ids: readonly string[],
  note?: string,
): Promise<StaffLeaveBulkOutcomeRecord[]> {
  const { data } = await apiClient.post<StaffLeaveBulkApproveResult>(
    endpoints.staffLeaveRequests.bulkApprove,
    { ids, ...toDecisionBody(STAFF_LEAVE_NOTE_FIELD, note) },
  );
  return data.results;
}

/** HR points the current step at another person (never the subject or the submitter). */
export async function reassignStaffLeave(
  id: string,
  input: StaffLeaveReassignInput,
): Promise<StaffLeaveRequestRecord> {
  const { data } = await apiClient.post<StaffLeaveRequestRecord>(
    endpoints.staffLeaveRequests.action(id, "reassign"),
    { assignee_user_id: input.assigneeUserId, reason: input.reason.trim() },
  );
  return data;
}

/** HR decides the current step without the step rule, with a required note. */
export async function decideStaffLeaveAsAdmin(
  id: string,
  input: StaffLeaveAdminDecisionInput,
): Promise<StaffLeaveRequestRecord> {
  const { data } = await apiClient.post<StaffLeaveRequestRecord>(
    endpoints.staffLeaveRequests.action(id, "decide-as-admin"),
    { approve: input.approve, note: input.note.trim() },
  );
  return data;
}
