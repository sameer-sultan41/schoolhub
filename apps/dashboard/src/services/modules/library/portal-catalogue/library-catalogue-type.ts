import type { ApiSchemas } from "@schoolhub/api-client";
import type { LibraryListQuery } from "@/services/shared/library";

/** The generated wire shape (ADR-0017). */
export type LibraryCatalogueRecord = ApiSchemas["LibraryCatalogue"];

export type LibraryCatalogueQuery = Omit<LibraryListQuery, "ordering">;
