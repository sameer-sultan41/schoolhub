"use client";

import type { ReactNode } from "react";
import { FormMessage, useFormField } from "@schoolhub/ui";

export interface FieldGroupProps {
  label: string;
  /** The group's accessible name where `label` alone repeats on the screen. */
  groupLabel?: string;
  children: ReactNode;
}

/** A field made of several controls, inside a `FormItem`: a named group its error describes,
 * since `FormControl` can point only one element at the message. */
export function FieldGroup({ label, groupLabel, children }: FieldGroupProps) {
  const { error, formItemId, formMessageId } = useFormField();
  const labelId = `${formItemId}-label`;

  return (
    <div
      role="group"
      aria-label={groupLabel}
      aria-labelledby={groupLabel === undefined ? labelId : undefined}
      aria-describedby={error ? formMessageId : undefined}
      className="flex flex-col gap-2.5"
    >
      <p id={labelId} className="text-sm font-medium text-foreground">
        {label}
      </p>
      {children}
      <FormMessage />
    </div>
  );
}
