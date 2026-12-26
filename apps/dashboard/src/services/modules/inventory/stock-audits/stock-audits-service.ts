import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { fetchWholeList, type WholeList } from "@/services/shared/inventory";
import { toStockAuditQueryParams } from "./stock-audits-helper";
import type {
  InventoryStockAuditInput,
  InventoryStockAuditItemRecord,
  InventoryStockAuditQuery,
  InventoryStockAuditRecord,
  StockCountLine,
} from "./stock-audits-type";

/** The stock count API calls (`/inventory-stock-audits`), reached through `Services.inventoryStockAudits.*`. */

const paths = endpoints.inventory.stockAudits;

export async function fetchAuditPage(
  query: InventoryStockAuditQuery = {},
): Promise<Page<InventoryStockAuditRecord>> {
  return fetchPage<InventoryStockAuditRecord>(apiClient, paths.list, {
    query: toStockAuditQueryParams(query),
  });
}

export async function fetchAudit(id: string): Promise<InventoryStockAuditRecord> {
  const { data } = await apiClient.get<InventoryStockAuditRecord>(paths.detail(id));
  return data;
}

/** The whole count sheet in the API's default order, by item name: it takes no `name` ordering. */
export async function fetchAuditItems(
  id: string,
): Promise<WholeList<InventoryStockAuditItemRecord>> {
  return fetchWholeList<InventoryStockAuditItemRecord>(apiClient, paths.items(id), "");
}

export async function startAudit(
  input: InventoryStockAuditInput,
): Promise<InventoryStockAuditRecord> {
  const { data } = await apiClient.post<InventoryStockAuditRecord>(paths.list, input);
  return data;
}

/** Stores up to `COUNT_LINES_MAX` counts, all or none; answers with the count's progress. */
export async function saveCounts(
  id: string,
  lines: StockCountLine[],
): Promise<InventoryStockAuditRecord> {
  const { data } = await apiClient.patch<InventoryStockAuditRecord>(paths.items(id), {
    items: lines,
  });
  return data;
}

/** Ends the count and requests an adjustment for each difference. */
export async function closeAudit(id: string): Promise<InventoryStockAuditRecord> {
  const { data } = await apiClient.post<InventoryStockAuditRecord>(paths.close(id));
  return data;
}

export async function cancelAudit(id: string): Promise<InventoryStockAuditRecord> {
  const { data } = await apiClient.post<InventoryStockAuditRecord>(paths.cancel(id));
  return data;
}
