import { collectNumberedPages, fetchPage, MAX_PAGE_SIZE } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toLibraryQueryParams } from "@/services/shared/library";
import { CATEGORY_QUERY_FIELDS } from "./categories-constant";
import type {
  BookCategoryInput,
  BookCategoryQuery,
  BookCategoryRecord,
  BookCategoryUpdateInput,
} from "./categories-type";

/** The book category API calls (`/book-categories`), called as `Services.bookCategories.*`. */

export async function fetchCategoryPage(
  query: BookCategoryQuery,
): Promise<Page<BookCategoryRecord>> {
  return fetchPage<BookCategoryRecord>(apiClient, endpoints.library.categories.list, {
    query: toLibraryQueryParams(query, CATEGORY_QUERY_FIELDS),
  });
}

/** Every category, all pages: the pickers and the paths need each one's parents. */
export async function fetchAllCategories(): Promise<BookCategoryRecord[]> {
  return collectNumberedPages<BookCategoryRecord>(apiClient, endpoints.library.categories.list, {
    query: toLibraryQueryParams<BookCategoryQuery>(
      { ordering: "name", pageSize: MAX_PAGE_SIZE },
      CATEGORY_QUERY_FIELDS,
    ),
  });
}

export async function createCategory(input: BookCategoryInput): Promise<BookCategoryRecord> {
  const { data } = await apiClient.post<BookCategoryRecord>(
    endpoints.library.categories.list,
    input,
  );
  return data;
}

export async function updateCategory(
  id: string,
  input: BookCategoryUpdateInput,
): Promise<BookCategoryRecord> {
  const { data } = await apiClient.patch<BookCategoryRecord>(
    endpoints.library.categories.detail(id),
    input,
  );
  return data;
}

/** Deletes a category. One with subcategories, titles or an open stock audit is a 409. */
export async function deleteCategory(id: string): Promise<void> {
  await apiClient.delete(endpoints.library.categories.detail(id));
}
