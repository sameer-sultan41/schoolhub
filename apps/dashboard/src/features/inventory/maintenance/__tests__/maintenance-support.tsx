import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";

import { MANAGER, stubAssetReads } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type AssetMaintenanceRecord, type ExpenseCategoryRecord } from "@/services";
import {
  maintenanceRecord,
  onePage,
} from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  EXPENSE_CATEGORY_ID,
  inventorySettings,
} from "@/services/modules/inventory/inventory-settings/__tests__/inventory-settings-fixtures";

/** What the maintenance tests share. Each test file mocks `@/services` itself, before this loads. */

/** A store keeper: no key to finance's expense categories. */
export const KEEPER: PermissionKey[] = [
  ...MANAGER,
  "inventory.maintenance.create",
  "inventory.maintenance.update",
  "inventory.setting.view",
];
export const KEEPER_WITH_FINANCE: PermissionKey[] = [...KEEPER, "fees.expense.view"];

export const REPAIRS_CATEGORY: ExpenseCategoryRecord = {
  id: EXPENSE_CATEGORY_ID,
  name: "Repairs",
  code: "5100",
  ledger_account: "30000000-0000-4000-8000-0000000000aa",
  is_active: true,
  created_at: "2026-12-01T09:00:00Z",
  updated_at: "2026-12-01T09:00:00Z",
};

/** Work under way, with nothing said about its cost. */
export function inProgressRecord(overrides: Partial<AssetMaintenanceRecord> = {}) {
  return maintenanceRecord({
    status: "in_progress",
    performed_on: null,
    cost: null,
    fault_description: "",
    ...overrides,
  });
}

/** Signs in with `permissions` and answers every read the maintenance screens make for `record`. */
export function stubMaintenanceReads(
  permissions: PermissionKey[] = KEEPER,
  record: AssetMaintenanceRecord = maintenanceRecord(),
  defaultCategoryId: string | null = null,
) {
  stubAssetReads(permissions);
  const services = jest.mocked(Services);
  services.assetMaintenance.fetchMaintenancePage.mockResolvedValue(onePage([record]));
  services.assetMaintenance.fetchMaintenance.mockResolvedValue(record);
  services.inventorySettings.fetchSettings.mockResolvedValue(
    inventorySettings({ default_expense_category_id: defaultCategoryId }),
  );
  services.expenseCategories.fetchExpenseCategoryOptions.mockResolvedValue([REPAIRS_CATEGORY]);
}

/** A refusal that names no field. */
export function codeRefusal(code: string, status = 422) {
  return new ApiError({ code, message: "Refused.", status, url: "/asset-maintenance" });
}
