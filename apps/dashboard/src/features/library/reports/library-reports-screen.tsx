"use client";

import { skipToken, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import {
  Card,
  CardContent,
  cn,
  EmptyState,
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@schoolhub/ui";
import { CalendarX, FileLock2 } from "lucide-react";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoadErrorCard } from "@/components/load-error-card";
import { ReportExportButtons } from "@/components/reports/report-export-buttons";
import { usePageClamp } from "@/hooks/use-page-clamp";
import { enumLabel } from "@/lib/enum-label";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { LIBRARY_REPORTS_RESOURCE } from "@/services/modules/library/reports/reports-constant";
import {
  describeLibraryReport,
  libraryReportFilename,
  toLibraryReportParams,
} from "@/services/modules/library/reports/reports-helper";
import { LIBRARY_EXPORT_FORMATS, LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { LibraryReportForm } from "./library-report-form";
import { REPORT_KIND_LABEL_KEY } from "./library-report-labels";
import { LibraryReportTable } from "./library-report-table";
import { LibraryReportTotals } from "./library-report-totals";
import { ReportReferencesAlert } from "./report-references-alert";
import { useLibraryReportForm } from "./use-library-report-form";
import { useLibraryReportReferences } from "./use-library-report-references";

/** `/library/reports`: circulation, overdue loans, use of the collection and stock audits, a tab
 * each for the ones the viewer may read. The server pages the rows and counts the totals. */
export function LibraryReportsScreen() {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const form = useLibraryReportForm();
  const references = useLibraryReportReferences();
  const { kind, query, pagination } = form;
  const pageQuery = { page: pagination.pageIndex + 1, pageSize: pagination.pageSize };

  const report = useQuery({
    queryKey: queryKeys.list(LIBRARY_QUERY_MODULE, LIBRARY_REPORTS_RESOURCE, {
      ...(query ? toLibraryReportParams(query) : {}),
      ...pageQuery,
      kind: query?.kind,
    }),
    queryFn: query ? () => Services.libraryReports.fetchReport(query, pageQuery) : skipToken,
    // Another report's rows never stand in for this one's.
    placeholderData: (previous) => (previous?.kind === kind ? previous : undefined),
  });
  const { pageCount, isStalePage } = usePageClamp({
    pageMeta: report.data?.pagination,
    isPlaceholderData: report.isPlaceholderData,
    error: report.error,
    pageIndex: pagination.pageIndex,
    setPageIndex: form.setPageIndex,
  });

  function loading() {
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">{t("reports.loading")}</span>
        <Skeleton className="h-96 w-full" />
      </div>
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
    if (report.isError && !isStalePage) {
      return (
        <LoadErrorCard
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
    if (report.data === undefined) return loading();
    return (
      <>
        <div
          aria-busy={report.isFetching}
          className={cn("transition-opacity", report.isFetching && "opacity-50")}
        >
          <LibraryReportTotals report={report.data} />
        </div>
        <LibraryReportTable
          report={report.data}
          pagination={pagination}
          onPaginationChange={form.onPaginationChange}
          serverPages={{
            totalCount: report.data.pagination?.total_count ?? report.data.rows.length,
            pageCount,
            isFetching: report.isFetching,
          }}
        />
      </>
    );
  }

  /** One set of buttons per report the viewer may export, only this report's shown. */
  function exportButtons() {
    return form.exportKinds.map((item) => {
      const exported = describeLibraryReport(item, form.values);
      return (
        // Hidden, not unmounted: an export that is running still downloads.
        <div key={item} hidden={item !== kind}>
          <ReportExportButtons
            module={LIBRARY_QUERY_MODULE}
            report={exported}
            label={{
              title: enumLabel(t, REPORT_KIND_LABEL_KEY, item),
              from: exported.startDate,
              to: exported.endDate,
            }}
            formats={LIBRARY_EXPORT_FORMATS}
            start={(format) => Services.libraryReports.exportReport(exported, format)}
            filenameFor={(format) => libraryReportFilename(exported, format)}
            disabledReason={query === null ? t("reports.invalid.description") : undefined}
            fetchDownloadUrl={({ jobId }) => Services.libraryReports.fetchExportUrl(jobId)}
          />
        </div>
      );
    });
  }

  function content() {
    if (!form.isUserLoaded) {
      return form.isUserError ? (
        <LoadErrorCard message={tCommon("permissionsLoadFailed")} onRetry={form.refetchUser} />
      ) : (
        loading()
      );
    }
    if (kind === undefined || form.fields === undefined) {
      return (
        <EmptyState
          icon={FileLock2}
          title={t("reports.noAccess.title")}
          description={t("reports.noAccess.description")}
        />
      );
    }
    const { borrower } = form.fields;
    return (
      <>
        <Tabs value={kind} onValueChange={form.openKind}>
          <TabsList variant="line" aria-label={t("reports.tabsLabel")} className="flex-wrap">
            {form.kinds.map((item) => (
              <TabsTrigger key={item} value={item}>
                {enumLabel(t, REPORT_KIND_LABEL_KEY, item)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <LibraryReportForm
          values={form.values}
          fields={form.fields}
          campuses={references.campuses}
          categories={references.categories}
          classes={references.classes}
          onChange={form.setFilters}
        />
        <ReportReferencesAlert
          failed={references.failed.filter(({ list }) => list !== "classes" || borrower)}
        />
        {exportButtons()}
        {results()}
      </>
    );
  }

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("reports.title")} description={t("reports.summary")} />
      </Toolbar>
      <div className="space-y-4">{content()}</div>
    </>
  );
}
