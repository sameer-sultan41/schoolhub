import { z } from "zod";

import { TRANSPORT_PART_MONTHS } from "./transport-settings-constant";
import type { TransportPartMonth } from "./transport-settings-type";

/** The settings form, with the API's field names. A blank fee head means riders are not billed; the
 * billing start is a month, `YYYY-MM`. */
export const transportSettingsSchema = z.object({
  part_month: z.enum(TRANSPORT_PART_MONTHS as [TransportPartMonth, ...TransportPartMonth[]]),
  require_approval: z.boolean(),
  fee_head_id: z.string(),
  billing_starts_on: z.string(),
  default_expense_category_id: z.string(),
});

export type TransportSettingsFormValues = z.infer<typeof transportSettingsSchema>;
