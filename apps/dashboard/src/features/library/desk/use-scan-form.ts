"use client";

import { useEffect, type SyntheticEvent } from "react";
import { useTranslations } from "next-intl";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";

import { conflictMessage } from "@/features/library/shared/conflict-message";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { ScanError } from "./scan-error";

export interface ScanFormOptions<TValues extends FieldValues, TResult> {
  form: UseFormReturn<TValues>;
  /** The form's scan box, empty by default. */
  field: Path<TValues>;
  /** Looks the code up and acts on it. Throws `ScanError` for a code that names nothing. */
  run: (values: TValues) => Promise<TResult>;
  onDone: (result: TResult) => void;
  /** The other fields a server error may name. */
  knownFields?: readonly string[];
  /** Whether the box takes the focus as it appears. */
  focusOnMount: boolean;
}

const NO_FIELDS: readonly string[] = [];

function describeRefusal(error: unknown): string | undefined {
  return error instanceof ScanError ? error.message : conflictMessage(error);
}

/**
 * A scan box's submit: one request at a time (a second Enter while one runs is dropped), a blank
 * scan does nothing, a success empties the box and a refusal selects its text. Either way the box
 * holds the focus, so the next scan replaces what is there.
 */
export function useScanForm<TValues extends FieldValues, TResult>({
  form,
  field,
  run,
  onDone,
  knownFields = NO_FIELDS,
  focusOnMount,
}: ScanFormOptions<TValues, TResult>) {
  const tCommon = useTranslations("common");

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: run,
    knownFields,
    onSuccess: (result) => {
      form.resetField(field);
      form.setFocus(field);
      onDone(result);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: describeRefusal,
    onError: () => {
      form.setFocus(field, { shouldSelect: true });
    },
  });

  useEffect(() => {
    if (focusOnMount) form.setFocus(field);
  }, [form, field, focusOnMount]);

  function onSubmit(event: SyntheticEvent) {
    const code: unknown = form.getValues(field);
    if (typeof code !== "string" || code.trim() === "") {
      event.preventDefault();
      form.setFocus(field);
      return;
    }
    handleSubmit(event);
  }

  return { onSubmit, refusal: formError, isPending };
}
