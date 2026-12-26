import type { QueryParams } from "@schoolhub/api-client";

import { FILTER_ALL } from "@/lib/constants";
import { rekeyFieldErrors } from "@/lib/error-message";
import { toInventoryQueryParams } from "@/services/shared/inventory";
import { addQuantities, isPositiveQuantity, negateQuantity } from "@/services/shared/quantity";
import {
  ADJUSTMENT_KINDS,
  ADJUSTMENT_STATUSES,
  type AdjustmentChange,
} from "./stock-adjustments-constant";
import type { AdjustmentFormValues } from "./stock-adjustments.schema";
import type {
  StockAdjustmentInput,
  StockAdjustmentQuery,
  StockAdjustmentRecord,
} from "./stock-adjustments-type";

/** The stock adjustments' pure helpers: plain data in, plain data out. */

export function toStockAdjustmentQueryParams(query: StockAdjustmentQuery): QueryParams {
  return toInventoryQueryParams(query, {
    status: query.status,
    kind: query.kind,
    campus_id: query.campusId,
    stock_item_id: query.stockItemId,
    stock_audit_id: query.stockAuditId,
  });
}

/** The URL filters as the page query's own. */
export function toAdjustmentFilterQuery(
  filters: Record<"status" | "kind" | "campus" | "audit", string>,
) {
  return {
    status:
      filters.status === FILTER_ALL
        ? undefined
        : ADJUSTMENT_STATUSES.find((status) => status === filters.status),
    kind:
      filters.kind === FILTER_ALL
        ? undefined
        : ADJUSTMENT_KINDS.find((kind) => kind === filters.kind),
    campusId: filters.campus || undefined,
    stockAuditId: filters.audit || undefined,
  };
}

/** The amount typed (always positive) with the sign its change gives it. */
export function toQuantityDelta(change: AdjustmentChange, quantity: string): string {
  return change === "increase" ? addQuantities(quantity) : negateQuantity(quantity);
}

/** Form values -> the create body; the schema has already refused an unset change. */
export function buildAdjustmentInput(values: AdjustmentFormValues): StockAdjustmentInput {
  if (values.change === "") throw new Error("an adjustment needs a change");
  return {
    stock_item_id: values.stock_item_id,
    kind: values.change === "write_off" ? "write_off" : "adjustment",
    quantity_delta: toQuantityDelta(values.change, values.quantity),
    reason: values.reason.trim(),
  };
}

/** The balance the form's change would leave; `null` until both parts are there. */
export function previewBalance(
  current: string,
  change: AdjustmentChange | "",
  quantity: string,
): string | null {
  if (change === "" || !isPositiveQuantity(quantity)) return null;
  return addQuantities(current, toQuantityDelta(change, quantity));
}

/** The API names the signed change and its kind; the form has an amount and a choice. */
export function mapAdjustmentErrors(error: unknown): unknown {
  return rekeyFieldErrors(error, (field) => {
    if (field === "quantity_delta") return "quantity";
    return field === "kind" ? "change" : undefined;
  });
}

/** Whether `userId` may decide it: it waits for a decision, and someone else asked for it. */
export function isDecidableBy(
  adjustment: Pick<StockAdjustmentRecord, "status" | "requested_by">,
  userId: string | undefined,
): boolean {
  return (
    adjustment.status === "pending" && userId !== undefined && adjustment.requested_by !== userId
  );
}

/** The balances a decision is made on: now, once this is approved, and once every pending one is. */
export function resultingBalances(
  adjustment: StockAdjustmentRecord,
  others: readonly StockAdjustmentRecord[],
) {
  const current = adjustment.current_quantity;
  const after = addQuantities(current, adjustment.quantity_delta);
  return {
    current,
    after,
    afterAll: addQuantities(after, ...others.map((other) => other.quantity_delta)),
  };
}
