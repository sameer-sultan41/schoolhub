import type { QueryParams } from "@schoolhub/api-client";

import { FILTER_ALL } from "@/lib/constants";
import { toInventoryQueryParams } from "@/services/shared/inventory";
import { isQuantity, toHundredths, toQuantityInput } from "@/services/shared/quantity";
import { STOCK_AUDIT_STATUSES } from "./stock-audits-constant";
import type { StartAuditFormValues } from "./stock-audits.schema";
import type {
  StockAuditInput,
  StockAuditItemRecord,
  StockAuditQuery,
  StockCountLine,
} from "./stock-audits-type";

/** The stock counts' pure helpers: plain data in, plain data out. */

export function toStockAuditQueryParams(query: StockAuditQuery): QueryParams {
  return toInventoryQueryParams(query, { status: query.status, campus_id: query.campusId });
}

/** The URL filters as the page query's own. */
export function toAuditFilterQuery(filters: Record<"status" | "campus", string>) {
  return {
    status:
      filters.status === FILTER_ALL
        ? undefined
        : STOCK_AUDIT_STATUSES.find((status) => status === filters.status),
    campusId: filters.campus || undefined,
  };
}

export function buildStartAuditInput(values: StartAuditFormValues): StockAuditInput {
  return { campus_id: values.campus_id, asset_category_id: values.asset_category_id || null };
}

/** The counts typed and not saved yet, by stock item. */
export type CountEdits = Readonly<Record<string, string>>;

/** The count as its input shows it; blank means not counted, which is not zero. */
export function savedCount(item: StockAuditItemRecord): string {
  return item.counted_quantity === null ? "" : toQuantityInput(item.counted_quantity);
}

/** Whether `value` says something else than the saved count ("5" and "5.00" say the same). */
export function isCountChanged(item: StockAuditItemRecord, value: string): boolean {
  if (value.trim() === "") return item.counted_quantity !== null;
  const typed = toHundredths(value);
  return typed === null || item.counted_quantity === null
    ? true
    : typed !== toHundredths(item.counted_quantity);
}

export function isCountInvalid(value: string): boolean {
  return value.trim() !== "" && !isQuantity(value);
}

/** The changed lines to send; a cleared one goes as `null`. */
export function toCountLines(
  items: readonly StockAuditItemRecord[],
  edits: CountEdits,
): StockCountLine[] {
  return items.flatMap((item) => {
    const value = edits[item.stock_item_id];
    if (value === undefined || !isCountChanged(item, value)) return [];
    return [{ stock_item_id: item.stock_item_id, counted_quantity: value.trim() || null }];
  });
}

/** `items` with a stored batch in them. The balance each was compared with is the server's to
 * say, so it stays unknown until the next read. */
export function withSavedLines(
  items: readonly StockAuditItemRecord[],
  lines: readonly StockCountLine[],
): StockAuditItemRecord[] {
  const counts = new Map(lines.map((line) => [line.stock_item_id, line.counted_quantity]));
  return items.map((item) => {
    const counted = counts.get(item.stock_item_id);
    if (counted === undefined) return item;
    return { ...item, counted_quantity: counted, expected_quantity: null, variance: null };
  });
}

/** `edits` without the counts just stored; one typed again since then stays. */
export function withoutSavedEdits(edits: CountEdits, lines: readonly StockCountLine[]): CountEdits {
  const stored = new Map(lines.map((line) => [line.stock_item_id, line.counted_quantity ?? ""]));
  return Object.fromEntries(
    Object.entries(edits).filter(([itemId, value]) => stored.get(itemId) !== value.trim()),
  );
}

const LINE_ERROR_FIELD = /^items\.(\d+)\./;

/** A refused batch's messages by stock item; a detail naming no line of it is left out. */
export function refusedLines(
  fieldErrors: Readonly<Record<string, string>>,
  batch: readonly StockCountLine[],
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(fieldErrors).flatMap(([field, issue]) => {
      const line = batch[Number(LINE_ERROR_FIELD.exec(field)?.[1])];
      return line ? [[line.stock_item_id, issue]] : [];
    }),
  );
}
