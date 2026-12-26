import type { QueryParams } from "@schoolhub/api-client";
import type { AuthenticatedUser } from "@schoolhub/types";

import { isViewer } from "@/lib/approval-queue";
import { rekeyFieldErrors } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import {
  fromHundredths,
  multiplyHundredths,
  normalizeDecimal,
  toHundredths,
} from "@/services/shared/hundredths";
import { changedFields, toInventoryQueryParams } from "@/services/shared/inventory";
import { PURCHASE_ORDER_ERROR_FIELDS } from "./purchase-orders-constant";
import type {
  PurchaseOrderFormValues,
  PurchaseOrderLineFormValues,
  ReceiveFormValues,
} from "./purchase-orders.schema";
import type {
  PurchaseOrderInput,
  PurchaseOrderItemType,
  PurchaseOrderLineInput,
  PurchaseOrderLineRecord,
  PurchaseOrderQuery,
  PurchaseOrderRecord,
  PurchaseOrderStatus,
  PurchaseOrderUpdateInput,
  PurchaseReceiveInput,
} from "./purchase-orders-type";

/** The purchase orders' pure helpers: plain data in, plain data out. */

export function toPurchaseOrderQueryParams(query: PurchaseOrderQuery): QueryParams {
  return toInventoryQueryParams(query, {
    status: query.status,
    supplier_id: query.supplierId,
    campus_id: query.campusId,
  });
}

/** What the order's status decides; the server checks it again. */
export type PurchaseOrderAction =
  "edit" | "submit" | "decide" | "order" | "cancel" | "receive" | "close" | "bill" | "print";

const ACTION_STATUSES: Readonly<Record<PurchaseOrderAction, readonly PurchaseOrderStatus[]>> = {
  edit: ["draft"],
  submit: ["draft"],
  decide: ["pending_approval"],
  order: ["approved"],
  cancel: ["draft", "pending_approval", "approved", "ordered"],
  receive: ["ordered", "partially_received"],
  close: ["partially_received"],
  bill: ["partially_received", "received", "closed_short"],
  print: ["approved", "ordered", "partially_received", "received", "closed_short"],
};

export function isOrderActionAllowed(
  action: PurchaseOrderAction,
  status: PurchaseOrderStatus,
): boolean {
  return ACTION_STATUSES[action].includes(status);
}

const PLACED_STATUSES: readonly PurchaseOrderStatus[] = [
  "ordered",
  "partially_received",
  "received",
  "closed_short",
];

/** Whether the order went to its supplier, so there is something to compare and receive. */
export function isOrderPlaced(status: PurchaseOrderStatus): boolean {
  return PLACED_STATUSES.includes(status);
}

/** Whether Approve and Reject are offered: the key, a waiting order, and somebody else's work.
 * The server also checks the approver's role against the order's tier. */
export function canDecideOrder(
  order: Pick<PurchaseOrderRecord, "status" | "created_by" | "submitted_by">,
  user: AuthenticatedUser | undefined,
): boolean {
  if (!hasPermission(user, "inventory.purchase-order.approve")) return false;
  if (!isOrderActionAllowed("decide", order.status)) return false;
  return ![order.created_by, order.submitted_by].some(
    (actorId) => actorId !== null && isViewer(actorId, user),
  );
}

/** The line's item: a stock item's name, or what an asset line describes. */
export function orderLineName(line: { stock_item_name?: string | null; description: string }) {
  return line.stock_item_name ?? line.description;
}

/** What is still owed on a line, as a decimal string. */
export function remainingQuantity(
  line: Pick<PurchaseOrderLineRecord, "quantity" | "received_quantity">,
): string {
  const owed = (toHundredths(line.quantity) ?? 0n) - (toHundredths(line.received_quantity) ?? 0n);
  return fromHundredths(owed > 0n ? owed : 0n);
}

const WHOLE = /\.0+$/;

/** An asset's quantity as the whole number it is: `10.00` is `10`. */
function shownQuantity(itemType: PurchaseOrderItemType, quantity: string): string {
  return itemType === "asset" ? quantity.replace(WHOLE, "") : quantity;
}

