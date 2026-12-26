import {
  ORDER_ID,
  OTHER_USER_ID,
} from "@/services/modules/inventory/purchase-orders/__tests__/purchase-orders-fixtures";
import { SUPPLIER_ID } from "@/services/modules/inventory/suppliers/__tests__/suppliers-fixtures";
import type { PurchaseInvoiceRecord } from "../purchase-invoices-type";

export const INVOICE_ID = "aa395d6b-c4e7-48f9-93a0-940516273849";
export const BILL_FILE_ID = "bb4a6e7c-d5f8-490a-84b1-051627384950";

/** A bill for 2,000.00 that finance has not decided on, as `GET /purchase-invoices` returns it. */
export function invoiceRecord(
  overrides: Partial<PurchaseInvoiceRecord> = {},
): PurchaseInvoiceRecord {
  return {
    id: INVOICE_ID,
    purchase_order_id: ORDER_ID,
    po_no: "PO-2026-00001",
    supplier_id: SUPPLIER_ID,
    supplier_name: "Paper World",
    invoice_no: "INV-9",
    invoice_date: "2026-12-21",
    amount: "2000.00",
    tax_amount: "0.00",
    payment_method: null,
    expense_category_id: null,
    file_id: null,
    variance_note: "",
    expense_id: "cc5b7f8d-e609-4a1b-95c2-162738495061",
    expense_status: "submitted",
    created_by: OTHER_USER_ID,
    created_at: "2026-12-21T09:00:00Z",
    updated_at: "2026-12-21T09:00:00Z",
    ...overrides,
  };
}
