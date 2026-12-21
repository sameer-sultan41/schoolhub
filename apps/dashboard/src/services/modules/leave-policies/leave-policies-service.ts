import { fetchPage, MAX_PAGE_SIZE } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toLeavePolicyQueryParams } from "./leave-policies-helper";
import type {
  ApproverRoleRecord,
  LeavePolicyInput,
  LeavePolicyPageQuery,
  LeavePolicyRecord,
} from "./leave-policies-type";

/** The leave policies' API calls (`/leave-policies`), reached through `Services.leavePolicies.*`. */

/** One cursor page of policies. */
export async function fetchLeavePolicyPage(
  query: LeavePolicyPageQuery,
): Promise<Page<LeavePolicyRecord>> {
  return fetchPage<LeavePolicyRecord>(apiClient, endpoints.leavePolicies.list, {
    query: toLeavePolicyQueryParams(query),
  });
}

/** A policy overlapping another of its type for the same people is a 422. */
export async function createLeavePolicy(input: LeavePolicyInput): Promise<LeavePolicyRecord> {
  const { data } = await apiClient.post<LeavePolicyRecord>(endpoints.leavePolicies.list, input);
  return data;
}

export async function updateLeavePolicy(
  id: string,
  input: LeavePolicyInput,
): Promise<LeavePolicyRecord> {
  const { data } = await apiClient.patch<LeavePolicyRecord>(
    endpoints.leavePolicies.detail(id),
    input,
  );
  return data;
}

/** The roles a chain's role step may name (`hr.leave-policy.create`). One `MAX_PAGE_SIZE` page:
 * a school has a handful. */
export async function fetchApproverRoles(): Promise<ApproverRoleRecord[]> {
  const { items } = await fetchPage<ApproverRoleRecord>(
    apiClient,
    endpoints.leavePolicies.approverRoles,
    { query: { page_size: MAX_PAGE_SIZE } },
  );
  return items;
}