export function emptyOrderLine(itemType: PurchaseOrderItemType): PurchaseOrderLineFormValues {
  return {
    item_type: itemType,
    stock_item_id: "",
    asset_category_id: "",
    description: "",
    quantity: "",
    unit_price: "",
  };
}

export function defaultOrderFormValues(): PurchaseOrderFormValues {
  return {
    supplier_id: "",
    campus_id: "",
    expense_category_id: "",
    expected_date: "",
    tax_amount: "",
    notes: "",
    lines: [],
  };
}

export function orderToFormValues(order: PurchaseOrderRecord): PurchaseOrderFormValues {
  return {
    supplier_id: order.supplier_id,
    campus_id: order.campus_id,
    expense_category_id: order.expense_category_id ?? "",
    expected_date: order.expected_date ?? "",
    tax_amount: order.tax_amount,
    notes: order.notes,
    lines: order.lines.map((line) => ({
      item_type: line.item_type,
      stock_item_id: line.stock_item_id ?? "",
      asset_category_id: line.asset_category_id ?? "",
      description: line.description,
      quantity: shownQuantity(line.item_type, line.quantity),
      unit_price: line.unit_price,
    })),
  };
}

/** Whether two readings of a draft hold the same lines and campus: stock lines name items of the
 * campus, so the two are read and loaded together. */
export function hasSameLines(before: PurchaseOrderRecord, now: PurchaseOrderRecord): boolean {
  const linesOf = (order: PurchaseOrderRecord) => {
    const { campus_id, lines } = orderToFormValues(order);
    return { campus_id, lines };
  };
  return Object.keys(changedFields(linesOf(now), linesOf(before))).length === 0;
}

/** `started` with the lines and the campus of `saved`. */
export function withSavedLines(
  started: PurchaseOrderRecord,
  saved: PurchaseOrderRecord,
): PurchaseOrderRecord {
  return { ...started, campus_id: saved.campus_id, lines: saved.lines };
}

/** A line's body, with only the keys of its own type: the API refuses the other's. */
function buildLineInput(line: PurchaseOrderLineFormValues): PurchaseOrderLineInput {
  const amounts = {
    quantity: normalizeDecimal(line.quantity),
    unit_price: normalizeDecimal(line.unit_price),
  };
  return line.item_type === "stock_item"
    ? { item_type: line.item_type, stock_item_id: line.stock_item_id, ...amounts }
    : {
        item_type: line.item_type,
        asset_category_id: line.asset_category_id,
        description: line.description.trim(),
        ...amounts,
      };
}

/** Form values -> the create body. No total is in it: the server works them out. */
export function buildOrderInput(values: PurchaseOrderFormValues): PurchaseOrderInput {
  return {
    supplier_id: values.supplier_id,
    campus_id: values.campus_id,
    expense_category_id: values.expense_category_id || null,
    expected_date: values.expected_date || null,
    tax_amount: normalizeDecimal(values.tax_amount || "0"),
    notes: values.notes.trim(),
    lines: values.lines.map(buildLineInput),
  };
}

/** An edit's PATCH body: only what differs from `initial`, the values the form started from.
 * `lines` replaces every stored line, so it goes whole or not at all. */
export function buildOrderUpdateInput(
  values: PurchaseOrderFormValues,
  initial: PurchaseOrderFormValues,
): PurchaseOrderUpdateInput {
  return changedFields(buildOrderInput(values), buildOrderInput(initial));
}

/** A line's total for display, or `null` until its quantity and price are both numbers. */
export function lineTotal(
  line: Pick<PurchaseOrderLineFormValues, "quantity" | "unit_price">,
): string | null {
  const quantity = toHundredths(line.quantity);
  const price = toHundredths(line.unit_price);
  if (quantity === null || price === null) return null;
  return fromHundredths(multiplyHundredths(quantity, price));
}

export interface OrderTotals {
  subtotal: string;
  tax: string;
  total: string;
}

