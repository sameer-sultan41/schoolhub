import { collectNumberedPages, fetchPage, MAX_PAGE_SIZE } from "@schoolhub/api-client";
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

/** One page of policies. */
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

/** Every role a chain's role step may name, across every page (a school has few). */
export async function fetchApproverRoles(): Promise<ApproverRoleRecord[]> {
  return collectNumberedPages<ApproverRoleRecord>(
    apiClient,
    endpoints.leavePolicies.approverRoles,
    {
      query: { page_size: MAX_PAGE_SIZE },
    },
  );
}
