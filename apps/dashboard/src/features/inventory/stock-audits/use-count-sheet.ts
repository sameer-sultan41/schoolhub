"use client";

import { useState } from "react";
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useSubmitGuard } from "@/hooks/use-submit-guard";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import {
  ApiError,
  Services,
  type InventoryStockAuditItemRecord,
  type InventoryStockAuditRecord,
  type StockCountLine,
  type WholeList,
} from "@/services";
import {
  COUNT_LINES_MAX,
  STOCK_AUDIT_ITEMS_RESOURCE,
  STOCK_AUDITS_RESOURCE,
} from "@/services/modules/inventory/stock-audits/stock-audits-constant";
import {
  changedEdits,
  isCountConflict,
  isCountInvalid,
  refusedLines,
  toCountLines,
  withoutSavedEdits,
  withSavedLines,
} from "@/services/modules/inventory/stock-audits/stock-audits-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { useCountDraft } from "./use-count-draft";

/** One count's lines: their own cache entry, as the sheet is read whole. */
export function countSheetQuery(auditId: string) {
  return queryOptions({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, STOCK_AUDIT_ITEMS_RESOURCE, { auditId }),
    queryFn: () => Services.inventoryStockAudits.fetchAuditItems(auditId),
  });
}

const omit = <T>(record: Readonly<Record<string, T>>, id: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([key]) => key !== id));

/**
 * The counts typed on a sheet and their save. Edits are held apart from the lines read, so a
 * refetch never overwrites what was typed. A save first reads the sheet again, and leaves out a
 * count that would replace one someone else stored meanwhile until the viewer chooses. It goes in
 * batches, each all or none: a stored batch leaves the edits at once, and a failed one stops the
 * save with the rest still typed.
 */
export function useCountSheet(
  audit: Pick<InventoryStockAuditRecord, "id" | "status">,
  items: readonly InventoryStockAuditItemRecord[],
) {
  const auditId = audit.id;
  const t = useTranslations("inventory.stockAudits.sheet");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const queryClient = useQueryClient();
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const { guard } = useSubmitGuard();
  const { edits, setEdits, isRestored } = useCountDraft(audit, items);
  const [lineErrors, setLineErrors] = useState<Readonly<Record<string, string>>>({});
  const [error, setError] = useState<string | null>(null);
  /** The items the last save left out, as another count was stored meanwhile. */
  const [heldIds, setHeldIds] = useState<readonly string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [readItems, setReadItems] = useState(items);
  const unsaved = toCountLines(items, edits);

  // A count that a new read shows as stored is no longer unsaved, nor is its failure news.
  if (items !== readItems) {
    const left = changedEdits(items, edits);
    setReadItems(items);
    setEdits(left);
    if (Object.keys(left).length === 0) {
      setError(null);
      setLineErrors({});
    }
  }

  const namesOf = (itemIds: readonly string[]) =>
    items
      .filter((item) => itemIds.includes(item.stock_item_id))
      .map((item) => item.stock_item_name)
      .join(", ");

  // Only those still undecided: keeping either count answers it.
  const undecidedIds = items
    .filter((item) => isCountConflict(item, edits[item.stock_item_id]))
    .map((item) => item.stock_item_id)
    .filter((id) => heldIds.includes(id));
  const conflictError =
    undecidedIds.length > 0 ? t("conflicts", { names: namesOf(undecidedIds) }) : null;

  function setCount(item: InventoryStockAuditItemRecord, value: string) {
    const id = item.stock_item_id;
    setEdits((current) => ({
      ...current,
      [id]: { value, from: current[id] ? current[id].from : item.counted_quantity },
    }));
    setLineErrors((current) => omit(current, id));
  }

  /** Lets the count typed replace the one stored since. */
  function keepCount(item: InventoryStockAuditItemRecord) {
    const id = item.stock_item_id;
    setEdits((current) =>
      current[id] ? { ...current, [id]: { ...current[id], from: item.counted_quantity } } : current,
    );
  }

  /** Puts the stored count back. */
  function undoCount(item: InventoryStockAuditItemRecord) {
    setEdits((current) => omit(current, item.stock_item_id));
    setLineErrors((current) => omit(current, item.stock_item_id));
  }

  async function storeBatch(batch: StockCountLine[]) {
    const saved = await Services.inventoryStockAudits.saveCounts(auditId, batch);
    const { queryKey } = countSheetQuery(auditId);
    // A read already on its way would put the old counts back over the stored ones.
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<WholeList<InventoryStockAuditItemRecord>>(
      queryKey,
      (sheet) => sheet && { ...sheet, items: withSavedLines(sheet.items, batch) },
    );
    queryClient.setQueryData(
      queryKeys.detail(INVENTORY_QUERY_MODULE, STOCK_AUDITS_RESOURCE, auditId),
      saved,
    );
    setEdits((current) => withoutSavedEdits(current, batch));
  }

  function refuse(failure: unknown, batch: StockCountLine[]) {
    const refused = failure instanceof ApiError ? refusedLines(failure.fieldErrors(), batch) : {};
    const refusedIds = Object.keys(refused);
    setLineErrors(refused);
    setError(
      refusedIds.length > 0
        ? t("refused", { names: namesOf(refusedIds) })
        : resolveErrorMessage(
            foldUnknownFieldErrors(failure),
            tErrors,
            tCommon("submitFailed"),
            NON_FIELD,
          ),
    );
  }

  async function store() {
    const invalidIds = Object.keys(edits).filter((id) => isCountInvalid(edits[id]?.value ?? ""));
    setLineErrors({});
    if (invalidIds.length > 0) {
      setError(t("invalid", { names: namesOf(invalidIds) }));
      return;
    }
    setError(null);
    setHeldIds([]);
    setIsSaving(true);
    let batch: StockCountLine[] = [];
    try {
      const sheet = await queryClient.fetchQuery({ ...countSheetQuery(auditId), staleTime: 0 });
      const typed = changedEdits(sheet.items, edits);
      const conflictIds = sheet.items
        .filter((item) => isCountConflict(item, typed[item.stock_item_id]))
        .map((item) => item.stock_item_id);
      const lines = toCountLines(sheet.items, typed).filter(
        (line) => !conflictIds.includes(line.stock_item_id),
      );
      for (let start = 0; start < lines.length; start += COUNT_LINES_MAX) {
        batch = lines.slice(start, start + COUNT_LINES_MAX);
        await storeBatch(batch);
      }
      if (conflictIds.length > 0) setHeldIds(conflictIds);
      else toast.success(t("saved"));
    } catch (failure) {
      refuse(failure, batch);
    } finally {
      setIsSaving(false);
      invalidateInventory();
    }
  }

  return {
    edits,
    lineErrors,
    // Nothing is left to save, so what went wrong with it no longer matters.
    error: unsaved.length > 0 ? (error ?? conflictError) : null,
    isRestored: isRestored && unsaved.length > 0,
    isSaving,
    unsaved,
    setCount,
    keepCount,
    undoCount,
    discard: () => {
      setEdits({});
    },
    save: () => {
      void guard(store);
    },
  };
}
