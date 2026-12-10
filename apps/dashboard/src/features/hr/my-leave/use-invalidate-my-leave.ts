"use client";

import { useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { LEAVE_BALANCES_QUERY_MODULE } from "@/services/modules/leave-balances/leave-balances-constant";
import { STAFF_LEAVE_QUERY_MODULE } from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";

/** Stales the requests and the balances after a submission or a cancellation: both move the
 * balance's held or used days. */
export function useInvalidateMyLeave() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.module(STAFF_LEAVE_QUERY_MODULE) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.module(LEAVE_BALANCES_QUERY_MODULE) });
  };
}
