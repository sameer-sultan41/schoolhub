import type { QueryParams } from "@schoolhub/api-client";

import { FILTER_ALL } from "@/lib/constants";
import { toInventoryQueryParams } from "@/services/shared/inventory";
import { isQuantity, toHundredths, toQuantityInput } from "@/services/shared/quantity";
import { STOCK_AUDIT_STATUSES } from "./stock-audits-constant";
import { countDraftSchema, type StartAuditFormValues } from "./stock-audits.schema";
import type {
  InventoryStockAuditInput,
  InventoryStockAuditItemRecord,
  InventoryStockAuditQuery,
  StockCountLine,
} from "./stock-audits-type";

/** The stock counts' pure helpers: plain data in, plain data out. */

export function toStockAuditQueryParams(query: InventoryStockAuditQuery): QueryParams {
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

export function buildStartAuditInput(values: StartAuditFormValues): InventoryStockAuditInput {
  return { campus_id: values.campus_id, asset_category_id: values.asset_category_id || null };
}

/** A count typed and not saved yet, with the stored count it was typed over. */
export interface CountEdit {
  value: string;
  from: string | null;
}
/** The counts typed and not saved yet, by stock item. */
export type CountEdits = Readonly<Record<string, CountEdit>>;

/** The count as its input shows it; blank means not counted, which is not zero. */
export function savedCount(item: InventoryStockAuditItemRecord): string {
  return item.counted_quantity === null ? "" : toQuantityInput(item.counted_quantity);
}

/** Whether `value` says something else than the saved count ("5" and "5.00" say the same). */
export function isCountChanged(
  item: Pick<InventoryStockAuditItemRecord, "counted_quantity">,
  value: string,
): boolean {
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
  items: readonly InventoryStockAuditItemRecord[],
  edits: CountEdits,
): StockCountLine[] {
  return items.flatMap((item) => {
    const edit = edits[item.stock_item_id];
    if (edit === undefined || !isCountChanged(item, edit.value)) return [];
    return [{ stock_item_id: item.stock_item_id, counted_quantity: edit.value.trim() || null }];
  });
}

/** Whether someone else stored another count since this one was typed, so saving would replace it. */
export function isCountConflict(
  item: InventoryStockAuditItemRecord,
  edit: CountEdit | undefined,
): boolean {
  if (edit === undefined || !isCountChanged(item, edit.value)) return false;
  if (item.counted_quantity === null || edit.from === null) {
    return item.counted_quantity !== edit.from;
  }
  return toHundredths(item.counted_quantity) !== toHundredths(edit.from);
}

/** `edits` that still say something else than the counts just read, and than the ones they were
 * typed over: a count typed back is no edit, whatever is stored since. */
export function changedEdits(
  items: readonly InventoryStockAuditItemRecord[],
  edits: CountEdits,
): CountEdits {
  const byId = new Map(items.map((item) => [item.stock_item_id, item]));
  return Object.fromEntries(
    Object.entries(edits).filter(([itemId, { value, from }]) => {
      const item = byId.get(itemId);
      return (
        item !== undefined &&
        isCountChanged(item, value) &&
        isCountChanged({ counted_quantity: from }, value)
      );
    }),
  );
}

/** `items` with a stored batch in them. The balance each was compared with is the server's to
 * say, so it stays unknown until the next read. */
export function withSavedLines(
  items: readonly InventoryStockAuditItemRecord[],
  lines: readonly StockCountLine[],
): InventoryStockAuditItemRecord[] {
  const counts = new Map(lines.map((line) => [line.stock_item_id, line.counted_quantity]));
  return items.map((item) => {
    const counted = counts.get(item.stock_item_id);
    if (counted === undefined) return item;
    return { ...item, counted_quantity: counted, expected_quantity: null, variance: null };
  });
}

/** `edits` without the counts just stored; one typed again since then stays, over its new count. */
export function withoutSavedEdits(edits: CountEdits, lines: readonly StockCountLine[]): CountEdits {
  const stored = new Map(lines.map((line) => [line.stock_item_id, line.counted_quantity]));
  return Object.fromEntries(
    Object.entries(edits).flatMap(([itemId, edit]) => {
      const from = stored.get(itemId);
      if (from === undefined) return [[itemId, edit]];
      return (from ?? "") === edit.value.trim() ? [] : [[itemId, { value: edit.value, from }]];
    }),
  );
}

/** The unsaved counts kept by `useCountDraft`; none when there are none or they cannot be read. */
export function parseCountDraft(stored: string | null): CountEdits {
  if (stored === null) return {};
  try {
    return countDraftSchema.safeParse(JSON.parse(stored)).data ?? {};
  } catch {
    return {};
  }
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
