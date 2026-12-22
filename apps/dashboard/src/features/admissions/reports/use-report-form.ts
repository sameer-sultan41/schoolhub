"use client";

import { useCallback } from "react";

import { useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import {
  ADMISSION_REPORT_DEFAULT_SORTING,
  ADMISSION_REPORT_HIDEABLE_IDS,
  ADMISSION_REPORT_KIND_FIELDS,
  ADMISSION_REPORT_SORTABLE_IDS,
  ADMISSION_REPORT_URL_FILTERS,
} from "@/services/modules/admissions/reports/reports-constant";
import {
  admissionReportKindResets,
  isAdmissionReportKind,
  toAdmissionReportQuery,
} from "@/services/modules/admissions/reports/reports-helper";

/**
 * The report form's state, all of it in the URL (ADR-0024), with the table's page: the values,
 * the inputs the kind takes, and the report they describe (`query`, `null` while it can't run).
 * A bare `/admissions/reports` opens on the funnel with no filters.
 */
export function useReportForm() {
  const { filters, setFilters, pagination, onPaginationChange } = useDataGridUrlState({
    filters: ADMISSION_REPORT_URL_FILTERS,
    sortableIds: ADMISSION_REPORT_SORTABLE_IDS,
    defaultSorting: ADMISSION_REPORT_DEFAULT_SORTING,
    hideableIds: ADMISSION_REPORT_HIDEABLE_IDS,
    trimSearch: false,
  });

  const { stage } = filters;
  const setFormFilters = useCallback(
    (updates: Parameters<typeof setFilters>[0]) => {
      setFilters(
        updates.kind === undefined
          ? updates
          : { ...admissionReportKindResets(updates.kind, stage), ...updates },
      );
    },
    [setFilters, stage],
  );

  return {
    values: filters,
    fields: isAdmissionReportKind(filters.kind) ? ADMISSION_REPORT_KIND_FIELDS[filters.kind] : null,
    query: toAdmissionReportQuery(filters),
    /**
     * Writes the URL; changing any filter returns to the first page of the new report, and
     * changing the kind blanks the filters it does not take.
     */
    setFilters: setFormFilters,
    pagination,
    onPaginationChange,
  };
}
