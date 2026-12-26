/** The inventory insights' constants. Reads live under `INVENTORY_QUERY_MODULE`. */
export const REORDER_INSIGHTS_RESOURCE = "insight-reorder";
export const MAINTENANCE_INSIGHTS_RESOURCE = "insight-maintenance";

/** The rules' own numbers, as `insights/reorder.py` and `insights/maintenance.py` set them; the
 * screen names them in its explanations. */
export const REORDER_RULE = { windowDays: 90, supplyDays: 30 } as const;
export const MAINTENANCE_RULE = { repairs: 3, months: 12 } as const;

/** The campus both lists are narrowed to, in the URL. */
export const INSIGHTS_CAMPUS_URL_KEY = "campus";
