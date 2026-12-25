"use client";

import { useCallback, useLayoutEffect, useRef, type SyntheticEvent } from "react";
import { useTranslations } from "next-intl";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";

import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { conflictMessage } from "@/lib/conflict-message";
import { ScanError } from "./scan-error";
import { useScanWatch } from "./scan-watch-provider";

export interface ScanFormOptions<TValues extends FieldValues, TResult> {
  form: UseFormReturn<TValues>;
  /** The form's scan box, empty by default. */
  field: Path<TValues>;
  /** Looks the code up and acts on it. Throws `ScanError` for a code that names nothing. */
  run: (values: TValues) => Promise<TResult>;
  onDone: (result: TResult) => void;
  /** The other fields a server error may name. */
  knownFields?: readonly string[];
  /** Whether the box takes the focus as it appears, unless the user is busy elsewhere. */
  focusOnMount: boolean;
}

const NO_FIELDS: readonly string[] = [];

function describeRefusal(error: unknown): string | undefined {
  return error instanceof ScanError ? error.message : conflictMessage(error);
}

/**
 * A scan box's submit: one request at a time (a second Enter while one runs is dropped), a blank
 * scan does nothing, the end of a cut code is refused, a success empties the box and a refusal
 * selects its text. Either way the box holds the focus, so the next scan replaces what is there.
 * If the user is busy elsewhere by then, the focus stays with them and a refusal empties the box.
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
  const watch = useScanWatch();
  const boxRef = useRef<HTMLInputElement | null>(null);
  const attachBox = useCallback((box: HTMLInputElement | null) => {
    boxRef.current = box;
  }, []);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: TValues) => {
      const release = watch.begin(boxRef.current);
      try {
        return await run(values);
      } finally {
        release();
      }
    },
    knownFields,
    onSuccess: (result) => {
      form.resetField(field);
      if (watch.mayTakeFocus(boxRef.current?.form)) boxRef.current?.focus();
      onDone(result);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: describeRefusal,
    onError: () => {
      if (!watch.mayTakeFocus(boxRef.current?.form)) {
        // Text left unselected would have the next scan added to it.
        form.resetField(field);
        return;
      }
      boxRef.current?.focus();
      boxRef.current?.select();
    },
  });

  // Before the browser can deliver another key: one typed between two boxes would be lost.
  useLayoutEffect(() => {
    if (focusOnMount && watch.mayTakeFocus()) boxRef.current?.focus();
  }, [watch, focusOnMount]);

  function onSubmit(event: SyntheticEvent) {
    // The button is about to be disabled, and a disabled one swallows the next scan unseen.
    boxRef.current?.focus();
    if (watch.refusesCutCode(boxRef.current)) {
      event.preventDefault();
      form.resetField(field);
      return;
    }
    const code: unknown = form.getValues(field);
    if (typeof code !== "string" || code.trim() === "") {
      event.preventDefault();
      return;
    }
    handleSubmit(event);
  }

  return { onSubmit, attachBox, refusal: formError, isPending };
}
