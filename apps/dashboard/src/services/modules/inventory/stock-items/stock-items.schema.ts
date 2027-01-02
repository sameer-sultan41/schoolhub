import { z } from "zod";

import { Regex } from "@/lib/regex";
import { isPositiveQuantity } from "@/services/shared/quantity";
import {
  STOCK_ITEM_LOCATION_MAX,
  STOCK_ITEM_NAME_MAX,
  STOCK_ITEM_SKU_MAX,
  STOCK_ITEM_UNIT_MAX,
} from "./stock-items-constant";

/** The stock item form's messages, passed in translated. */
export type StockItemFormMessages = Record<
  "required" | "tooLong" | "quantityInvalid" | "amountInvalid" | "costWithoutQuantity",
  string
>;

export const STOCK_ITEM_FORM_MESSAGE_KEYS: StockItemFormMessages = {
  required: "required",
  tooLong: "tooLong",
  quantityInvalid: "quantityInvalid",
  amountInvalid: "amountInvalid",
  costWithoutQuantity: "costWithoutQuantity",
};

/** The stock item form's schema, with the API's own field names. `""` is none; the opening fields
 * have inputs only on a new item. */
export function createStockItemFormSchema(messages: StockItemFormMessages) {
  const text = (max: number) => z.string().trim().max(max, messages.tooLong);
  const decimal = (message: string) =>
    z
      .string()
      .trim()
      .refine((value) => value === "" || Regex.MONEY_AMOUNT.test(value), message);
  return z
    .object({
      name: text(STOCK_ITEM_NAME_MAX).min(1, messages.required),
      sku: text(STOCK_ITEM_SKU_MAX),
      asset_category_id: z.string(),
      unit: text(STOCK_ITEM_UNIT_MAX).min(1, messages.required),
      campus_id: z.string().min(1, messages.required),
      storage_location: text(STOCK_ITEM_LOCATION_MAX),
      reorder_level: decimal(messages.quantityInvalid),
      opening_quantity: decimal(messages.quantityInvalid),
      opening_unit_cost: decimal(messages.amountInvalid),
    })
    .superRefine((values, context) => {
      if (values.opening_unit_cost !== "" && !isPositiveQuantity(values.opening_quantity)) {
        context.addIssue({
          code: "custom",
          path: ["opening_unit_cost"],
          message: messages.costWithoutQuantity,
        });
      }
    });
}

export const stockItemFormSchema = createStockItemFormSchema(STOCK_ITEM_FORM_MESSAGE_KEYS);
export type StockItemFormValues = z.infer<typeof stockItemFormSchema>;

/** The opening cost correction's schema. */
export function createOpeningCostSchema(messages: Record<"required" | "amountInvalid", string>) {
  return z.object({
    unit_cost: z
      .string()
      .trim()
      .min(1, messages.required)
      .refine((value) => value === "" || Regex.MONEY_AMOUNT.test(value), messages.amountInvalid),
  });
}
export type OpeningCostFormValues = z.infer<ReturnType<typeof createOpeningCostSchema>>;
