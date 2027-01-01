import { fetchPage, MAX_PAGE_SIZE, type ApiClient, type QueryParams } from "@schoolhub/api-client";
import { isOffsetPagination } from "@schoolhub/types";

import type { JobAccepted } from "@/services/modules/jobs/jobs-service";

/**
 * What the inventory domains share. Each keeps its own five files (ADR-0019) and builds on
 * these: one query-key module, so any inventory write refreshes every inventory read, one
 * list-query shape, and the read of a whole list.
 */

export const INVENTORY_QUERY_MODULE = "inventory";

/** `spreadsheet_imports.py`'s limit, on every inventory import. */
export const INVENTORY_IMPORT_MAX_ROWS = 1000;

/** The list parameters every inventory list takes (`PageNumberPagination`, `?search=`). */
export interface InventoryListQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  ordering?: string;
}

/** The list's query string, blank and missing parameters left out; `filters` adds a domain's own. */
export function toInventoryQueryParams(
  query: InventoryListQuery,
  filters: QueryParams = {},
): QueryParams {
  const params: QueryParams = {
    page: query.page,
    page_size: query.pageSize,
    search: query.search,
    ordering: query.ordering,
    ...filters,
  };
  return Object.fromEntries(
    Object.entries(params).filter(([, value]) => value !== undefined && value !== ""),
  );
}

/** The most pages a whole-list read follows: 2,000 rows at the API's largest page size. */
export const WHOLE_LIST_MAX_PAGES = 20;

/** A list read page by page. `isTruncated` means the page cap was reached and rows are missing,
 * which the screen has to say. */
export interface WholeList<T> {
  items: T[];
  isTruncated: boolean;
}

/** Every page of a page-numbered list, up to `WHOLE_LIST_MAX_PAGES`. Unlike
 * `collectNumberedPages`, it reports when the cap cut the list short. `filters` narrow the list. */
export async function fetchWholeList<T>(
  client: ApiClient,
  path: string,
  ordering: string,
  filters: QueryParams = {},
): Promise<WholeList<T>> {
  const items: T[] = [];
  for (let page = 1; page <= WHOLE_LIST_MAX_PAGES; page += 1) {
    const result = await fetchPage<T>(client, path, {
      query: toInventoryQueryParams({ page, pageSize: MAX_PAGE_SIZE, ordering }, filters),
    });
    items.push(...result.items);
    const { pagination } = result;
    if (!pagination || !isOffsetPagination(pagination) || page >= pagination.total_pages) {
      return { items, isTruncated: false };
    }
  }
  return { items, isTruncated: true };
}

/** The fields of `next` that differ from `current`, for a PATCH body. Lists and nested objects
 * go whole when any part of them differs. */
export function changedFields<T extends object>(next: T, current: T): Partial<T> {
  const before = current as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(next).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key]),
    ),
  ) as Partial<T>;
}

/** Uploads a spreadsheet to one of the `:import` endpoints, which reads it in a job. */
export async function startSpreadsheetImport(
  client: ApiClient,
  path: string,
  file: File,
): Promise<{ jobId: string }> {
  const body = new FormData();
  body.append("file", file);
  const { data } = await client.post<JobAccepted>(path, body);
  return { jobId: data.job_id };
}
