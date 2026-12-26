import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shapes (ADR-0017). */
export type ReorderInsight = ApiSchemas["ReorderInsight"];
export type MaintenanceInsight = ApiSchemas["MaintenanceInsight"];
export type MaintenanceInsightRule = MaintenanceInsight["matched_rules"][number];

/** What the insight lists take; their order is part of the advice, so there is no sort. */
export interface InventoryInsightQuery {
  page?: number;
  pageSize?: number;
  campusId?: string;
}
