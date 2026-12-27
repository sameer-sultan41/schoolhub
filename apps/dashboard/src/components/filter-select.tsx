"use client";

import { useRef } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@schoolhub/ui";

import { FILTER_ALL as ALL } from "@/lib/constants";

export interface FilterSelectProps {
  /** The trigger's accessible name and placeholder: it has no visible `<label>`. */
  label: string;
  /** The first option, standing for no filter. Omit it for a pick that is required (a value or
   * nothing yet), as the timetable grid's class and section are. */
  allLabel?: string;
  /** The picked id, or `""` for no filter. */
  value: string;
  /** Called with the picked id, or `""` for no filter. */
  onChange: (value: string) => void;
  options: readonly { id: string; name: string }[];
  disabled?: boolean;
  /** Moves the focus once the list closes, instead of back to the select, whose type-ahead would
   * take what a scanner types next. Escape still returns it to the select. */
  onCloseFocus?: () => void;
  /** Shows no choice, not even "All": what was chosen could not be read. Any pick is then a
   * change, "All" included. */
  isUnreadable?: boolean;
  /** Marks the select as holding a refused value, and names the reason's element. */
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}

/** A list filter `Select` over `{ id, name }` options, with an "All" choice for no filter
 * unless `allLabel` is left out. */
export function FilterSelect({
  label,
  allLabel,
  value,
  onChange,
  options,
  disabled,
  onCloseFocus,
  isUnreadable = false,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
}: FilterSelectProps) {
  const isEscapedRef = useRef(false);
  const blank = allLabel === undefined || isUnreadable ? "" : ALL;

  return (
    <Select
      value={value || blank}
      onValueChange={(selected) => {
        onChange(selected === ALL ? "" : selected);
      }}
      disabled={disabled}
    >
      <SelectTrigger
        className="w-full sm:w-40"
        aria-label={label}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
      >
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent
        onEscapeKeyDown={() => {
          isEscapedRef.current = true;
        }}
        onCloseAutoFocus={(event) => {
          const isEscaped = isEscapedRef.current;
          isEscapedRef.current = false;
          if (!onCloseFocus || isEscaped) return;
          event.preventDefault();
          onCloseFocus();
        }}
      >
        {allLabel !== undefined && <SelectItem value={ALL}>{allLabel}</SelectItem>}
        {options.map((option) => (
          <SelectItem key={option.id} value={option.id}>
            {option.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
