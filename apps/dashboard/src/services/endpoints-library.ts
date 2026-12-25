/**
 * The library's staff paths (each resource's `urls.py` under `apps/api/apps/library/`), read
 * through `endpoints.library`; kept in their own file so `endpoints.ts` stays under the line cap.
 */

const categories = "/book-categories";
const titles = "/book-titles";
const copies = "/book-copies";

export const libraryEndpoints = {
  categories: {
    list: categories,
    detail: (id: string) => `${categories}/${id}`,
  },
  titles: {
    list: titles,
    detail: (id: string) => `${titles}/${id}`,
  },
  copies: {
    list: copies,
    detail: (id: string) => `${copies}/${id}`,
  },
  /** One policy per school: read and patched at the same path, with no id. */
  settings: "/library-settings",
  /** The loans. */
  issues: {
    list: "/book-issues",
  },
  fines: {
    list: "/library-fines",
  },
  /** The read-only catalogue students and guardians search. */
  portalCatalogue: {
    list: "/library-catalogue",
  },
} as const;
