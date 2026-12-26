import type { ApiSchemas } from "@schoolhub/api-client";

import type { InventoryListQuery } from "@/services/shared/inventory";

/** The generated wire shapes (ADR-0017). */
export type StockRequestRecord = ApiSchemas["StockRequest"];
export type StockRequestItemRecord = ApiSchemas["StockRequestItem"];
export type StockRequestStatus = ApiSchemas["StockRequestStatusEnum"];
export type StockRequestInput = ApiSchemas["StockRequestCreate"];
export type StockRequestIssueInput = ApiSchemas["StockRequestIssue"];
/** What any staff member may see of a stock item: no quantity and no cost. */
export type StockCatalogRecord = ApiSchemas["StockCatalogItem"];
export type StockCatalogCampusRecord = ApiSchemas["StockCatalogCampus"];

/** The `GET /stock-requests` filters the dashboard sends. */
export interface StockRequestQuery extends InventoryListQuery {
  status?: StockRequestStatus;
  campusId?: string;
  /** Only the caller's own requests. */
  mine?: boolean;
}

export interface StockCatalogQuery extends InventoryListQuery {
  campusId?: string;
}
