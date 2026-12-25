"use client";

import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { useTranslations } from "next-intl";
import { isOffsetPagination } from "@schoolhub/types";
import { EmptyState } from "@schoolhub/ui";
import { Wrench } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { hideableColumnIds, useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { usePageClamp } from "@/hooks/use-page-clamp";
import { FILTER_ALL } from "@/lib/constants";
import { toOrdering } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services, type AssetMaintenanceStatus, type AssetMaintenanceType } from "@/services";
import {
  ASSET_MAINTENANCE_RESOURCE,
  MAINTENANCE_DEFAULT_SORTING,
  MAINTENANCE_SORT_FIELD,
  MAINTENANCE_SORTABLE_IDS,
  MAINTENANCE_URL_FILTERS,
} from "@/services/modules/inventory/asset-maintenance/asset-maintenance-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { useMaintenanceColumns } from "./maintenance-columns";
import { MaintenanceFilters } from "./maintenance-filters";

/** The `/inventory/maintenance` list, server paginated, sorted and searched, its view state in
 * the URL. The API enforces who sees it. */
export function MaintenanceTable() {
  const t = useTranslations("inventory.maintenance");
  const columns = useMaintenanceColumns();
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
    filters: MAINTENANCE_URL_FILTERS,
    sortableIds: MAINTENANCE_SORTABLE_IDS,
    defaultSorting: MAINTENANCE_DEFAULT_SORTING,
    hideableIds,
    trimSearch: true,
  });

  const matching = {
    search: search || undefined,
    status: filters.status === FILTER_ALL ? undefined : (filters.status as AssetMaintenanceStatus),
    maintenanceType:
      filters.type === FILTER_ALL ? undefined : (filters.type as AssetMaintenanceType),
    assetId: filters.asset || undefined,
    campusId: filters.campus || undefined,
    supplierId: filters.supplier || undefined,
    nextDueBefore: filters.due_before || undefined,
  };
  const hasActiveFilter = Object.values(matching).some((value) => value !== undefined);
  const listQuery = {
    ...matching,
    page: pagination.pageIndex + 1,
    pageSize: pagination.pageSize,
    ordering: toOrdering(sorting, MAINTENANCE_SORT_FIELD),
  };
  const query = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, ASSET_MAINTENANCE_RESOURCE, listQuery),
    queryFn: () => Services.assetMaintenance.fetchMaintenancePage(listQuery),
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
  const table = useReactTable({
    data: rows,
    columns,
    pageCount,
    state: { pagination, sorting, columnVisibility },
    onPaginationChange,
    onSortingChange,
    onColumnVisibilityChange,
    manualPagination: true,
    manualSorting: true,
    getRowId: (record) => record.id,
    getCoreRowModel: getCoreRowModel(),
  });
  const filteredRow = rows.find((row) => row.asset_id === filters.asset);

  return (
    <PagedGridCard
      table={table}
      query={query}
      totalCount={totalCount}
      isStalePage={isStalePage}
      caption={t("list.caption")}
      loadErrorMessage={t("list.loadError")}
      filters={
        <MaintenanceFilters
          searchInput={searchInput}
          onSearchInputChange={setSearchInput}
          filters={filters}
          onChange={setFilters}
          assetLabel={filteredRow && `${filteredRow.asset_tag} ${filteredRow.asset_name}`}
        />
      }
      emptyState={
        <EmptyState
          icon={Wrench}
          title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
          description={t(hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription")}
        />
      }
    />
  );
}
