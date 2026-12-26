"use client";

import { useCallback, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { EmptyState } from "@schoolhub/ui";
import { isOffsetPagination } from "@schoolhub/types";
import { Truck } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hideableColumnIds, useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { usePageClamp } from "@/hooks/use-page-clamp";
import { FILTER_ALL } from "@/lib/constants";
import { toOrdering } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type SupplierRecord, type SupplierStatus, type SupplierTag } from "@/services";
import {
  SUPPLIERS_ACTIONS_COLUMN_ID,
  SUPPLIERS_DEFAULT_SORTING,
  SUPPLIERS_RESOURCE,
  SUPPLIERS_SORT_FIELD,
  SUPPLIERS_SORTABLE_IDS,
  SUPPLIERS_URL_FILTERS,
} from "@/services/modules/inventory/suppliers/suppliers-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { useSupplierColumns } from "./supplier-columns";
import { SupplierFilters } from "./supplier-filters";
import { SupplierFormDialog } from "./supplier-form-dialog";
import { SupplierStatusDialog } from "./supplier-status-dialog";

/**
 * The `/inventory/suppliers` list, server paginated, sorted and searched, with the edit and
 * status dialogs. The view state lives in the URL; each dialog is mounted only while open. The
 * row actions follow `inventory.supplier.update`; the API enforces.
 */
export function SuppliersTable() {
  const t = useTranslations("inventory.suppliers");

  const [editTarget, setEditTarget] = useState<SupplierRecord | null>(null);
  const [statusTarget, setStatusTarget] = useState<SupplierRecord | null>(null);

  const { data: currentUser } = useCurrentUser();
  const canUpdate = hasPermission(currentUser, "inventory.supplier.update");

  // Stable, so the columns' own `useMemo` skips a rebuild on a keystroke or a page change.
  const onEdit = useCallback((record: SupplierRecord) => {
    setEditTarget(record);
  }, []);
  const onToggleStatus = useCallback((record: SupplierRecord) => {
    setStatusTarget(record);
  }, []);
  const columns = useSupplierColumns({ onEdit, onToggleStatus });
  const hideableIds = useMemo(() => hideableColumnIds(columns), [columns]);

  const {
    filters,
    setFilters,
    searchInput,
    setSearchInput,
    search,
    sorting,
    onSortingChange,
    pagination,
    onPaginationChange,
    columnVisibility,
    onColumnVisibilityChange,
    setPageIndex,
  } = useDataGridUrlState({
    filters: SUPPLIERS_URL_FILTERS,
    sortableIds: SUPPLIERS_SORTABLE_IDS,
    defaultSorting: SUPPLIERS_DEFAULT_SORTING,
    hideableIds,
    trimSearch: true,
  });

  const hasActiveFilter =
    search !== "" || filters.status !== FILTER_ALL || filters.tag !== FILTER_ALL;
  const listQuery = {
    page: pagination.pageIndex + 1,
    pageSize: pagination.pageSize,
    search: search || undefined,
    ordering: toOrdering(sorting, SUPPLIERS_SORT_FIELD),
    status: filters.status === FILTER_ALL ? undefined : (filters.status as SupplierStatus),
    tag: filters.tag === FILTER_ALL ? undefined : (filters.tag as SupplierTag),
  };

  const query = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, SUPPLIERS_RESOURCE, listQuery),
    queryFn: () => Services.suppliers.fetchSupplierPage(listQuery),
    placeholderData: keepPreviousData,
  });

  const pageMeta = query.data?.pagination;
  const totalCount = pageMeta && isOffsetPagination(pageMeta) ? pageMeta.total_count : 0;
  const { pageCount, isStalePage } = usePageClamp({
    pageMeta,
    isPlaceholderData: query.isPlaceholderData,
    error: query.error,
    pageIndex: pagination.pageIndex,
    setPageIndex,
  });

  const rows = useMemo(() => query.data?.items ?? [], [query.data]);
  const visibility = useMemo(
    () => ({ ...columnVisibility, [SUPPLIERS_ACTIONS_COLUMN_ID]: canUpdate }),
    [columnVisibility, canUpdate],
  );

  const table = useReactTable({
    data: rows,
    columns,
    pageCount,
    state: { pagination, sorting, columnVisibility: visibility },
    onPaginationChange,
    onSortingChange,
    onColumnVisibilityChange,
    manualPagination: true,
    manualSorting: true,
    getRowId: (record) => record.id,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <>
      <PagedGridCard
        table={table}
        query={query}
        totalCount={totalCount}
        isStalePage={isStalePage}
        caption={t("list.caption")}
        loadErrorMessage={t("list.loadError")}
        filters={
          <SupplierFilters
            searchInput={searchInput}
            onSearchInputChange={setSearchInput}
            status={filters.status}
            onStatusChange={(value) => {
              setFilters({ status: value });
            }}
            tag={filters.tag}
            onTagChange={(value) => {
              setFilters({ tag: value });
            }}
          />
        }
        emptyState={
          <EmptyState
            icon={Truck}
            title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
            description={t(hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription")}
          />
        }
      />
      {editTarget && (
        <SupplierFormDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          // The live row, so a refetch reaches an untouched form.
          record={rows.find((row) => row.id === editTarget.id) ?? editTarget}
        />
      )}
      {statusTarget && (
        <SupplierStatusDialog
          open
          onOpenChange={(open) => {
            if (!open) setStatusTarget(null);
          }}
          record={statusTarget}
        />
      )}
    </>
  );
}
