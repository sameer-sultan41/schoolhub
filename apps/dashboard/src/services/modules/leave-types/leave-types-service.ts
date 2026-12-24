import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toLeaveTypeQueryParams } from "./leave-types-helper";
import type { LeaveTypeInput, LeaveTypePageQuery, LeaveTypeRecord } from "./leave-types-type";

/** HR's leave-type catalogue calls (`/leave-types`), reached through `Services.leaveTypes.*`.
 * Writes need `hr.leave-type.*`; a staff or both type also needs the HR module on. */

/** One cursor page of the catalogue. */
export async function fetchLeaveTypePage(
  query: LeaveTypePageQuery,
): Promise<Page<LeaveTypeRecord>> {
  return fetchPage<LeaveTypeRecord>(apiClient, endpoints.leaveTypes.list, {
    query: toLeaveTypeQueryParams(query),
  });
}

export async function createLeaveType(input: LeaveTypeInput): Promise<LeaveTypeRecord> {
  const { data } = await apiClient.post<LeaveTypeRecord>(endpoints.leaveTypes.list, input);
  return data;
}

/** A type that already has requests or policies keeps its audience: a change is a 400. */
export async function updateLeaveType(id: string, input: LeaveTypeInput): Promise<LeaveTypeRecord> {
  const { data } = await apiClient.patch<LeaveTypeRecord>(endpoints.leaveType.detail(id), input);
  return data;
}

/** Soft-deletes the type; its past requests keep it. */
export async function deleteLeaveType(id: string): Promise<void> {
  await apiClient.delete(endpoints.leaveType.detail(id));
}
