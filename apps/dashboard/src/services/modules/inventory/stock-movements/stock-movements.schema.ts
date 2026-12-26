import { z } from "zod";

import { isPositiveQuantity, toHundredths } from "@/services/shared/quantity";
import {
  STOCK_MOVEMENT_REFERENCE_MAX,
  STOCK_TRANSFER_REASON_MAX,
} from "./stock-movements-constant";

/** The movement form's messages, passed in translated. */
export type StockMovementFormMessages = Record<
  "quantityInvalid" | "aboveBalance" | "tooLong",
  string
>;

export const STOCK_MOVEMENT_FORM_MESSAGE_KEYS: StockMovementFormMessages = {
  quantityInvalid: "quantityInvalid",
  aboveBalance: "aboveBalance",
  tooLong: "tooLong",
};

/** Above 0 with up to 2 decimals, and at most `balance` when stock leaves the item. */
function quantityField(
  messages: Pick<StockMovementFormMessages, "quantityInvalid" | "aboveBalance">,
  balance: string | undefined,
) {
  return z
    .string()
    .trim()
    .refine(isPositiveQuantity, messages.quantityInvalid)
    .refine(
      (value) =>
        balance === undefined || (toHundredths(value) ?? 0) <= (toHundredths(balance) ?? 0),
      messages.aboveBalance,
    );
}

/** The issue and return form's schema; a return has no `balance` to stay within. */
export function createStockMovementFormSchema(
  messages: StockMovementFormMessages,
  balance: string | undefined,
) {
  return z.object({
    quantity: quantityField(messages, balance),
    issued_to_staff_id: z.string(),
    reference: z.string().trim().max(STOCK_MOVEMENT_REFERENCE_MAX, messages.tooLong),
  });
}

export type StockMovementFormValues = z.infer<ReturnType<typeof createStockMovementFormSchema>>;

/** The transfer form's messages, passed in translated. */
export type StockTransferFormMessages = StockMovementFormMessages & { targetRequired: string };

export const STOCK_TRANSFER_FORM_MESSAGE_KEYS: StockTransferFormMessages = {
  ...STOCK_MOVEMENT_FORM_MESSAGE_KEYS,
  targetRequired: "targetRequired",
};

export function createStockTransferFormSchema(
  messages: StockTransferFormMessages,
  balance: string | undefined,
) {
  return z.object({
    to_item_id: z.string().min(1, messages.targetRequired),
    quantity: quantityField(messages, balance),
    reason: z.string().trim().max(STOCK_TRANSFER_REASON_MAX, messages.tooLong),
  });
}

export type StockTransferFormValues = z.infer<ReturnType<typeof createStockTransferFormSchema>>;
