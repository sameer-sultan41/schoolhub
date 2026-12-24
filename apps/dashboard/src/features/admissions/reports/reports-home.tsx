"use client";

import { useTranslations } from "next-intl";
import { skipToken, useQuery } from "@tanstack/react-query";
import { Card, CardContent, EmptyState, Skeleton } from "@schoolhub/ui";
import { CalendarX } from "lucide-react";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoadErrorCard } from "@/components/load-error-card";
import { useCurrentUser } from "@/hooks/use-current-user";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  ADMISSION_REPORT_RESOURCE,
  ADMISSION_REPORTS_QUERY_MODULE,
} from "@/services/modules/admissions/reports/reports-constant";
import {
  admissionReportRowLimit,
  toAdmissionReportParams,
} from "@/services/modules/admissions/reports/reports-helper";
import { AdmissionReportExport } from "./report-export";
import { ReportForm } from "./report-form";
import { ReportTable } from "./report-table";
import { ReportTooLargeCard } from "./report-too-large-card";
import { useReportForm } from "./use-report-form";
import { useReportReferences } from "./use-report-references";

/**
 * `/admissions/reports`: one of the six §13 reports, its filters (all in the URL), and the report
 * on screen. A bare link opens on the funnel. Up to 1000 rows come back as a table; a larger
 * report is refused with `meta.row_limit`, shown as an offer to export. Export needs
 * `admissions.report.export` and is hidden without it; the section is gated on
 * `admissions.report.view`. The API enforces both.
 */
export function ReportsHome() {
  const t = useTranslations("admissions");
  const tErrors = useTranslations("errors");
  const { data: user } = useCurrentUser();
  const form = useReportForm();
  const references = useReportReferences();
  const { query } = form;

  const canExport = hasPermission(user, "admissions.report.export");

  const report = useQuery({
    queryKey: queryKeys.list(ADMISSION_REPORTS_QUERY_MODULE, ADMISSION_REPORT_RESOURCE, {
      kind: query?.kind,
      ...(query ? toAdmissionReportParams(query) : {}),
    }),
    queryFn: query ? () => Services.admissionReports.fetchReport(query) : skipToken,
  });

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
    const rowLimit = admissionReportRowLimit(report.error);
    if (rowLimit !== null) {
      return <ReportTooLargeCard query={query} rowLimit={rowLimit} canExport={canExport} />;
    }
    if (report.isError) {
      return (
        <LoadErrorCard
          // A refusal's own reason (a bad filter) is the useful text, whatever field it names.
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
      <ReportTable
        report={report.data}
        pagination={form.pagination}
        onPaginationChange={form.onPaginationChange}
        actions={canExport ? <AdmissionReportExport query={query} /> : undefined}
      />
    );
  }

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("reports.title")} description={t("reports.summary")} />
      </Toolbar>
      <div className="space-y-4">
        <ReportForm
          values={form.values}
          fields={form.fields}
          campaigns={references.campaigns}
          sessions={references.sessions}
          campuses={references.campuses}
          classes={references.classes}
          onChange={form.setFilters}
        />
        {results()}
      </div>
    </>
  );
}
