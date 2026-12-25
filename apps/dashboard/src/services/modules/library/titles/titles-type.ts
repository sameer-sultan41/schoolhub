import type { ApiSchemas } from "@schoolhub/api-client";
import type { LibraryExportFormat, LibraryListQuery } from "@/services/shared/library";

/** A catalogue title as the API returns it. */
export type BookTitleRecord = ApiSchemas["BookTitle"];

export type BookTitleQuery = LibraryListQuery & {
  categoryId?: string;
  /** True for titles with a copy on the shelf, false for those with none. */
  available?: boolean;
};

type ReadOnlyTitleField =
  "id" | "cover_url" | "total_copies" | "available_copies" | "created_at" | "updated_at";

export type BookTitleInput = Omit<BookTitleRecord, ReadOnlyTitleField>;
export type BookTitleUpdateInput = Partial<BookTitleInput>;

/** What an export takes: the list's filters, and the file's format. */
export type BookTitleExportInput = Pick<BookTitleQuery, "search" | "categoryId" | "available"> & {
  format: LibraryExportFormat;
};

/** The filters an AI search read from a question, `null` for each it did not find. */
export type BookTitleAskFilters = ApiSchemas["InterpretedFilters"];

export interface BookTitleAskResult {
  filters: BookTitleAskFilters;
  /** The first page of the matching titles. */
  results: BookTitleRecord[];
  /** Matching titles on every page. */
  totalCount: number;
  /** True when the question's own words were searched for instead. */
  usedFallback: boolean;
  /** True when the school is close to its AI limit, or has reached it. */
  budgetWarning: boolean;
}