/** The order's totals as typed so far, for display only; an unfinished line counts as nothing. */
export function orderTotals(
  values: Pick<PurchaseOrderFormValues, "tax_amount"> & {
    lines: readonly Pick<PurchaseOrderLineFormValues, "quantity" | "unit_price">[];
  },
): OrderTotals {
  const subtotal = values.lines.reduce(
    (sum, line) => sum + (toHundredths(lineTotal(line) ?? "") ?? 0n),
    0n,
  );
  const tax = toHundredths(values.tax_amount) ?? 0n;
  return {
    subtotal: fromHundredths(subtotal),
    tax: fromHundredths(tax),
    total: fromHundredths(subtotal + tax),
  };
}

const LINE_ERROR_FIELDS: Readonly<Record<PurchaseOrderItemType, readonly string[]>> = {
  stock_item: ["stock_item_id", "quantity", "unit_price"],
  asset: ["asset_category_id", "description", "quantity", "unit_price"],
};

/** The paths a server error may name on the order form, with each line on screen. */
export function orderErrorFields(
  lines: readonly Pick<PurchaseOrderLineFormValues, "item_type">[],
): string[] {
  return [
    ...PURCHASE_ORDER_ERROR_FIELDS,
    ...lines.flatMap((line, index) =>
      LINE_ERROR_FIELDS[line.item_type].map((field) => `lines.${index}.${field}`),
    ),
  ];
}

const LINE_TOTAL_FIELD = /^(lines\.\d+)\.line_total$/;

/** A refused line total, which has no input, under the price that makes it up. */
export function withLineTotalErrors(error: unknown): unknown {
  return rekeyFieldErrors(error, (field) => {
    const line = LINE_TOTAL_FIELD.exec(field)?.[1];
    return line === undefined ? undefined : `${line}.unit_price`;
  });
}

/** The receive form of an order: each line still owed, at what is owed. */
export function orderToReceiveValues(order: PurchaseOrderRecord): ReceiveFormValues {
  return {
    updated_at: order.updated_at,
    received_on: "",
    delivery_note_no: "",
    lines: order.lines
      .map((line) => ({ line, remaining: remainingQuantity(line) }))
      .filter(({ remaining }) => toHundredths(remaining) !== 0n)
      .map(({ line, remaining }) => ({
        line_id: line.id,
        item_type: line.item_type,
        remaining,
        quantity: shownQuantity(line.item_type, remaining),
      })),
  };
}

function hasArrived(line: ReceiveFormValues["lines"][number]): boolean {
  return (toHundredths(line.quantity) ?? 0n) > 0n;
}

/** Form values -> the receipt, with only the lines that arrived. */
export function buildReceiveInput(values: ReceiveFormValues): PurchaseReceiveInput {
  return {
    updated_at: values.updated_at,
    received_on: values.received_on,
    delivery_note_no: values.delivery_note_no.trim(),
    lines: values.lines
      .filter(hasArrived)
      .map((line) => ({ id: line.line_id, quantity: normalizeDecimal(line.quantity) })),
  };
}

const SENT_LINE_FIELD = /^lines\.(\d+)\./;

/** A refused receipt line under its quantity on the form: the API counts only the lines sent. */
export function withReceiveLineErrors(error: unknown, values: ReceiveFormValues): unknown {
  const sentRows = values.lines.flatMap((line, index) => (hasArrived(line) ? [index] : []));
  return rekeyFieldErrors(error, (field) => {
    const sentIndex = SENT_LINE_FIELD.exec(field)?.[1];
    const row = sentIndex === undefined ? undefined : sentRows[Number(sentIndex)];
    return row === undefined ? undefined : `lines.${row}.quantity`;
  });
}

/** The paths a server error may name on the receive form. */
export function receiveErrorFields(values: Pick<ReceiveFormValues, "lines">): string[] {
  return [
    "received_on",
    "delivery_note_no",
    ...values.lines.map((_line, index) => `lines.${index}.quantity`),
  ];
}
