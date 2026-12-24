"use client";

import { useId } from "react";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import { Checkbox, FormField, FormItem, FormMessage, Label } from "@schoolhub/ui";

export interface ChecklistFieldProps<TValues extends FieldValues> {
  form: UseFormReturn<TValues>;
  /** A field holding a list of option ids. */
  name: Path<TValues>;
  label: string;
  /** The group's accessible name where `label` alone repeats on the screen (one per tier). */
  groupLabel?: string;
  options: readonly { id: string; name: string }[];
  /** Names a chosen id the options do not list; it stays shown, ticked, so it can be unticked. */
  unlistedName?: string;
  disabled?: boolean;
}

/** A list field as one checkbox per option, each named by its own label. */
export function ChecklistField<TValues extends FieldValues>({
  form,
  name,
  label,
  groupLabel,
  options,
  unlistedName,
  disabled,
}: ChecklistFieldProps<TValues>) {
  const baseId = useId();

  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => {
        const chosen = field.value as string[];
        const listed = new Set(options.map((option) => option.id));
        const shown = [
          ...options,
          ...chosen
            .filter((id) => !listed.has(id))
            .map((id) => ({ id, name: unlistedName ?? label })),
        ];
        return (
          <FormItem role="group" aria-label={groupLabel ?? label}>
            <p className="text-sm font-medium">{label}</p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {shown.map((option) => (
                <li key={option.id} className="flex items-center gap-2">
                  <Checkbox
                    id={`${baseId}-${option.id}`}
                    checked={chosen.includes(option.id)}
                    disabled={disabled}
                    onCheckedChange={(checked) => {
                      const next =
                        checked === true
                          ? [...chosen, option.id]
                          : chosen.filter((id) => id !== option.id);
                      field.onChange(next);
                    }}
                  />
                  <Label
                    htmlFor={`${baseId}-${option.id}`}
                    className="min-w-0 font-normal break-words"
                  >
                    {option.name}
                  </Label>
                </li>
              ))}
            </ul>
            <FormMessage />
          </FormItem>
        );
      }}
    />
  );
}
