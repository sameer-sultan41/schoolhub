"use client";

import { useQuery } from "@tanstack/react-query";

import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";

/** The home page's headline counts. Not every staff role may read students (ADR-0074), so this
 * waits for the viewer's keys. If those can't be read, the student count is left out. */
export function useDashboardOverview() {
  const { data: user, isPending: isUserPending } = useCurrentUser();
  const canViewStudents = hasPermission(user, "students.student.view");
  const overview = useQuery({
    queryKey: queryKeys.dashboardOverview(canViewStudents),
    queryFn: () => Services.dashboard.fetchDashboardOverview({ includeStudents: canViewStudents }),
    enabled: !isUserPending,
  });
  return { overview, canViewStudents };
}
