import { Input, Textarea } from "@schoolhub/ui";
import type { FormSchemaField } from "@schoolhub/types";
import { FieldShell } from "@/components/form-field";
import type { Answers } from "./answers";

const CONTROL_CLASS =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export interface SelectOption {
  value: string;
  label: string;
}

/** A native select: the same on every phone, and no portal to manage. */
export function SelectControl({
  id,
  value,
  options,
  placeholder,
  onChange,
  disabled,
  ...aria
}: {
  id: string;
  value: string;
  options: SelectOption[];
  placeholder: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
}) {
  return (
    <select
      id={id}
      value={value}
      disabled={disabled}
      className={CONTROL_CLASS}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      {...aria}
    >
      <option value="">{placeholder}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/** One field of the campaign's own form, by type. */
export function DynamicField({
  field,
  value,
  error,
  yesLabel,
  choosePlaceholder,
  onChange,
}: {
  field: FormSchemaField;
  value: Answers[string] | undefined;
  error?: string;
  yesLabel: string;
  choosePlaceholder: string;
  onChange: (value: string | boolean) => void;
}) {
  const id = `apply-q-${field.key}`;
  const text = typeof value === "string" ? value : "";

  if (field.type === "boolean") {
    return (
      <FieldShell id={id} label={field.label} {...(error ? { error } : {})}>
        {(aria) => (
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              id={id}
              type="checkbox"
              className="size-4 accent-primary"
              checked={value === true}
              onChange={(event) => {
                onChange(event.target.checked);
              }}
              {...aria}
            />
            {yesLabel}
          </label>
        )}
      </FieldShell>
    );
  }

  return (
    <FieldShell id={id} label={field.label} {...(error ? { error } : {})}>
      {(aria) => {
        if (field.type === "textarea") {
          return (
            <Textarea
              id={id}
              rows={4}
              value={text}
              onChange={(event) => {
                onChange(event.target.value);
              }}
              {...aria}
            />
          );
        }
        if (field.type === "select") {
          return (
            <SelectControl
              id={id}
              value={text}
              placeholder={choosePlaceholder}
              options={(field.options ?? []).map((option) => ({ value: option, label: option }))}
              onChange={onChange}
              {...aria}
            />
          );
        }
        return (
          <Input
            id={id}
            type={field.type === "date" ? "date" : field.type === "number" ? "number" : "text"}
            value={text}
            onChange={(event) => {
              onChange(event.target.value);
            }}
            {...aria}
          />
        );
      }}
    </FieldShell>
  );
}
