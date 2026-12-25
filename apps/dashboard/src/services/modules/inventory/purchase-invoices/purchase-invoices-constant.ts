import type { ExpenseStatus } from "@/services/modules/expenses/expenses-type";

/** The supplier invoices' constants. Reads live under `INVENTORY_QUERY_MODULE`. */
export const PURCHASE_INVOICES_RESOURCE = "purchase-invoices";

/** The API's own limits (`PurchaseInvoice.invoice_no`, `purchase_invoices/serializers.py`). */
export const PURCHASE_INVOICE_NO_MAX = 50;
export const VARIANCE_NOTE_MAX = 2000;

/** The expense statuses after which finance holds no live expense, so the invoice opens again. */
export const ENDED_EXPENSE_STATUSES: readonly ExpenseStatus[] = ["rejected", "reversed"];

/** The "none" option of the payment method: a `SelectItem` can't carry `""`. */
export const NO_PAYMENT_METHOD_OPTION = "none";

/** The invoice form's fields a server error may name while each has an input. */
export const PURCHASE_INVOICE_ERROR_FIELDS = [
  "invoice_no",
  "invoice_date",
  "amount",
  "tax_amount",
  "payment_method",
  "file_id",
] as const;
