import type { ApiSchemas } from "@schoolhub/api-client";
import type { LibraryListQuery } from "@/services/shared/library";

/** A book category as the API returns it. */
export type BookCategoryRecord = ApiSchemas["BookCategory"];

export type BookCategoryQuery = LibraryListQuery & {
  /** Only the categories directly under this one. */
  parentId?: string;
};

export type BookCategoryInput = Omit<BookCategoryRecord, "id" | "created_at" | "updated_at">;
export type BookCategoryUpdateInput = Partial<BookCategoryInput>;
