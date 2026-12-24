import {
  createInvoice,
  fetchInvoiceFileUrl,
  fetchInvoicePage,
  sendInvoiceToFinance,
  updateInvoice,
} from "./purchase-invoices-service";

export const PurchaseInvoicesService = {
  fetchInvoicePage,
  createInvoice,
  updateInvoice,
  sendInvoiceToFinance,
  fetchInvoiceFileUrl,
};
export type {
  PurchaseInvoiceInput,
  PurchaseInvoiceQuery,
  PurchaseInvoiceRecord,
  PurchaseInvoiceUpdateInput,
} from "./purchase-invoices-type";
