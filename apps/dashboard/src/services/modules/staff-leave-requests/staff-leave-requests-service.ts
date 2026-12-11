import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toStaffLeaveBody, toStaffLeaveQueryParams } from "./staff-leave-requests-helper";
import type {
  StaffLeaveAttachmentDownload,
  StaffLeaveCreateInput,
  StaffLeavePageQuery,
  StaffLeaveRequestRecord,
} from "./staff-leave-requests-type";

/** Staff leave's API calls (`/staff-leave-requests`), reached through
 * `Services.staffLeaveRequests.*`. */

/** One page of the requests the caller may read: their own, the ones whose current step is
 * theirs to decide, and for `hr.leave-request.view` holders that key's scope. */
export async function fetchStaffLeavePage(
  query: StaffLeavePageQuery,
): Promise<Page<StaffLeaveRequestRecord>> {
  return fetchPage<StaffLeaveRequestRecord>(apiClient, endpoints.staffLeaveRequests.list, {
    query: toStaffLeaveQueryParams(query),
  });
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
