import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { fetchWholeList, type WholeList } from "@/services/shared/inventory";
import { toStockAuditQueryParams } from "./stock-audits-helper";
import type {
  StockAuditInput,
  StockAuditItemRecord,
  StockAuditQuery,
  StockAuditRecord,
  StockCountLine,
} from "./stock-audits-type";

/** The stock count API calls (`/stock-audits`), reached through `Services.stockAudits.*`. */

const paths = endpoints.inventory.stockAudits;

export async function fetchAuditPage(query: StockAuditQuery = {}): Promise<Page<StockAuditRecord>> {
  return fetchPage<StockAuditRecord>(apiClient, paths.list, {
    query: toStockAuditQueryParams(query),
  });
}

export async function fetchAudit(id: string): Promise<StockAuditRecord> {
  const { data } = await apiClient.get<StockAuditRecord>(paths.detail(id));
  return data;
}

/** The whole count sheet in the API's default order, by item name: it takes no `name` ordering. */
export async function fetchAuditItems(id: string): Promise<WholeList<StockAuditItemRecord>> {
  return fetchWholeList<StockAuditItemRecord>(apiClient, paths.items(id), "");
}

export async function startAudit(input: StockAuditInput): Promise<StockAuditRecord> {
  const { data } = await apiClient.post<StockAuditRecord>(paths.list, input);
  return data;
}

/** Stores up to `COUNT_LINES_MAX` counts, all or none; answers with the count's progress. */
export async function saveCounts(id: string, lines: StockCountLine[]): Promise<StockAuditRecord> {
  const { data } = await apiClient.patch<StockAuditRecord>(paths.items(id), { items: lines });
  return data;
}

/** Ends the count and requests an adjustment for each difference. */
export async function closeAudit(id: string): Promise<StockAuditRecord> {
  const { data } = await apiClient.post<StockAuditRecord>(paths.close(id));
  return data;
}

export async function cancelAudit(id: string): Promise<StockAuditRecord> {
  const { data } = await apiClient.post<StockAuditRecord>(paths.cancel(id));
  return data;
}
