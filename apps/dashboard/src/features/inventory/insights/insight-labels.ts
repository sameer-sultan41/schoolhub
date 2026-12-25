import type { MaintenanceInsightRule } from "@/services";

/** Why an asset is listed, as message keys in the `inventory` namespace. Exhaustive (L32). */
export const MAINTENANCE_RULE_LABEL_KEY: Readonly<Record<MaintenanceInsightRule, string>> = {
  repair_count: "insights.maintenance.rules.repair_count",
  repair_cost: "insights.maintenance.rules.repair_cost",
};
