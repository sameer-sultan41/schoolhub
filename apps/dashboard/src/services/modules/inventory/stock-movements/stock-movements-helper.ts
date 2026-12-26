import type { QueryParams } from "@schoolhub/api-client";

import { toInventoryQueryParams } from "@/services/shared/inventory";
import type { StockMovementFormValues, StockTransferFormValues } from "./stock-movements.schema";
import type {
  RecordableMovementType,
  StockMovementInput,
  StockMovementQuery,
  StockTransferInput,
} from "./stock-movements-type";

/** The stock movements' pure helpers: plain data in, plain data out. */

export function toStockMovementQueryParams(query: StockMovementQuery): QueryParams {
  return toInventoryQueryParams(query, { stock_item_id: query.stockItemId });
}

export function defaultStockMovementFormValues(): StockMovementFormValues {
  return { quantity: "", issued_to_staff_id: "", reference: "" };
}

export function buildStockMovementInput(
  itemId: string,
  type: RecordableMovementType,
  values: StockMovementFormValues,
): StockMovementInput {
  return {
    stock_item_id: itemId,
    movement_type: type,
    quantity: values.quantity.trim(),
    issued_to_staff_id: values.issued_to_staff_id || null,
    reference: values.reference.trim(),
  };
}

export function defaultStockTransferFormValues(): StockTransferFormValues {
  return { to_item_id: "", quantity: "", reason: "" };
}

export function buildStockTransferInput(
  itemId: string,
  values: StockTransferFormValues,
): StockTransferInput {
  return {
    from_item_id: itemId,
    to_item_id: values.to_item_id,
    quantity: values.quantity.trim(),
    reason: values.reason.trim(),
  };
}
