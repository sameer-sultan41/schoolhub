import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toInsightQueryParams } from "./inventory-insights-helper";
import type {
  InventoryInsightQuery,
  MaintenanceInsight,
  ReorderInsight,
} from "./inventory-insights-type";

/** The advisory lists (`/inventory/insights/…`, `inventory.insight.view`), reached through
 * `Services.inventoryInsights.*`. A school with an insight off gets a 403 `module_disabled`. */

const paths = endpoints.inventory.insights;

/** The active stock items, soonest to run out first. */
export async function fetchReorderInsights(
  query: InventoryInsightQuery = {},
): Promise<Page<ReorderInsight>> {
  return fetchPage<ReorderInsight>(apiClient, paths.reorder, {
    query: toInsightQueryParams(query),
  });
}

/** The assets that match a repair rule, most repaired first. */
export async function fetchMaintenanceInsights(
  query: InventoryInsightQuery = {},
): Promise<Page<MaintenanceInsight>> {
  return fetchPage<MaintenanceInsight>(apiClient, paths.maintenance, {
    query: toInsightQueryParams(query),
  });
}
