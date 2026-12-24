/**
 * The inventory paths (each resource's `urls.py` under `apps/api/apps/inventory_assets/`, module
 * doc §16), read through `endpoints.inventory`; kept in their own file so `endpoints.ts` stays
 * under the 400-line cap.
 */

const suppliers = "/suppliers";
const assetCategories = "/asset-categories";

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
} as const;
