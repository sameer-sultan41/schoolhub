import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toStockAdjustmentQueryParams } from "./stock-adjustments-helper";
import type {
  StockAdjustmentInput,
  StockAdjustmentQuery,
  StockAdjustmentRecord,
} from "./stock-adjustments-type";

/** The stock adjustment API calls (`/stock-adjustments`), reached through
 * `Services.stockAdjustments.*`. */

const paths = endpoints.inventory.stockAdjustments;

export async function fetchAdjustmentPage(
  query: StockAdjustmentQuery = {},
): Promise<Page<StockAdjustmentRecord>> {
  return fetchPage<StockAdjustmentRecord>(apiClient, paths.list, {
    query: toStockAdjustmentQueryParams(query),
  });
}

/** Records a request: the balance changes only once someone else approves it. */
export async function createAdjustment(
  input: StockAdjustmentInput,
): Promise<StockAdjustmentRecord> {
  const { data } = await apiClient.post<StockAdjustmentRecord>(paths.list, input);
  return data;
}

export async function approveAdjustment(id: string): Promise<StockAdjustmentRecord> {
  const { data } = await apiClient.post<StockAdjustmentRecord>(paths.approve(id));
  return data;
}

export async function rejectAdjustment(id: string, note: string): Promise<StockAdjustmentRecord> {
  const { data } = await apiClient.post<StockAdjustmentRecord>(paths.reject(id), {
    decision_note: note,
  });
  return data;
}
