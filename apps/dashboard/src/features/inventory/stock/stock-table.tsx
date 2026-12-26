"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { Package } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { FILTER_ALL } from "@/lib/constants";
import { hasPermission } from "@/lib/permissions";
import {
  Services,
  type StockItemQuery,
  type StockItemRecord,
  type StockItemStatus,
} from "@/services";
import {
  BELOW_REORDER_ON,
  STOCK_ITEMS_ACTIONS_COLUMN_ID,
  STOCK_ITEMS_DEFAULT_SORTING,
  STOCK_ITEMS_RESOURCE,
  STOCK_ITEMS_SORT_FIELD,
  STOCK_ITEMS_SORTABLE_IDS,
  STOCK_ITEMS_URL_FILTERS,
} from "@/services/modules/inventory/stock-items/stock-items-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { useStockColumns } from "./stock-columns";
import { StockFilters, type StockFilterValues } from "./stock-filters";
import { StockItemFormDialog } from "./stock-item-form-dialog";

function toFilterQuery(filters: StockFilterValues) {
  return {
    status: filters.status === FILTER_ALL ? undefined : (filters.status as StockItemStatus),
    categoryId: filters.category || undefined,
    campusId: filters.campus || undefined,
    belowReorder: filters.below_reorder === BELOW_REORDER_ON || undefined,
  };
}

/** The `/inventory/stock` list, server paginated, sorted and searched, its view state in the URL.
 * Edit follows `inventory.stock-item.update`; the API enforces. */
export function StockTable() {
  const t = useTranslations("inventory.stock");
  const [editTarget, setEditTarget] = useState<StockItemRecord | null>(null);
  const { data: currentUser } = useCurrentUser();

  // Stable, so the columns' own `useMemo` skips a rebuild on a keystroke or a page change.
  const onEdit = useCallback((record: StockItemRecord) => {
    setEditTarget(record);
  }, []);
  const columns = useStockColumns({ onEdit });

  const list = usePagedList<StockItemRecord, keyof typeof STOCK_ITEMS_URL_FILTERS, StockItemQuery>({
    queryModule: INVENTORY_QUERY_MODULE,
    resource: STOCK_ITEMS_RESOURCE,
    columns,
    urlFilters: STOCK_ITEMS_URL_FILTERS,
    sortField: STOCK_ITEMS_SORT_FIELD,
    sortableIds: STOCK_ITEMS_SORTABLE_IDS,
    defaultSorting: STOCK_ITEMS_DEFAULT_SORTING,
    actionsColumnId: STOCK_ITEMS_ACTIONS_COLUMN_ID,
    showActions: hasPermission(currentUser, "inventory.stock-item.update"),
    toFilterQuery,
    fetchPage: (query) => Services.stockItems.fetchStockItemPage(query),
  });
  const hasActiveFilter =
    list.search !== "" ||
    Object.values(toFilterQuery(list.filters)).some((value) => value !== undefined);

  return (
    <>
      <PagedGridCard
        table={list.table}
        query={list.query}
        totalCount={list.totalCount}
        isStalePage={list.isStalePage}
        caption={t("list.caption")}
        loadErrorMessage={t("list.loadError")}
        filters={
          <StockFilters
            searchInput={list.searchInput}
            onSearchInputChange={list.setSearchInput}
            filters={list.filters}
            onChange={list.setFilters}
          />
        }
        emptyState={
          <EmptyState
            icon={Package}
            title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
            description={t(hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription")}
          />
        }
      />
      {editTarget && (
        <StockItemFormDialog
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          // The listed copy, so a refetch reaches the open form.
          record={list.query.data?.items.find((row) => row.id === editTarget.id) ?? editTarget}
        />
      )}
    </>
  );
}
