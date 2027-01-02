"use client";

import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  REPORT_CATALOG_RESOURCE,
  REPORTING_QUERY_MODULE,
} from "@/services/modules/reporting/catalog/catalog-constant";

/** One report of the catalog; a 403 or 404 when the viewer cannot run it. */
export function useReportDefinition(reportKey: string, { enabled = true } = {}) {
  return useQuery({
    queryKey: queryKeys.detail(REPORTING_QUERY_MODULE, REPORT_CATALOG_RESOURCE, reportKey),
    queryFn: () => Services.reportCatalog.fetchReport(reportKey),
    enabled,
  });
}
