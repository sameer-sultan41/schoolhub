"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { STOCK_ITEMS_RESOURCE } from "@/services/modules/inventory/stock-items/stock-items-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** One stock item: the page and the dialogs over it share the entry. */
export function stockItemQuery(itemId: string) {
  return queryOptions({
    queryKey: queryKeys.detail(INVENTORY_QUERY_MODULE, STOCK_ITEMS_RESOURCE, itemId),
    queryFn: () => Services.stockItems.fetchStockItem(itemId),
  });
}

/** Reads the item again as a dialog opens: after a lost answer the balance on the page may not count
 * stock that has already moved. */
export function useBalanceCheck(itemId: string) {
  const query = useQuery({ ...stockItemQuery(itemId), staleTime: 0 });
  const isChecking = !query.isFetchedAfterMount;
  return { query, isChecking, isChecked: !isChecking && !query.isError };
}
