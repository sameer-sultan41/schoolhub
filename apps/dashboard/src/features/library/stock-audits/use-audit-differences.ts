"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { usePageClamp } from "@/hooks/use-page-clamp";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  STOCK_AUDIT_DIFFERENCES_RESOURCE,
  STOCK_AUDIT_NO_IDS,
  STOCK_AUDIT_NO_SORTING,
  STOCK_AUDIT_URL_FILTERS,
} from "@/services/modules/library/stock-audits/stock-audits-constant";
import { parseDifferenceKind } from "@/services/modules/library/stock-audits/stock-audits-helper";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";

/** An audit's missing, unexpected and on-loan copies: the list and page shown are in the URL, and
 * each answer carries the size of all three. */
export function useAuditDifferences(auditId: string) {
  const { filters, setFilters, pagination, setPageIndex } = useDataGridUrlState({
    filters: STOCK_AUDIT_URL_FILTERS,
    sortableIds: STOCK_AUDIT_NO_IDS,
    defaultSorting: STOCK_AUDIT_NO_SORTING,
    hideableIds: STOCK_AUDIT_NO_IDS,
    trimSearch: true,
  });
  const kind = parseDifferenceKind(filters.list);
  const pageQuery = { kind, page: pagination.pageIndex + 1, pageSize: pagination.pageSize };

  const query = useQuery({
    queryKey: queryKeys.list(LIBRARY_QUERY_MODULE, STOCK_AUDIT_DIFFERENCES_RESOURCE, {
      auditId,
      ...pageQuery,
    }),
    queryFn: () => Services.stockAudits.fetchDifferences(auditId, pageQuery),
    placeholderData: keepPreviousData,
    // Another librarian may be scanning the same shelves.
    staleTime: 0,
  });
  const { pageCount, isStalePage } = usePageClamp({
    pageMeta: query.data?.pagination,
    isPlaceholderData: query.isPlaceholderData,
    error: query.error,
    pageIndex: pagination.pageIndex,
    setPageIndex,
  });

  return {
    query,
    kind,
    setKind: (list: string) => {
      setFilters({ list });
    },
    /** The rows of the list picked, or `null` until they arrive: never another list's. */
    copies: query.data?.kind === kind ? query.data.items : null,
    counts: query.data?.counts ?? null,
    pageIndex: pagination.pageIndex,
    setPageIndex,
    pageCount,
    isStalePage,
  };
}

export type AuditDifferences = ReturnType<typeof useAuditDifferences>;
