import type { QueryParams } from "@schoolhub/api-client";
import { copyMappedFields } from "@/lib/helpers";
import { LIBRARY_FINES_QUERY_FIELDS } from "./library-fines-constant";
import type { LibraryFinesQuery } from "./library-fines-type";

/** The list's query string: only the filters given are sent. */
export function toLibraryFinesQueryParams(query: LibraryFinesQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    LIBRARY_FINES_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}
