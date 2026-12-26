import type { Page } from "@schoolhub/types";

import { toDecisionBody } from "@/lib/approval-queue";
import { apiClient } from "@/lib/auth";
import { fetchApprovalPage } from "@/services/approval-queue";
import { endpoints } from "@/services/endpoints";
import { STAFF_LEAVE_NOTE_FIELD } from "./staff-leave-requests-constant";
import { toStaffLeaveBody, toStaffLeaveQueryParams } from "./staff-leave-requests-helper";
import type {
  StaffLeaveAdminDecisionInput,
  StaffLeaveAttachmentDownload,
  StaffLeaveBulkApproveResult,
  StaffLeaveBulkItem,
  StaffLeaveBulkOutcomeRecord,
  StaffLeaveCreateInput,
  StaffLeaveDecision,
  StaffLeavePageQuery,
  StaffLeaveReassignInput,
  StaffLeaveRequestDetail,
  StaffLeaveRequestRecord,
} from "./staff-leave-requests-type";

/** Staff leave's API calls (`/staff-leave-requests`), reached through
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

/** `:approve` or `:reject` step `level` (the one the user saw). The note is required to reject,
 * optional to approve. A request already decided, or moved past `level`, is a 409; a step the
 * caller may not take (their own, a second step) is a 422. */
export async function decideStaffLeave(
  id: string,
  action: StaffLeaveDecision,
  level: number,
  note?: string,
): Promise<StaffLeaveRequestRecord> {
  const { data } = await apiClient.post<StaffLeaveRequestRecord>(
    endpoints.staffLeaveRequests.action(id, action),
    { level, ...toDecisionBody(STAFF_LEAVE_NOTE_FIELD, note) },
  );
  return data;
}

/** Approves the current step of up to `STAFF_LEAVE_BULK_MAX` requests; each item answers with its
 * own outcome, so one refusal (a stale level too) never fails the rest. */
export async function bulkApproveStaffLeave(
  items: readonly StaffLeaveBulkItem[],
  note?: string,
): Promise<StaffLeaveBulkOutcomeRecord[]> {
  const { data } = await apiClient.post<StaffLeaveBulkApproveResult>(
    endpoints.staffLeaveRequests.bulkApprove,
    { items, ...toDecisionBody(STAFF_LEAVE_NOTE_FIELD, note) },
  );
  return data.results;
}

/** HR points step `input.level` at another person (never the subject or the submitter); a
 * request that has moved past that step is a 409. */
export async function reassignStaffLeave(
  id: string,
  input: StaffLeaveReassignInput,
): Promise<StaffLeaveRequestRecord> {
  const { data } = await apiClient.post<StaffLeaveRequestRecord>(
    endpoints.staffLeaveRequests.action(id, "reassign"),
    { level: input.level, assignee_user_id: input.assigneeUserId, reason: input.reason.trim() },
  );
  return data;
}

/** HR decides step `input.level` without the step rule, with a required note; a request that has
 * moved past that step is a 409. */
export async function decideStaffLeaveAsAdmin(
  id: string,
  input: StaffLeaveAdminDecisionInput,
): Promise<StaffLeaveRequestRecord> {
  const { data } = await apiClient.post<StaffLeaveRequestRecord>(
    endpoints.staffLeaveRequests.action(id, "decide-as-admin"),
    { level: input.level, approve: input.approve, note: input.note.trim() },
  );
  return data;
}

/** HR takes approved leave back, after its start too: it becomes `cancelled`, and its days and
 * register rows are released. A pending or already closed request is refused (422, 409). */
export async function revokeStaffLeave(
  id: string,
  reason: string,
): Promise<StaffLeaveRequestRecord> {
  const { data } = await apiClient.post<StaffLeaveRequestRecord>(
    endpoints.staffLeaveRequests.action(id, "revoke"),
    { reason: reason.trim() },
  );
  return data;
}

/** Submits leave for oneself. The server computes `days_count` (net of holidays) and refuses a
 * request outside one leave year, over an overlap, past the type's run or the balance (422). */
export async function createStaffLeave(
  input: StaffLeaveCreateInput,
): Promise<StaffLeaveRequestRecord> {
  const { data } = await apiClient.post<StaffLeaveRequestRecord>(
    endpoints.staffLeaveRequests.list,
    toStaffLeaveBody(input),
  );
  return data;
}

/** Withdraws a request before it starts; its held or used days are released. */
export async function cancelStaffLeave(id: string): Promise<StaffLeaveRequestRecord> {
  const { data } = await apiClient.post<StaffLeaveRequestRecord>(
    endpoints.staffLeaveRequests.cancel(id),
  );
  return data;
}

/** A short-lived signed link to the request's document, for anyone who may read the request.
 * Fetch one per click: it expires. */
export async function fetchStaffLeaveAttachmentUrl(id: string): Promise<string> {
  const { data } = await apiClient.get<StaffLeaveAttachmentDownload>(
    endpoints.staffLeaveRequests.attachmentDownload(id),
  );
  return data.download_url;
}
