import { isCursorPagination, isOffsetPagination, type Page } from "@schoolhub/types";

// A child's own lists are small; the cap is a guard against a server that never ends.
export const MAX_PAGES = 20;

function tooManyPages(): Error {
  return new Error(`The list has more than ${String(MAX_PAGES)} pages; not all rows were read.`);
}

/** Every row of a cursor-paged list: a parent sees a child's whole month, term or year, not
 * the first page of it. A list still going after `MAX_PAGES` throws, so the page shows its
 * load error rather than silently cutting rows off. */
export async function fetchAllPages<T>(
  fetchPage: (cursor: string | undefined) => Promise<Page<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await fetchPage(cursor);
    rows.push(...result.items);
    const next =
      result.pagination && isCursorPagination(result.pagination)
        ? result.pagination.next_cursor
        : null;
    if (!next) return rows;
    cursor = next;
  }
  throw tooManyPages();
}

/** The same for a page-numbered list, read until the last page the server reports.
 * Throws at the cap, unlike `collectNumberedPages`: a family must not take a cut list as whole. */
export async function fetchAllNumberedPages<T>(
  fetchPage: (page: number) => Promise<Page<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { items, pagination } = await fetchPage(page);
    rows.push(...items);
    if (!pagination || !isOffsetPagination(pagination) || page >= pagination.total_pages) {
      return rows;
    }
  }
  throw tooManyPages();
}
