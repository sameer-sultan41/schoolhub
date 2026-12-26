import { fetchMaintenanceInsights, fetchReorderInsights } from "./inventory-insights-service";

export const InventoryInsightsService = { fetchReorderInsights, fetchMaintenanceInsights };
export type {
  InventoryInsightQuery,
  MaintenanceInsight,
  MaintenanceInsightRule,
  ReorderInsight,
} from "./inventory-insights-type";
