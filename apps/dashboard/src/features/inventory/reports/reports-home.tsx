"use client";

import { skipToken, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Card, CardContent, EmptyState, Skeleton } from "@schoolhub/ui";
import { CalendarX } from "lucide-react";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoadErrorCard } from "@/components/load-error-card";
import { ReportExportButtons } from "@/components/reports/report-export-buttons";
import { useIntentKeys } from "@/features/inventory/shared/use-intent-keys";
import { useCurrentUser } from "@/hooks/use-current-user";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { INVENTORY_REPORT_RESOURCE } from "@/services/modules/inventory/inventory-reports/inventory-reports-constant";
import {
  inventoryReportFilename,
  inventoryReportRowLimit,
  toInventoryReportParams,
} from "@/services/modules/inventory/inventory-reports/inventory-reports-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { ReportForm } from "./report-form";
import { ReportTable } from "./report-table";
import { ReportTooLargeCard } from "./report-too-large-card";
import { ReportTotals } from "./report-totals";
import { useReportForm } from "./use-report-form";

/**
 * `/inventory/reports`: one of the seven §13 reports, its filters (all in the URL), its totals and
 * its rows. A bare link opens on the asset register. A report over the inline ceiling is refused
 * with `meta.row_limit`, shown as an offer to export. Export needs `inventory.report.export` and is
 * hidden without it; the section is gated on `inventory.report.view`. The API enforces both.
 */
export function ReportsHome() {
  const t = useTranslations("inventory");
  const tErrors = useTranslations("errors");
  const { data: user } = useCurrentUser();
  const form = useReportForm();
  // Held here, above the buttons: they unmount with the report they export.
  const withKey = useIntentKeys();
  const { query } = form;
  const params = query ? { kind: query.kind, ...toInventoryReportParams(query) } : {};

  const report = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, INVENTORY_REPORT_RESOURCE, params),
    queryFn: query ? () => Services.inventoryReports.fetchReport(query) : skipToken,
  });

  const exportButtons =
    query && hasPermission(user, "inventory.report.export") ? (
      <ReportExportButtons
        module={INVENTORY_QUERY_MODULE}
        start={(format) =>
          withKey(JSON.stringify({ ...params, format }), (key) =>
            Services.inventoryReports.exportReport(query, format, key),
          )
        }
        filenameFor={(format) => inventoryReportFilename(query, format)}
        fetchDownloadUrl={({ jobId }) => Services.inventoryReports.fetchExportDownloadUrl(jobId)}
      />
    ) : undefined;

  function results() {
    if (query === null) {
      return (
        <Card>
          <CardContent>
            <EmptyState
              icon={CalendarX}
              title={t("reports.invalid.title")}
              description={t("reports.invalid.description")}
            />
          </CardContent>
        </Card>
      );
    }
    const rowLimit = inventoryReportRowLimit(report.error);
    if (rowLimit !== null) {
      return <ReportTooLargeCard rowLimit={rowLimit} exportButtons={exportButtons} />;
    }
    if (report.isError) {
      return (
        <LoadErrorCard
          // A refusal's own reason (a future date) is the useful text, whatever field it names.
          message={resolveErrorMessage(
            foldUnknownFieldErrors(report.error),
            tErrors,
            t("reports.loadError"),
            NON_FIELD,
          )}
          onRetry={() => {
            void report.refetch();
          }}
        />
      );
    }
    if (report.data === undefined) {
      return (
        <div role="status" aria-busy="true">
          <span className="sr-only">{t("reports.loading")}</span>
          <Skeleton className="h-96 w-full" />
        </div>
      );
    }
    return (
      <>
        {report.data.rows.length > 0 && <ReportTotals totals={report.data.totals} />}
        <ReportTable
          report={report.data}
          pagination={form.pagination}
          onPaginationChange={form.onPaginationChange}
          actions={exportButtons}
        />
      </>
    );
  }

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("reports.title")} description={t("reports.summary")} />
      </Toolbar>
      <div className="space-y-4">
        <ReportForm values={form.values} fields={form.fields} onChange={form.setFilters} />
        {results()}
      </div>
    </>
  );
}
