import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shape (ADR-0017). */
export type LibraryCatalogueRecord = ApiSchemas["LibraryCatalogue"];

export interface LibraryCatalogueQuery {
  search?: string;
  page?: number;
  pageSize?: number;
}
