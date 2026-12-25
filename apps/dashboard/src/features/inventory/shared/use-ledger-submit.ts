"use client";

import { useCallback, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { FieldValues, UseFormReturn } from "react-hook-form";

import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { queryKeys } from "@/lib/query-client";
import { ApiError } from "@/services";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { isOutcomeUnknown } from "./outcome-unknown";

export interface LedgerSubmitOptions<TValues extends FieldValues, TResult> {
  form: UseFormReturn<TValues>;
  /** Held by the caller, whose schema may have to let an unanswered attempt through again. */
  isUnknown: boolean;
  onUnknownChange: (isUnknown: boolean) => void;
  /** Builds its body from `values` alone, so that a retry sends the same one. */
  send: (values: TValues, idempotencyKey: string) => Promise<TResult>;
  knownFields: readonly string[];
  onStored: (result: TResult) => void;
  close: () => void;
}

/**
 * The submit of a dialog that moves stock, which must never move twice. One attempt is its values
 * and its `Idempotency-Key`: both are held from the first send until an answer says what became of
 * it, and a retry sends the held ones, whatever the form shows. The dialog keeps its fields locked
 * while `isLocked`, and cannot be closed while `isPending`. Closing it with an attempt unanswered
 * reads the inventory again, and the next open waits for that read (`useBalanceCheck`, the request's
 * own read).
 */
export function useLedgerSubmit<TValues extends FieldValues, TResult>({
  form,
  isUnknown,
  onUnknownChange,
  send,
  knownFields,
  onStored,
  close,
}: LedgerSubmitOptions<TValues, TResult>) {
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const attempt = useRef<{ values: TValues; key: string } | null>(null);

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.module(INVENTORY_QUERY_MODULE) });
  }, [queryClient]);

  useEffect(
    () => () => {
      if (attempt.current === null) return;
      attempt.current = null;
      refresh();
    },
    [refresh],
  );

  const settle = () => {
    attempt.current = null;
    onUnknownChange(false);
    refresh();
  };

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: TValues) => {
      attempt.current ??= { values, key: crypto.randomUUID() };
      return send(attempt.current.values, attempt.current.key);
    },
    knownFields,
    onSuccess: (result: TResult) => {
      settle();
      onStored(result);
    },
    close,
    onError: (error) => {
      // Only a refusal of this same attempt says that an earlier send of it was not stored.
      const isRefused = error instanceof ApiError && error.isValidation;
      const isStillUnknown = isOutcomeUnknown(error) || (isUnknown && !isRefused);
      // Gone with the page: there is nothing left to retry, so the screens are read again.
      if (!isStillUnknown || attempt.current === null) settle();
      else onUnknownChange(true);
    },
    fallbackMessage: tCommon("submitFailed"),
    networkMode: "always",
  });

  return { handleSubmit, formError, isPending, isLocked: isPending || isUnknown };
}

export type LedgerSubmit = ReturnType<typeof useLedgerSubmit>;
