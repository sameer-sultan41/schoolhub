"use client";

import { useCallback } from "react";

import { FINE_REPORT_KEYS, LIBRARY_REPORT_KEYS } from "@/features/library/library-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { hasPermission } from "@/lib/permissions";
import type { LibraryReportFormValues, LibraryReportKind } from "@/services";
import {
  LIBRARY_REPORT_KIND_FIELDS,
  LIBRARY_REPORT_KINDS,
  LIBRARY_REPORT_NO_IDS,
  LIBRARY_REPORT_NO_SORTING,
  LIBRARY_REPORT_URL_FILTERS,
} from "@/services/modules/library/reports/reports-constant";
import {
  libraryReportKindResets,
  pickReportKind,
  toLibraryReportQuery,
} from "@/services/modules/library/reports/reports-helper";

/** The overdue report has its own keys; the other three share one pair. */
const keysOf = (kind: LibraryReportKind) =>
  kind === "overdue" ? FINE_REPORT_KEYS : LIBRARY_REPORT_KEYS;

/** The report screen's state, all of it in the URL: which report, its filters and its page. Only
 * the reports the viewer may read are offered; `kind` is undefined for a viewer who may read none. */
export function useLibraryReportForm() {
  const user = useCurrentUser();
  const currentUser = user.data;
  const { filters, setFilters, pagination, onPaginationChange, setPageIndex } = useDataGridUrlState(
    {
      filters: LIBRARY_REPORT_URL_FILTERS,
      sortableIds: LIBRARY_REPORT_NO_IDS,
      defaultSorting: LIBRARY_REPORT_NO_SORTING,
      hideableIds: LIBRARY_REPORT_NO_IDS,
      trimSearch: false,
    },
  );

  const kinds = LIBRARY_REPORT_KINDS.filter((item) =>
    hasPermission(currentUser, keysOf(item).view),
  );
  const kind = pickReportKind(filters.kind, kinds);

  const openKind = useCallback(
    (next: string) => {
      const known = LIBRARY_REPORT_KINDS.find((item) => item === next);
      if (known) setFilters({ ...libraryReportKindResets(known), kind: known });
    },
    [setFilters],
  );

  return {
    isUserLoaded: currentUser !== undefined,
    isUserError: user.isError,
    refetchUser: () => {
      void user.refetch();
    },
    kinds,
    kind,
    openKind,
    values: filters satisfies LibraryReportFormValues,
    setFilters,
    fields: kind && LIBRARY_REPORT_KIND_FIELDS[kind],
    /** `null` while the dates can't be sent. */
    query: kind ? toLibraryReportQuery(kind, filters) : null,
    /** The offered reports the viewer may also export. */
    exportKinds: kinds.filter((item) => hasPermission(currentUser, keysOf(item).export)),
    pagination,
    onPaginationChange,
    setPageIndex,
  };
}
