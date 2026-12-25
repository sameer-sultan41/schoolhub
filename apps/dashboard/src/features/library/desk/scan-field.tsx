"use client";

import { useId } from "react";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import { Button, FormControl, FormField, FormItem, FormLabel, Input } from "@schoolhub/ui";

export interface ScanFieldProps<TValues extends FieldValues> {
  form: UseFormReturn<TValues>;
  /** A string field: what was scanned or typed. */
  name: Path<TValues>;
  label: string;
  maxLength: number;
  submitLabel: string;
  submittingLabel: string;
  isPending: boolean;
  /** Given the box itself, to focus it. */
  attachBox: (box: HTMLInputElement | null) => void;
  /** Why the last scan was refused, read out and tied to the field. */
  refusal: string | null;
}

/** One scan box and its button. A scanner types the code and presses Enter, which submits the
 * form. While a request runs the box is read-only, not disabled, so it keeps the focus; the desk's
 * `ScanWatch` catches the keys it drops. */
export function ScanField<TValues extends FieldValues>({
  form,
  name,
  label,
  maxLength,
  submitLabel,
  submittingLabel,
  isPending,
  attachBox,
  refusal,
}: ScanFieldProps<TValues>) {
  const refusalId = useId();
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <div className="flex flex-wrap gap-2.5">
            <FormControl>
              <Input
                {...field}
                ref={(box) => {
                  field.ref(box);
                  attachBox(box);
                }}
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                maxLength={maxLength}
                readOnly={isPending}
                aria-invalid={refusal !== null}
                aria-describedby={refusal === null ? undefined : refusalId}
                className="min-w-0 flex-1 basis-48"
              />
            </FormControl>
            <Button type="submit" isLoading={isPending} loadingLabel={submittingLabel}>
              {submitLabel}
            </Button>
          </div>
          {refusal !== null && (
            <p id={refusalId} role="alert" dir="auto" className="text-sm text-destructive">
              {refusal}
            </p>
          )}
        </FormItem>
      )}
    />
  );
}
