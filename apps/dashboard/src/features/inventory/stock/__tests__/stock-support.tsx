import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";

import {
  CAMPUSES,
  stubAssetReads,
  VIEWER as REGISTER_VIEWER,
} from "@/features/inventory/assets/__tests__/assets-support";
import { Services } from "@/services";
import { onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  purchaseRecord,
  stockItemRecord,
  targetItemRecord,
} from "@/services/modules/inventory/stock-items/__tests__/stock-items-fixtures";
import { movementRecord } from "@/services/modules/inventory/stock-movements/__tests__/stock-movements-fixtures";

/** What the stock tests share. Each test file mocks `@/services` itself, before this loads. */

/** A role that opens stock and may change nothing. */
export const VIEWER: PermissionKey[] = [...REGISTER_VIEWER, "inventory.stock-item.view"];
/** The store keeper's stock keys. */
export const KEEPER: PermissionKey[] = [
  ...VIEWER,
  "inventory.stock-item.create",
  "inventory.stock-item.update",
  "inventory.stock-movement.view",
  "inventory.stock-movement.create",
];

export const without = (keys: PermissionKey[], ...left: PermissionKey[]) =>
  keys.filter((key) => !left.includes(key));

/** Signs in with `permissions` and answers every read the stock screens make. */
export function stubStockReads(permissions: PermissionKey[]) {
  const services = jest.mocked(Services);
  stubAssetReads(permissions);
  services.stockItems.fetchStockItemPage.mockResolvedValue(onePage([stockItemRecord()]));
  services.stockItems.fetchStockItem.mockResolvedValue(stockItemRecord());
  services.stockItems.fetchStockPurchasePage.mockResolvedValue(onePage([purchaseRecord()]));
  services.stockItems.fetchTransferTargets.mockResolvedValue({
    items: [targetItemRecord()],
    isTruncated: false,
  });
  services.stockMovements.fetchStockMovementPage.mockResolvedValue(onePage([movementRecord()]));
}

/** Answers the active-campus read with the main campus alone, the city campus being closed. */
export function closeCityCampus() {
  jest
    .mocked(Services.dashboard.fetchCampuses)
    .mockImplementation((query) => Promise.resolve(query ? CAMPUSES.slice(0, 1) : CAMPUSES));
}

/** A request whose answer never arrived: the server may have done the work. */
export function lostAnswer() {
  return new ApiError({ code: "network_error", message: "", status: 0, url: "/stock-movements" });
}
