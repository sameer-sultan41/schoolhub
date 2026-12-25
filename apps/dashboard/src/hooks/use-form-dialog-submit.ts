"use client";

import { useState } from "react";
import { useMutation, type NetworkMode } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { FieldValues, UseFormReturn } from "react-hook-form";

import { useGuardedSubmit, useSubmitGuard } from "@/hooks/use-submit-guard";
import { useWhileMounted } from "@/hooks/use-while-mounted";
import { applyServerFieldErrors, foldUnknownFieldErrors } from "@/lib/error-message";

export interface FormDialogSubmitOptions<TValues extends FieldValues, TResult> {
  form: UseFormReturn<TValues>;
  mutationFn: (values: TValues) => Promise<TResult>;
  /**
   * The fields that have an input to show an error under, as a list or a function read at
   * error time (an input can be gone by then). A server error on any other field shows as the
   * form's own message, never swallowed.
   */
  knownFields: readonly string[] | (() => readonly string[]);
  onSuccess: (result: TResult, values: TValues) => void;
  /** Closes the dialog. Called after `onSuccess`, unless the dialog has gone meanwhile: called from
   * `onSuccess` itself, a late answer would close whichever dialog the parent shows by then. */
  close?: (result: TResult) => void;
  /** Shown when the failure is not an API error. */
  fallbackMessage: string;
  /** The caller's own wording for a refusal whose meaning rides in `meta` (a flag, a list of
   * breaches), shown as the form's message; `undefined` keeps the usual field mapping. */
  describeError?: (error: unknown) => string | undefined;
  /** Called on every failure, after it is shown: for a refusal the dialog answers with its own
   * next step (an acknowledgement, say). */
  onError?: (error: unknown, values: TValues) => void;
  /** How long the settled mutation, result included, stays in the cache: 0 for a result that
   * holds a secret (a single-use link), so it is gone once the dialog closes. */
  gcTime?: number;
  /** "always" for a write that holds its dialog or carries an `Idempotency-Key`: offline it then
   * fails at once. By default it waits, pending, and goes out when the connection returns. */
  networkMode?: NetworkMode;
}

/**
 * The submit of a form dialog: guarded against a double submit, a server 422/400 kept inline
 * (the dialog stays open) under the field it names or as the form's own message, which clears
 * at the start of each attempt.
 */
export function useFormDialogSubmit<TValues extends FieldValues, TResult>({
  form,
  mutationFn,
  knownFields,
  onSuccess,
  close,
  fallbackMessage,
  describeError,
  onError,
  gcTime,
  networkMode,
}: FormDialogSubmitOptions<TValues, TResult>) {
  const tErrors = useTranslations("errors");
  const submitGuard = useSubmitGuard();
  const closeWhileMounted = useWhileMounted(close);
  const [formError, setFormError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn,
    ...(gcTime === undefined ? {} : { gcTime }),
    ...(networkMode === undefined ? {} : { networkMode }),
    onSuccess: (result, values) => {
      onSuccess(result, values);
      closeWhileMounted(result);
    },
    onError: (error, values) => {
      const described = describeError?.(error);
      if (described !== undefined) {
        form.clearErrors();
        setFormError(described);
        onError?.(error, values);
        return;
      }
      const fields = typeof knownFields === "function" ? knownFields() : knownFields;
      applyServerFieldErrors({
        error: foldUnknownFieldErrors(error, fields),
        form,
        knownFields: fields,
        tErrors,
        fallback: fallbackMessage,
        setFormError,
      });
      onError?.(error, values);
    },
  });

  const handleSubmit = useGuardedSubmit(form, submitGuard, (values) => {
    setFormError(null);
    return new Promise<void>((resolve) => {
      mutation.mutate(values, {
        onSettled: () => {
          resolve();
        },
      });
    });
  });

  return {
    handleSubmit,
    formError,
    /** Drops the form's own message, for a form refilled without a submit. */
    clearFormError: () => {
      setFormError(null);
    },
    isPending: mutation.isPending,
  };
}
