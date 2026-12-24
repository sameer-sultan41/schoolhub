"use client";

import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import { FormField, FormItem, FormLabel, FormMessage } from "@schoolhub/ui";

import type { ChainStepFormValue } from "@/services";
import { ChainEditor } from "./chain-editor";
import { useApproverRoles } from "./use-approver-roles";

export interface FormChainFieldProps<TFieldValues extends FieldValues> {
  form: UseFormReturn<TFieldValues>;
  /** A `ChainStepFormValue[]` field. */
  name: Path<TFieldValues>;
  label: string;
  disabled?: boolean;
}

/** The chain editor bound to a form field, with the approver roles it picks from. */
export function FormChainField<TFieldValues extends FieldValues>({
  form,
  name,
  label,
  disabled,
}: FormChainFieldProps<TFieldValues>) {
  const roles = useApproverRoles();
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <ChainEditor
            value={field.value as ChainStepFormValue[]}
            onChange={field.onChange}
            roles={roles.data ?? []}
            rolesUnavailable={roles.isError}
            disabled={disabled}
          />
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
