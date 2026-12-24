"use client";

import { useEffect } from "react";
import type { FieldValues, Path, PathValue, UseFormReturn } from "react-hook-form";

/** Fills a date field that is still blank once the school's `today` is known; a date typed while
 * it loaded is kept. */
export function useDefaultDate<TValues extends FieldValues>(
  form: UseFormReturn<TValues>,
  name: Path<TValues>,
  today: string | undefined,
) {
  const { getValues, setValue } = form;

  useEffect(() => {
    if (today !== undefined && getValues(name) === "") {
      setValue(name, today as PathValue<TValues, Path<TValues>>);
    }
  }, [getValues, setValue, name, today]);
}
