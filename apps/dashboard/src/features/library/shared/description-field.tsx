"use client";

import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import { FormControl, FormField, FormItem, FormLabel, FormMessage, Textarea } from "@schoolhub/ui";

export interface DescriptionFieldProps<TFieldValues extends FieldValues> {
  form: UseFormReturn<TFieldValues>;
  /** A string field. */
  name: Path<TFieldValues>;
  label: string;
}

/** A title's or category's description: several lines, in whichever direction the text reads. */
export function DescriptionField<TFieldValues extends FieldValues>({
  form,
  name,
  label,
}: DescriptionFieldProps<TFieldValues>) {
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <Textarea rows={3} dir="auto" {...field} />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
