"use client";

import { useMemo } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { cn, Skeleton } from "@schoolhub/ui";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { DateRangeInputs } from "@/components/date-range-inputs";
import { FilterSelect } from "@/components/filter-select";
import { LoadErrorCard } from "@/components/load-error-card";
import { reportColumn as column } from "@/components/reports/report-column";
import { ReportGrid } from "@/components/reports/report-grid";
import { useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { useCampuses } from "@/hooks/use-reference-data";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { todayIsoDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services, type LopRow } from "@/services";
import {
  HR_REPORT_DEFAULT_SORTING,
  HR_REPORT_HIDEABLE_IDS,
  HR_REPORT_SORTABLE_IDS,
  HR_REPORTS_QUERY_MODULE,
  LOP_MAX_RANGE_DAYS,
  LOP_SUMMARY_RESOURCE,
  LOP_URL_FILTERS,
} from "@/services/modules/hr-reports/hr-reports-constant";
import {
  defaultLopRange,
  toLopSummaryParams,
  toLopSummaryQuery,
} from "@/services/modules/hr-reports/hr-reports-helper";
import { formatLeaveDays } from "@/services/modules/leave-requests/leave-requests-helper";

/**
 * `/hr/lop`: the unpaid leave days each staff member took in a range (this month by default, at
 * most `LOP_MAX_RANGE_DAYS` days) and a campus, for payroll's loss-of-pay figure. It reads
 * `/lop-summary` as the filters change, all of them in the URL.
 */
export function LopScreen() {
  const t = useTranslations("hr.lop");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const { filters, setFilters, pagination, onPaginationChange } = useDataGridUrlState({
    filters: LOP_URL_FILTERS,
    sortableIds: HR_REPORT_SORTABLE_IDS,
    defaultSorting: HR_REPORT_DEFAULT_SORTING,
    hideableIds: HR_REPORT_HIDEABLE_IDS,
    trimSearch: false,
  });
  const campuses = useCampuses();

  const today = todayIsoDate();
  const range = defaultLopRange(today);
  const from = filters.from || range.from;
  const to = filters.to || range.to;
  const lopQuery = toLopSummaryQuery({ from, to, campusId: filters.campus }, today);

  const summary = useQuery({
    queryKey: queryKeys.list(
      HR_REPORTS_QUERY_MODULE,
      LOP_SUMMARY_RESOURCE,
      lopQuery ? toLopSummaryParams(lopQuery) : {},
    ),
    queryFn: lopQuery ? () => Services.hrReports.fetchLopSummary(lopQuery) : skipToken,
  });

  const columns = useMemo(
    () => [
      column<LopRow>("staff", t("columns.staff"), (row) => (
        <span className="block">
          <span className="block">{row.full_name}</span>
          <span className="block text-xs text-muted-foreground">{row.employee_number}</span>
        </span>
      )),
      column<LopRow>("unpaidDays", t("columns.unpaidDays"), (row) =>
        formatLeaveDays(row.unpaid_days, locale),
      ),
      column<LopRow>("requests", t("columns.requests"), (row) => row.request_ids.length),
    ],
    [t, locale],
  );

  function results() {
    if (lopQuery === null) return null;
    if (summary.isError) {
      return (
        <LoadErrorCard
          message={resolveErrorMessage(
            foldUnknownFieldErrors(summary.error),
            tErrors,
            t("loadError"),
            NON_FIELD,
          )}
          onRetry={() => {
            void summary.refetch();
          }}
        />
      );
    }
    if (summary.data === undefined) {
      return (
        <div role="status" aria-busy="true">
          <span className="sr-only">{t("loading")}</span>
          <Skeleton className="h-64 w-full" />
        </div>
      );
    }
    return (
      <ReportGrid
        title={t("tableTitle")}
        emptyDescription={t("emptyDescription")}
        rows={summary.data}
        columns={columns}
        pagination={pagination}
        onPaginationChange={onPaginationChange}
      />
    );
  }

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t("summary")} />
      </Toolbar>
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-2.5">
          <DateRangeInputs
            from={from}
            to={to}
            fromLabel={t("from")}
            toLabel={t("to")}
            onChange={setFilters}
          />
          <FilterSelect
            label={t("campus")}
            allLabel={t("allCampuses")}
            value={filters.campus}
            options={campuses.data ?? []}
            onChange={(campus) => {
              setFilters({ campus });
            }}
          />
          <p
            aria-live="polite"
            className={cn(
              "w-full text-sm",
              lopQuery === null ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {t(lopQuery === null ? "rangeInvalid" : "rangeHint", { days: LOP_MAX_RANGE_DAYS })}
          </p>
        </div>
        {results()}
      </div>
    </>
  );
}
