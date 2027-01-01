"use client";

import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale } from "next-intl";
import type { PermissionKey } from "@schoolhub/types";

import { useCurrentUser } from "@/hooks/use-current-user";
import { TENANT_QUERY_STALE_TIME_MS } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { dayInZone, isTimeZone } from "@/lib/school-day";
import { Services } from "@/services";

const SCHOOL_SETTINGS_VIEW: PermissionKey = "school.settings.view";

/** The school's time zone, from its settings, which every staff role can read. `timeZone` is
 * undefined while it loads and for a viewer who can't read it. `isSettled` tells the two apart: it
 * stays false while the read is paused offline, which `isLoading` does not count as loading. */
export function useSchoolTimeZone() {
  const { data: currentUser, isPending: isUserPending } = useCurrentUser();
  const canRead = hasPermission(currentUser, SCHOOL_SETTINGS_VIEW);
  const { data, isLoading, isPending } = useQuery({
    queryKey: queryKeys.schoolSettings(),
    queryFn: () => Services.schoolSettings.fetchSchoolSettings(),
    enabled: canRead,
    staleTime: TENANT_QUERY_STALE_TIME_MS,
  });
  return {
    timeZone: data && isTimeZone(data.timezone) ? data.timezone : undefined,
    isLoading: isLoading || isUserPending,
    isSettled: !isUserPending && !(canRead && isPending),
  };
}

/** Prints the day an instant falls on at the school; on the viewer's clock when the school's time
 * zone can't be read. */
export function useSchoolDate(): (instant: string) => string {
  const locale = useLocale();
  const { timeZone } = useSchoolTimeZone();
  return useCallback(
    (instant) => formatDate(dayInZone(instant, timeZone), locale),
    [locale, timeZone],
  );
}
