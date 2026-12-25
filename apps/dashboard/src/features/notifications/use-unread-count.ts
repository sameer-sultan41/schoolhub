"use client";

import { useQuery } from "@tanstack/react-query";

import { UNREAD_COUNT_POLL_MS } from "@/lib/constants";
import { Services } from "@/services";
import { UNREAD_COUNT_KEY } from "./notification-query-keys";

/** The inbox's unread count (`:unread-count`), for a shell's badge. A mark-read invalidates
 * this key; a mark-all-read invalidates the whole notifications module, list included. A shell
 * never unmounts, so the count is polled while the tab is visible and read again on return to it. */
export function useUnreadCount() {
  return useQuery({
    queryKey: UNREAD_COUNT_KEY,
    queryFn: () => Services.notifications.fetchUnreadCount(),
    refetchInterval: UNREAD_COUNT_POLL_MS,
    refetchOnWindowFocus: true,
  });
}
