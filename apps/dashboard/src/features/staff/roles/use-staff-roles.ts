"use client";

import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useCurrentUser } from "@/hooks/use-current-user";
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

/** Whose roles a change is about. */
export interface RoleHolder {
  staffId: string;
  userId: string;
}

/**
 * Reads the held roles again after a change, or after a refusal that may mean someone else changed
 * them first. A change to the viewer's own roles changes what they may see and give as well.
 */
export function useRefreshRoles({ staffId, userId }: RoleHolder) {
  const queryClient = useQueryClient();
  const { data: currentUser } = useCurrentUser();
  const isSelf = currentUser?.id === userId;
  return useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: queryKeys.detail(STAFF_ROLES_QUERY_MODULE, HELD_ROLES_RESOURCE, staffId),
    });
    if (!isSelf) return;
    void queryClient.invalidateQueries({ queryKey: queryKeys.currentUser() });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.list(STAFF_ROLES_QUERY_MODULE, ASSIGNABLE_ROLES_RESOURCE),
    });
  }, [queryClient, staffId, isSelf]);
}
