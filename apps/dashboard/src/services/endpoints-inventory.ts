/**
 * The inventory paths (each resource's `urls.py` under `apps/api/apps/inventory_assets/`, module
 * doc §16), read through `endpoints.inventory`; kept in their own file so `endpoints.ts` stays
 * under the 400-line cap.
 */

const suppliers = "/suppliers";
const assetCategories = "/asset-categories";
const assets = "/assets";
const assetAssignments = "/asset-assignments";
const assetMaintenance = "/asset-maintenance";
const myAssets = "/my-assets";
const stockItems = "/stock-items";
const stockMovements = "/stock-movements";

export const inventoryEndpoints = {
  settings: "/inventory/settings",
  approverRoles: "/inventory/approver-roles",
  suppliers: {
    list: suppliers,
    detail: (id: string) => `${suppliers}/${id}`,
  },
  assetCategories: {
    list: assetCategories,
    detail: (id: string) => `${assetCategories}/${id}`,
  },
  assets: {
    list: assets,
    detail: (id: string) => `${assets}/${id}`,
    photo: (id: string) => `${assets}/${id}/photo`,
    assign: (id: string) => `${assets}/${id}:assign`,
    dispose: (id: string) => `${assets}/${id}:dispose`,
    recover: (id: string) => `${assets}/${id}:recover`,
    bulkAssign: `${assets}:bulk-assign`,
    import: `${assets}:import`,
    printLabels: `${assets}:print-labels`,
    labelFile: (jobId: string) => `${assets}/label-jobs/${jobId}/file`,
  },
  assetAssignments: {
    list: assetAssignments,
    return: (id: string) => `${assetAssignments}/${id}:return`,
  },
  assetMaintenance: {
    list: assetMaintenance,
    detail: (id: string) => `${assetMaintenance}/${id}`,
    start: (id: string) => `${assetMaintenance}/${id}:start`,
    complete: (id: string) => `${assetMaintenance}/${id}:complete`,
    cancel: (id: string) => `${assetMaintenance}/${id}:cancel`,
    postExpense: (id: string) => `${assetMaintenance}/${id}:post-expense`,
  },
  myAssets: {
    list: myAssets,
    reportFault: (assetId: string) => `${myAssets}/${assetId}:report-fault`,
  },
  stockItems: {
    list: stockItems,
    detail: (id: string) => `${stockItems}/${id}`,
    purchaseHistory: (id: string) => `${stockItems}/${id}/purchase-history`,
  },
  stockMovements: {
    list: stockMovements,
    transfer: `${stockMovements}:transfer`,
  },
} as const;
