"use client";

import { useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { useUrlParams } from "@/hooks/use-url-params";
import { todayIsoDate } from "@/lib/helpers";
import type { HrReportFormValues, HrReportKind } from "@/services";
import {
  HR_REPORT_DEFAULT_SORTING,
  HR_REPORT_HIDEABLE_IDS,
  HR_REPORT_KIND_FIELDS,
  HR_REPORT_SORTABLE_IDS,
  HR_REPORT_URL_FILTERS,
  HR_REPORT_URL_KEYS,
} from "@/services/modules/hr-reports/hr-reports-constant";
import {
  effectiveHrReportDates,
  hrReportProblem,
  toHrReportQuery,
} from "@/services/modules/hr-reports/hr-reports-helper";

/** The URL keys the report form writes (`HR_REPORT_URL_FILTERS`). */
export type HrReportFormField = (typeof HR_REPORT_URL_KEYS)[keyof typeof HR_REPORT_URL_KEYS];
export type HrReportFormFieldValues = Record<HrReportFormField, string>;

/**
 * One HR report's form state, all of it in the URL (`useDataGridUrlState`, which also keeps the
 * table's page): the values in effect (the dates with their default range), why it can't run
 * yet, and the report it describes (`draft`, `null` until it can run).
 */
export function useHrReportForm(kind: HrReportKind) {
  const { searchParams, setParams } = useUrlParams();
  const { filters, setFilters, pagination, onPaginationChange, setPageIndex } = useDataGridUrlState(
    {
      filters: HR_REPORT_URL_FILTERS,
      sortableIds: HR_REPORT_SORTABLE_IDS,
      defaultSorting: HR_REPORT_DEFAULT_SORTING,
      hideableIds: HR_REPORT_HIDEABLE_IDS,
      trimSearch: false,
    },
  );

  const today = todayIsoDate();
  const formValues: HrReportFormValues = {
    from: filters.from,
    to: filters.to,
    campusId: filters.campus,
    departmentId: filters.department,
    designationId: filters.designation,
    leaveTypeId: filters.leave_type,
    staffId: filters.staff,
    view: filters.view,
  };
  const dates = effectiveHrReportDates(kind, formValues, today);
  const draft = toHrReportQuery(kind, formValues, today);

  // The default range isn't in the URL (`setFilters` drops a default), so a run writes the
  // dates it used: a link copied afterwards names its report and runs on arrival.
  function writeRange() {
    if (!draft) return;
    setParams({
      [HR_REPORT_URL_KEYS.from]: draft.startDate ?? null,
      [HR_REPORT_URL_KEYS.to]: draft.endDate ?? null,
    });
  }

  const hasRange = searchParams.has(HR_REPORT_URL_KEYS.from);
  const hasStaff = searchParams.has(HR_REPORT_URL_KEYS.staff);

  return {
    values: { ...filters, from: dates.from, to: dates.to } satisfies HrReportFormFieldValues,
    problem: hrReportProblem(kind, formValues, today),
    draft,
    /** A shared link names its report: it runs on arrival rather than waiting for Run. */
    linksToReport: HR_REPORT_KIND_FIELDS[kind].staff ? hasStaff : hasRange,
    setFilters,
    writeRange,
    pagination,
    onPaginationChange,
    setPageIndex,
  };
}
