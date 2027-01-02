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
const stockRequests = "/stock-requests";
const stockAdjustments = "/stock-adjustments";
const stockAudits = "/inventory-stock-audits";
const purchaseOrders = "/purchase-orders";
const purchaseInvoices = "/purchase-invoices";
const reports = "/inventory/reports";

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
    correctOpeningCost: (id: string) => `${stockItems}/${id}:correct-opening-cost`,
    import: `${stockItems}:import`,
  },
  stockMovements: {
    list: stockMovements,
    transfer: `${stockMovements}:transfer`,
  },
  stockRequests: {
    list: stockRequests,
    detail: (id: string) => `${stockRequests}/${id}`,
    catalog: "/stock-catalog",
    catalogCampuses: "/stock-catalog/campuses",
    approve: (id: string) => `${stockRequests}/${id}:approve`,
    reject: (id: string) => `${stockRequests}/${id}:reject`,
    cancel: (id: string) => `${stockRequests}/${id}:cancel`,
    issue: (id: string) => `${stockRequests}/${id}:issue`,
  },
  stockAdjustments: {
    list: stockAdjustments,
    approve: (id: string) => `${stockAdjustments}/${id}:approve`,
    reject: (id: string) => `${stockAdjustments}/${id}:reject`,
  },
  stockAudits: {
    list: stockAudits,
    detail: (id: string) => `${stockAudits}/${id}`,
    items: (id: string) => `${stockAudits}/${id}/items`,
    close: (id: string) => `${stockAudits}/${id}:close`,
    cancel: (id: string) => `${stockAudits}/${id}:cancel`,
  },
  purchaseOrders: {
    list: purchaseOrders,
    detail: (id: string) => `${purchaseOrders}/${id}`,
    receipts: (id: string) => `${purchaseOrders}/${id}/receipts`,
    match: (id: string) => `${purchaseOrders}/${id}/match`,
    pdf: (id: string) => `${purchaseOrders}/${id}/pdf`,
    submit: (id: string) => `${purchaseOrders}/${id}:submit`,
    approve: (id: string) => `${purchaseOrders}/${id}:approve`,
    reject: (id: string) => `${purchaseOrders}/${id}:reject`,
    order: (id: string) => `${purchaseOrders}/${id}:order`,
    receive: (id: string) => `${purchaseOrders}/${id}:receive`,
    close: (id: string) => `${purchaseOrders}/${id}:close`,
    cancel: (id: string) => `${purchaseOrders}/${id}:cancel`,
  },
  purchaseInvoices: {
    list: purchaseInvoices,
    detail: (id: string) => `${purchaseInvoices}/${id}`,
    file: (id: string) => `${purchaseInvoices}/${id}/file`,
    postExpense: (id: string) => `${purchaseInvoices}/${id}:post-expense`,
  },
  reports: {
    kind: (kind: string) => `${reports}/${kind}`,
    export: (kind: string) => `${reports}/${kind}:export`,
    exportFile: (jobId: string) => `/inventory/report-exports/${jobId}/file`,
  },
  insights: {
    reorder: "/inventory/insights/reorder",
    maintenance: "/inventory/insights/maintenance",
  },
} as const;
