import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { postApprovalDecision } from "@/services/approval-queue";
import { endpoints } from "@/services/endpoints";
import {
  fetchWholeList,
  toInventoryQueryParams,
  type WholeList,
} from "@/services/shared/inventory";
import { toPurchaseOrderQueryParams } from "./purchase-orders-helper";
import type {
  OrderableStockItem,
  PurchaseOrderInput,
  PurchaseOrderListRecord,
  PurchaseOrderMatch,
  PurchaseOrderQuery,
  PurchaseOrderRecord,
  PurchaseOrderUpdateInput,
  PurchaseReceiptQuery,
  PurchaseReceiptRecord,
  PurchaseReceiveInput,
} from "./purchase-orders-type";

/** The purchase order API calls (`/purchase-orders`), reached through `Services.purchaseOrders.*`. */

const paths = endpoints.inventory.purchaseOrders;

/** One page of orders; the Approvals section reads the same list by status. */
export async function fetchPurchaseOrderPage(
  query: PurchaseOrderQuery = {},
): Promise<Page<PurchaseOrderListRecord>> {
  return fetchPage<PurchaseOrderListRecord>(apiClient, paths.list, {
    query: toPurchaseOrderQueryParams(query),
  });
}

export async function fetchPurchaseOrder(id: string): Promise<PurchaseOrderRecord> {
  const { data } = await apiClient.get<PurchaseOrderRecord>(paths.detail(id));
  return data;
}

export async function createPurchaseOrder(input: PurchaseOrderInput): Promise<PurchaseOrderRecord> {
  const { data } = await apiClient.post<PurchaseOrderRecord>(paths.list, input);
  return data;
}

export async function updatePurchaseOrder(
  id: string,
  input: PurchaseOrderUpdateInput,
): Promise<PurchaseOrderRecord> {
  const { data } = await apiClient.patch<PurchaseOrderRecord>(paths.detail(id), input);
  return data;
}

/** Sends a draft for approval; one within the auto-approve limit comes back approved. */
export async function submitPurchaseOrder(id: string): Promise<PurchaseOrderRecord> {
  const { data } = await apiClient.post<PurchaseOrderRecord>(paths.submit(id), {});
  return data;
}

export async function approvePurchaseOrder(id: string): Promise<PurchaseOrderRecord> {
  const { data } = await postApprovalDecision<PurchaseOrderRecord>(
    paths.approve(id),
    "decision_note",
  );
  return data;
}

/** Sends the order back to draft with the note. */
export async function rejectPurchaseOrder(id: string, note: string): Promise<PurchaseOrderRecord> {
  const { data } = await postApprovalDecision<PurchaseOrderRecord>(
    paths.reject(id),
    "decision_note",
    note,
  );
  return data;
}

/** Records that the approved order went to the supplier, today. */
export async function placePurchaseOrder(id: string): Promise<PurchaseOrderRecord> {
  const { data } = await apiClient.post<PurchaseOrderRecord>(paths.order(id), {});
  return data;
}

export async function cancelPurchaseOrder(
  id: string,
  reason: string,
): Promise<PurchaseOrderRecord> {
  const { data } = await apiClient.post<PurchaseOrderRecord>(paths.cancel(id), {
    cancel_reason: reason,
  });
  return data;
}

/** Ends a part-received order whose rest will not arrive. */
export async function closePurchaseOrder(id: string, reason: string): Promise<PurchaseOrderRecord> {
  const { data } = await apiClient.post<PurchaseOrderRecord>(paths.close(id), {
    closed_short_reason: reason,
  });
  return data;
}

/** Records a delivery; a retry with the same key replays the first answer. */
export async function receivePurchaseOrder(
  id: string,
  input: PurchaseReceiveInput,
  idempotencyKey: string,
): Promise<PurchaseReceiptRecord> {
  const { data } = await apiClient.post<PurchaseReceiptRecord>(paths.receive(id), input, {
    idempotencyKey,
  });
  return data;
}

export async function fetchReceiptPage(
  id: string,
  query: PurchaseReceiptQuery = {},
): Promise<Page<PurchaseReceiptRecord>> {
  return fetchPage<PurchaseReceiptRecord>(apiClient, paths.receipts(id), {
    query: toInventoryQueryParams(query),
  });
}

/** Ordered, received and billed side by side. */
export async function fetchPurchaseOrderMatch(id: string): Promise<PurchaseOrderMatch> {
  const { data } = await apiClient.get<PurchaseOrderMatch>(paths.match(id));
  return data;
}

export async function downloadPurchaseOrder(id: string): Promise<Blob> {
  return apiClient.downloadBlob(paths.pdf(id));
}

/** The active stock items of one campus, which its orders can name. */
export async function fetchOrderableStockItems(
  campusId: string,
): Promise<WholeList<OrderableStockItem>> {
  return fetchWholeList<OrderableStockItem>(apiClient, paths.stockItems, "name", {
    campus_id: campusId,
    status: "active",
  });
}
