import { z } from "zod";

import { isIsoDate } from "@/lib/helpers";
import { isPositiveQuantity, isQuantity, toHundredths } from "@/services/shared/quantity";
import { STOCK_REQUEST_LINES_MAX, STOCK_REQUEST_PURPOSE_MAX } from "./stock-requests-constant";

/** The request form's messages, passed in translated. */
export type StockRequestFormMessages = Record<
  "required" | "dateInvalid" | "tooLong" | "quantityInvalid" | "itemsRequired" | "tooManyItems",
  string
>;

/** The request form's schema. A line carries its item's name and unit for the screen only. */
export function createStockRequestFormSchema(messages: StockRequestFormMessages) {
  return z.object({
    campus_id: z.string().min(1, messages.required),
    needed_by: z.string().refine((value) => value === "" || isIsoDate(value), messages.dateInvalid),
    purpose: z.string().trim().max(STOCK_REQUEST_PURPOSE_MAX, messages.tooLong),
    items: z
      .array(
        z.object({
          item_id: z.string(),
          name: z.string(),
          unit: z.string(),
          quantity: z.string().refine(isPositiveQuantity, messages.quantityInvalid),
        }),
      )
      .min(1, messages.itemsRequired)
      .max(STOCK_REQUEST_LINES_MAX, messages.tooManyItems),
  });
}
export type StockRequestFormValues = z.infer<ReturnType<typeof createStockRequestFormSchema>>;

export interface IssueFormMessages extends Record<"quantityInvalid" | "nothingToIssue", string> {
  /** Names what is owed: the error takes the place of the field's own hint. */
  overOwed: (line: { owed: string; unit: string }) => string;
}

/** The issue form's schema: a line may be blank or zero, but not all of them. */
export function createIssueFormSchema(messages: IssueFormMessages) {
  return z.object({
    /** The version of the request that `owed` was read from. */
    updated_at: z.string(),
    items: z
      .array(
        z
          .object({
            item_id: z.string(),
            name: z.string(),
            unit: z.string(),
            owed: z.string(),
            quantity: z
              .string()
              .refine(
                (value) => value.trim() === "" || isQuantity(value),
                messages.quantityInvalid,
              ),
          })
          .superRefine((line, context) => {
            if ((toHundredths(line.quantity) ?? 0n) <= (toHundredths(line.owed) ?? 0n)) return;
            context.addIssue({
              code: "custom",
              path: ["quantity"],
              message: messages.overOwed(line),
            });
          }),
      )
      .refine(
        (lines) => lines.some((line) => isPositiveQuantity(line.quantity)),
        messages.nothingToIssue,
      ),
  });
}
export type IssueFormValues = z.infer<ReturnType<typeof createIssueFormSchema>>;
