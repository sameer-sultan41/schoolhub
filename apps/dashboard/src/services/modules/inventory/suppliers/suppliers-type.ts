import type { ApiSchemas } from "@schoolhub/api-client";

import type { InventoryListQuery } from "@/services/shared/inventory";

/** The generated wire shapes (ADR-0017). */
export type SupplierRecord = ApiSchemas["Supplier"];
export type SupplierStatus = ApiSchemas["SupplierStatusEnum"];
export type SupplierTag = ApiSchemas["SupplierTagEnum"];

type SupplierServerField = "id" | "created_at" | "updated_at";

/** A new supplier is active; its status moves only through `setSupplierStatus`. */
export type SupplierInput = Omit<SupplierRecord, SupplierServerField | "status">;
export type SupplierUpdateInput = Omit<
  ApiSchemas["PatchedSupplier"],
  SupplierServerField | "status"
>;

/** `GET /suppliers` filters (`SupplierFilterSet`). */
export interface SupplierQuery extends InventoryListQuery {
  status?: SupplierStatus;
  tag?: SupplierTag;
}
