"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import type { FieldValues, UseFormReturn } from "react-hook-form";

import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import type { MoveOutcome } from "./use-move-outcome";

export interface StockMoveSubmitOptions<TValues extends FieldValues, TResult> {
  form: UseFormReturn<TValues>;
  /** From `useMoveOutcome`, whose `limit` the form's schema checks. */
  outcome: MoveOutcome;
  move: (values: TValues, idempotencyKey: string) => Promise<TResult>;
  knownFields: readonly string[];
  onMoved: (result: TResult) => void;
}

/**
 * The submit of a form that moves stock. One `Idempotency-Key` stands for one intended movement:
 * a retry after a lost answer reuses it, so the stock moves once, and a changed form gets a new
 * one. `outcome` decides when the inventory reads are refreshed.
 */
export function useStockMoveSubmit<TValues extends FieldValues, TResult>({
  form,
  outcome,
  move,
  knownFields,
  onMoved,
}: StockMoveSubmitOptions<TValues, TResult>) {
  const tCommon = useTranslations("common");
  const idempotencyKey = useIdempotencyKey(form);
  const { markSent, markFailed, markEdited, settle } = outcome;

  useEffect(() => {
    const subscription = form.watch(markEdited);
    return () => {
      subscription.unsubscribe();
    };
  }, [form, markEdited]);

  return useFormDialogSubmit({
    form,
    mutationFn: (values: TValues) => {
      markSent();
      return move(values, idempotencyKey.current());
    },
    knownFields,
    onSuccess: (result: TResult) => {
      idempotencyKey.clear();
      settle();
      onMoved(result);
    },
    onError: markFailed,
    fallbackMessage: tCommon("submitFailed"),
  });
}
