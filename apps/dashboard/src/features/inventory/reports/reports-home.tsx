"use client";

import { skipToken, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Card, CardContent, EmptyState, Skeleton } from "@schoolhub/ui";
import { CalendarX } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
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
import type { ReportFormat } from "@/services/shared/report-export";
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
  const withKey = useIntentKeys();
  const { query } = form;
  const params = query ? { kind: query.kind, ...toInventoryReportParams(query) } : {};

  const report = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, INVENTORY_REPORT_RESOURCE, params),
    queryFn: query ? () => Services.inventoryReports.fetchReport(query) : skipToken,
  });

  const canExport = hasPermission(user, "inventory.report.export");

  function startExport(format: ReportFormat): Promise<{ jobId: string }> {
    // Not reached from the buttons: they are disabled while there is no report to export.
    if (query === null) return Promise.reject(new Error("No report to export"));
    return withKey(JSON.stringify({ ...params, format }), (key) =>
      Services.inventoryReports.exportReport(query, format, key),
    );
  }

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
      return <ReportTooLargeCard rowLimit={rowLimit} canExport={canExport} />;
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
        />
      </>
    );
  }

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("reports.title")} description={t("reports.summary")} />
        {/* Outside the results, which unmount while another report loads: a running export has to
         * keep polling to download its file. */}
        {canExport && (
          <ToolbarActions>
            <ReportExportButtons
              module={INVENTORY_QUERY_MODULE}
              start={startExport}
              filenameFor={(format) => (query ? inventoryReportFilename(query, format) : "")}
              disabledReason={query ? undefined : t("reports.invalid.title")}
              fetchDownloadUrl={({ jobId }) =>
                Services.inventoryReports.fetchExportDownloadUrl(jobId)
              }
            />
          </ToolbarActions>
        )}
      </Toolbar>
      <div className="space-y-4">
        <ReportForm values={form.values} fields={form.fields} onChange={form.setFilters} />
        {results()}
      </div>
    </>
  );
}
