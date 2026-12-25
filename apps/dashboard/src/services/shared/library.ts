import type { ApiSchemas, QueryParams } from "@schoolhub/api-client";
import { copyMappedFields } from "@/lib/helpers";

/**
 * What the library domains share. Each keeps its own five files and builds on these:
 * one query-key module, so any library write refreshes every library read (a new copy changes its
 * title's counts), and one list-query shape.
 */

export const LIBRARY_QUERY_MODULE = "library";

/** The list parameters every library list takes. A type, not an interface, so a page query can
 * be a query key's params. */
export type LibraryListQuery = {
  page?: number;
  pageSize?: number;
  search?: string;
  ordering?: string;
};

const LIST_QUERY_FIELDS: ReadonlyArray<readonly [keyof LibraryListQuery, string]> = [
  ["page", "page"],
  ["pageSize", "page_size"],
  ["search", "search"],
  ["ordering", "ordering"],
];

const isGiven = (value: unknown) => value !== undefined && value !== "";

/** A list's query string: the shared parameters plus the domain's own `filters`, blanks left out. */
export function toLibraryQueryParams<T extends LibraryListQuery>(
  query: T,
  filters: ReadonlyArray<readonly [keyof T, string]>,
): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields<LibraryListQuery>(query, LIST_QUERY_FIELDS, isGiven, params);
  copyMappedFields(query, filters, isGiven, params);
  return params as QueryParams;
}

/** The formats a catalogue or report export is written in: never PDF. */
export type LibraryExportFormat = ApiSchemas["CatalogueExportFormatEnum"];
export const LIBRARY_EXPORT_FORMATS: readonly LibraryExportFormat[] = ["csv", "xlsx"];
