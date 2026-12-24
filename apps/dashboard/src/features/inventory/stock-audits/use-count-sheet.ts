"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useSubmitGuard } from "@/hooks/use-submit-guard";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import {
  ApiError,
  Services,
  type StockAuditItemRecord,
  type StockCountLine,
  type WholeList,
} from "@/services";
import {
  COUNT_LINES_MAX,
  STOCK_AUDIT_ITEMS_RESOURCE,
  STOCK_AUDITS_RESOURCE,
} from "@/services/modules/inventory/stock-audits/stock-audits-constant";
import {
  isCountInvalid,
  refusedLines,
  toCountLines,
  withoutSavedEdits,
  withSavedLines,
  type CountEdits,
} from "@/services/modules/inventory/stock-audits/stock-audits-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** Where one count's lines are cached: its own key, as the sheet is read whole. */
export function countSheetKey(auditId: string) {
  return queryKeys.list(INVENTORY_QUERY_MODULE, STOCK_AUDIT_ITEMS_RESOURCE, { auditId });
}

/**
 * The counts typed on a sheet and their save. Edits are held apart from the lines read, so a
 * refetch never overwrites what was typed. A save goes in batches, each all or none: a stored
 * batch leaves the edits at once, and a failed one stops the save with the rest still typed.
 */
export function useCountSheet(auditId: string, items: readonly StockAuditItemRecord[]) {
  const t = useTranslations("inventory.stockAudits.sheet");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const queryClient = useQueryClient();
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const { guard } = useSubmitGuard();
  const [edits, setEdits] = useState<CountEdits>({});
  const [lineErrors, setLineErrors] = useState<Readonly<Record<string, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const unsaved = toCountLines(items, edits);

  const namesOf = (itemIds: readonly string[]) =>
    items
      .filter((item) => itemIds.includes(item.stock_item_id))
      .map((item) => item.stock_item_name)
      .join(", ");

  function setCount(itemId: string, value: string) {
    setEdits((current) => ({ ...current, [itemId]: value }));
    setLineErrors((current) =>
      Object.fromEntries(Object.entries(current).filter(([id]) => id !== itemId)),
    );
  }

  async function storeBatch(batch: StockCountLine[]) {
    const audit = await Services.stockAudits.saveCounts(auditId, batch);
    const sheetKey = countSheetKey(auditId);
    // A read already on its way would put the old counts back over the stored ones.
    await queryClient.cancelQueries({ queryKey: sheetKey });
    queryClient.setQueryData<WholeList<StockAuditItemRecord>>(
      sheetKey,
      (sheet) => sheet && { ...sheet, items: withSavedLines(sheet.items, batch) },
    );
    queryClient.setQueryData(
      queryKeys.detail(INVENTORY_QUERY_MODULE, STOCK_AUDITS_RESOURCE, auditId),
      audit,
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
    const invalidIds = Object.keys(edits).filter((id) => isCountInvalid(edits[id] ?? ""));
    setLineErrors({});
    if (invalidIds.length > 0) {
      setError(t("invalid", { names: namesOf(invalidIds) }));
      return;
    }
    setError(null);
    setIsSaving(true);
    let batch: StockCountLine[] = [];
    try {
      for (let start = 0; start < unsaved.length; start += COUNT_LINES_MAX) {
        batch = unsaved.slice(start, start + COUNT_LINES_MAX);
        await storeBatch(batch);
      }
      toast.success(t("saved"));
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
    error,
    isSaving,
    unsavedCount: unsaved.length,
    setCount,
    save: () => {
      void guard(store);
    },
  };
}
