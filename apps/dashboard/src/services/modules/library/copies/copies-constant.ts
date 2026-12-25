import type {
  BookCopyCondition,
  BookCopyQuery,
  BookCopyStatus,
  ManualCopyStatus,
} from "./copies-type";

/** The book copies' constants. Reads live under `LIBRARY_QUERY_MODULE`. */
export const COPIES_RESOURCE = "copies";

/** Copies per page in a title's detail sheet. */
export const COPIES_PAGE_SIZE = 10;
export const COPIES_ORDERING = "accession_no";

/** The columns' lengths (`BookCopy`, `apps/api/apps/library/models.py`). */
export const COPY_ACCESSION_MAX = 50;
export const COPY_BARCODE_MAX = 100;
export const COPY_SHELF_MAX = 100;

export const COPY_QUERY_FIELDS: ReadonlyArray<readonly [keyof BookCopyQuery, string]> = [
  ["bookTitleId", "book_title_id"],
  ["status", "status"],
  ["code", "code"],
];

/** Every condition and status, keyed so the compiler checks each set against the generated enum. */
const CONDITION_SET: Record<BookCopyCondition, true> = {
  new: true,
  good: true,
  fair: true,
  damaged: true,
};
export const COPY_CONDITIONS = Object.keys(CONDITION_SET) as BookCopyCondition[];

const MANUAL_STATUS_SET: Record<ManualCopyStatus, true> = {
  available: true,
  reserved: true,
  lost: true,
  damaged: true,
  withdrawn: true,
};
export const MANUAL_COPY_STATUSES = Object.keys(MANUAL_STATUS_SET) as ManualCopyStatus[];
export const ISSUED_COPY_STATUS = "issued" satisfies BookCopyStatus;
export const COPY_STATUSES: readonly BookCopyStatus[] = [
  "available",
  ISSUED_COPY_STATUS,
  ...MANUAL_COPY_STATUSES.filter((status) => status !== "available"),
];

export const DEFAULT_COPY_CONDITION: BookCopyCondition = "good";
export const DEFAULT_COPY_STATUS: ManualCopyStatus = "available";

/** The detail sheet's own URL keys, apart from the directory's behind it. */
export const COPIES_PAGE_URL_KEY = "copies_page";
export const COPIES_STATUS_URL_KEY = "copy_status";

/** The form's fields a server error may name; any other is the form's message. */
export const COPY_ERROR_FIELDS = [
  "accession_no",
  "barcode",
  "campus_id",
  "shelf_location",
  "purchase_date",
  "purchase_price",
  "condition",
  "status",
] as const;

/** The most copies one label sheet takes (`CopyLabelsSerializer`). */
export const COPY_LABELS_MAX = 200;
export const COPY_LABELS_FILENAME = "library-labels.pdf";
/** The API's field a refused label request names. */
export const COPY_LABELS_ERROR_FIELD = "copy_ids";
