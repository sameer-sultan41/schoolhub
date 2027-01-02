"use client";

import { useState } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button, Card, EmptyState, Skeleton } from "@schoolhub/ui";
import { FileChartColumn } from "lucide-react";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoadErrorCard } from "@/components/load-error-card";
import { ReportExportButtons } from "@/components/reports/report-export-buttons";
import { ReportJobPanel } from "@/components/reports/report-job-panel";
import { BILL_RIDERS_KEY, TRANSPORT_REPORT_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import type { FinishedFileJob } from "@/hooks/use-job-file-download";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type TransportReportKind, type TransportReportQuery } from "@/services";
import {
  TRANSPORT_REPORT_INLINE_ROW_LIMIT,
  TRANSPORT_REPORT_RESOURCE,
  TRANSPORT_REPORTS_QUERY_MODULE,
} from "@/services/modules/transport/reports/transport-reports-constant";
import {
  isSameTransportReport,
  toTransportReportParams,
  transportReportFilename,
} from "@/services/modules/transport/reports/transport-reports-helper";
import { QUEUED_REPORT_FORMAT } from "@/services/shared/report-export";
import { BillRidersDialog } from "./bill-riders-dialog";
import { ReconciliationLegend } from "./reconciliation-legend";
import { TransportReportForm } from "./transport-report-form";
import { TransportReportKindTabs } from "./transport-report-kind-tabs";
import { TransportReportTable } from "./transport-report-table";
import { useTransportReportForm } from "./use-transport-report-form";

/** Transport's files are signed only by its own route: the generic file link answers 404. */
const fetchDownloadUrl = ({ jobId }: FinishedFileJob) =>
  Services.transportReports.fetchTransportReportDownloadUrl(jobId);

/** How much of a `YYYY-MM-DD` date names its month. */
const MONTH_LENGTH = "YYYY-MM".length;

/** `/transport/reports/<kind>`: one of four reports, its options in the URL. A report too large to
 * show is a job the screen polls until its CSV is ready. */
export function TransportReportsScreen({ kind }: { kind: TransportReportKind }) {
  const t = useTranslations("transport.reports");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const tReports = useTranslations("reports");
  const { data: currentUser, isError: isUserError } = useCurrentUser();
  const form = useTransportReportForm(kind);
  const { draft } = form;
  const [isBilling, setIsBilling] = useState(false);

  // The report on screen: the last one run, or the one the page opened on.
  const [applied, setApplied] = useState<TransportReportQuery | null>(() =>
    form.runsOnArrival ? draft : null,
  );

  const report = useQuery({
    queryKey: queryKeys.list(TRANSPORT_REPORTS_QUERY_MODULE, TRANSPORT_REPORT_RESOURCE, {
      kind,
      ...(applied ? toTransportReportParams(applied) : {}),
    }),
    queryFn: applied ? () => Services.transportReports.runTransportReport(applied) : skipToken,
  });
  const isStale = applied !== null && (draft === null || !isSameTransportReport(applied, draft));

  function run() {
    if (!draft) return;
    form.setPageIndex(0);
    form.writeDates();
    // The same report again is a refresh, not a cache hit.
    if (applied && isSameTransportReport(applied, draft)) void report.refetch();
    else setApplied(draft);
  }

  const exportDisabledReason = !currentUser
    ? tCommon(isUserError ? "permissionsLoadFailed" : "permissionsLoading")
    : hasPermission(currentUser, TRANSPORT_REPORT_KEYS.export)
      ? undefined
      : tReports("export.permissionTitle");

  const canBill =
    applied?.kind === "billing-reconciliation" && hasPermission(currentUser, BILL_RIDERS_KEY);

  function results() {
    if (!applied) {
      return (
        <Card>
          <EmptyState
            icon={FileChartColumn}
            title={t("notRunTitle")}
            description={t("notRunDescription")}
          />
        </Card>
      );
    }
    if (report.isError) {
      return (
        <LoadErrorCard
          message={resolveErrorMessage(
            foldUnknownFieldErrors(report.error),
            tErrors,
            t("loadError"),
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
          <span className="sr-only">{t("form.running")}</span>
          <Skeleton className="h-96 w-full" />
        </div>
      );
    }
    const actions = (
      <div className="flex flex-wrap justify-end gap-2">
        {canBill && (
          <Button
            variant="outline"
            onClick={() => {
              setIsBilling(true);
            }}
          >
            {t("billRiders.action")}
          </Button>
        )}
        <ReportExportButtons
          module={TRANSPORT_REPORTS_QUERY_MODULE}
          report={applied}
          label={{
            title: t(`kinds.${applied.kind}`),
            from: applied.startDate,
            to: applied.endDate ?? applied.on,
          }}
          start={(format) => Services.transportReports.exportTransportReport(applied, format)}
          filenameFor={(format) => transportReportFilename(applied, format)}
          disabledReason={exportDisabledReason}
          exceedsPdfLimit={"jobId" in report.data}
          fetchDownloadUrl={fetchDownloadUrl}
        />
      </div>
    );
    if ("jobId" in report.data) {
      return (
        <div className="space-y-4">
          {actions}
          <ReportJobPanel
            module={TRANSPORT_REPORTS_QUERY_MODULE}
            jobId={report.data.jobId}
            filename={transportReportFilename(applied, QUEUED_REPORT_FORMAT)}
            rowLimit={TRANSPORT_REPORT_INLINE_ROW_LIMIT}
            onRestart={() => {
              void report.refetch();
            }}
            fetchDownloadUrl={fetchDownloadUrl}
          />
        </div>
      );
    }
    return (
      <TransportReportTable
        report={report.data}
        pagination={form.pagination}
        onPaginationChange={form.onPaginationChange}
        actions={actions}
      />
    );
  }

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t(`descriptions.${kind}`)} />
      </Toolbar>
      <div className="space-y-4">
        <TransportReportKindTabs kind={kind} />
        <TransportReportForm
          kind={kind}
          values={form.values}
          problem={form.problem}
          isRunning={report.isFetching}
          onChange={form.setFilters}
          onRun={run}
        />
        {isStale && (
          <Alert variant="info">
            <AlertDescription>{t("stale")}</AlertDescription>
          </Alert>
        )}
        {results()}
        {kind === "billing-reconciliation" && <ReconciliationLegend />}
      </div>
      {applied && canBill && isBilling && (
        <BillRidersDialog
          month={applied.startDate?.slice(0, MONTH_LENGTH) ?? ""}
          campusId={applied.campusId}
          onOpenChange={setIsBilling}
        />
      )}
    </>
  );
}
