import { fetchPage } from "@schoolhub/api-client";
import type { ApiSchemas } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toAssignmentsQueryParams } from "./assignments-helper";
import type {
  AssignmentRecord,
  AssignmentsQuery,
  AssignTransportInput,
  BulkAssignInput,
  BulkAssignResult,
  CopyRidersInput,
  CopyRidersPreview,
  CopyRidersQuery,
} from "./assignments-type";

/** Students' rides (`/student-transport-assignments`), reached through
 * `Services.transportAssignments.*`. A crew member gets only their own routes' riders. */

export async function fetchAssignmentPage(
  query: AssignmentsQuery,
): Promise<Page<AssignmentRecord>> {
  return fetchPage<AssignmentRecord>(apiClient, endpoints.transportAssignments.list, {
    query: toAssignmentsQueryParams(query),
  });
}

/** Gives a student a seat, or a pending request for one while the school approves rides. */
export async function assignTransport(
  studentId: string,
  input: AssignTransportInput,
): Promise<AssignmentRecord> {
  const { data } = await apiClient.post<AssignmentRecord>(
    endpoints.transportAssignments.assign(studentId),
    input,
  );
  return data;
}

/** One result for each student, in the order sent: a refusal stops nobody else. */
export async function bulkAssignTransport(input: BulkAssignInput): Promise<BulkAssignResult[]> {
  const { data } = await apiClient.post<ApiSchemas["BulkAssignResult"]>(
    endpoints.transportAssignments.bulkAssign,
    input,
  );
  return data.results;
}

/** Who rode a route when a session ended, and whether each can have the same ride in the next. */
export async function fetchCopyRidersPreview(query: CopyRidersQuery): Promise<CopyRidersPreview> {
  const { data } = await apiClient.get<CopyRidersPreview>(
    endpoints.transportAssignments.copyRiders,
    { query },
  );
  return data;
}

/** One result for each student, as a bulk run's. A student already copied is left as they are. */
export async function copyRiders(input: CopyRidersInput): Promise<BulkAssignResult[]> {
  const { data } = await apiClient.post<ApiSchemas["BulkAssignResult"]>(
    endpoints.transportAssignments.copyRiders,
    input,
  );
  return data.results;
}

/** Sets the last day ridden; the seat is held until then. */
export async function endAssignment(id: string, endDate: string): Promise<AssignmentRecord> {
  const { data } = await apiClient.post<AssignmentRecord>(endpoints.transportAssignments.end(id), {
    end_date: endDate,
  });
  return data;
}

/** The ride starts today when the start asked for has passed. */
export async function approveAssignment(id: string): Promise<AssignmentRecord> {
  const { data } = await apiClient.post<AssignmentRecord>(
    endpoints.transportAssignments.approve(id),
    {},
  );
  return data;
}

export async function rejectAssignment(id: string, note: string): Promise<AssignmentRecord> {
  const { data } = await apiClient.post<AssignmentRecord>(
    endpoints.transportAssignments.reject(id),
    { note },
  );
  return data;
}

/** Removes a ride entered by mistake, as if it had never been. */
export async function deleteAssignment(id: string): Promise<void> {
  await apiClient.delete(endpoints.transportAssignments.detail(id));
}
