import type { QueryParams } from "@schoolhub/api-client";

import { EXPENSE_PAYMENT_METHODS } from "@/services/modules/expenses/expenses-constant";
import { fromHundredths, normalizeDecimal, toHundredths } from "@/services/shared/hundredths";
import { changedFields, toInventoryQueryParams } from "@/services/shared/inventory";
import type { PurchaseOrderMatch } from "@/services/modules/inventory/purchase-orders/purchase-orders-type";
import { ENDED_EXPENSE_STATUSES } from "./purchase-invoices-constant";
import type { PurchaseInvoiceFormValues } from "./purchase-invoices.schema";
import type {
  PurchaseInvoiceInput,
  PurchaseInvoiceQuery,
  PurchaseInvoiceRecord,
  PurchaseInvoiceUpdateInput,
} from "./purchase-invoices-type";

/** The supplier invoices' pure helpers: plain data in, plain data out. */

export function toPurchaseInvoiceQueryParams(query: PurchaseInvoiceQuery): QueryParams {
  return toInventoryQueryParams(query, { purchase_order_id: query.purchaseOrderId });
}

/** Whether finance holds a live expense for the invoice, which then cannot change. */
export function hasLiveExpense(invoice: Pick<PurchaseInvoiceRecord, "expense_status">): boolean {
  return (
    invoice.expense_status !== null && !ENDED_EXPENSE_STATUSES.includes(invoice.expense_status)
  );
}

/** Whether two numbers are one to the API, which ignores case. */
export function isSameInvoiceNo(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

/** What the order's other invoices bill, and the value of what it received. */
export interface BilledSoFar {
  others: string;
  received: string;
}

/** The order's bills without `invoice` itself; `undefined` while the match is not known. */
export function billedWithout(
  match: Pick<PurchaseOrderMatch, "billed" | "received"> | undefined,
  invoice: Pick<PurchaseInvoiceRecord, "amount"> | undefined,
): BilledSoFar | undefined {
  if (!match) return undefined;
  const others = (toHundredths(match.billed) ?? 0n) - (toHundredths(invoice?.amount ?? "0") ?? 0n);
  return { others: fromHundredths(others > 0n ? others : 0n), received: match.received };
}

/** Whether a bill of `amount` takes the order past what it received, so it needs a note. */
export function isOverReceived(amount: string, billed: BilledSoFar | undefined): boolean {
  const net = toHundredths(amount);
  if (net === null || !billed) return false;
  return (toHundredths(billed.others) ?? 0n) + net > (toHundredths(billed.received) ?? 0n);
}

/** What the invoice asks for, tax included: the amount finance is sent. */
export function invoiceTotal(
  invoice: Pick<PurchaseInvoiceRecord, "amount" | "tax_amount">,
): string {
  return fromHundredths(
    (toHundredths(invoice.amount) ?? 0n) + (toHundredths(invoice.tax_amount ?? "0") ?? 0n),
  );
}

export function defaultInvoiceFormValues(): PurchaseInvoiceFormValues {
  return {
    invoice_no: "",
    invoice_date: "",
    amount: "",
    tax_amount: "",
    payment_method: "",
    expense_category_id: "",
    file_id: "",
    variance_note: "",
  };
}

export function invoiceToFormValues(invoice: PurchaseInvoiceRecord): PurchaseInvoiceFormValues {
  return {
    invoice_no: invoice.invoice_no,
    invoice_date: invoice.invoice_date,
    amount: invoice.amount,
    tax_amount: invoice.tax_amount ?? "",
    payment_method:
      EXPENSE_PAYMENT_METHODS.find((method) => method === invoice.payment_method) ?? "",
    expense_category_id: invoice.expense_category_id ?? "",
    file_id: invoice.file_id ?? "",
    variance_note: invoice.variance_note ?? "",
  };
}

function toInvoiceFields(values: PurchaseInvoiceFormValues) {
  return {
    invoice_no: values.invoice_no.trim(),
    invoice_date: values.invoice_date,
    amount: normalizeDecimal(values.amount),
    tax_amount: normalizeDecimal(values.tax_amount || "0"),
    payment_method: values.payment_method || null,
    expense_category_id: values.expense_category_id || null,
    file_id: values.file_id || null,
    variance_note: values.variance_note.trim(),
  };
}

export function buildInvoiceInput(
  purchaseOrderId: string,
  values: PurchaseInvoiceFormValues,
): PurchaseInvoiceInput {
  return { purchase_order_id: purchaseOrderId, ...toInvoiceFields(values) };
}

/**
 * An edit's PATCH body: only what differs from `initial`, the values the form started from. A raised
 * amount, or an invoice the server asked a note for, carries the note even when it did not change:
 * the server does not take the stored one as the reason for a higher amount.
 */
export function buildInvoiceUpdateInput(
  values: PurchaseInvoiceFormValues,
  initial: PurchaseInvoiceFormValues,
  isNoteAsked = false,
): PurchaseInvoiceUpdateInput {
  const fields = toInvoiceFields(values);
  const changes = changedFields(fields, toInvoiceFields(initial));
  const isRaised = (toHundredths(values.amount) ?? 0n) > (toHundredths(initial.amount) ?? 0n);
  const isNoteNeeded = fields.variance_note !== "" && (isRaised || isNoteAsked);
  return isNoteNeeded ? { ...changes, variance_note: fields.variance_note } : changes;
}
