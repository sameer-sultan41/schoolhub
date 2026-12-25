import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toLibraryCatalogueQueryParams } from "./library-catalogue-helper";
import type { LibraryCatalogueQuery, LibraryCatalogueRecord } from "./library-catalogue-type";

/** One page of `/library-catalogue`, page-numbered. */
export async function fetchLibraryCataloguePage(
  query: LibraryCatalogueQuery,
): Promise<Page<LibraryCatalogueRecord>> {
  return fetchPage<LibraryCatalogueRecord>(apiClient, endpoints.library.portalCatalogue.list, {
    query: toLibraryCatalogueQueryParams(query),
  });
}
