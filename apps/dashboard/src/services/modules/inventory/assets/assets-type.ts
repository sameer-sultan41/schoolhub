import type { ApiSchemas } from "@schoolhub/api-client";

import type { InventoryListQuery } from "@/services/shared/inventory";

/** The generated wire shapes (ADR-0017). */
export type AssetRecord = ApiSchemas["Asset"];
export type AssetStatus = ApiSchemas["AssetStatusEnum"];
export type AssetCondition = ApiSchemas["AssetConditionEnum"];
export type AssetDisposalOutcome = ApiSchemas["AssetDisposalOutcomeEnum"];

/** The server's own fields: a status and a holder change only through the actions. */
type AssetServerField =
  | "id"
  | "purchase_order_id"
  | "status"
  | "holder_staff_id"
  | "holder_room_id"
  | "holder_name"
  | "disposed_on"
  | "disposed_by"
  | "disposal_reason"
  | "created_at"
  | "updated_at";

export type AssetInput = Omit<AssetRecord, AssetServerField>;
export type AssetUpdateInput = Omit<ApiSchemas["PatchedAsset"], AssetServerField>;

/** Exactly one of a staff member and a room: the other key is left out. */
export type AssetHandoverInput = { assigned_on: string; due_back_on: string | null } & (
  { staff_id: string; room_id?: never } | { room_id: string; staff_id?: never }
);

/** `GET /assets` filters (`AssetFilterSet`). */
export interface AssetQuery extends InventoryListQuery {
  status?: AssetStatus;
  categoryId?: string;
  campusId?: string;
  supplierId?: string;
  holderStaffId?: string;
  roomId?: string;
  needsDetails?: boolean;
}
