"use client";

import { useState } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Card, EmptyState, Skeleton } from "@schoolhub/ui";
import { FileChartColumn } from "lucide-react";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoadErrorCard } from "@/components/load-error-card";
import { ReportExportButtons } from "@/components/reports/report-export-buttons";
import { ReportJobPanel } from "@/components/reports/report-job-panel";
import { useCurrentUser } from "@/hooks/use-current-user";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type HrReportKind, type HrReportQuery } from "@/services";
import {
  HR_REPORT_INLINE_ROW_LIMIT,
  HR_REPORT_KIND_FIELDS,
  HR_REPORT_RESOURCE,
  HR_REPORTS_QUERY_MODULE,
} from "@/services/modules/hr-reports/hr-reports-constant";
import {
  hrReportFilename,
  isSameHrReport,
  toHrReportQueryParams,
} from "@/services/modules/hr-reports/hr-reports-helper";
import { QUEUED_REPORT_FORMAT } from "@/services/shared/report-export";
import { HrAnomaliesPanel } from "./hr-anomalies-panel";
import { HrReportForm } from "./hr-report-form";
import { HrReportKindTabs } from "./hr-report-kind-tabs";
import { HrReportSummaryPanel } from "./hr-report-summary-panel";
import { HrReportTable } from "./hr-report-table";
import { useHrReportForm } from "./use-hr-report-form";

/**
 * `/hr/reports/<kind>`: one of six HR reports, its range and filters in the URL. Up to 2000 rows
 * come back as a table; a larger report is a `202` the screen polls until its CSV is ready. A
 * holder of `hr.report.export` exports the report on screen through the same job; a holder of
 * `hr.report.summarize` can ask for its AI summary. The advisory anomalies panel sits under the
 * results. Each AI panel hides when the school has its feature off.
 */
export function HrReportsScreen({ kind }: { kind: HrReportKind }) {
  const t = useTranslations("hr.reports");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const tReports = useTranslations("reports");
  const { data: currentUser, isError: isUserError } = useCurrentUser();
  const form = useHrReportForm(kind);
  const { draft, setPageIndex, writeRange } = form;
  const fields = HR_REPORT_KIND_FIELDS[kind];

  // The report on screen: what Run report last ran, or what a shared link names on arrival.
  const [applied, setApplied] = useState<HrReportQuery | null>(() =>
    form.linksToReport ? draft : null,
  );
  // Set once the API says the school has AI summaries off; the action stops being offered.
  const [summaryOff, setSummaryOff] = useState(false);

  const report = useQuery({
    queryKey: queryKeys.list(
      HR_REPORTS_QUERY_MODULE,
      HR_REPORT_RESOURCE,
      applied ? toHrReportQueryParams(applied) : {},
    ),
    queryFn: applied ? () => Services.hrReports.runHrReport(applied) : skipToken,
  });

  const isStale = applied !== null && (draft === null || !isSameHrReport(applied, draft));

  function run() {
    if (!draft) return;
    setPageIndex(0);
    writeRange();
    // The same report again is a refresh, not a cache hit.
    if (applied && isSameHrReport(applied, draft)) void report.refetch();
    else setApplied(draft);
  }

  const exportDisabledReason = !currentUser
    ? tCommon(isUserError ? "permissionsLoadFailed" : "permissionsLoading")
    : hasPermission(currentUser, "hr.report.export")
      ? undefined
      : tReports("export.permissionTitle");
  const canSummarize =
    fields.summarize &&
    !summaryOff &&
    currentUser !== undefined &&
    hasPermission(currentUser, "hr.report.summarize");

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
    const exportButtons = (
      <ReportExportButtons
        module={HR_REPORTS_QUERY_MODULE}
        report={applied}
        label={{
          title: t(`kinds.${applied.kind}`),
          from: applied.startDate,
          to: applied.endDate,
        }}
        start={(format) => Services.hrReports.exportHrReport(applied, format)}
        filenameFor={(format) => hrReportFilename(applied, format)}
        fetchDownloadUrl={({ jobId }) => Services.hrReports.fetchExportUrl(jobId)}
        disabledReason={exportDisabledReason}
        exceedsPdfLimit={"jobId" in report.data}
      />
    );
    if ("jobId" in report.data) {
      return (
        <div className="space-y-4">
          <div className="flex justify-end">{exportButtons}</div>
          <ReportJobPanel
            module={HR_REPORTS_QUERY_MODULE}
            jobId={report.data.jobId}
            filename={hrReportFilename(applied, QUEUED_REPORT_FORMAT)}
            rowLimit={HR_REPORT_INLINE_ROW_LIMIT}
            fetchDownloadUrl={({ jobId }) => Services.hrReports.fetchExportUrl(jobId)}
            onRestart={() => {
              void report.refetch();
            }}
          />
        </div>
      );
    }
    return (
      <HrReportTable
        report={report.data}
        pagination={form.pagination}
        onPaginationChange={form.onPaginationChange}
        actions={exportButtons}
      />
    );
  }

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t("summary")} />
      </Toolbar>
      <div className="space-y-4">
        <HrReportKindTabs kind={kind} />
        <HrReportForm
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
        {applied && canSummarize && report.data !== undefined && !report.isError && (
          <HrReportSummaryPanel
            // Shown once the rows are in; a re-run refreshes them, so its old summary goes too.
            key={`${JSON.stringify(toHrReportQueryParams(applied))}|${String(report.dataUpdatedAt)}`}
            report={applied}
            onDisabled={() => {
              setSummaryOff(true);
            }}
          />
        )}
        {/* The report's campus, not the form's draft: editing the form re-queries nothing. */}
        <HrAnomaliesPanel campusId={applied?.campusId ?? ""} />
      </div>
    </>
  );
}
