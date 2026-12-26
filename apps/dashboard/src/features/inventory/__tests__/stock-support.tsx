import type { PermissionKey } from "@schoolhub/types";

import { CAMPUSES } from "@/features/inventory/assets/__tests__/assets-support";
import { Services } from "@/services";
import { onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { inventorySettings } from "@/services/modules/inventory/inventory-settings/__tests__/inventory-settings-fixtures";
import {
  adjustmentRecord,
  CHALK_ITEM,
} from "@/services/modules/inventory/stock-adjustments/__tests__/stock-adjustments-fixtures";
import {
  auditItem,
  auditRecord,
  countedItem,
} from "@/services/modules/inventory/stock-audits/__tests__/stock-audits-fixtures";
import {
  CATALOG,
  requestRecord,
} from "@/services/modules/inventory/stock-requests/__tests__/stock-requests-fixtures";
import { buildUser } from "@/test-utils";

/** What the stock screens' tests share. Each test file mocks `@/services` itself. */

const EVERY_STAFF: PermissionKey[] = [
  "inventory.stock-request.view",
  "inventory.stock-request.create",
  "school.campus.view",
];
/** Holds the campus key, though `/campuses` answers an `assigned` role with an empty list. */
export const TEACHER: PermissionKey[] = EVERY_STAFF;
/** The stock keys of `store_keeper` (`inventory_assets/permissions.py`). */
export const KEEPER: PermissionKey[] = [
  ...EVERY_STAFF,
  "inventory.setting.view",
  "inventory.asset-category.view",
  "inventory.stock-item.view",
  "inventory.stock-movement.adjust",
  "inventory.stock-request.fulfil",
  "inventory.stock-adjustment.view",
  "inventory.stock-audit.view",
  "inventory.stock-audit.create",
  "inventory.stock-audit.update",
];
/** The stock keys of `school_admin` that decide. */
export const APPROVER: PermissionKey[] = [
  ...EVERY_STAFF,
  "inventory.setting.view",
  "inventory.stock-request.approve",
  "inventory.stock-adjustment.view",
  "inventory.stock-adjustment.approve",
  "inventory.stock-audit.view",
];

/** Signs in with `permissions` and answers every read the stock screens make. */
export function stubStockReads(permissions: PermissionKey[]) {
  const services = jest.mocked(Services);
  services.auth.fetchCurrentUser.mockResolvedValue(buildUser(permissions));
  services.dashboard.fetchCampuses.mockResolvedValue(CAMPUSES);
  services.inventorySettings.fetchSettings.mockResolvedValue(
    inventorySettings({ stock_requests_need_approval: true }),
  );
  services.assetCategories.fetchAssetCategories.mockResolvedValue({
    items: [],
    isTruncated: false,
  });
  services.stockRequests.fetchRequestPage.mockResolvedValue(onePage([requestRecord()]));
  services.stockRequests.fetchRequest.mockResolvedValue(requestRecord());
  services.stockRequests.fetchCatalogCampuses.mockResolvedValue(CAMPUSES);
  services.stockRequests.fetchCatalogPage.mockResolvedValue(onePage(CATALOG));
  services.stockRequests.fetchOwnRequesterId.mockResolvedValue(null);
  services.stockAdjustments.fetchAdjustmentPage.mockResolvedValue(onePage([adjustmentRecord()]));
  services.stockItems.fetchStockItemPage.mockResolvedValue(onePage([CHALK_ITEM]));
  services.inventoryStockAudits.fetchAuditPage.mockResolvedValue(onePage([auditRecord()]));
  services.inventoryStockAudits.fetchAudit.mockResolvedValue(auditRecord());
  services.inventoryStockAudits.fetchAuditItems.mockResolvedValue({
    items: [countedItem(), auditItem()],
    isTruncated: false,
  });
}
