"use client";

import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
} from "@schoolhub/ui";

export interface FormTextFieldProps<TFieldValues extends FieldValues> {
  form: UseFormReturn<TFieldValues>;
  /** A string field. */
  name: Path<TFieldValues>;
  label: string;
  maxLength?: number;
  description?: string;
  type?: "text" | "email" | "tel" | "date" | "month" | "time" | "datetime-local";
  /** The picker's step: seconds for a time. */
  step?: number;
  placeholder?: string;
  disabled?: boolean;
  /** Shown and still submitted, but not editable: a `disabled` field drops its value. */
  readOnly?: boolean;
  /** The on-screen keyboard, e.g. `numeric` for a whole number kept as text (blank allowed). */
  inputMode?: "text" | "numeric" | "decimal" | "email" | "tel";
  autoComplete?: string;
  /** `auto` for text that may be Urdu or English, `ltr` for a code (an ISBN, a barcode). */
  dir?: "auto" | "ltr";
  /** Another field whose check reads this one: checked again when this one changes. */
  deps?: Path<TFieldValues>;
  /** Runs when the viewer edits the field, not when the form sets it. */
  onEdit?: () => void;
}

/** A labelled text input with its own `FormMessage`, so a server error mapped onto it shows
 * under it. */
export function FormTextField<TFieldValues extends FieldValues>({
  form,
  name,
  label,
  maxLength,
  description,
  type = "text",
  step,
  placeholder,
  disabled,
  readOnly,
  inputMode,
  autoComplete,
  dir,
  deps,
  onEdit,
}: FormTextFieldProps<TFieldValues>) {
  return (
    <FormField
      control={form.control}
      name={name}
      rules={deps === undefined ? undefined : { deps }}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            {/* `field` first: its own `disabled` (undefined unless the form sets one) must not
                override the prop. */}
            <Input
              {...field}
              type={type}
              step={step}
              maxLength={maxLength}
              placeholder={placeholder}
              disabled={disabled ?? field.disabled}
              readOnly={readOnly}
              inputMode={inputMode}
              autoComplete={autoComplete}
              dir={dir}
              onChange={(event) => {
                field.onChange(event);
                onEdit?.();
              }}
            />
          </FormControl>
          {description ? <FormDescription>{description}</FormDescription> : null}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
