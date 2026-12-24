"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";

export interface ConfirmActionOptions<TResult> {
  mutationFn: () => Promise<TResult>;
  onSuccess: (result: TResult) => void;
  /** Shown when the failure is not an API error. */
  fallbackMessage: string;
  /** The caller's own wording for a refusal whose meaning rides in `meta` (a flag, a list of
   * breaches); `undefined` falls back to the usual message. */
  describeError?: (error: unknown) => string | undefined;
  /** Called on every refusal, after it is shown: to reload what somebody else may have changed. */
  onRefused?: () => void;
}

/**
 * The action behind a confirm dialog that has no form: the server's refusal comes back as one
 * message to show inline (the dialog stays open), cleared when the action is tried again. A
 * refusal can name any field, and such a dialog has none, so every field detail folds into it.
 * `failure` is that refusal as it came, for a dialog that shows a structured one its own way
 * (a session's activation gaps as a checklist); `null` again once the action is retried.
 */
export function useConfirmAction<TResult>({
  mutationFn,
  onSuccess,
  fallbackMessage,
  describeError,
  onRefused,
}: ConfirmActionOptions<TResult>) {
  const tErrors = useTranslations("errors");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn,
    onSuccess: (result) => {
      onSuccess(result);
    },
    onError: (mutationError) => {
      setError(
        describeError?.(mutationError) ??
          resolveErrorMessage(
            foldUnknownFieldErrors(mutationError),
            tErrors,
            fallbackMessage,
            NON_FIELD,
          ),
      );
      onRefused?.();
    },
  });

  function confirm() {
    setError(null);
    mutation.mutate();
  }

  return { error, failure: mutation.error, isPending: mutation.isPending, confirm };
}
