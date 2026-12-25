import type { ApiSchemas } from "@schoolhub/api-client";
import type { LibraryListQuery } from "@/services/shared/library";

/** A physical copy as the API returns it. */
export type BookCopyRecord = ApiSchemas["BookCopy"];
export type BookCopyCondition = ApiSchemas["BookCopyConditionEnum"];
export type BookCopyStatus = ApiSchemas["BookCopyStatusEnum"];
/** A status staff may set by hand: `issued` comes only from a loan. */
export type ManualCopyStatus = Exclude<BookCopyStatus, "issued">;

export type BookCopyQuery = LibraryListQuery & {
  bookTitleId?: string;
  status?: BookCopyStatus;
  /** A scanned accession number or barcode, matched whole. */
  code?: string;
};

type ReadOnlyCopyField = "id" | "title" | "campus_name" | "created_at" | "updated_at";

export type BookCopyInput = Omit<BookCopyRecord, ReadOnlyCopyField>;
/** A copy never moves to another title. */
export type BookCopyUpdateInput = Partial<Omit<BookCopyInput, "book_title_id">>;
