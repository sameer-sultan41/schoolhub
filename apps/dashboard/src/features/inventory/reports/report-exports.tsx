"use client";

import { useTranslations } from "next-intl";

import { ReportExportButtons } from "@/components/reports/report-export-buttons";
import { useIntentKeys } from "@/features/inventory/shared/use-intent-keys";
import { Services, type InventoryReportQuery } from "@/services";
import {
  inventoryReportFilename,
  toInventoryReportParams,
} from "@/services/modules/inventory/inventory-reports/inventory-reports-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { REPORT_KIND_LABEL_KEY } from "./report-labels";

/**
 * The export buttons of the report on screen (`null` while its options can't run). Mount this outside
 * the results, which unmount while a report loads: it holds the keys that make a retry safe.
 */
export function ReportExports({ query }: { query: InventoryReportQuery | null }) {
  const t = useTranslations("inventory");
  const withKey = useIntentKeys();
  if (!query) return null;
  const report = { kind: query.kind, ...toInventoryReportParams(query) };

  return (
    <ReportExportButtons
      module={INVENTORY_QUERY_MODULE}
      report={report}
      label={{
        title: t(REPORT_KIND_LABEL_KEY[query.kind]),
        from: query.dateFrom,
        to: query.dateTo ?? query.asOf,
      }}
      start={(format) =>
        withKey(`${format} ${JSON.stringify(report)}`, (idempotencyKey) =>
          Services.inventoryReports.exportReport(query, format, idempotencyKey),
        )
      }
      filenameFor={(format) => inventoryReportFilename(query, format)}
      fetchDownloadUrl={({ jobId }) => Services.inventoryReports.fetchExportDownloadUrl(jobId)}
    />
  );
}
