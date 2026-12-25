import type { QueryParams } from "@schoolhub/api-client";
import { copyMappedFields } from "@/lib/helpers";
import { BOOK_ISSUES_QUERY_FIELDS } from "./book-issues-constant";
import type { BookIssuesQuery } from "./book-issues-type";

/** The list's query string: only the filters given are sent. */
export function toBookIssuesQueryParams(query: BookIssuesQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    BOOK_ISSUES_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}
