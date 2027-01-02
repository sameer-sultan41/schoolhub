import {
  cancelFeeInvoice,
  createFeeInvoice,
  fetchFeeInvoice,
  generateFeeInvoices,
  listFeeInvoices,
} from "./fee-invoices-service";

export const FeeInvoicesService = {
  listFeeInvoices,
  fetchFeeInvoice,
  createFeeInvoice,
  generateFeeInvoices,
  cancelFeeInvoice,
};
export type {
  CreateFeeInvoiceInput,
  FeeInvoiceLineRecord,
  FeeInvoiceRecord,
  FeeInvoicesQuery,
  FeeInvoiceStatus,
  GenerateInvoicesAccepted,
  GenerateInvoicesInput,
  GenerateInvoicesResult,
  GenerateInvoicesWarning,
} from "./fee-invoices-type";
