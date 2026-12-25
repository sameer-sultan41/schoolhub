import { z } from "zod";

import { isPositiveQuantity } from "@/services/shared/quantity";
import { ADJUSTMENT_CHANGES, ADJUSTMENT_REASON_MAX } from "./stock-adjustments-constant";

/** The adjust form's messages, passed in translated. */
export type AdjustmentFormMessages = Record<
  "required" | "itemRequired" | "quantityInvalid" | "tooLong",
  string
>;

export function createAdjustmentFormSchema(messages: AdjustmentFormMessages) {
  return z.object({
    stock_item_id: z.string().min(1, messages.itemRequired),
    change: z
      .union([z.enum(ADJUSTMENT_CHANGES), z.literal("")])
      // `: boolean` stops an inferred type guard from taking "" out of the form's values.
      .refine((value): boolean => value !== "", messages.required),
    quantity: z.string().refine(isPositiveQuantity, messages.quantityInvalid),
    reason: z
      .string()
      .trim()
      .min(1, messages.required)
      .max(ADJUSTMENT_REASON_MAX, messages.tooLong),
  });
}
export type AdjustmentFormValues = z.infer<ReturnType<typeof createAdjustmentFormSchema>>;
