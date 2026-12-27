"use client";

import { useState } from "react";
import { useMutation, type NetworkMode } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { useSubmitGuard } from "@/hooks/use-submit-guard";
import { useWhileMounted } from "@/hooks/use-while-mounted";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";

export interface ConfirmActionOptions<TResult> {
  mutationFn: () => Promise<TResult>;
  onSuccess: (result: TResult) => void;
  /** Closes the dialog. Called after `onSuccess`, unless the dialog has gone meanwhile: called from
   * `onSuccess` itself, a late answer would close whichever dialog the parent shows by then. */
  close?: (result: TResult) => void;
  /** Shown when the failure is not an API error. */
  fallbackMessage: string;
  /** The caller's own wording for a refusal whose meaning rides in `meta` (a flag, a list of
   * breaches); `undefined` falls back to the usual message. */
  describeError?: (error: unknown) => string | undefined;
  /** Runs after a refusal, alongside the inline message (e.g. reload a list that is now stale). */
  onError?: (error: unknown) => void;
  /** `"always"` fails at once offline, instead of waiting for the network. */
  networkMode?: NetworkMode;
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
  close,
  fallbackMessage,
  describeError,
  onError,
  networkMode,
}: ConfirmActionOptions<TResult>) {
  const tErrors = useTranslations("errors");
  const [error, setError] = useState<string | null>(null);
  // A fast second click lands before `isPending` has rendered.
  const { guard } = useSubmitGuard();
  const closeWhileMounted = useWhileMounted(close);

  const mutation = useMutation({
    mutationFn,
    ...(networkMode === undefined ? {} : { networkMode }),
    onSuccess: (result) => {
      onSuccess(result);
      closeWhileMounted(result);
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
      onError?.(mutationError);
    },
  });

  function confirm() {
    void guard(
      () =>
        new Promise<void>((resolve) => {
          setError(null);
          mutation.mutate(undefined, {
            onSettled: () => {
              resolve();
            },
          });
        }),
    );
  }

  return { error, failure: mutation.error, isPending: mutation.isPending, confirm };
}
