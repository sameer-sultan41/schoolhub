"use client";

import { useEffect } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";

export interface FreshFormOptions<TValues extends FieldValues, TRecord> {
  form: UseFormReturn<TValues>;
  /** The live record; `undefined` for a form that creates one. */
  record: TRecord | undefined;
  /** A module-level function: it is an effect dependency. */
  toValues: (record: TRecord) => TValues;
}

/** Keeps an open edit form on the record a refetch brings: an untouched form takes the new
 * values, a dirty one keeps what was typed and the values it started from. */
export function useFreshForm<TValues extends FieldValues, TRecord>({
  form,
  record,
  toValues,
}: FreshFormOptions<TValues, TRecord>) {
  const { isDirty } = form.formState;
  const { reset } = form;

  useEffect(() => {
    if (record !== undefined && !isDirty) reset(toValues(record));
  }, [record, isDirty, reset, toValues]);
}
