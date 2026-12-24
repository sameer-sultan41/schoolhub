import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the inventory screens' tests share (`jest.requireActual` it). */
export function inventoryServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    suppliers: ["fetchSupplierPage", "createSupplier", "updateSupplier", "setSupplierStatus"],
    assetCategories: ["fetchAssetCategories", "createAssetCategory", "updateAssetCategory"],
    inventorySettings: ["fetchSettings", "updateSettings", "fetchApproverRoles"],
    expenseCategories: ["fetchExpenseCategoryOptions"],
  });
}
