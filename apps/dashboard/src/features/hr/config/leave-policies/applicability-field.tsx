"use client";

import { useTranslations } from "next-intl";
import type { FieldPath, UseFormReturn } from "react-hook-form";
import { Checkbox, FormField, FormItem, FormLabel, FormMessage, Label } from "@schoolhub/ui";

import type { LeavePolicyFormValues } from "@/services/modules/leave-policies/leave-policies.schema";

type ListField = Extract<
  FieldPath<LeavePolicyFormValues>,
  "campus_ids" | "department_ids" | "designation_ids" | "staff_types"
>;

export interface ApplicabilityFieldProps {
  form: UseFormReturn<LeavePolicyFormValues>;
  name: ListField;
  label: string;
  options: readonly { id: string; name: string }[];
}

/**
 * One applicability dimension as a checkbox list: none ticked means the dimension does not narrow
 * the policy. A dimension's values AND across dimensions and OR within one (hr-leave §7).
 */
export function ApplicabilityField({ form, name, label, options }: ApplicabilityFieldProps) {
  const t = useTranslations("hr.leavePolicies");
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => {
        const selected = field.value as string[];
        return (
          <FormItem>
            <FormLabel>{label}</FormLabel>
            {options.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("applicability.none")}</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {options.map((option) => {
                  const id = `policy-${name}-${option.id}`;
                  return (
                    <li key={option.id} className="flex items-center gap-2">
                      {/* One checkbox per value, each named by its own label. */}
                      <Checkbox
                        id={id}
                        checked={selected.includes(option.id)}
                        onCheckedChange={(checked) => {
                          field.onChange(
                            checked === true
                              ? [...selected, option.id]
                              : selected.filter((value) => value !== option.id),
                          );
                        }}
                      />
                      <Label htmlFor={id} className="text-sm font-normal">
                        {option.name}
                      </Label>
                    </li>
                  );
                })}
              </ul>
            )}
            <FormMessage />
          </FormItem>
        );
      }}
    />
  );
}
