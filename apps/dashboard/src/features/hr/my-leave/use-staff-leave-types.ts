"use client";

import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  LEAVE_TYPES_LIST_RESOURCE,
  LEAVE_TYPES_QUERY_MODULE,
} from "@/services/modules/leave-requests/leave-requests-constant";
import { isStaffApplicable } from "@/services/modules/staff-leave-requests/staff-leave-requests-helper";

/**
 * The leave types a staff request can use, by name. Shares the catalogue's cache entry with the
 * student screens (one `/leave-types` read); `activeOnly` drops the retired ones, which a new
 * request may not name but an old request (and so the filter) still may.
 */
export function useStaffLeaveTypes({ activeOnly }: { activeOnly: boolean }) {
  return useQuery({
    queryKey: queryKeys.list(LEAVE_TYPES_QUERY_MODULE, LEAVE_TYPES_LIST_RESOURCE),
    queryFn: () => Services.leaveRequests.fetchLeaveTypes(),
    select: (all) =>
      all.filter((type) => isStaffApplicable(type) && (!activeOnly || type.is_active)),
  });
}
