import { z } from "zod";

import { isIsoDate } from "@/lib/helpers";
import { Regex } from "@/lib/regex";
import { toHundredths } from "@/services/shared/hundredths";
import {
  ASSET_LINE_QUANTITY_MAX,
  DELIVERY_NOTE_NO_MAX,
  PURCHASE_LINE_DESCRIPTION_MAX,
  PURCHASE_ORDER_LINES_MAX,
  PURCHASE_ORDER_NOTES_MAX,
  RECEIPT_ASSETS_MAX,
} from "./purchase-orders-constant";

/** The order form's messages, passed in translated. */
export type PurchaseOrderFormMessages = Record<
  | "required"
  | "tooLong"
  | "amountInvalid"
  | "dateInvalid"
  | "quantityInvalid"
  | "assetQuantityInvalid"
  | "listedTwice",
  string
>;

export const PURCHASE_ORDER_FORM_MESSAGE_KEYS: PurchaseOrderFormMessages = {
  required: "required",
  tooLong: "tooLong",
  amountInvalid: "amountInvalid",
  dateInvalid: "dateInvalid",
  quantityInvalid: "quantityInvalid",
  assetQuantityInvalid: "assetQuantityInvalid",
  listedTwice: "listedTwice",
};

/** An amount above zero that a `numeric(12,2)` column takes. */
function isPositiveAmount(value: string): boolean {
  return Regex.MONEY_AMOUNT.test(value) && toHundredths(value) !== 0n;
}

function isAssetQuantity(value: string): boolean {
  return Regex.POSITIVE_INTEGER.test(value) && Number(value) <= ASSET_LINE_QUANTITY_MAX;
}

/** The order form's schema, with the API's own field names. `""` is none. */
export function createPurchaseOrderFormSchema(messages: PurchaseOrderFormMessages) {
  const line = z
    .object({
      item_type: z.enum(["stock_item", "asset"]),
      stock_item_id: z.string(),
      asset_category_id: z.string(),
      description: z.string().trim().max(PURCHASE_LINE_DESCRIPTION_MAX, messages.tooLong),
      quantity: z.string().trim(),
      unit_price: z.string().trim().regex(Regex.MONEY_AMOUNT, messages.amountInvalid),
    })
    .superRefine((values, context) => {
      const refuse = (field: string, message: string) => {
        context.addIssue({ code: "custom", path: [field], message });
      };
      if (values.item_type === "stock_item") {
        if (values.stock_item_id === "") refuse("stock_item_id", messages.required);
        if (!isPositiveAmount(values.quantity)) refuse("quantity", messages.quantityInvalid);
        return;
      }
      if (values.asset_category_id === "") refuse("asset_category_id", messages.required);
      if (values.description === "") refuse("description", messages.required);
      if (!isAssetQuantity(values.quantity)) refuse("quantity", messages.assetQuantityInvalid);
    });

  return z
    .object({
      supplier_id: z.string().min(1, messages.required),
      campus_id: z.string().min(1, messages.required),
      expense_category_id: z.string(),
      expected_date: z
        .string()
        .refine((value) => value === "" || isIsoDate(value), messages.dateInvalid),
      tax_amount: z
        .string()
        .trim()
        .refine((value) => value === "" || Regex.MONEY_AMOUNT.test(value), messages.amountInvalid),
      notes: z.string().trim().max(PURCHASE_ORDER_NOTES_MAX, messages.tooLong),
      lines: z.array(line).max(PURCHASE_ORDER_LINES_MAX),
    })
    .superRefine((values, context) => {
      const seen = new Set<string>();
      values.lines.forEach((row, index) => {
        if (row.item_type !== "stock_item" || row.stock_item_id === "") return;
        if (seen.has(row.stock_item_id)) {
          context.addIssue({
            code: "custom",
            path: ["lines", index, "stock_item_id"],
            message: messages.listedTwice,
          });
        }
        seen.add(row.stock_item_id);
      });
    });
}

export type PurchaseOrderFormValues = z.infer<ReturnType<typeof createPurchaseOrderFormSchema>>;
export type PurchaseOrderLineFormValues = PurchaseOrderFormValues["lines"][number];

export type PlaceOrderFormMessages = Record<"dateInvalid" | "future", string>;

