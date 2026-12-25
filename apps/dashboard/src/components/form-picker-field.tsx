"use client";

import { useId, type ReactNode } from "react";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import { FormControl, FormField, FormItem, FormMessage } from "@schoolhub/ui";

export interface FormPickerFieldProps<TFieldValues extends FieldValues> {
  form: UseFormReturn<TFieldValues>;
  /** The string field that holds the picked record's id. */
  name: Path<TFieldValues>;
  label: string;
  renderPicker: (onPick: (id: string) => void) => ReactNode;
}

/** A form field around a search picker. The picker is several controls (a chip, a button), so the
 * label and the field's error name and describe the group, not one of them. */
export function FormPickerField<TFieldValues extends FieldValues>({
  form,
  name,
  label,
  renderPicker,
}: FormPickerFieldProps<TFieldValues>) {
  const labelId = useId();

  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <span id={labelId} className="text-sm leading-none font-medium text-foreground">
            {label}
          </span>
          <FormControl>
            <div role="group" aria-labelledby={labelId}>
              {renderPicker(field.onChange)}
            </div>
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
