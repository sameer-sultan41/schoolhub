import type { QueryParams } from "@schoolhub/api-client";

import { changedFields, toInventoryQueryParams } from "@/services/shared/inventory";
import { isPositiveQuantity, toHundredths } from "@/services/shared/quantity";
import type { StockItemFormValues } from "./stock-items.schema";
import type {
  StockItemInput,
  StockItemQuery,
  StockItemRecord,
  StockItemUpdateInput,
} from "./stock-items-type";

/** The stock items' pure helpers: plain data in, plain data out. */

export function toStockItemQueryParams(query: StockItemQuery): QueryParams {
  return toInventoryQueryParams(query, {
    status: query.status,
    asset_category_id: query.categoryId,
    campus_id: query.campusId,
    below_reorder: query.belowReorder,
  });
}

/** Mirrors the list's `below_reorder` filter: at or below the reorder level. */
export function isBelowReorder(
  item: Pick<StockItemRecord, "current_quantity" | "reorder_level">,
): boolean {
  return (
    (toHundredths(item.current_quantity) ?? 0) <= (toHundredths(item.reorder_level ?? "0") ?? 0)
  );
}

export function hasStock(item: Pick<StockItemRecord, "current_quantity">): boolean {
  return isPositiveQuantity(item.current_quantity);
}

/** Whether `candidate` can receive a transfer from `item`: the same SKU, whatever its case, and
 * the same unit, on another campus, and active. */
export function isTransferTarget(candidate: StockItemRecord, item: StockItemRecord): boolean {
  const sku = item.sku ?? "";
  return (
    sku !== "" &&
    candidate.campus_id !== item.campus_id &&
    candidate.status !== "inactive" &&
    candidate.unit === item.unit &&
    (candidate.sku ?? "").toUpperCase() === sku.toUpperCase()
  );
}

export function defaultStockItemFormValues(): StockItemFormValues {
  return {
    name: "",
    sku: "",
    asset_category_id: "",
    unit: "",
    campus_id: "",
    storage_location: "",
    reorder_level: "",
    opening_quantity: "",
    opening_unit_cost: "",
  };
}

export function recordToStockItemFormValues(record: StockItemRecord): StockItemFormValues {
  return {
    name: record.name,
    sku: record.sku ?? "",
    asset_category_id: record.asset_category_id ?? "",
    unit: record.unit,
    campus_id: record.campus_id,
    storage_location: record.storage_location ?? "",
    reorder_level: record.reorder_level ?? "",
    opening_quantity: "",
    opening_unit_cost: "",
  };
}

/** The fields a new item and an edit both send; a blank reorder level is 0. */
function buildEditableFields(values: StockItemFormValues) {
  return {
    name: values.name.trim(),
    sku: values.sku.trim(),
    asset_category_id: values.asset_category_id || null,
    unit: values.unit.trim(),
    storage_location: values.storage_location.trim(),
    reorder_level: values.reorder_level.trim() || "0",
  };
}

/** Form values -> the create body; an item with no opening stock sends neither opening field. */
export function buildStockItemInput(values: StockItemFormValues): StockItemInput {
  const input: StockItemInput = { ...buildEditableFields(values), campus_id: values.campus_id };
  const quantity = values.opening_quantity.trim();
  const unitCost = values.opening_unit_cost.trim();
  if (isPositiveQuantity(quantity)) {
    input.opening_quantity = quantity;
    if (unitCost !== "") input.opening_unit_cost = unitCost;
  }
  return input;
}

/** An edit's PATCH body: only what differs from `initial`, the values the form started from. */
export function buildStockItemUpdateInput(
  values: StockItemFormValues,
  initial: StockItemFormValues,
): StockItemUpdateInput {
  return changedFields(buildEditableFields(values), buildEditableFields(initial));
}
