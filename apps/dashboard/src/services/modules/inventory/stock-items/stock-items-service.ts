import { fetchPage, MAX_PAGE_SIZE } from "@schoolhub/api-client";
import { isOffsetPagination, type Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { startSpreadsheetImport, toInventoryQueryParams } from "@/services/shared/inventory";
import { ORDERABLE_STOCK_PAGE_SIZE } from "./stock-items-constant";
import { isTransferTarget, toStockItemQueryParams } from "./stock-items-helper";
import type {
  StockItemInput,
  StockItemQuery,
  StockItemRecord,
  StockItemStatus,
  StockItemUpdateInput,
  StockPurchaseQuery,
  StockPurchaseRecord,
  StockTransferTargets,
} from "./stock-items-type";

/** The stock items API calls (`/stock-items`), reached through `Services.stockItems.*`. There is no
 * delete: an item is made inactive. */

const paths = endpoints.inventory.stockItems;

export async function fetchStockItemPage(
  query: StockItemQuery = {},
): Promise<Page<StockItemRecord>> {
  return fetchPage<StockItemRecord>(apiClient, paths.list, {
    query: toStockItemQueryParams(query),
  });
}

export async function fetchStockItem(id: string): Promise<StockItemRecord> {
  const { data } = await apiClient.get<StockItemRecord>(paths.detail(id));
  return data;
}

export async function createStockItem(input: StockItemInput): Promise<StockItemRecord> {
  const { data } = await apiClient.post<StockItemRecord>(paths.list, input);
  return data;
}

export async function updateStockItem(
  id: string,
  input: StockItemUpdateInput,
): Promise<StockItemRecord> {
  const { data } = await apiClient.patch<StockItemRecord>(paths.detail(id), input);
  return data;
}

export async function setStockItemStatus(
  id: string,
  status: StockItemStatus,
): Promise<StockItemRecord> {
  const { data } = await apiClient.patch<StockItemRecord>(paths.detail(id), { status });
  return data;
}

/** Allowed only until the item's stock moves for any other reason. */
export async function correctOpeningCost(id: string, unitCost: string): Promise<StockItemRecord> {
  const { data } = await apiClient.post<StockItemRecord>(paths.correctOpeningCost(id), {
    unit_cost: unitCost,
  });
  return data;
}

export async function triggerStockItemImport(file: File): Promise<{ jobId: string }> {
  return startSpreadsheetImport(apiClient, paths.import, file);
}

/** What was received of the item, from whom and at which price, newest first. */
export async function fetchStockPurchasePage(
  id: string,
  query: StockPurchaseQuery = {},
): Promise<Page<StockPurchaseRecord>> {
  return fetchPage<StockPurchaseRecord>(apiClient, paths.purchaseHistory(id), {
    query: toInventoryQueryParams(query),
  });
}

/** The active stock items of one campus that match `search`, which its orders can name. */
export async function fetchOrderableStockItems(
  campusId: string,
  search: string,
): Promise<Page<StockItemRecord>> {
  return fetchStockItemPage({
    page: 1,
    pageSize: ORDERABLE_STOCK_PAGE_SIZE,
    search,
    campusId,
    status: "active",
    ordering: "name",
  });
}

/** The items `item`'s stock can be transferred to. The API has no filter for an exact SKU, so
 * this narrows its search, which also matches a part of a name or a longer SKU. */
export async function fetchTransferTargets(item: StockItemRecord): Promise<StockTransferTargets> {
  const { items, pagination } = await fetchStockItemPage({
    page: 1,
    pageSize: MAX_PAGE_SIZE,
    search: item.sku,
    status: "active",
    // Items without a SKU, matched by name alone, come last.
    ordering: "-sku",
  });
  return {
    items: items.filter((candidate) => isTransferTarget(candidate, item)),
    isTruncated:
      pagination !== undefined && isOffsetPagination(pagination) && pagination.total_pages > 1,
  };
}
