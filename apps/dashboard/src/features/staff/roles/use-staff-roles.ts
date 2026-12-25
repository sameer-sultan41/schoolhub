"use client";

import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  ASSIGNABLE_ROLES_RESOURCE,
  HELD_ROLES_RESOURCE,
  STAFF_ROLES_QUERY_MODULE,
} from "@/services/modules/staff-roles/staff-roles-constant";

/** The roles the school may give its staff, and the scopes this caller may give each at. */
export function useAssignableRoles() {
  return useQuery({
    queryKey: queryKeys.list(STAFF_ROLES_QUERY_MODULE, ASSIGNABLE_ROLES_RESOURCE),
    queryFn: Services.staffRoles.fetchAssignableRoles,
  });
}

/** The roles one staff member holds. */
export function useHeldRoles(staffId: string) {
  return useQuery({
    queryKey: queryKeys.detail(STAFF_ROLES_QUERY_MODULE, HELD_ROLES_RESOURCE, staffId),
    queryFn: () => Services.staffRoles.fetchStaffRoles(staffId),
  });
}

export function useRefreshHeldRoles(staffId: string) {
  const queryClient = useQueryClient();
  return useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: queryKeys.detail(STAFF_ROLES_QUERY_MODULE, HELD_ROLES_RESOURCE, staffId),
    });
  }, [queryClient, staffId]);
}
