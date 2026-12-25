import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toLibraryQueryParams } from "@/services/shared/library";
import { TITLE_QUERY_FIELDS } from "./titles-constant";
import type {
  BookTitleInput,
  BookTitleQuery,
  BookTitleRecord,
  BookTitleUpdateInput,
} from "./titles-type";

/** The catalogue title API calls (`/book-titles`), reached through `Services.bookTitles.*`. */

export async function fetchTitlePage(query: BookTitleQuery): Promise<Page<BookTitleRecord>> {
  return fetchPage<BookTitleRecord>(apiClient, endpoints.library.titles.list, {
    query: toLibraryQueryParams(query, TITLE_QUERY_FIELDS),
  });
}

export async function fetchTitle(id: string): Promise<BookTitleRecord> {
  const { data } = await apiClient.get<BookTitleRecord>(endpoints.library.titles.detail(id));
  return data;
}

export async function createTitle(input: BookTitleInput): Promise<BookTitleRecord> {
  const { data } = await apiClient.post<BookTitleRecord>(endpoints.library.titles.list, input);
  return data;
}

export async function updateTitle(
  id: string,
  input: BookTitleUpdateInput,
): Promise<BookTitleRecord> {
  const { data } = await apiClient.patch<BookTitleRecord>(
    endpoints.library.titles.detail(id),
    input,
  );
  return data;
}

/** Deletes a title. One with any copy, a withdrawn one included, is a 409. */
export async function deleteTitle(id: string): Promise<void> {
  await apiClient.delete(endpoints.library.titles.detail(id));
}
