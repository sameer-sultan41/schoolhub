import { z } from "zod";

import { isIsoDate } from "@/lib/helpers";
import { Regex } from "@/lib/regex";
import { toHundredths } from "@/services/shared/hundredths";
import { PURCHASE_INVOICE_NO_MAX, VARIANCE_NOTE_MAX } from "./purchase-invoices-constant";
import { isOverReceived, type BilledSoFar } from "./purchase-invoices-helper";
import type { PurchaseInvoiceRecord } from "./purchase-invoices-type";

/** The invoice form's messages, passed in translated. */
export type PurchaseInvoiceFormMessages = Record<
  | "required"
  | "tooLong"
  | "dateInvalid"
  | "future"
  | "netInvalid"
  | "amountInvalid"
  | "noteRequired",
  string
>;

export const PURCHASE_INVOICE_FORM_MESSAGE_KEYS: PurchaseInvoiceFormMessages = {
  required: "required",
  tooLong: "tooLong",
  dateInvalid: "dateInvalid",
  future: "future",
  netInvalid: "netInvalid",
  amountInvalid: "amountInvalid",
  noteRequired: "noteRequired",
};

export interface PurchaseInvoiceFormRules {
  /** The school's date; without it the server alone refuses a future date. */
  today: string | undefined;
  /** Finance is on and nothing else names a category. */
  isCategoryRequired: boolean;
  /** The order's other bills against what it received; unknown while the match loads. */
  billed: BilledSoFar | undefined;
  /** The invoice being corrected: the API asks for the note again only when one of these changes. */
  stored?: Pick<PurchaseInvoiceRecord, "amount" | "variance_note">;
}

/** The invoice form's schema, with the API's own field names. `""` is none. */
export function createPurchaseInvoiceFormSchema(
  messages: PurchaseInvoiceFormMessages,
  { today, isCategoryRequired, billed, stored }: PurchaseInvoiceFormRules,
) {
  return z
    .object({
      invoice_no: z
        .string()
        .trim()
        .min(1, messages.required)
        .max(PURCHASE_INVOICE_NO_MAX, messages.tooLong),
      invoice_date: z
        .string()
        .refine(isIsoDate, messages.dateInvalid)
        .refine((value) => today === undefined || value <= today, messages.future),
      amount: z
        .string()
        .trim()
        .refine(
          (value) => Regex.MONEY_AMOUNT.test(value) && toHundredths(value) !== 0n,
          messages.netInvalid,
        ),
      tax_amount: z
        .string()
        .trim()
        .refine((value) => value === "" || Regex.MONEY_AMOUNT.test(value), messages.amountInvalid),
      payment_method: z.enum(["", "cash", "cheque", "bank_transfer", "card"]),
      expense_category_id: z
        .string()
        .refine((value) => !isCategoryRequired || value !== "", messages.required),
      file_id: z.string(),
      variance_note: z.string().trim().max(VARIANCE_NOTE_MAX, messages.tooLong),
    })
    .superRefine((values, context) => {
      const isNoteChecked =
        !stored ||
        (stored.variance_note ?? "") !== values.variance_note ||
        toHundredths(stored.amount) !== toHundredths(values.amount);
      if (isNoteChecked && values.variance_note === "" && isOverReceived(values.amount, billed)) {
        context.addIssue({
          code: "custom",
          path: ["variance_note"],
          message: messages.noteRequired,
        });
      }
    });
}

export type PurchaseInvoiceFormValues = z.infer<ReturnType<typeof createPurchaseInvoiceFormSchema>>;
