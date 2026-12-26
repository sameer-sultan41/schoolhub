import type { TransportPartMonth } from "./transport-settings-type";

/** The transport-settings module's constants. */

export const TRANSPORT_SETTINGS_RESOURCE = "settings";
/** One row per school: the query key's fixed id. */
export const TRANSPORT_SETTINGS_ID = "current";
export const TRANSPORT_FEE_HEADS_RESOURCE = "fee-heads";
export const TRANSPORT_EXPENSE_CATEGORIES_RESOURCE = "settings-expense-categories";

/** Every part-month rule, keyed so the compiler checks the set against the generated enum. */
const PART_MONTHS_SET: Record<TransportPartMonth, true> = { daily: true, full_month: true };
export const TRANSPORT_PART_MONTHS = Object.keys(PART_MONTHS_SET) as TransportPartMonth[];

/** The fields a server error may name, shown under their input. */
export const TRANSPORT_SETTINGS_ERROR_FIELDS = [
  "part_month",
  "require_approval",
  "fee_head_id",
  "billing_starts_on",
  "default_expense_category_id",
] as const;
