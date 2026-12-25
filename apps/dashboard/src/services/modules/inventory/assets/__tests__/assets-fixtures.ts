import type { Page } from "@schoolhub/types";

import type { AssetAssignmentRecord } from "@/services/modules/inventory/asset-assignments";
import type { AssetMaintenanceRecord } from "@/services/modules/inventory/asset-maintenance";
import type { AssetRecord } from "../assets-type";

export const ASSET_ID = "7a1f0c2e-6b3d-4a58-9c10-2d3e4f5a6b70";
export const OTHER_ASSET_ID = "8b2f1d3f-7c4e-4b69-8d21-3e4f5a6b7c81";
export const CAMPUS_ID = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
export const OTHER_CAMPUS_ID = "2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a";
export const STAFF_ID = "9c3f2e4a-8d5f-4c7a-9e32-4f5a6b7c8d92";
export const ROOM_ID = "ad4f3f5b-9e6a-4d8b-8f43-5a6b7c8d9ea3";
export const ASSIGNMENT_ID = "be5a4a6c-0f7b-4e9c-9a54-6b7c8d9eafb4";
export const MAINTENANCE_ID = "cf6b5b7d-1a8c-4fad-8b65-7c8d9eafb0c5";

/** An asset in store, as `GET /assets` returns it. */
export function assetRecord(overrides: Partial<AssetRecord> = {}): AssetRecord {
  return {
    id: ASSET_ID,
    asset_tag: "AST-2026-00001",
    name: "Dell Latitude",
    asset_category_id: null,
    serial_no: "SN-100",
    campus_id: CAMPUS_ID,
    supplier_id: null,
    purchase_order_id: null,
    purchase_date: "2026-03-31",
    purchase_cost: "150000.00",
    warranty_expiry: null,
    photo_file_id: null,
    condition: "good",
    status: "in_store",
    holder_staff_id: null,
    holder_room_id: null,
    holder_name: null,
    disposed_on: null,
    disposed_by: null,
    disposal_reason: "",
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}

/** A staff member holding `assetRecord()`, as `GET /asset-assignments` returns it. */
export function assignmentRecord(
  overrides: Partial<AssetAssignmentRecord> = {},
): AssetAssignmentRecord {
  return {
    id: ASSIGNMENT_ID,
    asset_id: ASSET_ID,
    asset_tag: "AST-2026-00001",
    asset_name: "Dell Latitude",
    assignee_type: "staff",
    staff_id: STAFF_ID,
    room_id: null,
    holder_name: "Ayesha Khan",
    assigned_on: "2026-12-01",
    due_back_on: null,
    returned_on: null,
    condition_on_return: null,
    status: "active",
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}

/** A finished repair, as `GET /asset-maintenance` returns it. */
export function maintenanceRecord(
  overrides: Partial<AssetMaintenanceRecord> = {},
): AssetMaintenanceRecord {
  return {
    id: MAINTENANCE_ID,
    asset_id: ASSET_ID,
    asset_tag: "AST-2026-00001",
    asset_name: "Dell Latitude",
    maintenance_type: "repair",
    description: "",
    status: "completed",
    scheduled_on: null,
    performed_on: "2026-12-05",
    next_due_on: null,
    started_at: null,
    finished_at: null,
    completed_by: null,
    reported_by: null,
    fault_description: "Cracked screen",
    supplier_id: null,
    supplier_name: null,
    cost: "4500.00",
    tax_amount: null,
    expense_category_id: null,
    payment_method: null,
    expense_id: null,
    expense_status: null,
    created_at: "2026-12-05T09:00:00Z",
    updated_at: "2026-12-05T09:00:00Z",
    ...overrides,
  };
}

export function onePage<T>(items: T[]): Page<T> {
  return {
    items,
    pagination: { page: 1, page_size: 10, total_count: items.length, total_pages: 1 },
  };
}
