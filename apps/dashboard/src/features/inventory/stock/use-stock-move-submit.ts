"use client";

import { useTranslations } from "next-intl";
import type { FieldValues, UseFormReturn } from "react-hook-form";

import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { ApiError } from "@/services";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

export interface StockMoveSubmitOptions<TValues extends FieldValues, TResult> {
  form: UseFormReturn<TValues>;
  move: (values: TValues, idempotencyKey: string) => Promise<TResult>;
  knownFields: readonly string[];
  onMoved: (result: TResult) => void;
}

/**
 * The submit of a form that moves stock. One `Idempotency-Key` stands for one intended movement:
 * a retry after a lost answer reuses it, so the stock moves once, and a changed form gets a new
 * one. A refusal means the balance shown may be old, so the inventory reads are refreshed. A lost
 * answer does not: the stock may have moved, and its new balance would block the retry here.
 */
export function useStockMoveSubmit<TValues extends FieldValues, TResult>({
  form,
  move,
  knownFields,
  onMoved,
}: StockMoveSubmitOptions<TValues, TResult>) {
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const idempotencyKey = useIdempotencyKey(form);

  return useFormDialogSubmit({
    form,
    mutationFn: (values: TValues) => move(values, idempotencyKey.current()),
    knownFields,
    onSuccess: (result: TResult) => {
      idempotencyKey.clear();
      invalidateInventory();
      onMoved(result);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.isValidation) invalidateInventory();
    },
    fallbackMessage: tCommon("submitFailed"),
  });
}
