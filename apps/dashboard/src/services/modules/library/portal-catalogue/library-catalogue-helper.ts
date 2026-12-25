import type { QueryParams } from "@schoolhub/api-client";
import { copyMappedFields } from "@/lib/helpers";
import { LIBRARY_CATALOGUE_QUERY_FIELDS } from "./library-catalogue-constant";
import type { LibraryCatalogueQuery } from "./library-catalogue-type";

/** The list's query string: only the filters given are sent. */
export function toLibraryCatalogueQueryParams(query: LibraryCatalogueQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    LIBRARY_CATALOGUE_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}
