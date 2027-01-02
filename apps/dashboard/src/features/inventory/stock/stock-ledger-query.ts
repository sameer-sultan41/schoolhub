import { queryOptions } from "@tanstack/react-query";

import { DEFAULT_LIST_PAGE_SIZE } from "@/lib/constants";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { STOCK_MOVEMENTS_RESOURCE } from "@/services/modules/inventory/stock-movements/stock-movements-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** One page of an item's movements, newest first: the ledger and the item's actions share it. */
export function stockLedgerQuery(itemId: string, page: number) {
  const params = { page, pageSize: DEFAULT_LIST_PAGE_SIZE, stockItemId: itemId };
  return queryOptions({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, STOCK_MOVEMENTS_RESOURCE, params),
    queryFn: () => Services.stockMovements.fetchStockMovementPage(params),
  });
}
