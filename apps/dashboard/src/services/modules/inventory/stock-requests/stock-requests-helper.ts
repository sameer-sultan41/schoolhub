import type { QueryParams } from "@schoolhub/api-client";

import { FILTER_ALL } from "@/lib/constants";
import { rekeyFieldErrors } from "@/lib/error-message";
import { toInventoryQueryParams } from "@/services/shared/inventory";
import {
  addQuantities,
  isPositiveQuantity,
  negateQuantity,
  toHundredths,
  toQuantityInput,
} from "@/services/shared/quantity";
import { STOCK_REQUEST_STATUSES } from "./stock-requests-constant";
import type { IssueFormValues, StockRequestFormValues } from "./stock-requests.schema";
import type {
  StockCatalogQuery,
  StockRequestInput,
  StockRequestIssueInput,
  StockRequestItemRecord,
  StockRequestQuery,
  StockRequestRecord,
  StockRequestStatus,
} from "./stock-requests-type";

/** The stock requests' pure helpers: plain data in, plain data out. */

export function toStockRequestQueryParams(query: StockRequestQuery): QueryParams {
  return toInventoryQueryParams(query, {
    status: query.status,
    campus_id: query.campusId,
    mine: query.mine,
  });
}

export function toStockCatalogQueryParams(query: StockCatalogQuery): QueryParams {
  return toInventoryQueryParams(query, { campus_id: query.campusId });
}

/** The status URL filter -> the API's value (`undefined` for all). */
export function requestStatusFilter(value: string): StockRequestStatus | undefined {
  return value === FILTER_ALL
    ? undefined
    : STOCK_REQUEST_STATUSES.find((status) => status === value);
}

export type StockRequestAction = "decide" | "issue" | "cancel";

const ACTION_STATUSES: Readonly<Record<StockRequestAction, readonly StockRequestStatus[]>> = {
  decide: ["submitted"],
  issue: ["approved", "partially_issued"],
  cancel: ["submitted", "approved"],
};

/** Whether the request's status takes the action (`stock_requests/services.py`). `needsApproval`
 * is the school's setting: without it a submitted request can be issued as it is. */
export function isRequestActionAllowed(
  request: Pick<StockRequestRecord, "status">,
  action: StockRequestAction,
  { needsApproval = true }: { needsApproval?: boolean } = {},
): boolean {
  if (action === "issue" && !needsApproval && request.status === "submitted") return true;
  return ACTION_STATUSES[action].includes(request.status);
}

/** What is still to be handed over on one line. */
export function owedQuantity(line: StockRequestItemRecord): string {
  return addQuantities(line.quantity, negateQuantity(line.issued_quantity));
}

export function emptyStockRequestForm(campusId = ""): StockRequestFormValues {
  return { campus_id: campusId, needed_by: "", purpose: "", items: [] };
}

export function buildStockRequestInput(values: StockRequestFormValues): StockRequestInput {
  return {
    campus_id: values.campus_id,
    needed_by: values.needed_by || null,
    purpose: values.purpose.trim(),
    items: values.items.map(({ item_id, quantity }) => ({ item_id, quantity: quantity.trim() })),
  };
}

/** The issue form's lines: whatever is still owed, each starting from all of it. */
export function issueFormValues(
  request: Pick<StockRequestRecord, "items" | "updated_at">,
): IssueFormValues {
  return {
    updated_at: request.updated_at,
    items: request.items
      .map((line) => ({ line, owed: owedQuantity(line) }))
      .filter(({ owed }) => (toHundredths(owed) ?? 0) > 0)
      .map(({ line, owed }) => ({
        item_id: line.item_id,
        name: line.item_name,
        unit: line.unit,
        owed,
        quantity: toQuantityInput(owed),
      })),
  };
}

/** The lines handed over now: a blank or zero one waits for another issue. */
export function buildIssueInput(values: IssueFormValues): StockRequestIssueInput {
  return {
    updated_at: values.updated_at,
    items: values.items
      .filter((line) => isPositiveQuantity(line.quantity))
      .map(({ item_id, quantity }) => ({ item_id, quantity: quantity.trim() })),
  };
}

const LINE_ERROR_FIELD = /^items\.(\d+)\./;

/**
 * Re-keys a refusal of the Nth line sent as the quantity input of the form line with that item:
 * the issue form leaves out lines, so the two are numbered apart.
 */
export function mapRequestLineErrors(
  error: unknown,
  sent: readonly { item_id: string }[],
  lines: readonly { item_id: string }[],
): unknown {
  return rekeyFieldErrors(error, (field) => {
    const itemId = sent[Number(LINE_ERROR_FIELD.exec(field)?.[1])]?.item_id;
    const index = lines.findIndex((line) => line.item_id === itemId);
    return index === -1 ? undefined : lineQuantityField(index);
  });
}

export function lineQuantityField(index: number) {
  return `items.${index}.quantity` as const;
}
