import type { LibraryCatalogueQuery } from "./library-catalogue-type";

/** The library catalogue module's constants. */

/** The query-key module every library catalogue read lives under; a write invalidates it. */
export const LIBRARY_CATALOGUE_QUERY_MODULE = "library-catalogue";
export const LIBRARY_CATALOGUE_LIST_RESOURCE = "list";
/** The longest `search` the API accepts (`library.models.BookTitle.title`). */
export const LIBRARY_CATALOGUE_SEARCH_MAX = 255;

/** camelCase `LibraryCatalogueQuery` key -> the `/library-catalogue` query param. */
export const LIBRARY_CATALOGUE_QUERY_FIELDS: ReadonlyArray<
  readonly [keyof LibraryCatalogueQuery, string]
> = [
  ["search", "search"],
  ["page", "page"],
  ["pageSize", "page_size"],
];
