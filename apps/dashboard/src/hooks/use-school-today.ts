"use client";

import { useQuery } from "@tanstack/react-query";

import { useCurrentUser } from "@/hooks/use-current-user";
import { todayInTimeZone } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";

/**
 * Today's date in the school's time zone, which the API checks a "not in the future" date
 * against; the viewer's own date, or UTC's, is a day off for part of every day. `undefined` until
 * the school settings are read, or when they cannot be: the server's check then stands alone.
 */
export function useSchoolToday(): string | undefined {
  const { data: user } = useCurrentUser();
  const { data: settings } = useQuery({
    queryKey: queryKeys.schoolSettings(),
    queryFn: () => Services.schoolSettings.fetchSchoolSettings(),
    enabled: hasPermission(user, "school.settings.view"),
  });
  return settings?.timezone ? todayInTimeZone(settings.timezone) : undefined;
}