export const PLACE_ORDER_FORM_MESSAGE_KEYS: PlaceOrderFormMessages = {
  dateInvalid: "dateInvalid",
  future: "future",
};

/** The schema of the form that marks an order as ordered. `today` is the school's date; without it
 * a blank date is sent as none, which the server takes as today. */
export function createPlaceOrderFormSchema(
  messages: PlaceOrderFormMessages,
  today: string | undefined,
) {
  return z.object({
    order_date: z
      .string()
      .refine(
        (value) => isIsoDate(value) || (value === "" && today === undefined),
        messages.dateInvalid,
      )
      .refine((value) => today === undefined || value <= today, messages.future),
  });
}

export type PlaceOrderFormValues = z.infer<ReturnType<typeof createPlaceOrderFormSchema>>;

/** The receive form's messages, passed in translated. */
export interface ReceiveFormMessages extends Record<
  | "tooLong"
  | "dateInvalid"
  | "future"
  | "beforeOrdered"
  | "quantityInvalid"
  | "assetQuantityInvalid"
  | "nothingReceived"
  | "tooManyAssets",
  string
> {
  /** Names what is still to come: the error takes the place of the field's own hint. */
  overRemaining: (line: { line_id: string; remaining: string }) => string;
}

export const RECEIVE_FORM_MESSAGE_KEYS: ReceiveFormMessages = {
  tooLong: "tooLong",
  dateInvalid: "dateInvalid",
  future: "future",
  beforeOrdered: "beforeOrdered",
  quantityInvalid: "quantityInvalid",
  assetQuantityInvalid: "assetQuantityInvalid",
  overRemaining: () => "overRemaining",
  nothingReceived: "nothingReceived",
  tooManyAssets: "tooManyAssets",
};

export interface ReceiveFormLimits {
  /** The school's date; without it the server alone refuses a future date. */
  today: string | undefined;
  /** The day the order was placed. */
  orderDate: string | null;
}

/** The receive form's schema. A line left blank or at zero did not arrive and is not sent. */
export function createReceiveFormSchema(
  messages: ReceiveFormMessages,
  { today, orderDate }: ReceiveFormLimits,
) {
  return z
    .object({
      /** The version of the order that each `remaining` was read from. */
      updated_at: z.string(),
      received_on: z
        .string()
        .refine(isIsoDate, messages.dateInvalid)
        .refine((value) => today === undefined || value <= today, messages.future)
        .refine((value) => orderDate === null || value >= orderDate, messages.beforeOrdered),
      delivery_note_no: z.string().trim().max(DELIVERY_NOTE_NO_MAX, messages.tooLong),
      lines: z.array(
        z.object({
          line_id: z.string(),
          item_type: z.enum(["stock_item", "asset"]),
          /** What is still owed on the line. */
          remaining: z.string(),
          quantity: z.string().trim(),
        }),
      ),
    })
    .superRefine((values, context) => {
      const refuse = (index: number, message: string) => {
        context.addIssue({ code: "custom", path: ["lines", index, "quantity"], message });
      };
      let assets = 0n;
      let received = 0n;
      let isWellFormed = true;
      for (const [index, line] of values.lines.entries()) {
        if (line.quantity === "") continue;
        const quantity = Regex.MONEY_AMOUNT.test(line.quantity)
          ? toHundredths(line.quantity)
          : null;
        const isAsset = line.item_type === "asset";
        if (quantity === null || (isAsset && quantity % 100n !== 0n)) {
          isWellFormed = false;
          refuse(index, isAsset ? messages.assetQuantityInvalid : messages.quantityInvalid);
          continue;
        }
        if (quantity > (toHundredths(line.remaining) ?? 0n)) {
          isWellFormed = false;
          refuse(index, messages.overRemaining(line));
          continue;
        }
        received += quantity;
        if (isAsset) assets += quantity / 100n;
      }
      if (!isWellFormed || values.lines.length === 0) return;
      if (received === 0n) refuse(0, messages.nothingReceived);
      if (assets > BigInt(RECEIPT_ASSETS_MAX)) {
        refuse(
          values.lines.findIndex((line) => line.item_type === "asset" && line.quantity !== ""),
          messages.tooManyAssets,
        );
      }
    });
}

export type ReceiveFormValues = z.infer<ReturnType<typeof createReceiveFormSchema>>;
