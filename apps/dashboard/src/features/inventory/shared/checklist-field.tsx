"use client";

import { useId, useState } from "react";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import { Checkbox, FormField, FormItem, Label } from "@schoolhub/ui";

import { FieldGroup } from "./field-group";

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
  // Every id ticked so far, in list order: ticking one again puts it back where it was, so the
  // form does not read that as a change.
  const [order, setOrder] = useState<readonly string[]>([]);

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
          <FormItem>
            <FieldGroup label={label} groupLabel={groupLabel}>
              <ul className="grid gap-2 sm:grid-cols-2">
                {shown.map((option) => (
                  <li key={option.id} className="flex items-center gap-2">
                    <Checkbox
                      id={`${baseId}-${option.id}`}
                      checked={chosen.includes(option.id)}
                      disabled={disabled}
                      onCheckedChange={(checked) => {
                        const known = [...new Set([...order, ...chosen, option.id])];
                        setOrder(known);
                        field.onChange(
                          known.filter((id) =>
                            id === option.id ? checked === true : chosen.includes(id),
                          ),
                        );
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
            </FieldGroup>
          </FormItem>
        );
      }}
    />
  );
}
