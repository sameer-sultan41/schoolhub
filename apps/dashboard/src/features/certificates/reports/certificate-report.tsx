"use client";

import { useState } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Card, EmptyState } from "@schoolhub/ui";
import { FileChartColumn } from "lucide-react";

import { LoadErrorCard } from "@/components/load-error-card";
import { ReportExportButtons } from "@/components/reports/report-export-buttons";
import { ReportJobPanel } from "@/components/reports/report-job-panel";
import type { FinishedFileJob } from "@/hooks/use-job-file-download";
import { DEFAULT_QUERY_STALE_TIME_MS } from "@/lib/constants";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services, type CertificateReportKind, type CertificateReportQuery } from "@/services";
import { CERTIFICATE_JOBS_MODULE } from "@/services/modules/certificate-documents/certificate-documents-constant";
import {
  CERTIFICATE_REPORT_INLINE_ROW_LIMIT,
  CERTIFICATE_REPORT_RESOURCE,
} from "@/services/modules/certificate-reports/certificate-reports-constant";
import {
  certificateReportFilename,
  isSameCertificateReport,
  toCertificateReportParams,
} from "@/services/modules/certificate-reports/certificate-reports-helper";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";
import { QUEUED_REPORT_FORMAT } from "@/services/shared/report-export";
import { CertificateReportForm } from "./certificate-report-form";
import { CertificateReportTable } from "./certificate-report-table";
import { ReportLoading } from "./report-loading";
import { useCertificateReportForm } from "./use-certificate-report-form";

export interface CertificateReportProps {
  kind: CertificateReportKind;
  /** The school's day, which the default range ends on. */
  today: string;
}

const reportQueryKey = (query: CertificateReportQuery) =>
  queryKeys.list(CERTIFICATES_QUERY_MODULE, CERTIFICATE_REPORT_RESOURCE, {
    kind: query.kind,
    ...toCertificateReportParams(query),
  });

/** One report's form and what the last run gave: rows, a file being built, or why neither. */
export function CertificateReport({ kind, today }: CertificateReportProps) {
  const t = useTranslations("certificates.reports");
  const tErrors = useTranslations("errors");
  const queryClient = useQueryClient();
  const form = useCertificateReportForm(kind, today);
  const { draft } = form;
  const [applied, setApplied] = useState<CertificateReportQuery | null>(() =>
    form.runsOnArrival ? draft : null,
  );

  const report = useQuery({
    queryKey: reportQueryKey(applied ?? { kind }),
    queryFn: applied ? () => Services.certificateReports.runCertificateReport(applied) : skipToken,
    // Reading a large report again starts another job, so a reconnect must not.
    staleTime: ({ state }) =>
      state.data && "jobId" in state.data ? Infinity : DEFAULT_QUERY_STALE_TIME_MS,
  });
  const isStale = applied !== null && (draft === null || !isSameCertificateReport(applied, draft));
  const rerun = () => {
    void report.refetch();
  };

  function run() {
    if (!draft) return;
    form.setPageIndex(0);
    form.writeRange();
    // Run always asks the server, also for a report already in the cache.
    if (applied && isSameCertificateReport(applied, draft)) rerun();
    else {
      void queryClient.invalidateQueries({
        queryKey: reportQueryKey(draft),
        exact: true,
        refetchType: "none",
      });
      setApplied(draft);
    }
  }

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
          onRetry={rerun}
        />
      );
    }
    if (report.data === undefined) return <ReportLoading label={t("form.running")} />;

    const fetchDownloadUrl = ({ jobId }: FinishedFileJob) =>
      Services.certificateReports.fetchCertificateReportDownloadUrl(kind, jobId);
    const exportButtons = (
      <ReportExportButtons
        module={CERTIFICATE_JOBS_MODULE}
        report={applied}
        label={{ title: t(`kinds.${kind}`), from: applied.startDate, to: applied.endDate }}
        exceedsPdfLimit={"jobId" in report.data}
        start={(format) => Services.certificateReports.exportCertificateReport(applied, format)}
        filenameFor={(format) => certificateReportFilename(applied, format)}
        fetchDownloadUrl={fetchDownloadUrl}
      />
    );
    if ("jobId" in report.data) {
      return (
        <div className="space-y-4">
          <div className="flex justify-end">{exportButtons}</div>
          <ReportJobPanel
            key={report.data.jobId}
            module={CERTIFICATE_JOBS_MODULE}
            jobId={report.data.jobId}
            filename={certificateReportFilename(applied, QUEUED_REPORT_FORMAT)}
            rowLimit={CERTIFICATE_REPORT_INLINE_ROW_LIMIT}
            fetchDownloadUrl={fetchDownloadUrl}
            onRestart={rerun}
          />
        </div>
      );
    }
    return (
      <CertificateReportTable
        report={report.data}
        pagination={form.pagination}
        onPaginationChange={form.onPaginationChange}
        actions={exportButtons}
      />
    );
  }

  return (
    <>
      <CertificateReportForm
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
    </>
  );
}
