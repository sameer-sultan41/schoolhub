import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the inventory screens' tests share (`jest.requireActual` it). */
export function inventoryServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    suppliers: [
      "fetchSupplierPage",
      "fetchAllSuppliers",
      "createSupplier",
      "updateSupplier",
      "setSupplierStatus",
    ],
    assetCategories: ["fetchAssetCategories", "createAssetCategory", "updateAssetCategory"],
    inventorySettings: ["fetchSettings", "updateSettings", "fetchApproverRoles"],
    expenseCategories: ["fetchExpenseCategoryOptions"],
    assets: [
      "fetchAssetPage",
      "fetchAsset",
      "fetchAssetPhotoUrl",
      "createAsset",
      "updateAsset",
      "assignAsset",
      "bulkAssignAssets",
      "disposeAsset",
      "recoverAsset",
      "triggerAssetImport",
      "triggerLabelPrint",
      "fetchLabelSheetUrl",
    ],
    assetAssignments: ["fetchAssignmentPage", "returnAsset"],
    assetMaintenance: [
      "fetchMaintenancePage",
      "fetchMaintenance",
      "createMaintenance",
      "updateMaintenance",
      "startMaintenance",
      "completeMaintenance",
      "cancelMaintenance",
      "postMaintenanceExpense",
    ],
    myAssets: ["fetchMyAssetPage", "reportFault"],
    dashboard: ["fetchCampuses"],
    files: ["uploadFile"],
    jobs: ["fetchJob", "fetchFileDownloadUrl"],
    rooms: ["fetchActiveRooms"],
    schoolSettings: ["fetchSchoolSettings"],
    staff: ["fetchStaffPage"],
  });
}
