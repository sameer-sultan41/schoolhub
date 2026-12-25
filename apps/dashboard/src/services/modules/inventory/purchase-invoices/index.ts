import {
  createInvoice,
  fetchInvoiceFileUrl,
  fetchInvoicePage,
  findRecordedInvoice,
  sendInvoiceToFinance,
  updateInvoice,
} from "./purchase-invoices-service";

export const PurchaseInvoicesService = {
  fetchInvoicePage,
  createInvoice,
  updateInvoice,
  findRecordedInvoice,
  sendInvoiceToFinance,
  fetchInvoiceFileUrl,
};
export type {
  PurchaseInvoiceInput,
  PurchaseInvoiceQuery,
  PurchaseInvoiceRecord,
  PurchaseInvoiceUpdateInput,
} from "./purchase-invoices-type";
