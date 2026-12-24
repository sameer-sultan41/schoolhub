"use client";

import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  APPROVER_ROLES_RESOURCE,
  LEAVE_POLICIES_QUERY_MODULE,
} from "@/services/modules/leave-policies/leave-policies-constant";

/** The roles a chain's role step may name (`GET /leave-policies/approver-roles`). */
export function useApproverRoles({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.list(LEAVE_POLICIES_QUERY_MODULE, APPROVER_ROLES_RESOURCE),
    queryFn: () => Services.leavePolicies.fetchApproverRoles(),
    enabled,
  });
}
