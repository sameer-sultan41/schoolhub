"use client";

import { useState } from "react";

import { ReportExportButtons } from "@/components/reports/report-export-buttons";
import { useIntentKeys } from "@/features/inventory/shared/use-intent-keys";
import { Services, type InventoryReportQuery } from "@/services";
import {
  inventoryReportFilename,
  toInventoryReportParams,
} from "@/services/modules/inventory/inventory-reports/inventory-reports-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** One report with its filters, as a key. */
const reportKey = (query: InventoryReportQuery) =>
  JSON.stringify({ kind: query.kind, ...toInventoryReportParams(query) });

/**
 * The export buttons of the report on screen (`null` while its options can't run). An export belongs
 * to the report and filters it was started for: each exported report keeps its own buttons, hidden
 * while another is open, so its file still downloads and the other can be exported meanwhile. Mount
 * this outside the results, which unmount while a report loads.
 */
export function ReportExports({ query }: { query: InventoryReportQuery | null }) {
  const [exported, setExported] = useState<readonly InventoryReportQuery[]>([]);
  const withKey = useIntentKeys();
  const current = query && reportKey(query);
  const isKept = exported.some((kept) => reportKey(kept) === current);
  const reports = query && !isKept ? [...exported, query] : exported;

  return reports.map((report) => {
    const key = reportKey(report);
    return (
      <div key={key} hidden={key !== current}>
        <ReportExportButtons
          module={INVENTORY_QUERY_MODULE}
          start={(format) => {
            setExported((kept) =>
              kept.some((other) => reportKey(other) === key) ? kept : [...kept, report],
            );
            return withKey(`${format} ${key}`, (idempotencyKey) =>
              Services.inventoryReports.exportReport(report, format, idempotencyKey),
            );
          }}
          filenameFor={(format) => inventoryReportFilename(report, format)}
          fetchDownloadUrl={({ jobId }) => Services.inventoryReports.fetchExportDownloadUrl(jobId)}
        />
      </div>
    );
  });
}
