import { fetchPage, type ApiSchemas } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toPurchaseInvoiceQueryParams } from "./purchase-invoices-helper";
import type {
  PurchaseInvoiceInput,
  PurchaseInvoiceQuery,
  PurchaseInvoiceRecord,
  PurchaseInvoiceUpdateInput,
} from "./purchase-invoices-type";

/** The supplier invoice API calls (`/purchase-invoices`), reached through
 * `Services.purchaseInvoices.*`. */

const paths = endpoints.inventory.purchaseInvoices;

export async function fetchInvoicePage(
  query: PurchaseInvoiceQuery = {},
): Promise<Page<PurchaseInvoiceRecord>> {
  return fetchPage<PurchaseInvoiceRecord>(apiClient, paths.list, {
    query: toPurchaseInvoiceQueryParams(query),
  });
}

/** Records a bill; with finance on, it becomes a submitted expense. */
export async function createInvoice(input: PurchaseInvoiceInput): Promise<PurchaseInvoiceRecord> {
  const { data } = await apiClient.post<PurchaseInvoiceRecord>(paths.list, input);
  return data;
}

/** Corrects a bill. This never records an expense: `sendInvoiceToFinance` does. */
export async function updateInvoice(
  id: string,
  input: PurchaseInvoiceUpdateInput,
): Promise<PurchaseInvoiceRecord> {
  const { data } = await apiClient.patch<PurchaseInvoiceRecord>(paths.detail(id), input);
  return data;
}

/** Records the expense of a bill that has no live one; safe to repeat. */
export async function sendInvoiceToFinance(id: string): Promise<PurchaseInvoiceRecord> {
  const { data } = await apiClient.post<PurchaseInvoiceRecord>(paths.postExpense(id), {});
  return data;
}

/** A short-lived link to the uploaded bill; the generic files routes refuse this purpose. */
export async function fetchInvoiceFileUrl(id: string): Promise<string> {
  const { data } = await apiClient.get<ApiSchemas["AttachmentDownload"]>(paths.file(id));
  return data.download_url;
}
