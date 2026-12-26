"use client";

import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { HR_REPORTS_QUERY_MODULE } from "@/services/modules/hr-reports/hr-reports-constant";
import { STAFF_QUERY_MODULE } from "@/services/modules/staff/staff-constant";

/** Marks what shows a designation's name stale after a write: staff lists and pickers, the home
 * page and the HR reports. */
export function useInvalidateDesignations() {
  const invalidateStaff = useInvalidateModule(STAFF_QUERY_MODULE);
  const invalidateDashboard = useInvalidateModule("dashboard");
  const invalidateReports = useInvalidateModule(HR_REPORTS_QUERY_MODULE);

  return () => {
    invalidateStaff();
    invalidateDashboard();
    invalidateReports();
  };
}
