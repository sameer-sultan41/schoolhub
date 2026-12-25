import type { LibraryFinesQuery } from "./library-fines-type";

/** The library fines module's constants. */

/** The query-key module every library fines read lives under; a write invalidates it. */
export const LIBRARY_FINES_QUERY_MODULE = "library-fines";

/** camelCase `LibraryFinesQuery` key -> the `/library-fines` query param. */
export const LIBRARY_FINES_QUERY_FIELDS: ReadonlyArray<readonly [keyof LibraryFinesQuery, string]> =
  [
    ["studentId", "student_id"],
    ["status", "status"],
    ["ordering", "ordering"],
    ["page", "page"],
    ["pageSize", "page_size"],
  ];
