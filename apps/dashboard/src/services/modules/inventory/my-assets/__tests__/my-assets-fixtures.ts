import {
  ASSET_ID,
  OTHER_ASSET_ID,
} from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import type { MyAssetRecord } from "../my-assets-type";

/** An asset the signed-in teacher holds, as `GET /my-assets` returns it. */
export function myAssetRecord(overrides: Partial<MyAssetRecord> = {}): MyAssetRecord {
  return {
    asset_id: ASSET_ID,
    asset_tag: "AST-2026-00001",
    asset_name: "Dell Latitude",
    category_name: "Laptops",
    serial_no: "SN-100",
    asset_status: "assigned",
    assigned_on: "2026-12-01",
    due_back_on: "2027-03-31",
    repair_status: null,
    ...overrides,
  };
}

/** A second one, already in repair and with no date to give it back. */
export const inRepairRecord = myAssetRecord({
  asset_id: OTHER_ASSET_ID,
  asset_tag: "AST-2026-00002",
  asset_name: "Epson Projector",
  category_name: null,
  serial_no: "",
  asset_status: "under_maintenance",
  due_back_on: null,
  repair_status: "in_progress",
});
