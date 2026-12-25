import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toLibraryFinesQueryParams } from "./library-fines-helper";
import type { LibraryFineRecord, LibraryFinesQuery } from "./library-fines-type";

/** One page of `/library-fines`, page-numbered. */
export async function fetchLibraryFinePage(
  query: LibraryFinesQuery,
): Promise<Page<LibraryFineRecord>> {
  return fetchPage<LibraryFineRecord>(apiClient, endpoints.library.fines.list, {
    query: toLibraryFinesQueryParams(query),
  });
}
