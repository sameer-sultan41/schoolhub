import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toStockCatalogQueryParams, toStockRequestQueryParams } from "./stock-requests-helper";
import type {
  StockCatalogCampusRecord,
  StockCatalogQuery,
  StockCatalogRecord,
  StockRequestInput,
  StockRequestIssueInput,
  StockRequestQuery,
  StockRequestRecord,
} from "./stock-requests-type";

/** The stock request API calls (`/stock-requests`, `/stock-catalog`), reached through
 * `Services.stockRequests.*`. */

const paths = endpoints.inventory.stockRequests;

export async function fetchRequestPage(
  query: StockRequestQuery = {},
): Promise<Page<StockRequestRecord>> {
  return fetchPage<StockRequestRecord>(apiClient, paths.list, {
    query: toStockRequestQueryParams(query),
  });
}

export async function fetchRequest(id: string): Promise<StockRequestRecord> {
  const { data } = await apiClient.get<StockRequestRecord>(paths.detail(id));
  return data;
}

/** The items that can be asked for, by name and unit. */
export async function fetchCatalogPage(
  query: StockCatalogQuery = {},
): Promise<Page<StockCatalogRecord>> {
  return fetchPage<StockCatalogRecord>(apiClient, paths.catalog, {
    query: toStockCatalogQueryParams(query),
  });
}

/** The active campuses the caller can ask at. `/campuses` lists none for a teacher. */
export async function fetchCatalogCampuses(): Promise<StockCatalogCampusRecord[]> {
  const { data } = await apiClient.get<StockCatalogCampusRecord[]>(paths.catalogCampuses);
  return data;
}

/** The staff record the caller asks under, from their latest request; `null` before their first. */
export async function fetchOwnRequesterId(): Promise<string | null> {
  const { items } = await fetchRequestPage({ page: 1, pageSize: 1, mine: true });
  return items[0]?.requested_by_staff_id ?? null;
}

export async function createRequest(input: StockRequestInput): Promise<StockRequestRecord> {
  const { data } = await apiClient.post<StockRequestRecord>(paths.list, input);
  return data;
}

export async function approveRequest(id: string): Promise<StockRequestRecord> {
  const { data } = await apiClient.post<StockRequestRecord>(paths.approve(id));
  return data;
}

export async function rejectRequest(id: string, note: string): Promise<StockRequestRecord> {
  const { data } = await apiClient.post<StockRequestRecord>(paths.reject(id), {
    decision_note: note,
  });
  return data;
}

export async function cancelRequest(id: string): Promise<StockRequestRecord> {
  const { data } = await apiClient.post<StockRequestRecord>(paths.cancel(id));
  return data;
}

/** Hands over part or all of a request. The key makes a retry replay the first answer. */
export async function issueRequest(
  id: string,
  input: StockRequestIssueInput,
  idempotencyKey: string,
): Promise<StockRequestRecord> {
  const { data } = await apiClient.post<StockRequestRecord>(paths.issue(id), input, {
    idempotencyKey,
  });
  return data;
}
