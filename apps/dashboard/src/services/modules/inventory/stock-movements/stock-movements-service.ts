import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toStockMovementQueryParams } from "./stock-movements-helper";
import type {
  StockMovementInput,
  StockMovementQuery,
  StockMovementRecord,
  StockTransferInput,
  StockTransferResult,
} from "./stock-movements-type";

/** The stock ledger API calls (`/stock-movements`), reached through `Services.stockMovements.*`.
 * A write needs an `Idempotency-Key`: a retry with the same key does not move the stock twice. */

const paths = endpoints.inventory.stockMovements;

/** The movements, newest first (the API's own default order). */
export async function fetchStockMovementPage(
  query: StockMovementQuery = {},
): Promise<Page<StockMovementRecord>> {
  return fetchPage<StockMovementRecord>(apiClient, paths.list, {
    query: toStockMovementQueryParams(query),
  });
}

/** Issues stock, or takes it back. */
export async function recordStockMovement(
  input: StockMovementInput,
  idempotencyKey: string,
): Promise<StockMovementRecord> {
  const { data } = await apiClient.post<StockMovementRecord>(paths.list, input, {
    idempotencyKey,
  });
  return data;
}

/** Moves stock to the same item on another campus. */
export async function transferStock(
  input: StockTransferInput,
  idempotencyKey: string,
): Promise<StockTransferResult> {
  const { data } = await apiClient.post<StockTransferResult>(paths.transfer, input, {
    idempotencyKey,
  });
  return data;
}
