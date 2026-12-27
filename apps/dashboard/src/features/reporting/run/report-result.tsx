"use client";

import { useMemo, type ReactNode } from "react";
import type { ColumnDef, OnChangeFn, PaginationState } from "@tanstack/react-table";
import { useLocale, useTranslations } from "next-intl";
import { Alert, AlertContent, AlertDescription, AlertTitle, Button } from "@schoolhub/ui";

import { reportColumn } from "@/components/reports/report-column";
import { ReportExportButtons } from "@/components/reports/report-export-buttons";
import { ReportGrid } from "@/components/reports/report-grid";
import { useReportFormat } from "@/features/reporting/shared/use-report-format";
import { useReportLabels } from "@/features/reporting/shared/use-report-labels";
import { formatDate } from "@/lib/helpers";
import { Services, type CatalogRun, type ReportConfig, type ReportDefinition } from "@/services";
import {
  REPORT_ROW_LIMIT,
  REPORTING_QUERY_MODULE,
} from "@/services/modules/reporting/catalog/catalog-constant";
import {
  reportFilename,
  reportRunDates,
} from "@/services/modules/reporting/catalog/catalog-helper";
import { pairReportRows, type PairedReportRow } from "./pair-report-rows";
import { ReportChart, type ReportChartSeries } from "./report-chart";
import { ReportTotals } from "./report-totals";

export interface ReportResultProps {
  definition: ReportDefinition;
  /** What was run: an export is asked for the same. */
  config: ReportConfig;
  run: CatalogRun;
  isRefreshing: boolean;
  onRunAgain: () => void;
  /** Shown beside "Run again". */
  actions?: ReactNode;
  pagination: PaginationState;
  onPaginationChange: OnChangeFn<PaginationState>;
}

/** One finished run: what it covers, its totals, chart and table, and its exports. */
export function ReportResult({
  definition,
  config,
  run,
  isRefreshing,
  onRunAgain,
  actions,
  pagination,
  onPaginationChange,
}: ReportResultProps) {
  const t = useTranslations("reporting");
  const locale = useLocale();
  const labels = useReportLabels();
  const format = useReportFormat();
  const title = labels.title(definition);
  const { from, to } = reportRunDates(run);
  // Two lists that were each cut off cannot be paired.
  const comparison = run.truncated ? null : run.comparison;
  const compareOn = definition.compare_on;

  const rows = useMemo<PairedReportRow[]>(
    () =>
      comparison !== null && compareOn !== null
        ? pairReportRows(run.rows, comparison.rows, compareOn)
        : run.rows.map((current) => ({ current, earlier: null })),
    [run.rows, comparison, compareOn],
  );

  const columns = useMemo<ColumnDef<PairedReportRow>[]>(
    () =>
      run.columns.flatMap((column) => {
        const name = labels.column(column.key);
        const isShared = column.key === compareOn;
        const current = reportColumn<PairedReportRow>(column.key, name, (row) =>
          format(column, (isShared ? (row.current ?? row.earlier) : row.current)?.[column.key]),
        );
        if (comparison === null || isShared) return [current];
        return [
          current,
          reportColumn<PairedReportRow>(
            `${column.key}__earlier`,
            t("runner.comparedColumn", { column: name }),
            (row) => format(column, row.earlier?.[column.key]),
          ),
        ];
      }),
    [run.columns, comparison, compareOn, labels, format, t],
  );

  const range = (start: string, end: string) => ({
    from: formatDate(start, locale),
    to: formatDate(end, locale),
  });

  function covered(): string | null {
    if (to === undefined) return null;
    return from === undefined || from === to
      ? t("runner.day", { day: formatDate(to, locale) })
      : t("runner.range", range(from, to));
  }

  function chart() {
    const spec = definition.chart;
    if (spec === null || run.truncated || rows.length === 0) return null;
    const columnOf = (key: string) => run.columns.find((column) => column.key === key);
    const axis = columnOf(spec.x);
    if (axis === undefined) return null;
    const series = spec.series.flatMap((key): ReportChartSeries[] => {
      const column = columnOf(key);
      if (column === undefined) return [];
      const label = labels.column(key);
      if (comparison === null || from === undefined || to === undefined) {
        return [{ column, period: "current", label }];
      }
      const dated = (start: string, end: string) =>
        t("runner.datedSeries", { series: label, ...range(start, end) });
      return [
        { column, period: "current", label: dated(from, to) },
        {
          column,
          period: "earlier",
          label: dated(comparison.start_date, comparison.end_date),
        },
      ];
    });
    return (
      <ReportChart
        title={title}
        chart={spec}
        axis={axis}
        series={series}
        rows={rows}
        format={format}
      />
    );
  }

  const exported = { filters: config.filters, period: config.period };
  const lastPage = Math.max(0, Math.ceil(rows.length / pagination.pageSize) - 1);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 text-sm text-muted-foreground">
          <p>{covered()}</p>
          {comparison !== null && (
            <p>{t("runner.comparedWith", range(comparison.start_date, comparison.end_date))}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" disabled={isRefreshing} onClick={onRunAgain}>
            {t(isRefreshing ? "runner.running" : "runner.runAgain")}
          </Button>
          {actions}
        </div>
      </div>
      {run.truncated && (
        <Alert variant="warning" appearance="light">
          <AlertContent>
            <AlertTitle>{t("runner.truncatedTitle", { limit: REPORT_ROW_LIMIT })}</AlertTitle>
            <AlertDescription>
              {t(definition.can_export ? "runner.truncatedExport" : "runner.truncatedNoExport")}
            </AlertDescription>
          </AlertContent>
        </Alert>
      )}
      {run.totals !== null && !run.truncated && (
        <ReportTotals totals={run.totals} format={format} />
      )}
      {chart()}
      <ReportGrid
        title={title}
        emptyDescription={t("runner.emptyDescription")}
        rows={rows}
        columns={columns}
        // A page from an old link can be past the end of today's rows.
        pagination={{ ...pagination, pageIndex: Math.min(pagination.pageIndex, lastPage) }}
        onPaginationChange={onPaginationChange}
        actions={
          definition.can_export && (
            <ReportExportButtons
              module={REPORTING_QUERY_MODULE}
              report={{ key: definition.key, ...exported }}
              label={{ title, from, to }}
              formats={definition.formats}
              start={(fileFormat) =>
                Services.reportCatalog.exportReport(
                  definition.key,
                  exported,
                  fileFormat,
                  crypto.randomUUID(),
                )
              }
              filenameFor={(fileFormat) => reportFilename(definition.key, run, fileFormat)}
              fetchDownloadUrl={({ jobId }) => Services.reportCatalog.fetchExportDownloadUrl(jobId)}
            />
          )
        }
      />
    </div>
  );
}
