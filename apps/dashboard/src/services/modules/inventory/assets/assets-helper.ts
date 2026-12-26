import type { QueryParams } from "@schoolhub/api-client";

import { changedFields, toInventoryQueryParams } from "@/services/shared/inventory";
import type { AssetFormValues, AssignFormValues } from "./assets.schema";
import type {
  AssetHandoverInput,
  AssetInput,
  AssetQuery,
  AssetRecord,
  AssetStatus,
  AssetUpdateInput,
} from "./assets-type";

/** The assets' pure helpers: plain data in, plain data out. */

export function toAssetQueryParams(query: AssetQuery): QueryParams {
  return toInventoryQueryParams(query, {
    status: query.status,
    asset_category_id: query.categoryId,
    campus_id: query.campusId,
    supplier_id: query.supplierId,
    holder_staff_id: query.holderStaffId,
    room_id: query.roomId,
    needs_details: query.needsDetails,
  });
}

/** The actions whose offer depends on the asset's status; the server decides in the end. */
export type AssetAction = "assign" | "dispose" | "markLost" | "recover" | "changeCampus";

const ACTION_STATUSES: Readonly<Record<AssetAction, readonly AssetStatus[]>> = {
  assign: ["in_store"],
  dispose: ["in_store", "lost"],
  markLost: ["in_store"],
  recover: ["lost"],
  changeCampus: ["in_store"],
};

export function isActionAllowed(action: AssetAction, status: AssetStatus): boolean {
  return ACTION_STATUSES[action].includes(status);
}

const GONE_STATUSES: readonly AssetStatus[] = ["disposed", "lost"];

/** Whether the school no longer has an asset in this status. */
export function isAssetGone(status: AssetStatus): boolean {
  return GONE_STATUSES.includes(status);
}

/** Mirrors the list's `needs_details` filter: in the school's hands with no serial number. */
export function needsDetails(asset: Pick<AssetRecord, "serial_no" | "status">): boolean {
  return !asset.serial_no && !isAssetGone(asset.status);
}

export function defaultAssetFormValues(): AssetFormValues {
  return {
    asset_tag: "",
    name: "",
    asset_category_id: "",
    serial_no: "",
    campus_id: "",
    supplier_id: "",
    purchase_date: "",
    purchase_cost: "",
    warranty_expiry: "",
    condition: "good",
    photo_file_id: "",
  };
}

export function recordToAssetFormValues(record: AssetRecord): AssetFormValues {
  return {
    asset_tag: record.asset_tag ?? "",
    name: record.name,
    asset_category_id: record.asset_category_id ?? "",
    serial_no: record.serial_no ?? "",
    campus_id: record.campus_id,
    supplier_id: record.supplier_id ?? "",
    purchase_date: record.purchase_date ?? "",
    purchase_cost: record.purchase_cost ?? "",
    warranty_expiry: record.warranty_expiry ?? "",
    condition: record.condition ?? "good",
    photo_file_id: record.photo_file_id ?? "",
  };
}

/** Form values -> the create body; a blank tag is left to the server, a blank reference is none. */
export function buildAssetInput(values: AssetFormValues): AssetInput {
  return {
    asset_tag: values.asset_tag.trim(),
    name: values.name.trim(),
    asset_category_id: values.asset_category_id || null,
    serial_no: values.serial_no.trim(),
    campus_id: values.campus_id,
    supplier_id: values.supplier_id || null,
    purchase_date: values.purchase_date || null,
    purchase_cost: values.purchase_cost.trim() || null,
    warranty_expiry: values.warranty_expiry || null,
    condition: values.condition,
    photo_file_id: values.photo_file_id || null,
  };
}

/** An edit's PATCH body: only what differs from `initial`, the values the form started from. */
export function buildAssetUpdateInput(
  values: AssetFormValues,
  initial: AssetFormValues,
): AssetUpdateInput {
  return changedFields(buildAssetInput(values), buildAssetInput(initial));
}

export function defaultAssignFormValues(today = ""): AssignFormValues {
  return { assignee_type: "staff", staff_id: "", room_id: "", assigned_on: today, due_back_on: "" };
}

/** Form values -> the handover, with only the key of the assignee the switch is on. */
export function buildHandoverInput(values: AssignFormValues): AssetHandoverInput {
  const dates = { assigned_on: values.assigned_on, due_back_on: values.due_back_on || null };
  return values.assignee_type === "staff"
    ? { ...dates, staff_id: values.staff_id }
    : { ...dates, room_id: values.room_id };
}
