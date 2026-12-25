"use client";

import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import { FormField, FormItem, FormLabel, FormMessage } from "@schoolhub/ui";

import type { ChainStepFormValue } from "@/lib/approval-chain";
import { ChainEditor, type ChainEditorProps } from "./chain-editor";

export interface FormChainFieldProps<TFieldValues extends FieldValues> extends Omit<
  ChainEditorProps,
  "value" | "onChange"
> {
  form: UseFormReturn<TFieldValues>;
  /** A `ChainStepFormValue[]` field. */
  name: Path<TFieldValues>;
  label: string;
}

/** The chain editor bound to a form field. The caller supplies its own module's roles. */
export function FormChainField<TFieldValues extends FieldValues>({
  form,
  name,
  label,
  ...editor
}: FormChainFieldProps<TFieldValues>) {
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <ChainEditor
            {...editor}
            value={field.value as ChainStepFormValue[]}
            onChange={field.onChange}
          />
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
