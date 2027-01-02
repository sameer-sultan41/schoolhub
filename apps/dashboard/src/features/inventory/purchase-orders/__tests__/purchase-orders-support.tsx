import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { screen, within } from "@testing-library/react";

import { CAMPUSES, TIME_ZONE } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type SchoolSettingsRecord } from "@/services";
import { categoryRecord } from "@/services/modules/inventory/asset-categories/__tests__/asset-categories-fixtures";
import { onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { inventorySettings } from "@/services/modules/inventory/inventory-settings/__tests__/inventory-settings-fixtures";
import {
  ASSET_CATEGORY_ID,
  EXPENSE_CATEGORY_ID,
  matchRecord,
  orderListRecord,
  orderRecord,
  OTHER_STOCK_ITEM_ID,
  receiptRecord,
  STOCK_ITEM_ID,
} from "@/services/modules/inventory/purchase-orders/__tests__/purchase-orders-fixtures";
import { stockItemRecord } from "@/services/modules/inventory/stock-items/__tests__/stock-items-fixtures";
import { supplierRecord } from "@/services/modules/inventory/suppliers/__tests__/suppliers-fixtures";
import { buildUser } from "@/test-utils";

/** What the purchase order tests share. Each file mocks `@/services` itself, before this loads. */

export const ORDER_VIEWER: PermissionKey[] = [
  "inventory.purchase-order.view",
  "inventory.stock-item.view",
  "inventory.asset-category.view",
  "inventory.supplier.view",
  "school.campus.view",
  "school.settings.view",
];
/** The store keeper: writes, orders and receives, and cannot approve. */
export const PURCHASER: PermissionKey[] = [
  ...ORDER_VIEWER,
  "inventory.purchase-order.create",
  "inventory.purchase-order.update",
  "inventory.purchase-order.receive",
];
export const APPROVER: PermissionKey[] = [...ORDER_VIEWER, "inventory.purchase-order.approve"];

const STOCK = [
  stockItemRecord({ id: STOCK_ITEM_ID, name: "A4 paper", unit: "ream" }),
  stockItemRecord({ id: OTHER_STOCK_ITEM_ID, name: "Chalk", sku: "CHK-1", unit: "box" }),
];

export const EXPENSE_CATEGORY = {
  id: EXPENSE_CATEGORY_ID,
  name: "Supplies",
  code: "5100",
  ledger_account: "30000000-0000-4000-8000-0000000000aa",
  is_active: true,
  created_at: "2026-12-01T09:00:00Z",
  updated_at: "2026-12-01T09:00:00Z",
};

/** The API's answer to any finance read while the module is off for the school. */
export function financeOff() {
  return new ApiError({
    code: "module_disabled",
    message: "This module is not enabled for your school.",
    status: 403,
    url: "/expense-categories",
    details: [],
  });
}

/** A request that got no answer: the server may have done what it asked. */
export function lostAnswer() {
  return new ApiError({ code: "network_error", message: "", status: 0, url: "/purchase-orders" });
}

/** Signs in with `permissions` and answers every read the purchase order screens make. */
export function stubOrderReads(permissions: PermissionKey[]) {
  const services = jest.mocked(Services);
  services.auth.fetchCurrentUser.mockResolvedValue(buildUser(permissions));
  services.purchaseOrders.fetchPurchaseOrderPage.mockResolvedValue(onePage([orderListRecord()]));
  services.purchaseOrders.fetchPurchaseOrder.mockResolvedValue(orderRecord());
  services.purchaseOrders.fetchReceiptPage.mockResolvedValue(onePage([receiptRecord()]));
  services.purchaseOrders.fetchPurchaseOrderMatch.mockResolvedValue(matchRecord());
  services.stockItems.fetchOrderableStockItems.mockImplementation((_campusId, search) =>
    Promise.resolve(
      onePage(STOCK.filter(({ name }) => name.toLowerCase().includes(search.toLowerCase()))),
    ),
  );
  services.purchaseInvoices.fetchInvoicePage.mockResolvedValue(onePage([]));
  services.assetCategories.fetchAssetCategories.mockResolvedValue({
    items: [categoryRecord({ id: ASSET_CATEGORY_ID, name: "Computers" })],
    isTruncated: false,
  });
  services.suppliers.fetchAllSuppliers.mockResolvedValue({
    items: [supplierRecord()],
    isTruncated: false,
  });
  services.expenseCategories.fetchExpenseCategoryOptions.mockResolvedValue([EXPENSE_CATEGORY]);
  services.inventorySettings.fetchSettings.mockResolvedValue(inventorySettings());
  services.dashboard.fetchCampuses.mockResolvedValue(CAMPUSES);
  services.schoolSettings.fetchSchoolSettings.mockResolvedValue({
    timezone: TIME_ZONE,
  } as SchoolSettingsRecord);
}

/** Queries within line `index` of the order form, counted from 1. */
export const lineOf = (index: number, kind: "stock item" | "asset") =>
  within(screen.getByRole("group", { name: `Line ${index}: ${kind}` }));
