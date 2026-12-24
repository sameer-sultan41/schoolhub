import { MAX_PAGE_SIZE, type QueryParams } from "@schoolhub/api-client";

/**
 * What the admissions domains share. Each keeps its own five files (ADR-0019) and builds on
 * these: one query-key module, so any admissions write refreshes every admissions read (a
 * decision changes a campaign's seat fill), and one list-query shape.
 */

export const ADMISSIONS_QUERY_MODULE = "admissions";

/** One page that holds everything an application's own lists (documents, interviews,
 * decisions) can contain: the API's largest page size. */
export const ADMISSIONS_CHILD_PAGE_SIZE = MAX_PAGE_SIZE;

/** The list parameters every admissions list takes (`PageNumberPagination`, `?search=`). */
export interface AdmissionsListQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  ordering?: string;
}

/** The list's query string: only the parameters given are sent; `extra` adds a domain's own
 * filters (snake_case, as the API names them), dropping the blank ones. */
export function toAdmissionsQueryParams(
  query: AdmissionsListQuery,
  extra: QueryParams = {},
): QueryParams {
  const params: QueryParams = {};
  if (query.page !== undefined) params.page = query.page;
  if (query.pageSize !== undefined) params.page_size = query.pageSize;
  if (query.search) params.search = query.search;
  if (query.ordering) params.ordering = query.ordering;
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined && value !== "") params[key] = value;
  }
  return params;
}

/** The `meta` key an enquiry or lead create names an open duplicate under. */
export const DUPLICATE_OF_META_KEY = "duplicate_of";

/** A create's result: the new record, and the id of the oldest open record with the same phone
 * or email, among the rows the caller may read (`null` when there is none). Flagged, never
 * merged on its own. */
export interface CreatedWithDuplicate<T> {
  record: T;
  duplicateOf: string | null;
}

/** The duplicate id a create response's `meta` carries, if it carries one. */
export function readDuplicateOf(meta: Record<string, unknown> | undefined): string | null {
  const value = meta?.[DUPLICATE_OF_META_KEY];
  return typeof value === "string" && value !== "" ? value : null;
}
