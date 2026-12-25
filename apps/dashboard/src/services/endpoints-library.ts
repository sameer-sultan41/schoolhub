/**
 * The library's paths, staff and portal (each resource's `urls.py` under `apps/api/apps/library/`),
 * read through `endpoints.library`; a file of their own keeps `endpoints.ts` under the line cap.
 */

const categories = "/book-categories";
const titles = "/book-titles";
const copies = "/book-copies";
const members = "/library-members";
const issues = "/book-issues";
const fines = "/library-fines";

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
    issue: (id: string) => `${copies}/${id}:issue`,
  },
  members: {
    list: members,
    detail: (id: string) => `${members}/${id}`,
  },
  /** One policy per school: read and patched at the same path, with no id. */
  settings: "/library-settings",
  /** The loans. */
  issues: {
    list: issues,
    return: (id: string) => `${issues}/${id}:return`,
    renew: (id: string) => `${issues}/${id}:renew`,
    markLost: (id: string) => `${issues}/${id}:mark-lost`,
  },
  fines: {
    list: fines,
    detail: (id: string) => `${fines}/${id}`,
    post: (id: string) => `${fines}/${id}:post`,
    waive: (id: string) => `${fines}/${id}:waive`,
  },
  /** The read-only catalogue students and guardians search. */
  portalCatalogue: {
    list: "/library-catalogue",
  },
} as const;
