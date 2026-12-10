import type { QueryParams } from "@schoolhub/api-client";

/**
 * What the admissions domains share. Each keeps its own five files (ADR-0019) and builds on
 * these: one query-key module, so any admissions write refreshes every admissions read (a
 * decision changes a campaign's seat fill), and one list-query shape.
 */

export const ADMISSIONS_QUERY_MODULE = "admissions";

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
