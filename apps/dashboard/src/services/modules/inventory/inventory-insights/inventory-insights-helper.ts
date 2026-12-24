import type { QueryParams } from "@schoolhub/api-client";

import { isUuid } from "@/lib/helpers";
import { toInventoryQueryParams } from "@/services/shared/inventory";
import type { InventoryInsightQuery } from "./inventory-insights-type";

/** The inventory insights' pure helpers: plain data in, plain data out. */

export function toInsightQueryParams({ campusId, ...query }: InventoryInsightQuery): QueryParams {
  return toInventoryQueryParams(query, { campus_id: campusId });
}

/** The campus a link names, or `""` for every campus. */
export function insightsCampus(value: string | null): string {
  return value !== null && isUuid(value) ? value : "";
}
