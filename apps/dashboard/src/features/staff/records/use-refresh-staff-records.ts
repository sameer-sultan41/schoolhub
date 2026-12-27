"use client";

import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { HR_REPORTS_QUERY_MODULE } from "@/services/modules/hr-reports/hr-reports-constant";
import { STAFF_HISTORY_QUERY_MODULE } from "@/services/modules/staff-history/staff-history-constant";
import { STAFF_RECORDS_QUERY_MODULE } from "@/services/modules/staff-records/staff-records-constant";

/** Marks what shows a staff member's records stale after a write: the two tabs, and the history
 * that lists them, in the sheet and in the HR report. */
export function useRefreshStaffRecords() {
  const refreshRecords = useInvalidateModule(STAFF_RECORDS_QUERY_MODULE);
  const refreshHistory = useInvalidateModule(STAFF_HISTORY_QUERY_MODULE);
  const refreshReports = useInvalidateModule(HR_REPORTS_QUERY_MODULE);

  return () => {
    refreshRecords();
    refreshHistory();
    refreshReports();
  };
}
