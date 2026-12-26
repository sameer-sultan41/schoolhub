import type { ApproverRole, InventorySettings } from "../inventory-settings-type";

export const PRINCIPAL_ROLE: ApproverRole = {
  id: "20000000-0000-4000-8000-000000000001",
  name: "Principal",
};
export const OWNER_ROLE: ApproverRole = {
  id: "20000000-0000-4000-8000-000000000002",
  name: "School Owner",
};
/** A role that was deleted, or lost the approve key, after a tier named it. */
export const REMOVED_ROLE_ID = "20000000-0000-4000-8000-000000000009";

export const EXPENSE_CATEGORY_ID = "30000000-0000-4000-8000-000000000001";

/** `GET /inventory/settings`: two tiers, the last without a limit. */
export function inventorySettings(overrides: Partial<InventorySettings> = {}): InventorySettings {
  return {
    asset_tag_pattern: "AST-{year}-{seq:05d}",
    po_no_pattern: "PO-{year}-{seq:04d}",
    po_auto_approve_limit: "5000.00",
    po_approval_tiers: [
      { up_to: "50000.00", role_ids: [PRINCIPAL_ROLE.id] },
      { up_to: null, role_ids: [OWNER_ROLE.id] },
    ],
    po_approval_tiers_malformed: false,
    stock_requests_need_approval: true,
    default_expense_category_id: null,
    ...overrides,
  };
}
