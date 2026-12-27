"use client";

import { useQuery } from "@tanstack/react-query";

import {
  REPORT_SCHEDULE_KEYS,
  SAVED_REPORT_KEYS,
} from "@/features/reporting/reporting-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type SavedReportRecord } from "@/services";
import {
  REPORT_CATALOG_RESOURCE,
  REPORTING_QUERY_MODULE,
} from "@/services/modules/reporting/catalog/catalog-constant";

/** What the viewer may do with a saved report. Only its owner changes, deletes or schedules it;
 * the server decides again. */
export function useSavedReportAccess(record: SavedReportRecord) {
  const { data: user } = useCurrentUser();
  const { data: definitions } = useQuery({
    queryKey: queryKeys.list(REPORTING_QUERY_MODULE, REPORT_CATALOG_RESOURCE),
    queryFn: () => Services.reportCatalog.fetchReports(),
  });
  const definition = definitions?.find(({ key }) => key === record.report_key);
  const isOwn = record.is_own;

  return {
    canCopy: hasPermission(user, SAVED_REPORT_KEYS.create),
    canEdit: isOwn && hasPermission(user, SAVED_REPORT_KEYS.update),
    canDelete: isOwn && hasPermission(user, SAVED_REPORT_KEYS.delete),
    // Until the catalog says otherwise: the schedule's own form gives the server's reason.
    canSchedule:
      isOwn && hasPermission(user, REPORT_SCHEDULE_KEYS.create) && definition?.can_export !== false,
  };
}
