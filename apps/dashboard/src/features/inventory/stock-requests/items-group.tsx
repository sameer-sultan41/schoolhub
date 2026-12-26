"use client";

import { useId, type ReactNode } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";

export interface ItemsGroupProps<TValues extends FieldValues & { items: unknown[] }> {
  form: UseFormReturn<TValues>;
  label: string;
  children: ReactNode;
}

/** A form's lines as one named group, described by what is wrong with them as a whole ("Add at
 * least one item"), which no single input can show. */
export function ItemsGroup<TValues extends FieldValues & { items: unknown[] }>({
  form,
  label,
  children,
}: ItemsGroupProps<TValues>) {
  const errorId = useId();
  const error = form.formState.errors["items"] as
    { message?: unknown; root?: { message?: unknown } } | undefined;
  const message = error?.root?.message ?? error?.message;
  const hasMessage = typeof message === "string" && message !== "";

  return (
    <div
      role="group"
      aria-label={label}
      aria-describedby={hasMessage ? errorId : undefined}
      className="space-y-3"
    >
      {children}
      {hasMessage && (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
    </div>
  );
}
