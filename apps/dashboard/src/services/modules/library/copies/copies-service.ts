import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toLibraryQueryParams } from "@/services/shared/library";
import { COPY_QUERY_FIELDS } from "./copies-constant";
import type {
  BookCopyInput,
  BookCopyQuery,
  BookCopyRecord,
  BookCopyUpdateInput,
} from "./copies-type";

/** The book copy API calls (`/book-copies`), reached through `Services.bookCopies.*`. A copy is
 * never deleted; one that leaves the library is `withdrawn`. */

export async function fetchCopyPage(query: BookCopyQuery): Promise<Page<BookCopyRecord>> {
  return fetchPage<BookCopyRecord>(apiClient, endpoints.library.copies.list, {
    query: toLibraryQueryParams(query, COPY_QUERY_FIELDS),
  });
}

/** The copy a scanned accession number or barcode names, or `null`. Never pass a blank: the API
 * ignores an empty `code` and would answer with the first copy of all. */
export async function findCopyByCode(code: string): Promise<BookCopyRecord | null> {
  const { items } = await fetchCopyPage({ code, pageSize: 1 });
  return items[0] ?? null;
}

export async function createCopy(input: BookCopyInput): Promise<BookCopyRecord> {
  const { data } = await apiClient.post<BookCopyRecord>(endpoints.library.copies.list, input);
  return data;
}

export async function updateCopy(id: string, input: BookCopyUpdateInput): Promise<BookCopyRecord> {
  const { data } = await apiClient.patch<BookCopyRecord>(
    endpoints.library.copies.detail(id),
    input,
  );
  return data;
}
