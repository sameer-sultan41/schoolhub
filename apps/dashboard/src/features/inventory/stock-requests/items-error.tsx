"use client";

import type { FieldValues, UseFormReturn } from "react-hook-form";

/** What is wrong with the lines as a whole ("Add at least one item"), which no input can show. */
export function ItemsError<TValues extends FieldValues & { items: unknown[] }>({
  form,
}: {
  form: UseFormReturn<TValues>;
}) {
  const error = form.formState.errors["items"] as
    { message?: unknown; root?: { message?: unknown } } | undefined;
  const message = error?.root?.message ?? error?.message;
  if (typeof message !== "string") return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}
