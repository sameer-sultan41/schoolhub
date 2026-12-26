"use client";

import { useCallback } from "react";

import { useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import {
  INVENTORY_REPORT_DEFAULT_SORTING,
  INVENTORY_REPORT_HIDEABLE_IDS,
  INVENTORY_REPORT_KIND_FIELDS,
  INVENTORY_REPORT_SORTABLE_IDS,
  INVENTORY_REPORT_URL_FILTERS,
} from "@/services/modules/inventory/inventory-reports/inventory-reports-constant";
import {
  inventoryReportKindResets,
  isInventoryReportKind,
  toInventoryReportQuery,
} from "@/services/modules/inventory/inventory-reports/inventory-reports-helper";

/**
 * The report form's state, all of it in the URL (ADR-0024), with the table's page: the values, the
 * inputs the kind takes, and the report they describe (`query`, `null` while it can't run). A bare
 * `/inventory/reports` opens on the asset register with no filters.
 */
export function useReportForm() {
  const { filters, setFilters, pagination, onPaginationChange } = useDataGridUrlState({
    filters: INVENTORY_REPORT_URL_FILTERS,
    sortableIds: INVENTORY_REPORT_SORTABLE_IDS,
    defaultSorting: INVENTORY_REPORT_DEFAULT_SORTING,
    hideableIds: INVENTORY_REPORT_HIDEABLE_IDS,
    trimSearch: false,
  });

  /** Changing any filter returns to the new report's first page, and changing the kind blanks the
   * filters it does not take. */
  const setFormFilters = useCallback(
    (updates: Parameters<typeof setFilters>[0]) => {
      setFilters(
        updates.kind === undefined
          ? updates
          : { ...inventoryReportKindResets(updates.kind), ...updates },
      );
    },
    [setFilters],
  );

  return {
    values: filters,
    fields: isInventoryReportKind(filters.kind) ? INVENTORY_REPORT_KIND_FIELDS[filters.kind] : null,
    query: toInventoryReportQuery(filters),
    setFilters: setFormFilters,
    pagination,
    onPaginationChange,
  };
}
