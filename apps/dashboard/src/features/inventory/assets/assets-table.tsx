"use client";

import { useCallback, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { EmptyState } from "@schoolhub/ui";
import { isOffsetPagination } from "@schoolhub/types";
import { Boxes } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hideableColumnIds, useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { usePageClamp } from "@/hooks/use-page-clamp";
import { FILTER_ALL } from "@/lib/constants";
import { toOrdering } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type AssetRecord, type AssetStatus } from "@/services";
import {
  ASSETS_ACTIONS_COLUMN_ID,
  ASSETS_DEFAULT_SORTING,
  ASSETS_RESOURCE,
  ASSETS_SELECT_COLUMN_ID,
  ASSETS_SORT_FIELD,
  ASSETS_SORTABLE_IDS,
  ASSETS_URL_FILTERS,
  NEEDS_DETAILS_ON,
} from "@/services/modules/inventory/assets/assets-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { AssetFilters } from "./asset-filters";
import { AssetFormDialog } from "./asset-form-dialog";
import { AssetSelectionBar } from "./asset-selection-bar";
import { AssignAssetsDialog } from "./assign-assets-dialog";
import { useAssetColumns } from "./asset-columns";
import { useAssetLookups } from "./use-asset-lookups";
import { useAssetSelection } from "./use-asset-selection";

/**
 * The `/inventory/assets` register, server paginated, sorted and searched, its view state in the
 * URL. Ticked rows drive the bulk assignment and the label sheet; each action shows only to its
 * key. The API enforces.
 */
export function AssetsTable() {
  const t = useTranslations("inventory.assets");
  const [editTarget, setEditTarget] = useState<AssetRecord | null>(null);
  const [assignTarget, setAssignTarget] = useState<AssetRecord | null>(null);
  const [isBulkAssigning, setIsBulkAssigning] = useState(false);

  const { data: currentUser } = useCurrentUser();
  const canUpdate = hasPermission(currentUser, "inventory.asset.update");
  const canAssign = hasPermission(currentUser, "inventory.asset.assign");
  const { categories, campuses } = useAssetLookups();

  // Stable, so the columns' own `useMemo` skips a rebuild on a keystroke or a page change.
  const onEdit = useCallback((record: AssetRecord) => {
    setEditTarget(record);
  }, []);
  const onAssign = useCallback((record: AssetRecord) => {
    setAssignTarget(record);
  }, []);
  const columns = useAssetColumns({
    canUpdate,
    canAssign,
    categoryName: categories.nameOf,
    campusName: campuses.nameOf,
    onEdit,
    onAssign,
  });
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
    filters: ASSETS_URL_FILTERS,
    sortableIds: ASSETS_SORTABLE_IDS,
    defaultSorting: ASSETS_DEFAULT_SORTING,
    hideableIds,
    trimSearch: true,
  });

  const matching = {
    search: search || undefined,
    status: filters.status === FILTER_ALL ? undefined : (filters.status as AssetStatus),
    categoryId: filters.category || undefined,
    campusId: filters.campus || undefined,
    supplierId: filters.supplier || undefined,
    holderStaffId: filters.staff || undefined,
    roomId: filters.room || undefined,
    needsDetails: filters.needs_details === NEEDS_DETAILS_ON || undefined,
  };
  const hasActiveFilter = Object.values(matching).some((value) => value !== undefined);
  const listQuery = {
    ...matching,
    page: pagination.pageIndex + 1,
    pageSize: pagination.pageSize,
    ordering: toOrdering(sorting, ASSETS_SORT_FIELD),
  };

  const query = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, ASSETS_RESOURCE, listQuery),
    queryFn: () => Services.assets.fetchAssetPage(listQuery),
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
  const { selected, rowSelection, onRowSelectionChange, clear } = useAssetSelection(
    JSON.stringify(matching),
    rows,
  );
  const visibility = useMemo(
    () => ({
      ...columnVisibility,
      [ASSETS_SELECT_COLUMN_ID]: canAssign || canUpdate,
      [ASSETS_ACTIONS_COLUMN_ID]: canAssign || canUpdate,
    }),
    [columnVisibility, canAssign, canUpdate],
  );

  const table = useReactTable({
    data: rows,
    columns,
    pageCount,
    state: { pagination, sorting, columnVisibility: visibility, rowSelection },
    onPaginationChange,
    onSortingChange,
    onColumnVisibilityChange,
    onRowSelectionChange,
    manualPagination: true,
    manualSorting: true,
    getRowId: (record) => record.id,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <>
      <AssetSelectionBar
        selected={selected}
        canAssign={canAssign}
        canPrint={canUpdate}
        onAssign={() => {
          setIsBulkAssigning(true);
        }}
        onClear={clear}
      />
      <PagedGridCard
        table={table}
        query={query}
        totalCount={totalCount}
        isStalePage={isStalePage}
        caption={t("list.caption")}
        loadErrorMessage={t("list.loadError")}
        filters={
          <AssetFilters
            searchInput={searchInput}
            onSearchInputChange={setSearchInput}
            filters={filters}
            onChange={setFilters}
            staffName={
              rows.find((row) => row.holder_staff_id === filters.staff)?.holder_name ?? undefined
            }
          />
        }
        emptyState={
          <EmptyState
            icon={Boxes}
            title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
            description={t(hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription")}
          />
        }
      />
      {editTarget && (
        <AssetFormDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          // The listed copy, so a refetch reaches the open form.
          record={rows.find((row) => row.id === editTarget.id) ?? editTarget}
        />
      )}
      {assignTarget && (
        <AssignAssetsDialog
          assets={[assignTarget]}
          onOpenChange={(open) => {
            if (!open) setAssignTarget(null);
          }}
        />
      )}
      {isBulkAssigning && (
        <AssignAssetsDialog
          assets={selected}
          isBulk
          onOpenChange={setIsBulkAssigning}
          onAssigned={clear}
        />
      )}
    </>
  );
}
